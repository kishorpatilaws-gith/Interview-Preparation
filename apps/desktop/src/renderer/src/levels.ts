import { useSyncExternalStore } from "react";
import type { Speaker } from "../../shared/types";

// Audio levels change ten times a second per source, so they live outside the reducer and only re-render the meters.
const levels: Record<Speaker, number> = { you: 0, them: 0 };
const listeners = new Set<() => void>();

export function setLevel(speaker: Speaker, rms: number): void {
  levels[speaker] = rms;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useLevel(speaker: Speaker): number {
  return useSyncExternalStore(subscribe, () => levels[speaker]);
}
