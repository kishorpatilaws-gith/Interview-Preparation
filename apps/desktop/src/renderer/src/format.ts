/** "CommandOrControl+Enter" → "Ctrl+Enter" */
export { shortcutLabel as shortcut } from "../../shared/hotkeys";

/** uiohook key names → what's on the key, e.g. "CtrlRight" → "Right Ctrl". */
export const holdKeyLabel = (key: string) => key.replace(/^(Ctrl|Alt|Shift|Meta)Right$/, "Right $1");

/** Milliseconds into a session → "mm:ss" (hours roll into minutes). */
export function clock(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

/** "Fri 4 Dec, 14:30" */
export const when = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** "32 min", from start to end; "" if it hasn't ended. */
export function duration(startedAt: string, endedAt: string | null): string {
  if (!endedAt) return "";
  const minutes = Math.max(1, Math.round((Date.parse(endedAt) - Date.parse(startedAt)) / 60_000));
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

export const errorMessage = (err: unknown) =>
  (err instanceof Error ? err.message : String(err)).replace(/^Error invoking remote method '[^']+': (Error: )?/, "");
