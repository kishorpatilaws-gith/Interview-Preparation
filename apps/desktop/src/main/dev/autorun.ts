import fs from "node:fs";
import path from "node:path";
import { app, BrowserWindow, clipboard, globalShortcut, screen } from "electron";
import OpenAI from "openai";
import { account, ServerError } from "../account";
import { DEMO } from "../env";
import type { Answerer } from "../llm/answerer";
import { providerFor } from "../llm/providers";
import { checkAnswers } from "./answers-check";
import { checkCall } from "./call-check";
import { checkMic } from "./mic-check";
import { checkPrep } from "./prep-check";
import { speak } from "./speak";
import { checkSettings } from "./settings-check";
import { checkShortcuts } from "./shortcuts-check";
import { sendToPanel, toggleClickThrough } from "../panel";
import type { ActiveSession } from "../session";
import type { Sessions } from "../sessions";
import { getSettings } from "../settings";
import type { Background } from "../background";
import { snipOverlays } from "../snip";
import type { Updater } from "../updater";

interface Deps {
  panel: BrowserWindow;
  sessions: Sessions;
  answerer: Answerer;
  askLatest(): Promise<void>;
  snip(andAnswer: boolean): Promise<void>;
  recoverAudio(speaker: "all"): Promise<void>;
  updater: Updater;
  background: Background;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const RENDER_CHECK = `\`\`\`mermaid
flowchart TD
    Client -->|HTTP request| API_Gateway
    API_Gateway -->|Check key| Redis[Redis (shared store)]
    Redis -->|Lua script (refill + consume)| API_Gateway
\`\`\`

Refill:
\\[
\\text{tokens} = \\min\\bigl(C,\\; t_{old} + r \\times \\Delta t\\bigr)
\\]
and inline \\(O(1)\\) per request.`;

// A made-up resume and job description. Their details (Northwind, Contoso, 900 ms) appear nowhere else, so an
// answer that mentions them used the background.
const RESUME = [
  "Asha Rao, Senior Backend Engineer",
  "Northwind Freight (2021 to now): led the move of the order pipeline from nightly batches to Kafka streams, cutting order-to-dispatch latency from 900 ms to 120 ms at p99. Built the shipment-tracking API (Go, PostgreSQL) serving 40,000 requests a second.",
  "Fabrikam Retail (2017 to 2021): backend engineer on checkout; introduced idempotency keys that ended duplicate charges.",
  "Skills: Go, Java, Kafka, PostgreSQL, Redis, Kubernetes, AWS.",
].join("\n");
const JOB = [
  "Contoso Payments: Staff Engineer, Payments Platform.",
  "You will design the ledger and payouts services, mentor six engineers, and own reliability for 99.99% uptime. Go, Kafka and PostgreSQL experience required.",
].join("\n");

/**
 * Development and test builds only (npm run dev -- --demo --autorun=<dir>): drives the panel through a whole session
 * the way a user would, saving screenshots and a summary to `dir`. With --say, lines are spoken through the speakers
 * instead. In an installed test build it ends by waiting for the update check, so quitting can install what it found.
 */
export async function runAutorun(dir: string, deps: Deps): Promise<void> {
  const { panel, sessions, answerer, askLatest, snip, recoverAudio } = deps;
  fs.mkdirSync(dir, { recursive: true });
  const click = (action: string) =>
    panel.webContents.executeJavaScript(`document.querySelector('[data-action="${action}"]')?.click()`, true);
  const shot = async (name: string, win: BrowserWindow = panel) => {
    const file = path.join(dir, `${name}.png`);
    fs.writeFileSync(file, (await win.webContents.capturePage()).toPNG());
    return file;
  };
  const waitFor = async (check: () => boolean, ms: number) => {
    for (const until = Date.now() + ms; !check() && Date.now() < until; ) await sleep(100);
    return check();
  };
  const say = process.env.IA_AUTORUN_SAY;

  // Just one part of the panel, without the rest of the run and its model calls.
  type Part = (
    panel: BrowserWindow,
    sessions: Sessions,
    shot: (name: string) => Promise<string>,
    deps: Deps,
  ) => Promise<Record<string, unknown>>;
  const parts: Record<string, Part> = {
    settings: checkSettings,
    shortcuts: checkShortcuts,
    mic: checkMic,
    answers: checkAnswers,
    call: checkCall,
    prep: checkPrep,
  };
  const part = parts[process.env.IA_AUTORUN_ONLY ?? ""];
  if (part) {
    await sleep(1500);
    const only = { [process.env.IA_AUTORUN_ONLY!]: await part(panel, sessions, shot, deps) };
    fs.writeFileSync(path.join(dir, "summary.json"), JSON.stringify(only, null, 2));
    console.log(JSON.stringify(only, null, 2));
    return;
  }

  const summary: Record<string, unknown> = {
    version: app.getVersion(),
    packaged: app.isPackaged,
    demo: DEMO,
    answerModel: getSettings().answerModel,
    screenModel: getSettings().screenModel,
  };
  // --account=email:password: use the server (created on first use), as a signed-in user would.
  const credentials = process.env.IA_AUTORUN_ACCOUNT;
  if (credentials) {
    const [email, password] = [credentials.slice(0, credentials.indexOf(":")), credentials.slice(credentials.indexOf(":") + 1)];
    await account.signIn(email, password, true).catch(() => account.signIn(email, password, false));
    summary.signedInAs = account.email;
  }
  // Background: a resume and a job description, which this session's answers should draw on.
  if (!deps.background.state().docs.length) {
    deps.background.add("Resume", "me", RESUME, null);
    deps.background.add("Contoso job description", "role", JOB, null);
    await panel.webContents.executeJavaScript("location.reload()");
  }
  await sleep(1500);

  // First-run setup, as a new user meets it: each step, with a real sound check.
  if (await panel.webContents.executeJavaScript(`Boolean(document.querySelector(".setup"))`)) {
    await shot("0a-setup-welcome");
    await click("setup-next");
    await sleep(800);
    await shot("0b-setup-account");
    await click("setup-next");
    await click("setup-test-audio"); // a click, as system audio needs one
    await sleep(3000);
    // Through the speakers: the computer's sound hears it, and so does the mic on laptop speakers.
    if (say) await speak("Testing, one, two, three.");
    await click("setup-play-sound");
    await sleep(8000);
    summary.micAccess = await panel.webContents.executeJavaScript("window.api.getMicAccess()");
    summary.setup = await panel.webContents.executeJavaScript(
      `Object.fromEntries([...document.querySelectorAll("[data-check]")].map((row) =>
        [row.dataset.check, { heard: row.dataset.heard === "true", note: row.querySelector("small")?.textContent ?? "" }]))`,
    );
    await shot("0c-setup-sound");
    await click("setup-next");
    await sleep(400);
    await shot("0d-setup-background");
    await click("setup-next");
    await sleep(400);
    await shot("0e-setup-shortcuts");
    await click("setup-finish");
    await sleep(500);
    summary.setupDone = getSettings().setupDone;
  }
  await shot("1-idle");

  await click("start");
  summary.sessionStarted = await waitFor(() => Boolean(sessions.active), 5000);
  const sessionId = sessions.active?.id;
  if (say) {
    // Real audio: the line plays through the speakers, is captured as system audio and transcribed as Them.
    await sleep(1500);
    await speak(say);
    summary.themHeard = await waitFor(
      () => Boolean(sessions.active?.lines.some((line) => line.speaker === "them" && line.done)),
      8000,
    );
  } else {
    await sleep(9000); // let the demo transcript reach a question from Them
  }
  summary.transcript = sessions.active?.lines.map((line) => `${line.speaker}${line.done ? "" : " (open)"}: ${line.text}`);

  // Fallback: the answer model is "rate-limited" once, so Ctrl+Enter should be answered by its fallback instead.
  const groq = providerFor("groq");
  const realAnswer = groq.answer.bind(groq);
  groq.answer = async () => {
    groq.answer = realAnswer;
    throw account.signedIn
      ? new ServerError("upstream_unavailable", "Simulated outage", true)
      : new OpenAI.RateLimitError(429, { message: "simulated" }, "Simulated rate limit", new Headers());
  };
  await askLatest();
  groq.answer = realAnswer;
  // Invites a Mermaid diagram and a formula, to exercise their rendering.
  await panel.webContents.executeJavaScript(
    `window.api.ask("Sketch that rate limiter's architecture as a small diagram, and give the token refill formula.")`,
  );
  await answerer.idle();
  await sleep(500);
  await shot("2-answers");

  // Background: only the resume and job description say any of this.
  await panel.webContents.executeJavaScript(
    `window.api.ask("They asked: why are you a good fit for this role? Give me two sentences to say.")`,
  );
  await answerer.idle();
  const fit = sessions.active?.conversation.turns.at(-1);
  const fitText = fit?.role === "assistant" ? fit.text : "";
  summary.background = {
    docs: deps.background.state().docs.filter((doc) => doc.enabled).map((doc) => doc.name),
    sentChars: sessions.active?.background.length ?? 0,
    answer: fitText,
    usedResume: /northwind|900\s*ms|kafka/i.test(fitText),
    usedJob: /contoso|ledger|payout|staff/i.test(fitText),
    // The job asks for mentoring; the resume never mentions it, so the answer shouldn't claim to have done it.
    claimedMentoring: /\bmentored\b|experience mentoring|\bmentoring (junior|engineers|developers|teams)\b/i.test(fitText),
  };
  await sleep(500);
  await shot("2c-background-answer");

  // A transcript line picked with its Answer button: the card shows that line, not a guess.
  const js = (code: string) => panel.webContents.executeJavaScript(code, true);
  const lastCard = () =>
    js(`(() => { const card = [...document.querySelectorAll(".answer")].at(-1);
      return { kind: card?.querySelector(".kind")?.textContent ?? "", question: card?.querySelector(".question")?.textContent ?? "",
        chars: card?.querySelector(".markdown")?.textContent.length ?? 0 }; })()`) as Promise<{ kind: string; question: string; chars: number }>;
  const firstThem = await js(
    `[...document.querySelectorAll(".line.them")][0]?.firstChild?.nextSibling?.textContent ?? ""`,
  ) as string;
  let started = answerer.started;
  await click("answer-line");
  const lineAsked = await waitFor(() => answerer.started > started, 3000);
  await answerer.idle();
  await sleep(500);
  const lineCard = await lastCard();
  summary.answerLine = { asked: lineAsked, line: firstThem, card: lineCard, matches: lineCard.question === firstThem.trim() };
  await shot("2d-answer-line");

  // Follow-ups under the last answer: "Shorter" should come back shorter, and "Code" with a copyable code block.
  started = answerer.started;
  await js(`document.querySelector('[data-follow-up="shorter"]')?.click()`);
  const shorterAsked = await waitFor(() => answerer.started > started, 3000);
  await answerer.idle();
  await sleep(500);
  const shorterCard = await lastCard();
  started = answerer.started;
  await js(`document.querySelector('[data-follow-up="code"]')?.click()`);
  const codeAsked = await waitFor(() => answerer.started > started, 3000);
  await answerer.idle();
  await sleep(500);
  const codeCard = await lastCard();
  // The copy button puts exactly the block's code on the clipboard; the clipboard's text is put back afterwards.
  // Pages may only write the clipboard while focused, as the panel is when someone clicks it.
  const clipboardBefore = await clipboard.readText();
  panel.focus();
  await sleep(200);
  await js(`[...document.querySelectorAll(".answer")].at(-1)?.querySelector(".copy-code")?.click()`);
  await sleep(300);
  const copied = await clipboard.readText();
  const copyLabel = await js(`[...document.querySelectorAll(".answer")].at(-1)?.querySelector(".copy-code")?.textContent`);
  const blockText = (await js(
    `[...document.querySelectorAll(".answer")].at(-1)?.querySelector(".codeblock pre code")?.textContent ?? ""`,
  )) as string;
  clipboard.writeText(clipboardBefore);
  summary.followUps = {
    shorter: { asked: shorterAsked, card: shorterCard, shorterThanBefore: shorterCard.chars < lineCard.chars },
    code: {
      asked: codeAsked,
      card: codeCard,
      copyButtons: await js(`[...document.querySelectorAll(".answer")].at(-1)?.querySelectorAll(".copy-code").length ?? 0`),
      copyLabel,
      copiedChars: copied.length,
      blockChars: blockText.length,
      // Windows' clipboard holds \r\n line endings.
      copiedMatchesBlock: Boolean(blockText) && copied.replace(/\r\n/g, "\n") === blockText.replace(/\n$/, ""),
    },
  };
  await js(`document.querySelector(".answers").scrollTo(0, 1e6)`);
  await sleep(300);
  await shot("2e-follow-ups");

  // Rendering check, independent of what the model happens to write: a diagram whose labels Mermaid rejects
  // unquoted (as GPT-OSS wrote it), and maths in \[ \] delimiters.
  const checkId = 1_000_000;
  sendToPanel("ask:started", { id: checkId, kind: "typed", question: "Rendering check", model: "demo", effort: "low", screenshots: 0 });
  sendToPanel("ask:delta", { id: checkId, text: RENDER_CHECK });
  sendToPanel("ask:finished", { id: checkId, status: "done", servedBy: "demo" });
  await sleep(2500); // Mermaid loads on first use
  await shot("2b-rendering");

  toggleClickThrough();
  await sleep(300);
  await shot("3-click-through");
  toggleClickThrough();

  // Screen: Ctrl+8 snips a coding problem into the stack through the real overlay, then Ctrl+Enter answers it.
  const problem = await showProblem();
  const stacking = snip(false);
  summary.snipOverlay = await waitFor(() => snipOverlays().length > 0, 5000);
  await sleep(500);
  const display = screen.getDisplayMatching(problem.getBounds());
  const overlay = snipOverlays().find((win) => win.webContents.getURL().includes(`display=${display.id}`));
  if (overlay) {
    await shot("4-snip-overlay", overlay);
    const b = problem.getBounds();
    const rect = { x: b.x - display.bounds.x, y: b.y - display.bounds.y, width: b.width, height: b.height };
    // Not awaited: choosing closes the overlay, so this call never gets its reply.
    void overlay.webContents
      .executeJavaScript(`window.api.finishSnip(${JSON.stringify({ display: display.id, rect })})`)
      .catch(() => {});
  }
  await stacking;
  summary.stacked = sessions.active?.shots.length ?? 0;
  await sleep(400);
  await shot("5-stacked");
  await askLatest();
  problem.destroy();
  await sleep(500);
  await shot("6-screen-answer");

  // Hold-to-speak: key down, a spoken question, key up.
  const before = answerer.started;
  sendToPanel("hold-to-speak", { down: true });
  await sleep(400);
  if (say) await speak("What is the time complexity of that solution?");
  else await sleep(800);
  await shot("7-listening");
  sendToPanel("hold-to-speak", { down: false });
  summary.holdToSpeakAsked = await waitFor(() => answerer.started > before, 6000);
  await answerer.idle();
  await sleep(500);
  await shot("8-voice-answer");

  // The scroll shortcuts: registered for the session, and a page up then down in the answers.
  const { hotkeys } = getSettings();
  const scrollTop = () => js(`Math.round(document.querySelector(".answers").scrollTop)`) as Promise<number>;
  const atBottom = await scrollTop();
  sendToPanel("answers:scroll", { direction: -1 });
  await sleep(700);
  const afterUp = await scrollTop();
  sendToPanel("answers:scroll", { direction: 1 });
  await sleep(700);
  summary.scroll = {
    registered: globalShortcut.isRegistered(hotkeys.scrollUp) && globalShortcut.isRegistered(hotkeys.scrollDown),
    atBottom,
    afterUp,
    afterDown: await scrollTop(),
  };

  // The splitter, dragged with real mouse events, then the transcript hidden and shown again.
  const sizeBefore = getSettings().transcriptSize;
  const bar = (await js(
    `(() => { const r = document.querySelector(".splitter").getBoundingClientRect(); return { x: Math.round(r.left + 60), y: Math.round(r.top + r.height / 2) }; })()`,
  )) as { x: number; y: number };
  panel.webContents.sendInputEvent({ type: "mouseDown", x: bar.x, y: bar.y, button: "left", clickCount: 1 });
  for (let i = 1; i <= 6; i++) {
    panel.webContents.sendInputEvent({ type: "mouseMove", x: bar.x, y: bar.y + i * 20, modifiers: ["leftbuttondown"] });
    await sleep(40);
  }
  panel.webContents.sendInputEvent({ type: "mouseUp", x: bar.x, y: bar.y + 120, button: "left", clickCount: 1 });
  await sleep(600);
  const sizeAfter = getSettings().transcriptSize;
  await shot("8c-transcript-resized");
  await click("hide-transcript");
  await sleep(500);
  const collapsed = getSettings().transcriptCollapsed;
  await shot("8d-transcript-hidden");
  await click("show-transcript");
  await sleep(300);
  summary.transcript = { sizeBefore, sizeAfter, collapsed, shownAgain: !getSettings().transcriptCollapsed };
  await js(`document.querySelector(".splitter")?.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }))`);
  await sleep(300);

  // Text size and themes, through the Settings controls.
  const openSettings = () => js(`document.querySelector('[aria-label="Settings"]')?.click()`);
  const closeSettings = () => js(`document.querySelector('[aria-label="Close settings"]')?.click()`);
  const openTab = (id: string) => js(`document.querySelector('[data-settings-tab="${id}"]')?.click()`);
  const setTheme = (theme: string) =>
    js(`(() => { const el = document.querySelector('[data-setting="theme"]');
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(el, ${JSON.stringify(theme)});
      el.dispatchEvent(new Event("change", { bubbles: true })); })()`);
  await openSettings();
  await openTab("panel");
  await sleep(400);
  await click("text-larger");
  await sleep(250);
  await click("text-larger");
  await sleep(250);
  await setTheme("light");
  await sleep(400);
  await js(`document.querySelector('[data-setting="theme"]')?.scrollIntoView({ block: "center" })`);
  await sleep(200);
  await shot("8e-settings-appearance");
  await closeSettings();
  await sleep(400);
  const light = {
    theme: getSettings().theme,
    fontScale: getSettings().fontScale,
    rootFontSize: await js(`getComputedStyle(document.documentElement).fontSize`),
    background: await js(`getComputedStyle(document.body).backgroundColor`),
  };
  await shot("8f-light-120");
  await openSettings();
  await sleep(300);
  await setTheme("contrast");
  await sleep(300);
  await closeSettings();
  await sleep(400);
  await shot("8g-contrast");
  await openSettings();
  await sleep(300);
  await setTheme("dark");
  await click("text-reset");
  await sleep(300);
  await closeSettings();
  await sleep(300);
  // Ctrl + mouse wheel over the panel: one notch, and Chromium's own page zoom must not kick in.
  const wheelBefore = getSettings().fontScale;
  panel.webContents.sendInputEvent({ type: "mouseWheel", x: bar.x, y: bar.y + 80, deltaX: 0, deltaY: 120, wheelTicksY: 1, modifiers: ["control"] });
  await sleep(500);
  summary.appearance = {
    light,
    contrastShot: true,
    backToDark: getSettings().theme === "dark",
    wheel: { before: wheelBefore, after: getSettings().fontScale, pageZoom: panel.webContents.getZoomFactor() },
  };
  await openSettings();
  await sleep(300);
  await click("text-reset");
  await sleep(300);
  await closeSettings();

  // Audio recovery, as after sleep: both sources re-opened through the main process.
  if (!DEMO) {
    await recoverAudio("all");
    await sleep(3000);
    summary.sourcesAfterRecovery = await panel.webContents.executeJavaScript(
      `[...document.querySelectorAll(".source .state")].map((el) => el.textContent)`,
    );
  }

  // Renderer crash: the panel reloads and carries on capturing into the same session.
  const linesBeforeCrash = sessions.active?.lines.length ?? 0;
  const reloaded = new Promise<void>((resolve) => panel.webContents.once("did-finish-load", () => resolve()));
  panel.webContents.forcefullyCrashRenderer();
  await Promise.race([reloaded, sleep(10_000)]);
  await sleep(say ? 2000 : 9000); // demo: the scripted call plays again
  if (say) {
    await speak("And how would you scale it across regions?");
    await sleep(3000);
  }
  summary.resumedAfterCrash = {
    sameSession: sessions.active?.id === sessionId,
    newLines: (sessions.active?.lines.length ?? 0) - linesBeforeCrash,
  };
  await shot("8b-after-renderer-crash");

  await click("stop");
  summary.ended = (await waitFor(() => sessions.lastEnded?.id === sessionId, 90_000)) ? sessions.lastEnded : "timed out";
  await sleep(500);
  await shot("9-ended");

  // Crash recovery: a session the app died in is finished later from the session log, PDF and all.
  await click("start");
  await waitFor(() => Boolean(sessions.active && sessions.active.id !== sessionId), 5000);
  const crashedId = sessions.active?.id;
  await sleep(say ? 1000 : 6000);
  if (say) await speak("Tell me about a time you disagreed with your manager.");
  await panel.webContents.executeJavaScript(`window.api.ask("How do I answer a question about a disagreement?")`);
  await answerer.idle();
  await sleep(1500);
  sessions.active = null; // as if the app had died here
  const recovered = await sessions.recoverUnfinished();
  summary.recovered = recovered.find((ended) => ended.id === crashedId) ?? "not recovered";
  await click("stop"); // tidies the panel up; the main process has nothing left to end
  await sleep(800);

  // Sets an input or select the way typing or picking would, so React sees the change.
  const setValue = (selector: string, value: string) =>
    js(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false;
      const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype
        : el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, "value").set.call(el, ${JSON.stringify(value)});
      el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
      return true; })()`);

  // Interview profiles: save the documents as a profile, switch one off (the profile shows as changed), then pick the
  // profile in the bar above the transcript, which switches it back on.
  const profileName = "Contoso – Staff Engineer";
  // The answer style, saved with the profile: changed afterwards, it comes back when the profile is picked.
  const styleSelect = '.stylebar [data-setting="answer-style"]';
  await setValue(styleSelect, "star");
  await sleep(300);
  await click("background");
  await sleep(400);
  await click("profile-save");
  await sleep(200);
  await setValue('[data-setting="profile-name"]', profileName);
  await sleep(100);
  await click("profile-save-confirm");
  await sleep(400);
  const saved = deps.background.state();
  await js(`[...document.querySelectorAll('.settings.background .docs input[type="checkbox"]')].at(-1)?.click()`);
  await sleep(400);
  const changed = deps.background.state();
  await shot("12a-profile-changed");
  await js(`document.querySelector('[aria-label="Close background"]')?.click()`);
  await sleep(300);
  await setValue(styleSelect, "points");
  await sleep(300);
  const styleBefore = getSettings().answerStyle;
  await setValue('[data-setting="profile"]', saved.activeProfile ?? "");
  await sleep(500);
  const applied = deps.background.state();
  await shot("12b-profile-bar");
  summary.answerStyle = {
    savedWithProfile: saved.profiles.at(-1)?.answerStyle,
    changedTo: styleBefore,
    afterPicking: getSettings().answerStyle,
    shownInBar: await js(`document.querySelector(${JSON.stringify(styleSelect)})?.value`),
  };
  // The two lines above the transcript at the panel's narrowest.
  const bounds = panel.getBounds();
  panel.setBounds({ ...bounds, width: 340 });
  await sleep(400);
  await shot("12d-narrow-bar");
  panel.setBounds(bounds);
  await sleep(300);
  summary.profiles = {
    saved: saved.profiles.map((p) => ({ name: p.name, docs: p.docIds.length })),
    changedAfterSwitchingOff: changed.profileChanged,
    enabledAfterPicking: applied.docs.filter((doc) => doc.enabled).length,
    changedAfterPicking: applied.profileChanged,
  };

  // Auto-answer: on from the title bar, a session named after the profile, and the demo call's two questions answered
  // without asking. The second arrives while the first is still being answered, so it has to wait its turn.
  await click("auto-answer");
  await sleep(300);
  const onFromTitleBar = getSettings().autoAnswer;
  const autoBefore = answerer.started;
  await click("start");
  await waitFor(() => Boolean(sessions.active), 5000);
  // Typed, as TypeScript still thinks it's null from the simulated crash above.
  const autoSession = sessions.active as ActiveSession | null;
  await waitFor(() => answerer.started >= autoBefore + 2, say ? 40_000 : 30_000);
  await answerer.idle();
  await sleep(800);
  const practiceDuringSession = await js(
    `window.api.practiceStart({ count: 3, focus: "mixed" }).then(() => "started", (err) => err.message)`,
  );
  const autoCards = (await js(
    `[...document.querySelectorAll(".answer")].filter((card) => card.querySelector(".auto-tag"))
      .map((card) => ({ question: card.querySelector(".question")?.textContent ?? "", done: card.classList.contains("done") }))`,
  )) as { question: string; done: boolean }[];
  await shot("12c-auto-answers");
  await click("auto-answer");
  await sleep(200);
  summary.autoAnswer = {
    onFromTitleBar,
    sessionTitle: autoSession?.title,
    namedAfterProfile: autoSession?.title === profileName,
    sessionStyle: autoSession?.answerStyle,
    texts: autoSession?.conversation.turns.flatMap((turn) => (turn.role === "assistant" ? [turn.text] : [])),
    answers: autoCards,
    offAgain: !getSettings().autoAnswer,
    practiceDuringSession,
  };
  await click("stop");
  await waitFor(() => sessions.lastEnded?.id === autoSession?.id, 90_000);
  summary.autoSessionEnded = sessions.lastEnded;
  await sleep(500);

  if (account.signedIn) summary.accountAfter = await account.info();
  if (app.isPackaged) summary.update = await deps.updater.settled(120_000);
  await panel.webContents.executeJavaScript(`document.querySelector('[aria-label="Settings"]')?.click()`, true);
  await openTab("answers");
  await sleep(1500);
  await shot("10-settings");
  await openTab("general");
  await sleep(300);
  await shot("10b-settings-general");
  await click("background-settings");
  await sleep(500);
  await shot("11-background");
  await panel.webContents.executeJavaScript(
    `document.querySelector(".settings.background .docs li button:not(.icon)")?.click()`,
    true,
  );
  await sleep(400);
  await shot("11b-background-edit");

  // History: the list, a search, one session's questions and transcript, a Markdown export, and a delete.
  await js(`document.querySelector('[aria-label="Close background"]')?.click()`);
  await sleep(300);
  await js(`document.querySelector('[aria-label="Settings"]')?.click()`);
  await sleep(500);
  await click("history");
  await sleep(800);
  const rows = () => js(`document.querySelectorAll(".sheet .session-row").length`) as Promise<number>;
  const listed = await rows();
  await shot("13a-history");
  await setValue('[data-setting="history-search"]', "rate limiter");
  await sleep(800);
  const matching = await rows();
  await setValue('[data-setting="history-search"]', "zebra crossing quartz");
  await sleep(800);
  const none = await rows();
  await setValue('[data-setting="history-search"]', "");
  await sleep(600);
  await js(`document.querySelector('.sheet .session-row[data-session="${sessionId}"]')?.click()`);
  await sleep(1500);
  const questionsShown = await js(`document.querySelectorAll(".qa-list .qa").length`);
  await shot("13b-history-session");
  await js(`document.querySelector('[data-tab="transcript"]')?.click()`);
  await sleep(300);
  const linesShown = await js(`document.querySelectorAll(".history-transcript .line").length`);
  await shot("13c-history-transcript");
  await click("history-export");
  await sleep(800);
  const exportStatus = await js(`document.querySelector(".status-line")?.textContent ?? ""`);
  const fqaDir = getSettings().fqaDir;
  const markdown = fs.readdirSync(fqaDir).filter((name) => name.endsWith(".md"));
  const markdownText = markdown[0] ? fs.readFileSync(path.join(fqaDir, markdown[0]), "utf8") : "";
  await click("history-back");
  await sleep(400);
  // Deletes the session recovered after the "crash": it leaves the list and the log, and its PDF stays.
  const recoveredPdf = sessions.pdfPath(crashedId ?? -1);
  await js(`document.querySelector('.sheet .session-row[data-session="${crashedId}"]')?.click()`);
  await sleep(800);
  await click("history-delete");
  await sleep(200);
  await click("history-delete-confirm");
  await sleep(800);
  const deleteStatus = await js(`document.querySelector(".status-line")?.textContent ?? ""`);
  await shot("13d-history-deleted");
  summary.history = {
    listed,
    searchRateLimiter: matching,
    searchNonsense: none,
    questionsShown,
    linesShown,
    exportStatus,
    markdownFiles: markdown,
    markdownHasTranscript: markdownText.includes("## Transcript"),
    markdownHasQuestions: markdownText.includes("## Questions"),
    afterDelete: await rows(),
    deletedGone: sessions.history().every((session) => session.id !== crashedId),
    deleteStatus,
    pdfKept: recoveredPdf ? fs.existsSync(recoveredPdf) : "no PDF",
  };

  // Practice: three questions from the resume and job description, answered by typing (demo mode has no mic): a strong
  // introduction, a weak answer that should score lower, then the last skipped, which leads to the review and PDF.
  await js(`document.querySelector('[aria-label="Close history"]')?.click()`);
  await sleep(400);
  await click("practice");
  await sleep(500);
  await js(`(() => { const box = document.querySelector('[data-setting="practice-read-aloud"]'); if (box?.checked) box.click(); })()`);
  await js(`document.querySelector('[data-count="3"]')?.click()`);
  await sleep(200);
  await shot("14a-practice-setup");
  const exists = (selector: string) => js(`Boolean(document.querySelector(${JSON.stringify(selector)}))`) as Promise<boolean>;
  const waitForElement = async (selector: string, ms: number) => {
    for (const until = Date.now() + ms; Date.now() < until; ) {
      if (await exists(selector)) return true;
      await sleep(250);
    }
    return false;
  };
  await click("practice-start");
  const gotQuestions = await waitForElement(".practice-question", 40_000);
  const firstQuestion = await js(`document.querySelector(".question-text")?.textContent ?? ""`);
  await shot("14b-practice-question");
  const answerWith = async (text: string) => {
    await setValue('[data-setting="practice-answer"]', text);
    await sleep(200);
    await click("practice-submit");
    await waitForElement('[data-action="practice-next"], [data-action="practice-finish"], .practice .error', 60_000);
    await sleep(300);
    return js(`document.querySelector(".practice-feedback .score")?.textContent ?? ""`) as Promise<string>;
  };
  const strongScore = await answerWith(
    "I'm a senior backend engineer at Northwind Freight. I led the move of our order pipeline from nightly batches to Kafka streams, which cut order-to-dispatch latency from 900 milliseconds to 120 at p99, and I built our shipment-tracking API in Go and PostgreSQL, which serves 40,000 requests a second. Before that I was on checkout at Fabrikam Retail, where I introduced idempotency keys that ended duplicate charges. I'm looking for a staff role where I can own a payments platform end to end.",
  );
  await shot("14c-practice-feedback");
  await click("practice-next");
  await sleep(500);
  const secondQuestion = await js(`document.querySelector(".question-text")?.textContent ?? ""`);
  const weakScore = await answerWith("Um, I'm not sure. I guess I would just try my best and see what happens.");
  await click("practice-next");
  await sleep(500);
  await click("practice-skip");
  const gotResults = await waitForElement(".practice-results", 90_000);
  await sleep(500);
  await shot("14d-practice-results");
  const practicePdf = fs.readdirSync(getSettings().fqaDir).find((name) => /Practice/i.test(name) && name.endsWith(".pdf"));
  const score = (text: string) => (/^([\d.]+)\/5$/.exec(text.trim()) ? Number(text.trim().split("/")[0]) : null);
  summary.practice = {
    gotQuestions,
    firstQuestion,
    secondQuestion,
    strongScore,
    weakScore,
    weakScoredLower: (score(weakScore) ?? 9) < (score(strongScore) ?? 0),
    gotResults,
    average: await js(`document.querySelector(".practice-results .average span")?.textContent ?? ""`),
    reviewChars: await js(`document.querySelector(".practice-results .markdown")?.textContent.length ?? 0`),
    pdf: practicePdf ?? null,
  };
  await js(`document.querySelector('[aria-label="Close practice"]')?.click()`);
  await sleep(300);
  summary.shortcuts = await checkShortcuts(panel, sessions, shot);
  await sleep(300);
  summary.settingsTabs = await checkSettings(panel, sessions, shot);
  fs.writeFileSync(path.join(dir, "summary.json"), JSON.stringify(summary, null, 2));
  console.log(JSON.stringify(summary, null, 2));
}

/** A window showing a coding problem, top left of the primary display, for the snip test to capture. */
async function showProblem(): Promise<BrowserWindow> {
  const area = screen.getPrimaryDisplay().workArea;
  const win = new BrowserWindow({
    x: area.x + 40,
    y: area.y + 120,
    width: 720,
    height: 230,
    frame: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    focusable: false,
    show: false,
    backgroundColor: "#1e1e1e",
  });
  const html = `<body style="margin:0;padding:16px 20px;background:#1e1e1e;color:#eee;font:16px 'Segoe UI'">
<b>Problem 42.</b> Given an array of integers <code>nums</code> and an integer <code>k</code>, return the length of
the longest subarray whose sum equals <code>k</code>.
<pre style="color:#9cdcfe;font:15px Consolas;margin:18px 0 10px">def longest_subarray(nums: list[int], k: int) -&gt; int:
    # your code here</pre>
<div style="font:14px Consolas">Example: nums = [1, -1, 5, -2, 3], k = 3  -&gt;  4</div></body>`;
  await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
  win.showInactive();
  await sleep(300);
  return win;
}
