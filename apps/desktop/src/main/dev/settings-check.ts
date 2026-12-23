import { globalShortcut, type BrowserWindow } from "electron";
import type { Sessions } from "../sessions";
import { getSettings } from "../settings";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const TABS = ["answers", "audio", "panel", "shortcuts", "general"];

interface View {
  selected: string | null;
  /** Ids of the tab pages on screen: always one. */
  shown: string[];
  /** The heading (or text) of each thing on it. */
  items: string[];
}

/**
 * Walks Settings' tabs the way a user would. Returns what happened, for summary.json. Needs no model:
 * IA_AUTORUN_ONLY=settings runs just this.
 */
export async function checkSettings(
  panel: BrowserWindow,
  _sessions: Sessions,
  shot: (name: string) => Promise<string>,
): Promise<Record<string, unknown>> {
  const js = (code: string) => panel.webContents.executeJavaScript(code, true);
  const click = async (selector: string) => {
    await js(`document.querySelector(${JSON.stringify(selector)})?.click()`);
    await sleep(350);
  };
  const openSettings = () => click('[aria-label="Settings"]');
  const closeSettings = () => click('[aria-label="Close settings"]');
  const openTab = (id: string) => click(`[data-settings-tab="${id}"]`);
  const press = async (keyCode: string) => {
    panel.webContents.sendInputEvent({ type: "keyDown", keyCode });
    panel.webContents.sendInputEvent({ type: "keyUp", keyCode });
    await sleep(350);
  };
  const view = () =>
    js(`(() => {
      const shown = [...document.querySelectorAll('.settings.tabbed [role="tabpanel"]')].filter((p) => p.offsetParent);
      return { selected: document.querySelector('[role="tab"][aria-selected="true"]')?.dataset.settingsTab ?? null,
        shown: shown.map((p) => p.id.replace("panel-", "")),
        items: [...(shown[0]?.children ?? [])].map((el) => (el.querySelector("span, h3") ?? el).textContent.trim().slice(0, 40)) };
    })()`) as Promise<View>;
  const result: Record<string, unknown> = {};

  await openSettings();
  const first = await view();
  result.openedOn = first.selected;

  const tabs: Record<string, unknown> = {};
  for (const [i, id] of TABS.entries()) {
    await openTab(id);
    const now = await view();
    tabs[id] = { onlyThisOne: now.selected === id && now.shown.join() === id, items: now.items };
    await shot(`17${"abcde"[i]}-settings-${id}`);
  }
  result.tabs = tabs;

  // What's typed on one tab, and how far another is scrolled, are still there after looking elsewhere.
  await openTab("general");
  await js(`(() => { const el = document.querySelector('.settings input[type="email"]'); if (!el) return;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, "half@typed.example");
    el.dispatchEvent(new Event("input", { bubbles: true })); })()`);
  await openTab("answers");
  await js(`document.querySelector("#panel-answers").scrollTo(0, 200)`);
  await openTab("general");
  const otherScroll = await js(`document.querySelector("#panel-general").scrollTop`);
  result.kept = {
    typed: await js(`document.querySelector('.settings input[type="email"]')?.value`),
    otherTabScrolledTo: otherScroll,
  };
  await openTab("answers");
  result.keptScroll = await js(`document.querySelector("#panel-answers").scrollTop`);

  await openTab("audio");
  await closeSettings();
  await openSettings();
  result.reopenedOn = (await view()).selected;

  // Left and Right, from the focused tab, round both ends.
  await js(`document.querySelector('[data-settings-tab="audio"]').focus()`);
  await press("Right");
  const right = (await view()).selected;
  await press("Left");
  await press("Left");
  const left = (await view()).selected;
  await press("Left");
  result.arrows = { right, left, roundTheStart: (await view()).selected };

  // Leaving the shortcuts tab while it waits for keys gives up, and the shortcuts come back.
  const toggle = () => globalShortcut.isRegistered(getSettings().hotkeys.togglePanel);
  await openTab("shortcuts");
  await click('button[data-shortcut="answer"]');
  const releasedWhileRecording = !toggle();
  await js(`document.querySelector('[data-settings-tab="panel"]').dispatchEvent(new MouseEvent("mousedown", { bubbles: true }))`);
  await openTab("panel");
  await openTab("shortcuts");
  result.leftWhileRecording = {
    releasedWhileRecording,
    registeredAgain: toggle(),
    label: await js(`document.querySelector('button[data-shortcut="answer"]').textContent`),
  };

  // The buttons that leave Settings for a sheet of their own.
  await openTab("answers");
  await click('[data-action="background-settings"]');
  const background = await js(`Boolean(document.querySelector(".settings.background"))`);
  await click('[aria-label="Close background"]');
  await openSettings();
  await openTab("general");
  await click('[data-action="history"]');
  const history = await js(`Boolean(document.querySelector(".sheet"))`);
  await click('[aria-label="Close history"]');
  result.leads = { background, history };

  // At the panel's narrowest with the largest text, every tab can still be reached.
  const bounds = panel.getBounds();
  panel.setBounds({ ...bounds, width: 340 });
  await openSettings();
  await openTab("panel");
  for (let i = 0; i < 8; i++) await click('[data-action="text-larger"]');
  await sleep(400);
  result.narrowAndLarge = await js(`(() => { const box = document.querySelector(".settings.tabbed").getBoundingClientRect();
    const tabs = [...document.querySelectorAll('[role="tab"]')].map((t) => t.getBoundingClientRect());
    return { textScale: getComputedStyle(document.documentElement).fontSize,
      allInside: tabs.every((t) => t.left >= box.left && t.right <= box.right + 0.5),
      rows: new Set(tabs.map((t) => Math.round(t.top))).size }; })()`);
  await shot("17f-settings-narrow");
  await click('[data-action="text-reset"]');
  panel.setBounds(bounds);
  await closeSettings();
  return result;
}
