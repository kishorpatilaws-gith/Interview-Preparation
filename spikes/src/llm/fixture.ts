// A synthetic call transcript, sized to roughly where a real one is 20–30 minutes in.

const EXCHANGES: [them: string, you: string][] = [
  ["Thanks for joining. Could you start with a quick overview of your background?", "Sure. I've spent about six years on backend systems, mostly Node and Postgres, and the last two leading a payments team."],
  ["What does the payments system look like today?", "It's a set of services behind a gateway. Card authorisation is synchronous, and settlement and reconciliation run off a Kafka stream."],
  ["How do you handle retries when a downstream provider times out?", "Every call carries an idempotency key, so we retry with exponential backoff and jitter, and the provider dedupes on the key."],
  ["What was the hardest incident you've dealt with?", "A clock-skew bug double-charged about two hundred customers. We froze settlement, refunded within the hour and added monotonic sequence checks."],
  ["How did you find the root cause?", "We diffed event timestamps across two consumers and saw one host drifting by forty seconds after an NTP misconfiguration."],
  ["How do you approach code review on your team?", "Small pull requests, a written description of intent, and a rule that reviewers comment on behaviour first and style last."],
  ["Have you worked with Redis at scale?", "Yes, as a cache and for rate limiting. We ran a cluster with about forty gigabytes of hot data and used Lua for atomic updates."],
  ["What's your view on microservices versus a modular monolith?", "Start with a modular monolith with hard module boundaries, and split a service out only when it needs independent scaling or deploys."],
  ["Tell me about a time you had to push back on a product decision.", "Product wanted same-day payouts for everyone. I showed the fraud exposure numbers and we shipped it for verified merchants first."],
  ["How do you test event-driven code?", "Contract tests on the event schemas, consumer tests against a local broker, and a replay harness that runs a day of production events."],
  ["What observability do you rely on most?", "Traces with request IDs carried through the queue, plus RED metrics per endpoint and alerts on error budget burn rather than raw errors."],
  ["How do you onboard new engineers?", "A written architecture tour, a starter ticket that touches every layer, and a buddy for the first two weeks."],
];

export const QUESTIONS = [
  "How would you design a rate limiter for our public API?",
  "What's the difference between optimistic and pessimistic locking, and when would you use each?",
  "Tell me about a time you made a mistake in production and what you changed afterwards.",
  "How would you find the k most frequent elements in a large array?",
];

/** About `targetTokens` tokens of timestamped Them/You lines (4 characters per token is close enough here). */
export function syntheticTranscript(targetTokens: number): string {
  const lines: string[] = [];
  let chars = 0;
  let seconds = 0;
  for (let i = 0; chars < targetTokens * 4; i++) {
    const [them, you] = EXCHANGES[i % EXCHANGES.length];
    for (const [speaker, text] of [["Them", them], ["You", you]] as const) {
      const line = `[${stamp(seconds)}] ${speaker}: ${text}`;
      lines.push(line);
      chars += line.length + 1;
      seconds += 4 + Math.round(text.length / 15);
    }
  }
  return lines.join("\n");
}

function stamp(seconds: number): string {
  return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}
