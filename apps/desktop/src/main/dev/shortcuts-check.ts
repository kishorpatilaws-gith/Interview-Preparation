import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { app, globalShortcut, type BrowserWindow } from "electron";
import { acceleratorFromKey, DEFAULT_HOLD_KEY, DEFAULT_HOTKEYS } from "../../shared/hotkeys";
import type { Sessions } from "../sessions";
import { getSettings } from "../settings";
import { snipOverlays } from "../snip";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Changes shortcuts through Settings the way a user would, during a session, and presses new ones through
 * Windows. Returns what happened, for summary.json. Needs no model: IA_AUTORUN_ONLY=shortcuts runs just this.
 */
export async function checkShortcuts(
  panel: BrowserWindow,
  sessions: Sessions,
  shot: (name: string) => Promise<string>,
): Promise<Record<string, unknown>> {
  const js = (code: string) => panel.webContents.executeJavaScript(code, true);
  const hotkeys = () => getSettings().hotkeys;
  const registered = (accelerator: string) => globalShortcut.isRegistered(accelerator);
  const clickSelector = async (selector: string) => {
    await js(`document.querySelector(${JSON.stringify(selector)})?.click()`);
    await sleep(350);
  };
  const record = (action: string) => clickSelector(`button[data-shortcut="${action}"]`);
  const press = async (keyCode: string, ...modifiers: ("control" | "alt" | "shift")[]) => {
    panel.webContents.sendInputEvent({ type: "keyDown", keyCode, modifiers });
    panel.webContents.sendInputEvent({ type: "keyUp", keyCode, modifiers });
    await sleep(500);
  };
  const escape = () => press("Escape");
  const problem = () => js(`document.querySelector(".shortcut-row small.error")?.textContent ?? ""`) as Promise<string>;
  const label = (action: string) => js(`document.querySelector('[data-shortcut="${action}"]')?.textContent`) as Promise<string>;
  const result: Record<string, unknown> = {};
  /** Says where the run is, so that one that stops says where. */
  const step = (name: string) => console.log(`shortcuts: ${name}`);

  await clickSelector('[data-action="start"]');
  await sleep(800);
  await clickSelector('[aria-label="Settings"]');
  // Settings reopens on the tab it was left on, so this is picked once.
  await clickSelector('[data-settings-tab="shortcuts"]');

  step("record a new shortcut");
  // A new shortcut, recorded during a session. Meanwhile nothing is registered.
  await record("snip");
  const whileRecording = registered(hotkeys().togglePanel) || registered(hotkeys().answer);
  await press("K", "control", "alt");
  result.changed = {
    releasedWhileRecording: !whileRecording,
    saved: hotkeys().snip,
    shown: await label("snip"),
    newRegistered: registered("CommandOrControl+Alt+K"),
    oldReleased: !registered(DEFAULT_HOTKEYS.snip),
    othersBack: registered(hotkeys().togglePanel) && registered(hotkeys().answer),
    error: await problem(),
  };

  step("refusals");
  // Refused: another action's keys, a plain typing key, a key Windows needs. Recording carries on until Esc.
  await record("multiSnip");
  await press("K", "control", "alt");
  const duplicate = await problem();
  await press("K", "shift");
  const typing = await problem();
  await press("C", "control");
  const reserved = await problem();
  const stillRecording = (await label("multiSnip")) === "Press keys…";
  await shot("15a-shortcut-refused");
  await escape();
  result.refused = {
    duplicate,
    typing,
    reserved,
    stillRecording,
    unchanged: hotkeys().multiSnip === DEFAULT_HOTKEYS.multiSnip,
    cancelled: (await label("multiSnip")) !== "Press keys…" && registered(DEFAULT_HOTKEYS.multiSnip),
  };

  // Held by "another app" (a registration the editor knows nothing about).
  globalShortcut.register("CommandOrControl+Alt+J", () => {});
  await record("clickThrough");
  await press("J", "control", "alt");
  result.taken = { error: await problem(), unchanged: hotkeys().clickThrough === DEFAULT_HOTKEYS.clickThrough };
  globalShortcut.unregister("CommandOrControl+Alt+J");

  // Punctuation and named keys, as their real key events describe them.
  await record("opacityUp");
  await press("]", "control", "alt");
  await record("scrollUp");
  await press("PageUp", "control", "alt");
  result.otherKeys = {
    punctuation: hotkeys().opacityUp,
    named: hotkeys().scrollUp,
    registered: registered(hotkeys().opacityUp) && registered(hotkeys().scrollUp),
  };

  step("hold-to-speak key");
  // The hold-to-speak key, after which that key can't also be a shortcut.
  const chooseHoldKey = async (key: string) => {
    await js(`(() => { const el = document.querySelector('[data-shortcut="holdToSpeak"]');
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(el, ${JSON.stringify(key)});
      el.dispatchEvent(new Event("change", { bubbles: true })); })()`);
    await sleep(500);
  };
  await chooseHoldKey("F9");
  await record("answer");
  await press("F9", "control");
  result.holdKey = { saved: getSettings().holdToSpeakKey, clash: await problem() };
  await escape();
  await chooseHoldKey("ShiftRight");

  // Leaving the editor mid-recording brings the shortcuts back.
  await record("answer");
  await clickSelector('[aria-label="Close settings"]');
  result.closedWhileRecording = { registeredAgain: registered(hotkeys().answer) && registered(hotkeys().togglePanel) };

  // The new hold-to-speak key, held down in Windows. The keyboard hook has been stopped and started with every change
  // above, so this also shows that it comes back.
  const listening = () => js(`Boolean(document.querySelector(".listening"))`) as Promise<boolean>;
  step("hold it in Windows");
  const held = holdRightShift(2500);
  let heard = false;
  for (let i = 0; i < 80 && !heard; i++) {
    await sleep(100);
    heard = await listening();
  }
  await held;
  await sleep(800);
  result.heldThroughWindows = { listening: heard, stoppedOnRelease: !(await listening()) };

  // The new snip shortcut, pressed through Windows. Only once it's registered, so the keys can't reach another app.
  if (registered("CommandOrControl+Alt+K")) {
    step("press the new shortcut in Windows");
    await sendKeys("^%k");
    for (let i = 0; i < 30 && !snipOverlays().length; i++) await sleep(100);
    const opened = snipOverlays().length > 0;
    step("close the snip overlay");
    // Not awaited: cancelling destroys the overlay, so this call may never get its reply.
    void snipOverlays()[0]?.webContents.executeJavaScript("window.api.cancelSnip()").catch(() => {});
    await sleep(500);
    result.pressedThroughWindows = { snipOpened: opened, closedAgain: snipOverlays().length === 0 };
  }

  step("saved file, stop and reset");
  const file = path.join(app.getPath("userData"), "settings.json");
  const saved = JSON.parse(fs.readFileSync(file, "utf8")) as { hotkeys: Record<string, string>; holdToSpeakKey: string };
  result.onDisk = { snip: saved.hotkeys.snip, holdToSpeakKey: saved.holdToSpeakKey };

  await clickSelector('[aria-label="Settings"]');
  await shot("15b-shortcuts-changed");
  await clickSelector('[aria-label="Close settings"]');

  await clickSelector('[data-action="stop"]');
  for (let i = 0; i < 300 && sessions.active; i++) await sleep(100);
  await sleep(500);
  result.afterStop = {
    sessionKeysReleased: !registered(hotkeys().snip),
    toggleStillOn: registered(hotkeys().togglePanel),
  };

  await clickSelector('[aria-label="Settings"]');
  await clickSelector('[data-action="shortcuts-reset"]');
  result.reset = {
    defaults:
      JSON.stringify(hotkeys()) === JSON.stringify(DEFAULT_HOTKEYS) && getSettings().holdToSpeakKey === DEFAULT_HOLD_KEY,
    toggleRegistered: registered(DEFAULT_HOTKEYS.togglePanel),
    sessionKeysReleased: !registered(DEFAULT_HOTKEYS.answer),
  };
  await clickSelector('[aria-label="Close settings"]');
  result.everyKeyName = checkKeyNames();
  return result;
}

/** Every key the editor can produce, to make sure Electron accepts its name. Returns those it doesn't. */
function checkKeyNames(): string[] {
  const codes = [
    ..."ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("").map((c) => `Key${c}`),
    ..."0123456789".split("").flatMap((d) => [`Digit${d}`, `Numpad${d}`]),
    ...Array.from({ length: 24 }, (_, i) => `F${i + 1}`),
    ...["Enter", "Space", "Tab", "Backspace", "Delete", "Insert", "Home", "End", "PageUp", "PageDown"],
    ...["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Minus", "Equal", "BracketLeft", "BracketRight"],
    ...["Backslash", "Semicolon", "Quote", "Comma", "Period", "Slash", "Backquote"],
    ...["NumpadAdd", "NumpadSubtract", "NumpadMultiply", "NumpadDivide", "NumpadDecimal"],
  ];
  const rejected: string[] = [];
  for (const code of codes) {
    const key = /^F\d+$/.test(code) ? code : "";
    const accelerator = acceleratorFromKey({ key, code, ctrlKey: true, altKey: true, shiftKey: true, metaKey: false });
    if (!accelerator) {
      rejected.push(`${code}: no name`);
      continue;
    }
    try {
      // false only means another program holds it; a name Electron doesn't know throws.
      if (globalShortcut.register(accelerator, () => {})) globalShortcut.unregister(accelerator);
    } catch {
      rejected.push(accelerator);
    }
  }
  return rejected;
}

/** Holds Right Shift in Windows for `ms`: the one key that does nothing in other apps if it reaches them. */
function holdRightShift(ms: number): Promise<void> {
  const script = [
    `$sig = '[DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, System.UIntPtr extra);'`,
    "$k = Add-Type -MemberDefinition $sig -Name Keys -Namespace IA -PassThru",
    "$k::keybd_event(0xA1, 0x36, 0, [UIntPtr]::Zero)",
    `Start-Sleep -Milliseconds ${Math.round(ms)}`,
    "$k::keybd_event(0xA1, 0x36, 2, [UIntPtr]::Zero)",
  ].join("\n");
  return runPowerShell(script);
}

/** Types into Windows itself, in SendKeys' notation ("^%k" is Ctrl+Alt+K), so a global shortcut hears it. */
export function sendKeys(keys: string): Promise<void> {
  const script = "Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait($env:IA_KEYS)";
  return runPowerShell(script, { IA_KEYS: keys });
}

function runPowerShell(script: string, env: Record<string, string> = {}): Promise<void> {
  return new Promise((resolve) => {
    // Encoded, so the script's quotes survive the command line.
    const encoded = Buffer.from(script, "utf16le").toString("base64");
    const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded], {
      env: { ...process.env, ...env },
      stdio: "ignore",
      // SendKeys waits for the window in front to take the keys, which some never do.
      timeout: 20_000,
      windowsHide: true,
    });
    child.on("exit", () => resolve());
    child.on("error", () => resolve());
  });
}
