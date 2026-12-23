import Anthropic from "@anthropic-ai/sdk";
import type { AnswerRequest, AnswerResult, JsonRequest, LlmProvider, Turn } from "./types";

// Server-side refusal fallback: a false-positive decline is retried on another model instead of failing the answer.
// Not offered for Haiku.
const FALLBACK_MODELS = new Set(["claude-opus-5-5", "claude-sonnet-5-5"]);

const refusalFallback = (model: string) =>
  FALLBACK_MODELS.has(model) ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {};

export class AnthropicProvider implements LlmProvider {
  private client: Anthropic | null = null;

  unavailable(): string | null {
    return process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN
      ? null
      : "No Claude API key (ANTHROPIC_API_KEY).";
  }

  private api(): Anthropic {
    this.client ??= new Anthropic();
    return this.client;
  }

  async answer({ model, effort, system, turns, signal, onText }: AnswerRequest): Promise<AnswerResult> {
    const t0 = performance.now();
    let firstTextMs: number | null = null;
    const stream = this.api().beta.messages.stream(
      {
        model,
        max_tokens: 16000,
        ...refusalFallback(model),
        output_config: { effort },
        // Caches the whole conversation so far; the next ask only pays full price for what's new.
        cache_control: { type: "ephemeral" },
        system,
        messages: turns.map(toMessage),
      },
      { signal, maxRetries: 0 },
    );
    for await (const event of stream) {
      if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
        firstTextMs ??= Math.round(performance.now() - t0);
        onText(event.delta.text);
      }
    }
    const message = await stream.finalMessage();
    return {
      outcome: message.stop_reason === "refusal" ? "refused" : "done",
      // Thinking blocks must go back unchanged in later turns.
      native: echoableContent(message.content),
      servedBy: message.model,
      firstTextMs,
      totalMs: Math.round(performance.now() - t0),
      usage: {
        inputTokens: message.usage.input_tokens,
        cacheReadTokens: message.usage.cache_read_input_tokens,
        cacheWriteTokens: message.usage.cache_creation_input_tokens,
        outputTokens: message.usage.output_tokens,
      },
    };
  }

  async json({ model, effort, system, prompt, schema }: JsonRequest): Promise<unknown> {
    const message = await this.api().beta.messages.create({
      model,
      max_tokens: 16000,
      ...refusalFallback(model),
      output_config: { effort, format: { type: "json_schema", schema } },
      system,
      messages: [{ role: "user", content: prompt }],
    });
    if (message.stop_reason === "refusal") throw new Error("Claude declined to write this.");
    if (message.stop_reason === "max_tokens") throw new Error("Claude's reply was cut off.");
    return JSON.parse(message.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join(""));
  }

  isRetryable(err: unknown): boolean {
    if (err instanceof Anthropic.RateLimitError || err instanceof Anthropic.APIConnectionError) return true;
    // A 404 means the model was withdrawn: try the next.
    if (err instanceof Anthropic.NotFoundError) return true;
    return err instanceof Anthropic.APIError && (err.status ?? 0) >= 500;
  }

  describeError(err: unknown): string | null {
    if (err instanceof Anthropic.AuthenticationError) {
      return "Claude rejected its API key (ANTHROPIC_API_KEY).";
    }
    if (err instanceof Anthropic.RateLimitError) return "Claude's rate limit was reached. Try again in a moment.";
    if (err instanceof Anthropic.APIConnectionError) return "Couldn't reach Claude. Check your internet connection.";
    if (err instanceof Anthropic.APIError) return `Claude error${err.status ? ` ${err.status}` : ""}: ${err.message}`;
    return null;
  }
}

function toMessage(turn: Turn): Anthropic.Beta.BetaMessageParam {
  if (turn.role === "user") {
    // Every screenshot stays in every later request: Claude's history must not change between requests, and the
    // prompt cache keeps resending them cheap.
    return {
      role: "user",
      content: turn.parts.map((part) =>
        typeof part === "string"
          ? { type: "text", text: part }
          : { type: "image", source: { type: "base64", media_type: part.mediaType, data: part.data } },
      ),
    };
  }
  // Answers from other providers go back as plain text.
  const native = turn.native?.provider === "anthropic" ? (turn.native.content as Anthropic.Beta.BetaContentBlock[]) : null;
  return { role: "assistant", content: native ?? turn.text };
}

/**
 * The answer as it can be sent back in later requests. After a mid-answer fallback, model-internal blocks from
 * before the last fallback marker must not be echoed; text before it, and everything after it, is kept.
 */
function echoableContent(content: Anthropic.Beta.BetaContentBlock[]): Anthropic.Beta.BetaContentBlock[] {
  const boundary = content.findLastIndex((block) => block.type === "fallback");
  return content.filter((block, i) => i > boundary || block.type === "text");
}
