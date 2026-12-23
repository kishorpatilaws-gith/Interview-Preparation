import type { Theme } from "../../shared/types";

export const THEMES: [Theme, string][] = [
  ["dark", "Dark"],
  ["light", "Light"],
  ["contrast", "High contrast"],
];

// The same range the main process accepts (settings.ts).
export const FONT_SCALE = { min: 0.8, max: 1.6, step: 0.1 };
export const TRANSCRIPT_SIZE = { min: 0.1, max: 0.75, initial: 0.3 };

/** Text size one step larger (1) or smaller (-1), within range. */
export function stepFontScale(scale: number, direction: 1 | -1): number {
  const next = Math.round((scale + direction * FONT_SCALE.step) * 10) / 10;
  return Math.min(FONT_SCALE.max, Math.max(FONT_SCALE.min, next));
}

/** Styles are sized in rem, so the root font size scales all the text; the theme picks styles.css's colours. */
export function applyAppearance(theme: Theme, fontScale: number): void {
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.style.fontSize = `${13 * fontScale}px`;
}
