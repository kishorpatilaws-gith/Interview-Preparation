import { serveStatic } from "@hono/node-server/serve-static";
import { Hono, type MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import { streamSSE } from "hono/streaming";
import {
  findModel,
  MODELS,
  type AccountInfo,
  type AnswerEvents,
  type LlmProvider,
  type ProviderId,
  type SignedIn,
  type SttGrant,
} from "@interview-assistance/llm";
import { hashPassword, newToken, tokenHash, UNKNOWN_USER_HASH, verifyPassword } from "./auth";
import type { Config } from "./config";
import type { Db, User } from "./db";
import type { SttGranter } from "./deepgram";
import { HttpError } from "./errors";
import { PLANS } from "./plans";
import { RateLimiter } from "./rate-limit";
import { answerBody, credentials, jsonBody } from "./validate";

export interface Deps {
  db: Db;
  config: Pick<Config, "signup" | "deepgramModel" | "updatesDir">;
  providers: Record<ProviderId, LlmProvider>;
  grantSttToken: SttGranter;
  /** For tests. */
  now?: () => Date;
  /** Request and error lines; console by default. */
  log?: (line: string) => void;
}

type Env = { Variables: { user: User; token: string } };

// Screenshots make answer requests large: three 1600 px JPEGs plus the conversation.
const MAX_BODY_BYTES = 12 * 1024 * 1024;
// One report of transcription time can claim at most this much (the app reports every minute).
const MAX_STT_REPORT_SECONDS = 300;

export function createApp(deps: Deps): Hono<Env> {
  const { db } = deps;
  const log = deps.log ?? ((line: string) => console.log(line));
  const app = new Hono<Env>();
  const today = () => (deps.now?.() ?? new Date()).toISOString().slice(0, 10);
  const perUser = new RateLimiter(30, 0.5); // bursts of 30, then one every 2 s
  const perSignIn = new RateLimiter(10, 10 / 900); // 10 tries, then one every 90 s

  // Privacy: one line per request with what happened, never what was said.
  app.use(async (c, next) => {
    const started = performance.now();
    await next();
    const user = c.get("user")?.id ?? "-";
    log(`${c.req.method} ${c.req.path} ${c.res.status} ${Math.round(performance.now() - started)}ms user=${user}`);
  });

  app.onError((err, c) => {
    if (err instanceof HttpError) return c.json(err.toJSON(), err.status);
    log(`${c.req.method} ${c.req.path} failed: ${err instanceof Error ? err.message : String(err)}`);
    return c.json(new HttpError(500, "internal", "Something went wrong on the server.").toJSON(), 500);
  });

  const auth: MiddlewareHandler<Env> = async (c, next) => {
    const header = c.req.header("Authorization") ?? "";
    const token = header.startsWith("Bearer ") ? header.slice("Bearer ".length) : "";
    const user = token ? db.userForToken(tokenHash(token)) : undefined;
    if (!user) throw new HttpError(401, "unauthorized", "Your sign-in has expired. Sign in again.");
    c.set("user", user);
    c.set("token", token);
    await next();
  };

  const tooLarge = bodyLimit({
    maxSize: MAX_BODY_BYTES,
    onError: () => {
      throw new HttpError(413, "too_large", "That request is too large; try fewer or smaller screenshots.");
    },
  });

  const accountInfo = (user: User): AccountInfo => {
    const plan = PLANS[user.plan];
    const used = db.usage(user.id, today());
    return {
      email: user.email,
      plan: user.plan,
      planLabel: plan.label,
      limits: plan.daily,
      usage: { answers: used.answers, recaps: used.recaps, sttMinutes: Math.floor(used.sttSeconds / 60) },
      // Only models the server has a key for, so the app never falls back to one that can't answer.
      models: MODELS.filter((model) => plan.allows(model) && !deps.providers[model.provider].unavailable()).map(
        (model) => model.id,
      ),
    };
  };

  const signIn = (user: User): SignedIn => {
    const token = newToken();
    db.createSession(user.id, tokenHash(token));
    return { token, account: accountInfo(user) };
  };

  /** Checks a model request against the plan, today's allowance and the request rate; returns the provider to use. */
  const admit = (user: User, modelId: string, allowance: "answers" | "recaps"): LlmProvider => {
    const model = findModel(modelId);
    if (!model) throw new HttpError(400, "unknown_model", `Unknown model "${modelId}".`);
    const plan = PLANS[user.plan];
    if (!plan.allows(model)) {
      throw new HttpError(403, "model_not_in_plan", `${model.label} isn't included in the ${plan.label} plan.`);
    }
    if (db.usage(user.id, today())[allowance] >= plan.daily[allowance]) {
      const what = allowance === "answers" ? "answers" : "recaps";
      throw new HttpError(429, "quota_exceeded", `You've used today's ${plan.daily[allowance]} ${what} on the ${plan.label} plan.`);
    }
    if (!perUser.take(String(user.id))) throw new HttpError(429, "rate_limited", "Too many requests at once. Wait a moment.");
    const provider = deps.providers[model.provider];
    if (provider.unavailable()) {
      log(`${model.label} requested but its provider isn't configured.`);
      throw new HttpError(503, "model_unavailable", `${model.label} isn't available right now.`, true);
    }
    return provider;
  };

  /** Provider failures as the app sees them: whether to try a fallback model, and nothing about server config. */
  const providerError = (provider: LlmProvider, err: unknown): HttpError => {
    log(`Provider error: ${err instanceof Error ? err.message : String(err)}`);
    return provider.isRetryable(err)
      ? new HttpError(503, "upstream_unavailable", provider.describeError(err) ?? "The model is busy. Try again.", true)
      : new HttpError(502, "upstream_error", "The model couldn't answer that.");
  };

  app.get("/health", (c) => c.json({ ok: true }));

  // For someone who opens the server in a browser: it's running, and the desktop app is what uses it.
  app.get("/", (c) => {
    c.header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'");
    return c.html(statusPage(deps.config.signup));
  });

  app.post("/v1/auth/signup", async (c) => {
    if (deps.config.signup === "closed") {
      throw new HttpError(403, "signup_closed", "New accounts are by invitation only.");
    }
    const { email, password } = credentials(await c.req.json().catch(() => null), true);
    if (db.userByEmail(email)) throw new HttpError(409, "email_taken", "There's already an account with that email.");
    return c.json(signIn(db.createUser(email, await hashPassword(password))), 201);
  });

  app.post("/v1/auth/login", async (c) => {
    const { email, password } = credentials(await c.req.json().catch(() => null), false);
    if (!perSignIn.take(email)) throw new HttpError(429, "too_many_attempts", "Too many attempts. Try again in a few minutes.");
    const user = db.userByEmail(email);
    const valid = await verifyPassword(password, user?.passwordHash ?? UNKNOWN_USER_HASH);
    if (!user || !valid) throw new HttpError(401, "bad_credentials", "Wrong email or password.");
    return c.json(signIn(user));
  });

  app.post("/v1/auth/logout", auth, (c) => {
    db.deleteSession(tokenHash(c.get("token")));
    return c.body(null, 204);
  });

  app.get("/v1/me", auth, (c) => c.json(accountInfo(c.get("user"))));

  // Streams one answer as server-sent events (see AnswerEvents).
  app.post("/v1/answer", auth, tooLarge, async (c) => {
    const user = c.get("user");
    const request = answerBody(await c.req.json().catch(() => null));
    const provider = admit(user, request.model, "answers");
    return streamSSE(c, async (stream) => {
      const send = <E extends keyof AnswerEvents>(event: E, data: AnswerEvents[E]) =>
        stream.writeSSE({ event, data: JSON.stringify(data) });
      const controller = new AbortController();
      stream.onAbort(() => controller.abort());
      try {
        const result = await provider.answer({
          ...request,
          signal: controller.signal,
          onText: (text) => void send("text", { text }),
        });
        db.addUsage(user.id, today(), {
          answers: 1,
          inputTokens: result.usage.inputTokens ?? 0,
          outputTokens: result.usage.outputTokens ?? 0,
        });
        await send("done", result);
      } catch (err) {
        if (controller.signal.aborted) return;
        await send("error", providerError(provider, err).toJSON().error);
      }
    });
  });

  // One structured reply (the end-of-session recap).
  app.post("/v1/json", auth, tooLarge, async (c) => {
    const user = c.get("user");
    const request = jsonBody(await c.req.json().catch(() => null));
    const provider = admit(user, request.model, "recaps");
    let result: unknown;
    try {
      result = await provider.json(request);
    } catch (err) {
      throw providerError(provider, err);
    }
    db.addUsage(user.id, today(), { recaps: 1 });
    return c.json({ result });
  });

  app.post("/v1/stt/token", auth, async (c) => {
    const user = c.get("user");
    const plan = PLANS[user.plan];
    if (db.usage(user.id, today()).sttSeconds >= plan.daily.sttMinutes * 60) {
      throw new HttpError(429, "quota_exceeded", `You've used today's ${plan.daily.sttMinutes} minutes of transcription on the ${plan.label} plan.`);
    }
    const grant = await deps.grantSttToken();
    return c.json({ ...grant, model: deps.config.deepgramModel } satisfies SttGrant);
  });

  // The app reports how much audio it streamed, so transcription minutes count against the plan.
  app.post("/v1/stt/usage", auth, async (c) => {
    const body: unknown = await c.req.json().catch(() => null);
    const seconds = typeof body === "object" && body !== null ? Number((body as { seconds?: unknown }).seconds) : NaN;
    if (!Number.isFinite(seconds) || seconds < 0) throw new HttpError(400, "bad_request", "Expected { seconds }.");
    db.addUsage(c.get("user").id, today(), { sttSeconds: Math.round(Math.min(seconds, MAX_STT_REPORT_SECONDS)) });
    return c.body(null, 204);
  });

  // The desktop app's updates: latest.yml, and each version's installer and .blockmap (apps/desktop's
  // publish-update script puts them here). Installed apps download them in byte ranges where they can. latest.yml
  // says which version is current, so it's never cached; an installer's name includes its version, so it never changes.
  app.use("/updates/*", async (c, next) => {
    await next();
    if (c.res.status >= 300) return;
    c.header("Cache-Control", c.req.path.endsWith(".yml") ? "no-cache" : "public, max-age=31536000, immutable");
  });
  app.get(
    "/updates/*",
    serveStatic({ root: deps.config.updatesDir, rewriteRequestPath: (path) => path.slice("/updates".length) }),
  );

  app.notFound((c) => c.json(new HttpError(404, "not_found", "No such endpoint.").toJSON(), 404));

  return app;
}

function statusPage(signup: Config["signup"]): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>InterviewAssistance server</title>
<style>
  body { margin: 0; padding: 40px 16px; background: #111318; color: #e6e8eb; font: 15px/1.5 "Segoe UI", system-ui, sans-serif; }
  main { max-width: 520px; margin: 0 auto; }
  h1 { font-size: 20px; margin: 0 0 8px; }
  .ok { color: #3fb950; font-weight: 600; }
  p { margin: 8px 0; color: #c3c9d1; }
  a { color: #5aa9ff; }
</style>
</head>
<body>
<main>
  <h1>InterviewAssistance server</h1>
  <p class="ok">● Running</p>
  <p>The desktop app signs in here and gets its answers and transcription tokens through it. There's nothing to do in the browser.</p>
  <p>Sign-up is ${signup === "open" ? "open: anyone can create an account in the app" : "closed: accounts are added with <code>npm run admin</code>"}.</p>
  <p>Status for monitoring: <a href="/health">/health</a></p>
</main>
</body>
</html>`;
}
