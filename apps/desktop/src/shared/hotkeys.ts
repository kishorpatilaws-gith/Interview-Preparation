// The keyboard shortcuts: their defaults, and what may be assigned. Shared by the editor in Settings and the main
// process, which registers them.

import type { Hotkeys } from "./types";

/** What the editor changes: one of the global shortcuts, or the hold-to-speak key. */
export type ShortcutTarget = keyof Hotkeys | "holdToSpeak";

export const DEFAULT_HOTKEYS: Hotkeys = {
  answer: "CommandOrControl+Enter",
  snip: "CommandOrControl+9",
  multiSnip: "CommandOrControl+8",
  clickThrough: "CommandOrControl+3",
  opacityUp: "CommandOrControl+=",
  opacityDown: "CommandOrControl+-",
  togglePanel: "CommandOrControl+Shift+Space",
  scrollUp: "CommandOrControl+Shift+Up",
  scrollDown: "CommandOrControl+Shift+Down",
  // Not Ctrl+Alt+arrows: Intel graphics drivers take those to rotate the screen.
  moveLeft: "CommandOrControl+Alt+Shift+Left",
  moveRight: "CommandOrControl+Alt+Shift+Right",
  moveUp: "CommandOrControl+Alt+Shift+Up",
  moveDown: "CommandOrControl+Alt+Shift+Down",
};

export const DEFAULT_HOLD_KEY = "CtrlRight";

/** Keys that can be held to speak, by uiohook-napi name. Unlike the shortcuts, they still reach the app in front. */
export const HOLD_KEYS: [string, string][] = [
  ["CtrlRight", "Right Ctrl"],
  ["AltRight", "Right Alt"],
  ["ShiftRight", "Right Shift"],
  ["F8", "F8"],
  ["F9", "F9"],
];

/** What each shortcut does, in the order the editor lists them. */
export const HOTKEY_LABELS: Record<keyof Hotkeys, string> = {
  answer: "Answer the latest question",
  snip: "Snip and answer",
  multiSnip: "Snip into the stack",
  scrollUp: "Scroll answers up",
  scrollDown: "Scroll answers down",
  clickThrough: "Click-through on / off",
  moveLeft: "Move the panel left",
  moveRight: "Move the panel right",
  moveUp: "Move the panel up",
  moveDown: "Move the panel down",
  opacityUp: "Panel more solid",
  opacityDown: "Panel more see-through",
  togglePanel: "Show / hide the panel",
};

/** The parts of a KeyboardEvent an accelerator is read from. */
export interface KeyPress {
  key: string;
  code: string;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
}

/** Keys named by their KeyboardEvent code. Esc is left out: it cancels recording. */
const CODE_KEYS: Record<string, string> = {
  Enter: "Enter",
  NumpadEnter: "Enter",
  Space: "Space",
  Tab: "Tab",
  Backspace: "Backspace",
  Delete: "Delete",
  Insert: "Insert",
  Home: "Home",
  End: "End",
  PageUp: "PageUp",
  PageDown: "PageDown",
  ArrowUp: "Up",
  ArrowDown: "Down",
  ArrowLeft: "Left",
  ArrowRight: "Right",
  Minus: "-",
  Equal: "=",
  BracketLeft: "[",
  BracketRight: "]",
  Backslash: "\\",
  Semicolon: ";",
  Quote: "'",
  Comma: ",",
  Period: ".",
  Slash: "/",
  Backquote: "`",
  NumpadAdd: "numadd",
  NumpadSubtract: "numsub",
  NumpadMultiply: "nummult",
  NumpadDivide: "numdiv",
  NumpadDecimal: "numdec",
};

/** The key's name in an accelerator; null for a modifier on its own, or a key that can't be a shortcut. */
function keyName({ key, code }: KeyPress): string | null {
  if (/^F([1-9]|1\d|2[0-4])$/.test(key)) return key;
  // The letter printed on the key, whatever the layout; by position when a modifier turns it into another character.
  if (/^[a-z]$/i.test(key)) return key.toUpperCase();
  const byPosition = /^(?:Key([A-Z])|Digit(\d))$/.exec(code);
  if (byPosition) return byPosition[1] ?? byPosition[2];
  const numpad = /^Numpad(\d)$/.exec(code);
  if (numpad) return `num${numpad[1]}`;
  return CODE_KEYS[code] ?? CODE_KEYS[key] ?? (/^\d$/.test(key) ? key : null);
}

/** The accelerator a key press describes, e.g. "CommandOrControl+Shift+K"; null until it has more than modifiers. */
export function acceleratorFromKey(press: KeyPress): string | null {
  const key = keyName(press);
  if (!key) return null;
  const parts = [
    press.ctrlKey && "CommandOrControl",
    press.metaKey && "Super",
    press.altKey && "Alt",
    press.shiftKey && "Shift",
    key,
  ];
  return parts.filter(Boolean).join("+");
}

/** "CommandOrControl+num5" → "Ctrl+Num 5" */
export function shortcutLabel(accelerator: string): string {
  const numpad: Record<string, string> = { add: "+", sub: "−", mult: "*", div: "/", dec: "." };
  return accelerator
    .replace("CommandOrControl", "Ctrl")
    .replace(/num(\d|add|sub|mult|div|dec)$/, (_, key: string) => `Num ${numpad[key] ?? key}`);
}

const ALIASES: Record<string, string> = {
  ctrl: "commandorcontrol",
  control: "commandorcontrol",
  cmdorctrl: "commandorcontrol",
  option: "alt",
  return: "enter",
  meta: "super",
};

/** An accelerator taken apart, the same however it's written, e.g. "Ctrl+Shift+k" in a hand-edited settings.json. */
function split(accelerator: string): { modifiers: string[]; key: string } {
  const parts = accelerator.toLowerCase().split("+").map((part) => ALIASES[part] ?? part);
  const key = parts.pop() ?? "";
  return { modifiers: parts.sort(), key };
}

const sameKeys = (a: string, b: string) => JSON.stringify(split(a)) === JSON.stringify(split(b));

// Copy, paste, cut, select all, undo and Windows' own: taking these over would break the rest of the computer.
const RESERVED = [
  "CommandOrControl+C",
  "CommandOrControl+V",
  "CommandOrControl+X",
  "CommandOrControl+A",
  "CommandOrControl+Z",
  "Alt+Tab",
  "Alt+F4",
  "CommandOrControl+Alt+Delete",
];

/**
 * Why `value` can't be assigned to `target`, as a message to show; null if it can. Whether another app already holds
 * it is checked by the main process.
 */
export function shortcutProblem(target: ShortcutTarget, value: string, hotkeys: Hotkeys, holdKey: string): string | null {
  const assigned = Object.entries(hotkeys) as [keyof Hotkeys, string][];
  if (target === "holdToSpeak") {
    const choice = HOLD_KEYS.find(([id]) => id === value);
    if (!choice) return "That key can't be held to speak.";
    const clash = assigned.find(([, accelerator]) => split(accelerator).key === value.toLowerCase());
    if (!clash) return null;
    return `${choice[1]} is used by "${HOTKEY_LABELS[clash[0]]}" (${shortcutLabel(clash[1])}). Change that first.`;
  }
  const { modifiers, key } = split(value);
  const label = shortcutLabel(value);
  if (modifiers.includes("super")) return "Shortcuts with the Windows key belong to Windows.";
  const typed = !/^f\d+$/.test(key) && !modifiers.includes("commandorcontrol") && !modifiers.includes("alt");
  if (typed) return `Add Ctrl or Alt: ${label} alone would take over ordinary typing.`;
  if (RESERVED.some((reserved) => sameKeys(reserved, value))) return `${label} is needed by Windows and other apps.`;
  if (key === holdKey.toLowerCase()) return `${holdKey} is the hold-to-speak key.`;
  const taken = assigned.find(([action, accelerator]) => action !== target && sameKeys(accelerator, value));
  return taken ? `${label} is already used by "${HOTKEY_LABELS[taken[0]]}".` : null;
}
