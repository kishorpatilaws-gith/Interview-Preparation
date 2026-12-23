import OpenAI from "openai";
import { findModel } from "./models";
import type { AnswerRequest, AnswerResult, JsonRequest, LlmProvider, Turn } from "./types";

/** An endpoint that speaks OpenAI's Chat Completions API: Groq, and OpenAI itself. */
export interface CompatibleEndpoint {
  name: string;
  /** Omit for OpenAI itself. */
  baseURL?: string;
  keyEnv: string;
  /** Where to get a key, shown when it's missing. */
  keyHelp: string;
  /** Extra request fields sent with reasoning models. */
  reasoningFields?: Record<string, unknown>;
  /** Extra request fields sent with streamed answers. */
  streamFields?: Record<string, unknown>;
}

export const GROQ: CompatibleEndpoint = {
  name: "Groq",
  baseURL: "https://api.groq.com/openai/v1",
  keyEnv: "GROQ_API_KEY",
  keyHelp: "free at console.groq.com",
  // The panel shows only the answer, so don't stream GPT-OSS's reasoning.
  reasoningFields: { include_reasoning: false },
};

export const OPENAI: CompatibleEndpoint = {
  name: "OpenAI",
  keyEnv: "OPENAI_API_KEY",
  keyHelp: "paid, from platform.openai.com",
  // OpenAI leaves token usage out of a stream unless asked; it then comes in a last chunk with no choices.
  streamFields: { stream_options: { include_usage: true } },
};

const MAX_ANSWER_TOKENS = 8192;
const MAX_JSON_TOKENS = 16384;

type ChunkUsage = OpenAI.CompletionUsage | null | undefined;

export class OpenAICompatibleProvider implements LlmProvider {
  private client: OpenAI | null = null;

  constructor(private readonly endpoint: CompatibleEndpoint) {}

  unavailable(): string | null {
    const { name, keyEnv, keyHelp } = this.endpoint;
    return process.env[keyEnv]
      ? null
      : `No ${name} API key (${keyEnv}; ${keyHelp}).`;
  }

  private api(): OpenAI {
    this.client ??= new OpenAI({ apiKey: process.env[this.endpoint.keyEnv], baseURL: this.endpoint.baseURL });
    return this.client;
  }

  /** Extra fields for reasoning models: the effort, plus anything this endpoint needs. */
  private reasoning(model: string, effort: AnswerRequest["effort"]) {
    return findModel(model)?.effort ? { reasoning_effort: effort, ...this.endpoint.reasoningFields } : {};
  }

  async answer({ model, effort, system, turns, signal, onText }: AnswerRequest): Promise<AnswerResult> {
    const t0 = performance.now();
    let firstTextMs: number | null = null;
    let finishReason: string | null = null;
    let usage: ChunkUsage = null;
    let servedBy = model;
    const info = findModel(model);
    // Screenshots go only with the newest question, within the model's per-request limit (3 for Groq's Qwen);
    // earlier ones have already been answered.
    const newest = turns.findLastIndex((turn) => turn.role === "user");

    const stream = await this.api().chat.completions.create(
      {
        model,
        stream: true,
        max_completion_tokens: MAX_ANSWER_TOKENS,
        messages: [
          { role: "system", content: system },
          ...turns.map((turn, i) => toMessage(turn, i === newest ? (info?.maxImages ?? 0) : 0)),
        ],
        ...this.reasoning(model, effort),
        ...this.endpoint.streamFields,
      },
      { signal, maxRetries: 0 },
    );
    for await (const chunk of stream) {
      servedBy = chunk.model || servedBy;
      const choice = chunk.choices[0];
      const text = choice?.delta?.content;
      if (text) {
        firstTextMs ??= Math.round(performance.now() - t0);
        onText(text);
      }
      if (choice?.finish_reason) finishReason = choice.finish_reason;
      // Groq reports streamed usage in x_groq on the last chunk; OpenAI in `usage`.
      usage = chunk.usage ?? (chunk as { x_groq?: { usage?: ChunkUsage } }).x_groq?.usage ?? usage;
    }

    return {
      outcome: finishReason === "content_filter" ? "refused" : "done",
      servedBy,
      firstTextMs,
      totalMs: Math.round(performance.now() - t0),
      usage: {
        inputTokens: usage?.prompt_tokens ?? null,
        cacheReadTokens: usage?.prompt_tokens_details?.cached_tokens ?? null,
        cacheWriteTokens: null,
        outputTokens: usage?.completion_tokens ?? null,
      },
    };
  }

  async json(request: JsonRequest): Promise<unknown> {
    try {
      return await this.jsonOnce(request);
    } catch (err) {
      // Groq checks the JSON after generating it, so a reply can fail the schema; a second try usually passes.
      if (!(err instanceof OpenAI.BadRequestError && /expected schema|json_validate_failed/.test(String(err.message)))) {
        throw err;
      }
      return this.jsonOnce(request);
    }
  }

  private async jsonOnce({ model, effort, system, prompt, schema, schemaName }: JsonRequest): Promise<unknown> {
    const completion = await this.api().chat.completions.create({
      model,
      max_completion_tokens: MAX_JSON_TOKENS,
      messages: [
        { role: "system", content: system },
        { role: "user", content: prompt },
      ],
      response_format: { type: "json_schema", json_schema: { name: schemaName, strict: true, schema } },
      ...this.reasoning(model, effort),
    });
    const choice = completion.choices[0];
    if (choice?.finish_reason === "length") throw new Error(`${this.endpoint.name}'s reply was cut off.`);
    return JSON.parse(choice?.message?.content ?? "");
  }

  isRetryable(err: unknown): boolean {
    if (err instanceof OpenAI.RateLimitError || err instanceof OpenAI.APIConnectionError) return true;
    // The endpoint is fixed, so a 404 means the provider no longer has the model (it was withdrawn): try the next.
    if (err instanceof OpenAI.NotFoundError) return true;
    // Groq answers 413 with this code when one request is over the model's tokens-per-minute limit.
    return err instanceof OpenAI.APIError && ((err.status ?? 0) >= 500 || err.code === "rate_limit_exceeded");
  }

  describeError(err: unknown): string | null {
    const { name, keyEnv } = this.endpoint;
    if (err instanceof OpenAI.AuthenticationError) return `${name} rejected its API key (${keyEnv}).`;
    if (err instanceof OpenAI.RateLimitError) return `${name}'s rate limit was reached. Try again in a moment, or pick another model.`;
    if (err instanceof OpenAI.APIConnectionError) return `Couldn't reach ${name}. Check your internet connection.`;
    if (err instanceof OpenAI.APIError) return `${name} error${err.status ? ` ${err.status}` : ""}: ${err.message}`;
    return null;
  }
}

function toMessage(turn: Turn, imageLimit: number): OpenAI.Chat.ChatCompletionMessageParam {
  if (turn.role === "assistant") return { role: "assistant", content: turn.text };
  const images = turn.parts.filter((part) => typeof part !== "string");
  const sent = new Set(imageLimit > 0 ? images.slice(-imageLimit) : []);
  const left = images.length - sent.size;
  const note = left ? [`[${left === 1 ? "A screenshot" : `${left} screenshots`} the user shared, not shown here]`] : [];
  if (!sent.size) {
    return { role: "user", content: [...turn.parts.filter((part) => typeof part === "string"), ...note].join("\n\n") };
  }
  const content: OpenAI.Chat.ChatCompletionContentPart[] = [];
  for (const part of [...turn.parts, ...note]) {
    if (typeof part === "string") content.push({ type: "text", text: part });
    else if (sent.has(part)) content.push({ type: "image_url", image_url: { url: `data:${part.mediaType};base64,${part.data}` } });
  }
  return { role: "user", content };
}
