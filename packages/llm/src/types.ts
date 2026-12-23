import type { Effort, ProviderId } from "./models";

export interface ImagePart {
  type: "image";
  mediaType: "image/jpeg";
  /** Base64. */
  data: string;
}

/** A conversation turn in a provider-neutral form. Each provider converts turns to its own message format. */
export type Turn =
  | { role: "user"; parts: (string | ImagePart)[] }
  | {
      role: "assistant";
      text: string;
      /** The answer exactly as its provider returned it, for providers that need it sent back unchanged. */
      native?: { provider: ProviderId; content: unknown };
    };

export interface AnswerRequest {
  model: string;
  effort: Effort;
  system: string;
  turns: Turn[];
  signal: AbortSignal;
  onText(text: string): void;
}

export interface AnswerResult {
  /** "refused": the provider's safety system declined to answer. */
  outcome: "done" | "refused";
  native?: unknown;
  /** The model that actually answered. */
  servedBy: string;
  firstTextMs: number | null;
  totalMs: number;
  usage: {
    inputTokens: number | null;
    cacheReadTokens: number | null;
    cacheWriteTokens: number | null;
    outputTokens: number | null;
  };
}

export interface JsonRequest {
  model: string;
  effort: Effort;
  system: string;
  prompt: string;
  /** JSON Schema in strict form: every property required, nullable ones typed ["x", "null"], no extra properties. */
  schema: Record<string, unknown>;
  schemaName: string;
}

export interface LlmProvider {
  /** Why the provider can't be used right now, such as a missing key; null when it's ready. */
  unavailable(): string | null;
  /** Streams an answer. Fails fast (no automatic retries), so the caller can switch to a fallback model instead. */
  answer(request: AnswerRequest): Promise<AnswerResult>;
  /** One non-streamed reply that follows `schema`, parsed. */
  json(request: JsonRequest): Promise<unknown>;
  /** Whether a failure is worth trying again on another model: rate limits, overload, server and network errors. */
  isRetryable(err: unknown): boolean;
  /** A short message for the panel when a call threw one of this provider's errors; null for anything else. */
  describeError(err: unknown): string | null;
}
