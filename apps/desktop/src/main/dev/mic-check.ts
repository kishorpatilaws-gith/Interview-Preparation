import fs from "node:fs";
import path from "node:path";
import { app, type BrowserWindow } from "electron";
import type { Sessions } from "../sessions";
import { getSettings, updateSettings } from "../settings";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface Mics {
  /** Times a microphone has been opened, and streams still running. */
  opened: number;
  live: number;
  /** The last one opened: its name, and the device id it was asked for; null when left to Windows. */
  label: string | null;
  asked: string | null;
}

/**
 * Picks microphones the way a user would, in a session and in the sound check, watching which streams the page opens.
 * Returns what happened, for summary.json. Run it without --demo, whose transcript opens no microphone, and without
 * API keys: the mic is then only metered. IA_AUTORUN_ONLY=mic runs just this.
 */
export async function checkMic(
  panel: BrowserWindow,
  sessions: Sessions,
  shot: (name: string) => Promise<string>,
): Promise<Record<string, unknown>> {
  const js = (code: string) => panel.webContents.executeJavaScript(code, true);
  const click = async (selector: string) => {
    await js(`document.querySelector(${JSON.stringify(selector)})?.click()`);
    await sleep(400);
  };
  await js(`(() => {
    const open = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    window.__mics = [];
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      const stream = await open(constraints);
      window.__mics.push({ asked: constraints.audio?.deviceId?.exact ?? null, track: stream.getAudioTracks()[0] });
      return stream;
    };
  })()`);
  const mics = () =>
    js(`({ opened: window.__mics.length, live: window.__mics.filter((m) => m.track.readyState === "live").length,
      label: window.__mics.at(-1)?.track.label ?? null, asked: window.__mics.at(-1)?.asked ?? null })`) as Promise<Mics>;
  const choose = (id: string) =>
    js(`(() => { const el = document.querySelector('[data-setting="microphone"]');
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(el, ${JSON.stringify(id)});
      el.dispatchEvent(new Event("change", { bubbles: true })); })()`);
  const devicesChanged = () => js(`void navigator.mediaDevices.dispatchEvent(new Event("devicechange"))`);
  const shown = () =>
    js(`(() => { const el = document.querySelector('[data-setting="microphone"]');
      return el?.selectedOptions[0]?.textContent ?? null; })()`) as Promise<string | null>;
  const warnings = () =>
    js(`[...document.querySelectorAll(".notice.warn span")].map((n) => n.textContent)`) as Promise<string[]>;
  const result: Record<string, unknown> = {};

  await click('[data-action="start"]');
  await sleep(2500);
  result.atStart = await mics();

  await click('[aria-label="Settings"]');
  await click('[data-settings-tab="audio"]');
  result.options = await js(`[...document.querySelector('[data-setting="microphone"]').options].map((o) => o.textContent)`);
  const device = (await js(`navigator.mediaDevices.enumerateDevices().then((all) => {
    const d = all.find((x) => x.kind === "audioinput" && x.deviceId !== "default" && x.deviceId !== "communications");
    return d && { id: d.deviceId, label: d.label }; })`)) as { id: string; label: string } | undefined;
  if (!device) return { ...result, error: "This PC lists no microphone." };

  await choose(device.id);
  await sleep(2000);
  result.picked = { ...(await mics()), askedForIt: (await mics()).asked === device.id, saved: getSettings().micDevice?.label };
  await shot("16a-mic-settings");

  // Quick changes of mind while devices change too: still one stream, on the last choice.
  await choose("");
  await devicesChanged();
  await sleep(50);
  await choose(device.id);
  await devicesChanged();
  await sleep(50);
  await choose("");
  await sleep(50);
  await choose(device.id);
  await sleep(5000);
  result.rapid = { ...(await mics()), onLastChoice: (await mics()).asked === device.id };

  // The picked mic is gone, as if unplugged: the default stands in, and it's said once.
  updateSettings({ micDevice: { id: "unplugged", label: "Unplugged Headset" } });
  await devicesChanged();
  await sleep(2500);
  const afterUnplug = await warnings();
  await devicesChanged();
  await sleep(2000);
  // Any settings change brings the panel's copy up to date.
  await click('[data-action="text-larger"]');
  await click('[data-action="text-reset"]');
  await sleep(2000);
  result.unplugged = {
    ...(await mics()),
    warned: afterUnplug,
    warnings: (await warnings()).length,
    shownAs: await shown(),
  };

  // Its id changed but not its name, as after moving a USB mic: found by name.
  updateSettings({ micDevice: { id: "old-id", label: device.label } });
  await devicesChanged();
  await sleep(2500);
  result.foundByName = { askedForIt: (await mics()).asked === device.id, live: (await mics()).live };

  await click('[data-action="text-larger"]');
  await click('[data-action="text-reset"]');
  await choose("");
  await sleep(2000);
  result.backToDefault = { ...(await mics()), saved: getSettings().micDevice };

  await click('[aria-label="Close settings"]');
  await click('[data-action="stop"]');
  for (let i = 0; i < 300 && sessions.active; i++) await sleep(100);
  await sleep(1000);
  result.stopped = { live: (await mics()).live };

  // The first-run sound check, run again from Settings.
  await click('[aria-label="Settings"]');
  await click('[data-action="run-setup"]');
  await click('[data-action="setup-next"]');
  await click('[data-action="setup-next"]');
  const inSetup = await js(`Boolean(document.querySelector('.soundcheck [data-setting="microphone"]'))`);
  await click('[data-action="setup-test-audio"]');
  await sleep(2500);
  const before = await mics();
  await choose(device.id);
  await sleep(2500);
  const after = await mics();
  await shot("16b-mic-soundcheck");
  await click('[data-action="setup-skip"]');
  await sleep(800);
  result.soundCheck = {
    hasPicker: inSetup,
    listening: before.live,
    switched: after.asked === device.id && after.opened > before.opened,
    liveAfterSwitch: after.live,
    liveAfterLeaving: (await mics()).live,
  };

  const file = path.join(app.getPath("userData"), "settings.json");
  result.onDisk = (JSON.parse(fs.readFileSync(file, "utf8")) as { micDevice: unknown }).micDevice;
  return result;
}
