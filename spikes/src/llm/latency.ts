// Measures how fast each model starts answering a live-call question, cold and with the transcript cached.
//   npm run llm                          all configs, 1 cold + 3 warm runs each
//   npm run llm -- --only haiku --runs 5
//   npm run llm -- --context-tokens 20000

import { randomUUID } from "node:crypto";
import { parseArgs } from "node:util";
import Anthropic from "@anthropic-ai/sdk";
import { loadEnv, saveResults } from "../common/env";
import { QUESTIONS, syntheticTranscript } from "./fixture";

interface Config {
  label: string;
  model: string;
  effort: "low" | "medium" | "high";
  thinking?: { type: "between_tools" } | { type: "disabled" };
  /** Server-side refusal fallback. Not offered for Haiku. */
  fallback: boolean;
}

const CONFIGS: Config[] = [
  { label: "opus-5.5 low", model: "claude-opus-5-5", effort: "low", fallback: true },
  { label: "opus-5.5 medium", model: "claude-opus-5-5", effort: "medium", fallback: true },
  { label: "sonnet-5.5 low", model: "claude-sonnet-5-5", effort: "low", fallback: true },
  { label: "sonnet-5.5 no-thinking", model: "claude-sonnet-5-5", effort: "low", thinking: { type: "between_tools" }, fallback: true },
  { label: "haiku-5.5 low", model: "claude-haiku-5-5", effort: "low", fallback: false },
  { label: "haiku-5.5 no-thinking", model: "claude-haiku-5-5", effort: "low", thinking: { type: "disabled" }, fallback: false },
];

// USD per million tokens, Claude API list prices. Cache writes bill at 1.25x input (5-minute TTL).
const PRICES: Record<string, { input: number; output: number; cacheRead: number }> = {
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.2 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01 }, // cache-read rate assumed at 0.1x input
};

// A typical 45-minute call, for the per-call cost estimate.
const ASKS_PER_CALL = 20;

interface Row {
  config: string;
  cache: "cold" | "warm";
  firstEventMs?: number;
  firstTextMs?: number;
  totalMs?: number;
  inputTokens?: number;
  cacheWriteTokens?: number;
  cacheReadTokens?: number;
  outputTokens?: number;
  costUsd?: number;
  stopReason?: string | null;
  servedBy?: string;
  fellBack?: boolean;
  error?: string;
}

function systemPrompt(runId: string): string {
  return [
    // Unique per config so each config's first request is a genuine cache miss.
    `Benchmark run ${runId}.`,
    'You are a private assistant shown only to the user during a live call. The transcript labels the user "You" and the other side "Them".',
    "When asked, answer the latest question from Them so the user can say it out loud: open with a one- or two-sentence answer, then at most four short bullets. Include code only if the question is about code.",
    "Latency-sensitive; begin your visible answer immediately.",
  ].join("\n");
}

async function measure(
  client: Anthropic,
  config: Config,
  system: string,
  transcript: string,
  question: string,
  cache: Row["cache"],
): Promise<Row> {
  const row: Row = { config: config.label, cache };
  const t0 = performance.now();
  const elapsed = () => Math.round(performance.now() - t0);
  try {
    const stream = client.beta.messages.stream({
      model: config.model,
      max_tokens: 16000,
      ...(config.fallback ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
      ...(config.thinking ? { thinking: config.thinking } : {}),
      output_config: { effort: config.effort },
      system,
      messages: [
        {
          role: "user",
          content: [
            // The transcript so far is the cached prefix; only the newest line changes between asks.
            { type: "text", text: `<transcript>\n${transcript}`, cache_control: { type: "ephemeral" } },
            { type: "text", text: `[live] Them: ${question}\n</transcript>\n\nAnswer the latest question.` },
          ],
        },
      ],
    });
    for await (const event of stream) {
      row.firstEventMs ??= elapsed();
      if (row.firstTextMs === undefined && event.type === "content_block_delta" && event.delta.type === "text_delta") {
        row.firstTextMs = elapsed();
      }
    }
    const message = await stream.finalMessage();
    row.totalMs = elapsed();
    row.stopReason = message.stop_reason;
    row.servedBy = message.model;
    row.fellBack = (message.usage.iterations ?? []).some((entry) => entry.type === "fallback_message");
    row.inputTokens = message.usage.input_tokens;
    row.cacheWriteTokens = message.usage.cache_creation_input_tokens ?? 0;
    row.cacheReadTokens = message.usage.cache_read_input_tokens ?? 0;
    row.outputTokens = message.usage.output_tokens;
    row.costUsd = cost(config.model, row);
  } catch (err) {
    if (!(err instanceof Anthropic.APIError)) throw err;
    row.error = `${err.status ?? ""} ${err.message}`.trim();
  }
  return row;
}

function cost(model: string, row: Row): number {
  const p = PRICES[model];
  return (
    ((row.inputTokens ?? 0) * p.input +
      (row.cacheWriteTokens ?? 0) * p.input * 1.25 +
      (row.cacheReadTokens ?? 0) * p.cacheRead +
      (row.outputTokens ?? 0) * p.output) /
    1e6
  );
}

function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

function printRow(row: Row): void {
  if (row.error) {
    console.log(`${row.config.padEnd(24)} ${row.cache}  ERROR ${row.error}`);
    return;
  }
  const notes = [
    row.stopReason !== "end_turn" ? `stop=${row.stopReason}` : "",
    row.fellBack ? `fell back to ${row.servedBy}` : "",
  ].filter(Boolean);
  console.log(
    `${row.config.padEnd(24)} ${row.cache}  first text ${String(row.firstTextMs ?? "—").padStart(5)} ms` +
      `  total ${String(row.totalMs).padStart(5)} ms  cache r/w ${row.cacheReadTokens}/${row.cacheWriteTokens}` +
      `  out ${row.outputTokens}  $${row.costUsd?.toFixed(4)}  ${notes.join(" ")}`,
  );
}

function summarize(configs: Config[], rows: Row[]) {
  return configs.map((config) => {
    const mine = rows.filter((r) => r.config === config.label && !r.error);
    const cold = mine.find((r) => r.cache === "cold");
    const warm = mine.filter((r) => r.cache === "warm");
    const warmCost = warm.length ? warm.reduce((sum, r) => sum + (r.costUsd ?? 0), 0) / warm.length : null;
    return {
      config: config.label,
      "cold first text (ms)": cold?.firstTextMs ?? null,
      "warm first text p50 (ms)": median(warm.flatMap((r) => r.firstTextMs ?? [])),
      "warm total p50 (ms)": median(warm.flatMap((r) => r.totalMs ?? [])),
      "warm $/ask": warmCost === null ? null : Number(warmCost.toFixed(4)),
      [`~$/call (${ASKS_PER_CALL} asks)`]: warmCost === null ? null : Number((warmCost * ASKS_PER_CALL).toFixed(2)),
      errors: rows.filter((r) => r.config === config.label && r.error).length,
    };
  });
}

async function main(): Promise<void> {
  loadEnv();
  if (!process.env.ANTHROPIC_API_KEY && !process.env.ANTHROPIC_AUTH_TOKEN) {
    console.error("No Claude credentials: set ANTHROPIC_API_KEY in spikes/.env (see .env.example).");
    process.exit(1);
  }
  const { values } = parseArgs({
    options: {
      runs: { type: "string", default: "3" },
      only: { type: "string", default: "" },
      "context-tokens": { type: "string", default: "10000" },
    },
  });
  const warmRuns = Number(values.runs);
  const contextTokens = Number(values["context-tokens"]);
  const filters = values.only.split(",").filter(Boolean);
  const configs = CONFIGS.filter((c) => !filters.length || filters.some((f) => c.label.includes(f)));

  const client = new Anthropic();
  const transcript = syntheticTranscript(contextTokens);
  console.log(`~${contextTokens} tokens of transcript, ${configs.length} configs, 1 cold + ${warmRuns} warm runs each\n`);

  const rows: Row[] = [];
  for (const config of configs) {
    const system = systemPrompt(randomUUID().slice(0, 8));
    for (let run = 0; run <= warmRuns; run++) {
      const row = await measure(client, config, system, transcript, QUESTIONS[run % QUESTIONS.length], run === 0 ? "cold" : "warm");
      rows.push(row);
      printRow(row);
    }
  }

  const summary = summarize(configs, rows);
  console.log();
  console.table(summary);
  const file = saveResults("llm-latency", { ranAt: new Date().toISOString(), contextTokens, warmRuns, summary, rows });
  console.log(`Saved ${file}`);
}

void main();
