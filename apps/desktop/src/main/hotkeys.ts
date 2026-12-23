import { globalShortcut } from "electron";
import type { Hotkeys } from "../shared/types";

export type HotkeyAction = keyof Hotkeys;

/** Shortcuts that only make sense during a call. Registered per session to limit clashes, e.g. Ctrl+Enter sending in Teams. */
export const SESSION_HOTKEYS: HotkeyAction[] = [
  "answer",
  "snip",
  "multiSnip",
  "clickThrough",
  "opacityUp",
  "opacityDown",
  "scrollUp",
  "scrollDown",
  "moveLeft",
  "moveRight",
  "moveUp",
  "moveDown",
];
export const ALWAYS_HOTKEYS: HotkeyAction[] = ["togglePanel"];

/** Registers each action's shortcut and returns the actions whose shortcut another app already owns. */
export function registerHotkeys(
  hotkeys: Hotkeys,
  actions: HotkeyAction[],
  onPress: (action: HotkeyAction) => void,
): HotkeyAction[] {
  const failed: HotkeyAction[] = [];
  for (const action of actions) {
    try {
      if (!globalShortcut.register(hotkeys[action], () => onPress(action))) failed.push(action);
    } catch {
      failed.push(action); // not a valid accelerator
    }
  }
  return failed;
}

export function unregisterHotkeys(hotkeys: Hotkeys, actions: HotkeyAction[]): void {
  for (const action of actions) {
    try {
      globalShortcut.unregister(hotkeys[action]);
    } catch {
      // never registered: invalid accelerator
    }
  }
}

/** Whether no other app holds `accelerator`. Ask only while this app's own shortcuts are released. */
export function isAvailable(accelerator: string): boolean {
  try {
    if (!globalShortcut.register(accelerator, () => {})) return false;
    globalShortcut.unregister(accelerator);
    return true;
  } catch {
    return false; // not a valid accelerator
  }
}

let stopHoldKey: (() => void) | null = null;

/**
 * Reports a key going down and up, wherever focus is. globalShortcut only reports presses, so this uses a low-level
 * keyboard hook, and only during a session. Resolves to an error message, or null once it's listening.
 */
export async function watchHoldKey(keyName: string, onChange: (down: boolean) => void): Promise<string | null> {
  unwatchHoldKey();
  try {
    const { uIOhook, UiohookKey } = await import("uiohook-napi");
    const keycode = (UiohookKey as Record<string, number>)[keyName];
    if (keycode === undefined) return `Unknown hold-to-speak key "${keyName}".`;
    let down = false;
    const onDown = (e: { keycode: number }) => {
      if (e.keycode !== keycode || down) return; // ignore auto-repeat
      down = true;
      onChange(true);
    };
    const onUp = (e: { keycode: number }) => {
      if (e.keycode !== keycode || !down) return;
      down = false;
      onChange(false);
    };
    uIOhook.on("keydown", onDown);
    uIOhook.on("keyup", onUp);
    uIOhook.start();
    stopHoldKey = () => {
      uIOhook.off("keydown", onDown);
      uIOhook.off("keyup", onUp);
      uIOhook.stop();
    };
    return null;
  } catch (err) {
    return `Hold-to-speak isn't available: ${err instanceof Error ? err.message : String(err)}`;
  }
}

export function unwatchHoldKey(): void {
  stopHoldKey?.();
  stopHoldKey = null;
}
