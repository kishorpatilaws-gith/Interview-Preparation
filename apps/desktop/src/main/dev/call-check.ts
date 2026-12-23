import { globalShortcut, type BrowserWindow, screen } from "electron";
import type { Background } from "../background";
import { DEMO } from "../env";
import type { Answerer } from "../llm/answerer";
import { toggleClickThrough } from "../panel";
import type { ActiveSession } from "../session";
import type { Sessions } from "../sessions";
import { getSettings } from "../settings";
import { seedBackground } from "./answers-check";
import { sendKeys } from "./shortcuts-check";
import { speak } from "./speak";
import type { Bounds, Hotkeys } from "../../shared/types";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export interface CallDeps {
  background: Background;
  answerer: Answerer;
}

/** A panel interview in two of Windows' voices, for Deepgram to tell apart. */
const PANEL: [voice: string, text: string][] = [
  ["Microsoft David Desktop", "Thanks for joining us today. I'll start with a couple of questions about your background."],
  ["Microsoft Zira Desktop", "And I'll follow up on system design. How would you scale a read heavy API for millions of users?"],
  ["Microsoft David Desktop", "Great. Take your time with that one."],
];

/** The move shortcuts, and SendKeys' notation for each (^ Ctrl, % Alt, + Shift). */
const MOVES: [keyof Hotkeys, string, { dx: number; dy: number }][] = [
  ["moveLeft", "^%+{LEFT}", { dx: -1, dy: 0 }],
  ["moveRight", "^%+{RIGHT}", { dx: 1, dy: 0 }],
  ["moveUp", "^%+{UP}", { dx: 0, dy: -1 }],
  ["moveDown", "^%+{DOWN}", { dx: 0, dy: 1 }],
];

/**
 * Batch 2 of the competitor plan: telling Them's voices apart, the move shortcuts, and the "Catch me up" and
 * "Questions to ask them" buttons. With no model: how results split into lines by voice (the panel's own code, from
 * Vite's dev server), the setting, the shortcuts pressed through Windows (click-through on too) and the buttons on
 * show. With IA_AUTORUN_MODELS=1 it clicks both buttons and ends the session (three model calls with the recap).
 * Without --demo, two Windows voices read a panel interview through the speakers for Deepgram. IA_AUTORUN_ONLY=call.
 */
export async function checkCall(
  panel: BrowserWindow,
  sessions: Sessions,
  shot: (name: string) => Promise<string>,
  deps: CallDeps,
): Promise<Record<string, unknown>> {
  const js = (code: string) => panel.webContents.executeJavaScript(code, true);
  const click = async (selector: string) => {
    await js(`document.querySelector(${JSON.stringify(selector)})?.click()`);
    await sleep(350);
  };
  const models = process.env.IA_AUTORUN_MODELS === "1";
  const result: Record<string, unknown> = {};

  await click('[data-action="setup-skip"]');
  await seedBackground(panel, deps.background);

  // How Deepgram results become lines, with made-up results: the panel's own modules, loaded from Vite's dev server.
  result.splitting = await js(`(async () => {
    const { bySpeaker } = await import("/src/stt/deepgram.ts");
    const { UtteranceBuilder } = await import("/src/stt/transcriber.ts");
    const words = (spec) => spec.map(([word, speaker]) => ({ word: word.toLowerCase(), punctuated_word: word, speaker }));
    const updates = [];
    const builder = new UtteranceBuilder("them", (update) => updates.push(update));
    builder.interimText("Thanks for", 0);
    builder.finalText("Thanks for joining.", 0);
    builder.interimText("So tell", 1);
    builder.finalText("So, tell me about yourself.", 1);
    builder.finalText("Start with your current role.", 1);
    builder.end();
    const last = new Map(updates.map((update) => [update.key, update]));
    return {
      twoVoices: bySpeaker({ transcript: "thanks so tell me", words: words([["Thanks.", 0], ["So,", 1], ["tell", 1], ["me", 1]]) }),
      oneVoice: bySpeaker({ transcript: "Hello there.", words: words([["Hello", 0], ["there.", 0]]) }),
      noVoices: bySpeaker({ transcript: "Hello there." }),
      lines: [...last.values()].map(({ text, voice, done }) => ({ text, voice, done })),
    };
  })()`);

  // The setting, in Settings → Audio.
  await click('[aria-label="Settings"]');
  await click('[data-settings-tab="audio"]');
  await click('[data-setting="separate-voices"]');
  await shot("40a-separate-voices");
  const voicesOn = getSettings().separateVoices;
  await click('[data-settings-tab="shortcuts"]');
  const listed = (await js(`document.querySelector(".settings.tabbed")?.textContent ?? ""`)) as string;
  await click('[aria-label="Close settings"]');
  result.setting = { separateVoices: voicesOn, moveKeysListed: listed.includes("Move the panel left") };

  // A session: the transcript config asks for voices, and the session knows.
  const area = screen.getPrimaryDisplay().workArea;
  // Away from every edge, so each shortcut has room to move it.
  const size = { width: 440, height: Math.min(500, area.height - 200) };
  panel.setBounds({ ...size, x: area.x + 300, y: area.y + Math.round((area.height - size.height) / 2) });
  await sleep(300);
  await click('[data-action="start"]');
  for (let i = 0; i < 50 && !sessions.active; i++) await sleep(100);
  const session = sessions.active as ActiveSession | null;
  result.session = {
    voices: session?.voices,
    sttConfig: await js(`window.api.getSttConfig().then(({ key, ...config }) => config)`),
    helperButtons: await js(`[...document.querySelectorAll("[data-helper]")].map((b) => b.textContent)`),
  };

  // The move shortcuts, pressed through Windows, but only those this app holds: they'd reach another app otherwise.
  const { hotkeys } = getSettings();
  const moves: Record<string, unknown> = {};
  for (const [action, keys, { dx, dy }] of MOVES) {
    const held = globalShortcut.isRegistered(hotkeys[action]);
    if (!held) {
      moves[action] = { held };
      continue;
    }
    const before = panel.getBounds();
    await sendKeys(keys);
    await sleep(300);
    const after = panel.getBounds();
    moves[action] = { held, moved: { dx: after.x - before.x, dy: after.y - before.y }, expected: { dx, dy } };
  }
  // With click-through on, the panel can't be dragged; the shortcuts still move it.
  toggleClickThrough();
  const before: Bounds = panel.getBounds();
  if (globalShortcut.isRegistered(hotkeys.moveDown)) await sendKeys("^%+{DOWN}");
  await sleep(300);
  moves.withClickThrough = { dy: panel.getBounds().y - before.y };
  toggleClickThrough();
  // Into the corner: it stops at the edge of the screen.
  panel.setBounds({ ...panel.getBounds(), x: area.x + 10 });
  await sleep(200);
  if (globalShortcut.isRegistered(hotkeys.moveLeft)) await sendKeys("^%+{LEFT}");
  await sleep(300);
  moves.atTheEdge = { x: panel.getBounds().x, workAreaX: area.x };
  result.moves = moves;

  // Two voices through the speakers, heard as Them: live transcription only.
  if (!DEMO && session) {
    for (const [voice, text] of PANEL) {
      await speak(text, voice);
      await sleep(700);
    }
    await sleep(4000);
    result.voices = {
      shown: await js(
        `[...document.querySelectorAll(".transcript .line.them")].map((line) => line.querySelector(".who")?.textContent + ": " + line.textContent.replace(/^Them( \\d)?/, "").replace(/Answer$/, ""))`,
      ),
      logged: session.lines.filter((line) => line.speaker === "them").map((line) => ({ voice: line.voice, text: line.text })),
    };
    await shot("40b-voices");
  } else {
    await sleep(9000); // the demo call reaches its question from Them
  }

  // The helper buttons: what they're answered with.
  if (models && session) {
    const helpers: Record<string, unknown> = {};
    for (const id of ["catch-up", "questions"]) {
      const turns = session.conversation.turns.length;
      await click(`[data-helper="${id}"]`);
      await sleep(500);
      await deps.answerer.idle();
      const last = session.conversation.turns.at(-1);
      helpers[id] = {
        answered: session.conversation.turns.length > turns,
        text: last?.role === "assistant" ? last.text : "",
        card: await js(`(() => { const cards = document.querySelectorAll(".answer"); const card = cards[cards.length - 1];
          return { kind: card?.querySelector(".kind")?.textContent, question: card?.querySelector(".question")?.textContent }; })()`),
      };
    }
    await shot("40c-helpers");
    result.helpers = helpers;
    await click('[data-action="stop"]');
    for (let i = 0; i < 900 && sessions.lastEnded?.id !== session.id; i++) await sleep(100);
    const detail = await js(`window.api.historyGet(${session.id})`);
    result.ended = {
      ended: sessions.lastEnded,
      historyQuestions: (detail as { items: { question: string }[] } | null)?.items.map((item) => item.question),
      historyVoices: (detail as { lines: { speaker: string; voice: number | null }[] } | null)?.lines
        .filter((line) => line.speaker === "them")
        .map((line) => line.voice),
    };
  } else {
    sessions.active = null; // no recap, so no model call; left unfinished in this run's own data
    await click('[data-action="stop"]');
  }
  return result;
}
