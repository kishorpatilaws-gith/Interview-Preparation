import { globalShortcut } from "electron";
import type { HotkeyId, HotkeyResult, PushToTalkEvent, PushToTalkStatus } from "../shared/types";

// GhostU's published shortcuts. "Ctrl +" and "Ctrl −" are the = and - keys.
const PROPOSED: { id: HotkeyId; action: string; accelerator: string }[] = [
  { id: "answer", action: "Answer with full context", accelerator: "CommandOrControl+Enter" },
  { id: "snip", action: "Snip screen and answer", accelerator: "CommandOrControl+9" },
  { id: "multiSnip", action: "Add to multi-snip stack", accelerator: "CommandOrControl+8" },
  { id: "clickThrough", action: "Toggle click-through", accelerator: "CommandOrControl+3" },
  { id: "opacityUp", action: "Panel more solid", accelerator: "CommandOrControl+=" },
  { id: "opacityDown", action: "Panel more see-through", accelerator: "CommandOrControl+-" },
];

/** Registers each shortcut globally; `registered: false` means another app already owns it. */
export function registerHotkeys(onPress: (hotkey: HotkeyResult) => void): HotkeyResult[] {
  return PROPOSED.map((hotkey) => {
    const result: HotkeyResult = { ...hotkey, registered: false };
    try {
      result.registered = globalShortcut.register(hotkey.accelerator, () => onPress(result));
    } catch (err) {
      result.error = String(err);
    }
    return result;
  });
}

export function unregisterHotkeys(): void {
  globalShortcut.unregisterAll();
}

let stopHook: (() => void) | null = null;

/** Hold-to-speak needs key-up events, which globalShortcut doesn't provide, so this uses a low-level keyboard hook. */
export async function startPushToTalk(
  keyName: string,
  onEvent: (event: PushToTalkEvent) => void,
): Promise<PushToTalkStatus> {
  try {
    const { uIOhook, UiohookKey } = await import("uiohook-napi");
    const keycode = (UiohookKey as Record<string, number>)[keyName];
    if (keycode === undefined) {
      return { ok: false, key: keyName, error: `Unknown key "${keyName}" (see UiohookKey in uiohook-napi)` };
    }
    let downAt: number | null = null;
    uIOhook.on("keydown", (e) => {
      if (e.keycode !== keycode || downAt !== null) return; // ignore auto-repeat
      downAt = Date.now();
      onEvent({ state: "down" });
    });
    uIOhook.on("keyup", (e) => {
      if (e.keycode !== keycode || downAt === null) return;
      onEvent({ state: "up", heldMs: Date.now() - downAt });
      downAt = null;
    });
    uIOhook.start();
    stopHook = () => uIOhook.stop();
    return { ok: true, key: keyName };
  } catch (err) {
    return { ok: false, key: keyName, error: String(err) };
  }
}

export function stopPushToTalk(): void {
  stopHook?.();
  stopHook = null;
}
