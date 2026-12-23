import { MODELS, PROVIDER_LABELS, type ModelInfo, type ProviderId } from "../../../shared/types";

interface Props {
  /** Ids of the models that have a key; null until known, which offers every model. */
  ready: string[] | null;
  /** The current choice. It stays listed, marked, even without a key, so the picker never shows something else. */
  selected: string;
  include?: (model: ModelInfo) => boolean;
}

/** <option>s for every ready model that passes `include`, grouped by provider. */
export function ModelOptions({ ready, selected, include = () => true }: Props) {
  const isReady = (id: string) => !ready || ready.includes(id);
  return (
    <>
      {(Object.keys(PROVIDER_LABELS) as ProviderId[]).map((provider) => {
        const models = MODELS.filter(
          (model) => model.provider === provider && include(model) && (isReady(model.id) || model.id === selected),
        );
        if (!models.length) return null;
        return (
          <optgroup key={provider} label={PROVIDER_LABELS[provider]}>
            {models.map((model) => (
              <option key={model.id} value={model.id}>
                {model.label}
                {isReady(model.id) ? "" : " (unavailable)"}
              </option>
            ))}
          </optgroup>
        );
      })}
    </>
  );
}
