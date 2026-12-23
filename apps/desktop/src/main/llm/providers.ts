import { MODELS, PROVIDERS as DIRECT, type LlmProvider, type ModelInfo, type ProviderId } from "@interview-assistance/llm";
import { account } from "../account";
import { DEMO } from "../env";
import { RemoteProvider } from "./remote";

const remote = new RemoteProvider();

/** Developer mode: the provider called directly with a key from apps/desktop/.env, pointing to sign-in if there's none. */
function developerMode(provider: LlmProvider): LlmProvider {
  return {
    unavailable: () => {
      const reason = provider.unavailable();
      return reason && `${reason} Sign in under Settings → General, or add the key to apps/desktop/.env.`;
    },
    // Looked up on each call, so the development harness can stand in for a method.
    answer: (request) => provider.answer(request),
    json: (request) => provider.json(request),
    isRetryable: (err) => provider.isRetryable(err),
    describeError: (err) => provider.describeError(err),
  };
}

const DEVELOPER: Record<ProviderId, LlmProvider> = {
  groq: developerMode(DIRECT.groq),
  openai: developerMode(DIRECT.openai),
  anthropic: developerMode(DIRECT.anthropic),
};

/**
 * Signed in, every model goes through the server, which holds the keys and applies the plan. Signed out is developer
 * mode, with keys from apps/desktop/.env.
 */
export function providerFor(id: ProviderId): LlmProvider {
  return account.signedIn ? remote : DEVELOPER[id];
}

/**
 * Whether `model` can take a question: signed in, the plan includes it and the server has its key; signed out, its key
 * is in apps/desktop/.env. If the server can't say, it's assumed usable and the server's answer decides.
 */
export async function modelReady(model: ModelInfo): Promise<boolean> {
  if (!account.signedIn) return !DEVELOPER[model.provider].unavailable();
  return (await account.usableModels())?.includes(model.id) ?? true;
}

/**
 * Ids of the models the pickers offer: the ready ones (see modelReady), or every model if the server can't say.
 * Signed-out demo mode offers every model too, as canned answers stand in for missing keys.
 */
export async function readyModelIds(): Promise<string[]> {
  const all = MODELS.map((model) => model.id);
  if (account.signedIn) {
    const usable = await account.usableModels();
    return usable ? all.filter((id) => usable.includes(id)) : all;
  }
  if (DEMO) return all;
  return MODELS.filter((model) => !DEVELOPER[model.provider].unavailable()).map((model) => model.id);
}
