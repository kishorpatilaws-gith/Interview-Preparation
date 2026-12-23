// The model catalogue, shared by the desktop app (pickers, routing) and the server (plans, routing).
// No SDK imports here, so the panel can bundle it.

export type ProviderId = "groq" | "openai" | "anthropic";
export type Effort = "low" | "medium" | "high";

// Pickers group models in this order.
export const PROVIDER_LABELS: Record<ProviderId, string> = {
  groq: "Groq (free)",
  openai: "OpenAI",
  anthropic: "Claude",
};

export interface ModelInfo {
  id: string;
  provider: ProviderId;
  label: string;
  /** Takes a low / medium / high reasoning-effort setting. */
  effort: boolean;
  /** How many images one request may carry; 0 for text-only models. */
  maxImages: number;
  /** Can return JSON that follows a schema exactly (used for the recap). */
  structured: boolean;
  /** Tried instead when this model is rate-limited or down before it has said anything. */
  fallback?: string;
}

export const MODELS: ModelInfo[] = [
  { id: "openai/gpt-oss-120b", provider: "groq", label: "GPT-OSS 120B", effort: true, maxImages: 0, structured: true, fallback: "openai/gpt-oss-20b" },
  // Groq withdrew Llama 3.3 70B and Llama 3.1 8B (404 "does not exist", December 2026). After GPT-OSS 20B come the
  // quick fallbacks, Qwen first.
  { id: "openai/gpt-oss-20b", provider: "groq", label: "GPT-OSS 20B", effort: true, maxImages: 0, structured: true },
  // A Groq preview model: free, reads screenshots.
  { id: "qwen/qwen3.8-27b", provider: "groq", label: "Qwen 3.8 27B", effort: true, maxImages: 3, structured: true },
  // OpenAI's current lineup, most capable first: Astra, Sol, Terra (fast), Luna (cheapest).
  { id: "gpt-6-astra", provider: "openai", label: "GPT-6 Astra", effort: true, maxImages: 20, structured: true, fallback: "gpt-6.1-sol" },
  { id: "gpt-6.1-sol", provider: "openai", label: "GPT-6.1 Sol", effort: true, maxImages: 20, structured: true, fallback: "gpt-6.1-terra" },
  { id: "gpt-6.1-terra", provider: "openai", label: "GPT-6.1 Terra", effort: true, maxImages: 20, structured: true, fallback: "gpt-6-luna" },
  { id: "gpt-6-luna", provider: "openai", label: "GPT-6 Luna", effort: true, maxImages: 20, structured: true },
  { id: "claude-opus-5-5", provider: "anthropic", label: "Opus 5.5", effort: true, maxImages: 20, structured: true, fallback: "claude-sonnet-5-5" },
  { id: "claude-sonnet-5-5", provider: "anthropic", label: "Sonnet 5.5", effort: true, maxImages: 20, structured: true, fallback: "claude-haiku-5-5" },
  { id: "claude-haiku-5-5", provider: "anthropic", label: "Haiku 5.5", effort: true, maxImages: 20, structured: true },
];

/**
 * Fast, cheap models to answer with once a model and its own fallbacks have hit a limit or are down: the free ones
 * first, then the cheapest paid ones. The app takes the first that has a key and can read the question's screenshots.
 */
export const QUICK_FALLBACKS = ["openai/gpt-oss-20b", "qwen/qwen3.8-27b", "gpt-6-luna", "claude-haiku-5-5"];

export const findModel = (id: string): ModelInfo | undefined => MODELS.find((model) => model.id === id);
export const modelLabel = (id: string): string => findModel(id)?.label ?? id;

export interface ModelChoice {
  /** An id from MODELS; the provider follows from it. */
  model: string;
  effort: Effort;
}
