/** Milliseconds into a session → "mm:ss" (hours roll into minutes). */
export function clock(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

/** "mm:ss" → milliseconds, or null if it isn't one. */
export function parseClock(text: string): number | null {
  const match = /^(\d+):(\d{2})$/.exec(text.trim());
  return match ? (Number(match[1]) * 60 + Number(match[2])) * 1000 : null;
}
