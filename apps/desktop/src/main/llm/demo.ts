import type { AskKind } from "../../shared/types";

// Canned answers for --demo when the chosen provider has no key, so the panel can be exercised for free.
const LATEST_ANSWER = `I'd use a **token bucket per API key**, kept in Redis and checked at the gateway.

- Refill and take a token in one Lua script, so it's atomic across gateway instances
- Return \`429\` with a \`Retry-After\` header when the bucket is empty
- Keep limits per plan and per route in config, so they change without a deploy

\`\`\`lua
local tokens = tonumber(redis.call("HGET", KEYS[1], "tokens") or ARGV[1])
if tokens < 1 then return 0 end
redis.call("HSET", KEYS[1], "tokens", tokens - 1)
return 1
\`\`\``;

const SCREEN_ANSWER = `**Demo answer** for your screenshot: a real screen model reads what's on it.

Add \`GROQ_API_KEY\` to \`apps/desktop/.env\` and Qwen 3.8 27B will solve what the snip shows.`;

const typedAnswer = (question: string | null) =>
  `**Demo answer** to: _${question ?? ""}_\n\nAdd \`GROQ_API_KEY\` to \`apps/desktop/.env\` for real answers.`;

export async function streamDemoAnswer(
  kind: AskKind,
  question: string | null,
  signal: AbortSignal,
  onText: (text: string) => void,
): Promise<{ firstTextMs: number; totalMs: number }> {
  const t0 = performance.now();
  const pause = async (ms: number) => {
    await new Promise((resolve) => setTimeout(resolve, ms));
    if (signal.aborted) throw new Error("aborted");
  };
  await pause(500);
  const firstTextMs = Math.round(performance.now() - t0);
  const answer =
    kind === "typed" || kind === "helper"
      ? typedAnswer(question)
      : kind === "screen"
        ? SCREEN_ANSWER
        : LATEST_ANSWER;
  for (const piece of answer.match(/\S+\s*/g) ?? []) {
    onText(piece);
    await pause(20);
  }
  return { firstTextMs, totalMs: Math.round(performance.now() - t0) };
}
