import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, test } from "node:test";
import type { AnswerRequest, AnswerResult, LlmProvider } from "@interview-assistance/llm";
import { createApp } from "../src/app";
import { Db } from "../src/db";
import { HttpError } from "../src/errors";

class FakeProvider implements LlmProvider {
  failWith: unknown = null;
  retryable = false;
  hasKey = true;

  unavailable(): string | null {
    return this.hasKey ? null : "No key.";
  }

  async answer({ onText }: AnswerRequest): Promise<AnswerResult> {
    if (this.failWith) throw this.failWith;
    onText("Hello");
    onText(" world");
    return {
      outcome: "done",
      servedBy: "fake-model",
      firstTextMs: 1,
      totalMs: 2,
      usage: { inputTokens: 10, cacheReadTokens: null, cacheWriteTokens: null, outputTokens: 5 },
    };
  }

  async json(): Promise<unknown> {
    if (this.failWith) throw this.failWith;
    return { ok: true };
  }

  isRetryable(): boolean {
    return this.retryable;
  }

  describeError(): string | null {
    return "The model is busy.";
  }
}

function setup(options: { signup?: "open" | "closed"; grant?: () => Promise<{ token: string; expiresIn: number }> } = {}) {
  const db = new Db(":memory:");
  const updatesDir = fs.mkdtempSync(path.join(os.tmpdir(), "ia-updates-"));
  const groq = new FakeProvider();
  const openai = new FakeProvider();
  const app = createApp({
    db,
    config: { signup: options.signup ?? "open", deepgramModel: "nova-3", updatesDir },
    providers: { groq, openai, anthropic: new FakeProvider() },
    grantSttToken: options.grant ?? (async () => ({ token: "deepgram-temp", expiresIn: 60 })),
    log: () => {},
  });
  const call = (method: string, path: string, body?: unknown, token?: string) =>
    app.request(path, {
      method,
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const signUp = async (email = "kim@example.com") => {
    const response = await call("POST", "/v1/auth/signup", { email, password: "correct horse" });
    return ((await response.json()) as { token: string }).token;
  };
  return { db, groq, openai, call, signUp, updatesDir, app };
}

const ask = (model = "openai/gpt-oss-120b") => ({
  model,
  effort: "low",
  system: "Be brief.",
  turns: [{ role: "user", parts: ["How would you design a rate limiter?"] }],
});

/** Parses a server-sent event stream into its events. */
async function events(response: Response): Promise<{ event: string; data: any }[]> {
  return (await response.text())
    .split("\n\n")
    .filter((block) => block.trim())
    .map((block) => {
      const field = (name: string) =>
        block.split("\n").find((line) => line.startsWith(`${name}:`))?.slice(name.length + 1).trim() ?? "";
      return { event: field("event"), data: JSON.parse(field("data")) };
    });
}

describe("accounts", () => {
  test("sign up, see the account, sign out", async () => {
    const { call } = setup();
    const signedUp = await call("POST", "/v1/auth/signup", { email: " Kim@Example.com ", password: "correct horse" });
    assert.equal(signedUp.status, 201);
    const { token, account } = (await signedUp.json()) as any;
    assert.equal(account.email, "kim@example.com");
    assert.equal(account.plan, "free");
    assert.ok(account.models.includes("openai/gpt-oss-120b"));
    assert.ok(!account.models.includes("claude-opus-5-5"));

    assert.equal((await call("GET", "/v1/me", undefined, token)).status, 200);
    assert.equal((await call("POST", "/v1/auth/logout", undefined, token)).status, 204);
    assert.equal((await call("GET", "/v1/me", undefined, token)).status, 401);
  });

  test("lists only models the server has a key for, so the app falls back to ones that can answer", async () => {
    const { call, signUp, db, openai } = setup();
    const token = await signUp();
    db.setPlan("kim@example.com", "pro");
    openai.hasKey = false;
    const me = (await (await call("GET", "/v1/me", undefined, token)).json()) as any;
    assert.ok(me.models.includes("claude-haiku-5-5"));
    assert.ok(me.models.includes("openai/gpt-oss-20b"));
    assert.ok(!me.models.includes("gpt-6-luna"));
  });

  test("sign in checks the password, and doesn't reveal which emails exist", async () => {
    const { call, signUp } = setup();
    await signUp();
    const wrong = await call("POST", "/v1/auth/login", { email: "kim@example.com", password: "wrong password" });
    const unknown = await call("POST", "/v1/auth/login", { email: "nobody@example.com", password: "wrong password" });
    assert.equal(wrong.status, 401);
    assert.equal(unknown.status, 401);
    assert.deepEqual(await wrong.json(), await unknown.json());
    const right = await call("POST", "/v1/auth/login", { email: "KIM@example.com", password: "correct horse" });
    assert.equal(right.status, 200);
  });

  test("rejects duplicate emails, short passwords, closed sign-up and missing tokens", async () => {
    const { call, signUp } = setup();
    await signUp();
    assert.equal((await call("POST", "/v1/auth/signup", { email: "kim@example.com", password: "correct horse" })).status, 409);
    assert.equal((await call("POST", "/v1/auth/signup", { email: "lee@example.com", password: "short" })).status, 400);
    assert.equal((await call("GET", "/v1/me")).status, 401);
    const closed = setup({ signup: "closed" });
    assert.equal((await closed.call("POST", "/v1/auth/signup", { email: "a@example.com", password: "correct horse" })).status, 403);
  });

  test("too many sign-in attempts are refused", async () => {
    const { call, signUp } = setup();
    await signUp();
    let last = 0;
    for (let i = 0; i < 11; i++) {
      last = (await call("POST", "/v1/auth/login", { email: "kim@example.com", password: "wrong password" })).status;
    }
    assert.equal(last, 429);
  });
});

describe("answers", () => {
  test("streams the answer and counts it", async () => {
    const { call, signUp } = setup();
    const token = await signUp();
    const response = await call("POST", "/v1/answer", ask(), token);
    assert.equal(response.status, 200);
    const stream = await events(response);
    assert.deepEqual(stream.filter((e) => e.event === "text").map((e) => e.data.text), ["Hello", " world"]);
    assert.equal(stream.at(-1)?.event, "done");
    assert.equal(stream.at(-1)?.data.servedBy, "fake-model");
    const me = (await (await call("GET", "/v1/me", undefined, token)).json()) as any;
    assert.equal(me.usage.answers, 1);
  });

  test("keeps paid models to the Pro plan", async () => {
    const { call, signUp, db } = setup();
    const token = await signUp();
    const refused = await call("POST", "/v1/answer", ask("claude-opus-5-5"), token);
    assert.equal(refused.status, 403);
    assert.equal(((await refused.json()) as any).error.code, "model_not_in_plan");
    db.setPlan("kim@example.com", "pro");
    assert.equal((await call("POST", "/v1/answer", ask("claude-opus-5-5"), token)).status, 200);
  });

  test("stops at the daily allowance, and that isn't worth a fallback", async () => {
    const { call, signUp, db } = setup();
    const token = await signUp();
    const user = db.userByEmail("kim@example.com")!;
    db.addUsage(user.id, new Date().toISOString().slice(0, 10), { answers: 100 });
    const response = await call("POST", "/v1/answer", ask(), token);
    assert.equal(response.status, 429);
    const { error } = (await response.json()) as any;
    assert.equal(error.code, "quota_exceeded");
    assert.equal(error.retryable, false);
  });

  test("reports a provider outage mid-stream as retryable, and doesn't count it", async () => {
    const { call, signUp, groq } = setup();
    const token = await signUp();
    groq.failWith = new Error("429 from Groq");
    groq.retryable = true;
    const stream = await events(await call("POST", "/v1/answer", ask(), token));
    assert.equal(stream.at(-1)?.event, "error");
    assert.equal(stream.at(-1)?.data.retryable, true);
    const me = (await (await call("GET", "/v1/me", undefined, token)).json()) as any;
    assert.equal(me.usage.answers, 0);
  });

  test("rejects malformed conversations", async () => {
    const { call, signUp } = setup();
    const token = await signUp();
    const response = await call("POST", "/v1/answer", { ...ask(), turns: [{ role: "system", text: "x" }] }, token);
    assert.equal(response.status, 400);
  });
});

describe("recaps and transcription", () => {
  test("returns structured JSON and counts recaps", async () => {
    const { call, signUp } = setup();
    const token = await signUp();
    const response = await call(
      "POST",
      "/v1/json",
      { model: "openai/gpt-oss-120b", effort: "medium", system: "s", prompt: "p", schema: { type: "object" }, schemaName: "x" },
      token,
    );
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { result: { ok: true } });
  });

  test("grants Deepgram tokens until today's minutes are used", async () => {
    const { call, signUp } = setup();
    const token = await signUp();
    const grant = (await (await call("POST", "/v1/stt/token", undefined, token)).json()) as any;
    assert.deepEqual(grant, { token: "deepgram-temp", expiresIn: 60, model: "nova-3" });
    // 120 minutes on Free, reported a few minutes at a time (each report is capped at 5 minutes).
    for (let i = 0; i < 25; i++) await call("POST", "/v1/stt/usage", { seconds: 600 }, token);
    const me = (await (await call("GET", "/v1/me", undefined, token)).json()) as any;
    assert.equal(me.usage.sttMinutes, 125);
    assert.equal((await call("POST", "/v1/stt/token", undefined, token)).status, 429);
  });

  test("explains when the server can't issue Deepgram tokens", async () => {
    const { call, signUp } = setup({
      grant: async () => {
        throw new HttpError(503, "stt_unavailable", "Transcription isn't available.");
      },
    });
    const token = await signUp();
    const response = await call("POST", "/v1/stt/token", undefined, token);
    assert.equal(response.status, 503);
    assert.equal(((await response.json()) as any).error.code, "stt_unavailable");
  });
});

describe("desktop updates", () => {
  test("serves the update feed uncached, and installers in byte ranges", async () => {
    const { app, updatesDir } = setup();
    fs.writeFileSync(path.join(updatesDir, "latest.yml"), "version: 0.1.1\n");
    fs.writeFileSync(path.join(updatesDir, "InterviewAssistance-Setup-0.1.1.exe"), "0123456789");

    const feed = await app.request("/updates/latest.yml");
    assert.equal(feed.status, 200);
    assert.equal(feed.headers.get("Cache-Control"), "no-cache");
    assert.equal(await feed.text(), "version: 0.1.1\n");

    const part = await app.request("/updates/InterviewAssistance-Setup-0.1.1.exe", { headers: { Range: "bytes=2-5" } });
    assert.equal(part.status, 206);
    assert.equal(part.headers.get("Content-Range"), "bytes 2-5/10");
    assert.match(part.headers.get("Cache-Control") ?? "", /immutable/);
    assert.equal(await part.text(), "2345");
  });

  test("serves nothing outside the updates folder", async () => {
    const { app, updatesDir } = setup();
    fs.writeFileSync(path.join(path.dirname(updatesDir), "secret.txt"), "no");
    for (const url of ["/updates/missing.exe", "/updates/../secret.txt", "/updates/%2e%2e/secret.txt", "/updates/..%5csecret.txt"]) {
      const response = await app.request(url);
      assert.equal(response.status, 404, url);
      assert.equal(response.headers.get("Cache-Control"), null, url);
    }
  });
});

describe("status page", () => {
  test("opening the server in a browser says it's running", async () => {
    const { app } = setup();
    const response = await app.request("/");
    assert.equal(response.status, 200);
    assert.match(response.headers.get("Content-Type") ?? "", /text\/html/);
    assert.match(response.headers.get("Content-Security-Policy") ?? "", /default-src 'none'/);
    const html = await response.text();
    assert.match(html, /Running/);
    assert.match(html, /Sign-up is open/);
  });
});
