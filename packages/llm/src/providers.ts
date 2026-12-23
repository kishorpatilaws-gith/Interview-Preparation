import type { ProviderId } from "./models";
import type { LlmProvider } from "./types";
import { AnthropicProvider } from "./anthropic";
import { GROQ, OPENAI, OpenAICompatibleProvider } from "./openai-compatible";

export const PROVIDERS: Record<ProviderId, LlmProvider> = {
  groq: new OpenAICompatibleProvider(GROQ),
  openai: new OpenAICompatibleProvider(OPENAI),
  anthropic: new AnthropicProvider(),
};
