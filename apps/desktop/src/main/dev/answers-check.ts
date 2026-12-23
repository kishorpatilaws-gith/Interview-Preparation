import type { Turn } from "@interview-assistance/llm";
import type { BrowserWindow } from "electron";
import type { Background } from "../background";
import type { Answerer } from "../llm/answerer";
import { buildUserTurn, hasStories, systemPrompt } from "../llm/prompt";
import type { Sessions } from "../sessions";
import { getSettings } from "../settings";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** A user turn's text parts. */
const texts = (turn: Turn): string[] =>
  turn.role === "user" ? turn.parts.filter((part): part is string => typeof part === "string") : [];

export interface AnswersDeps {
  background: Background;
  answerer: Answerer;
  askLatest(): Promise<void>;
}

// The same made-up person as the full autorun. The stories' details (a one-week prototype, 212 refunds) appear
// nowhere else, so an answer that has them told a story.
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
const TEAMMATE = {
  name: "Disagreed with a teammate on a design",
  text: [
    "Situation: at Northwind, a teammate wanted to keep the nightly batch for order exports; I wanted Kafka streams.",
    "Task: we had to pick one before the Q3 freight peak.",
    "Action: I built a one-week prototype on a copy of real traffic, and we compared p99 latency together with our lead.",
    "Result: latency fell from 900 ms to 120 ms; my teammate co-owned the rollout and we shipped two weeks before the peak.",
  ].join("\n"),
};
const INCIDENT = {
  name: "Handled a production incident",
  text: [
    "Black Friday 2022 at Fabrikam: after a retry storm, checkout double-charged about 1 in 500 customers.",
    "I was on call. Paused the retry worker, traced it to the payment call having no idempotency, shipped idempotency keys behind a flag within 3 hours.",
    "Duplicate charges went to zero; we refunded 212 customers the same day and added a retry-budget alert.",
  ].join("\n"),
};
const INSTRUCTIONS = 'Prefer AWS examples where they fit. Start every answer with the words "Short version:".';

/** Adds the made-up resume and job description, if there's no background yet, and reloads the panel to show them. */
export async function seedBackground(panel: BrowserWindow, background: Background): Promise<void> {
  if (background.state().docs.length) return;
  background.add("Resume", "me", RESUME, null);
  background.add("Contoso job description", "role", JOB, null);
  await panel.webContents.executeJavaScript("location.reload()", true);
  await sleep(1500);
}

/** The questions the model part asks, as Them, and what each answer should show. */
const QUESTIONS = [
  { id: "teammate", text: "Tell me about a time you disagreed with a teammate. How did you handle it?" },
  { id: "incident", text: "Can you tell me about a production incident you handled?" },
  { id: "deadline", text: "Tell me about a time you missed a deadline." },
  { id: "coding", text: "Write a function that checks whether a string is a palindrome." },
  { id: "concept", text: "What's the difference between a process and a thread?" },
] as const;

/**
 * Batch 1 of the competitor plan: stories, the user's instructions and the Adaptive answer style. The panel part needs
 * no model: a story added through the Background sheet, instructions typed in Settings, Adaptive picked, all saved with a
 * profile and captured by a session, and the prompts they make. With IA_AUTORUN_MODELS=1 it also asks five questions
 * as Them and ends the session (six model calls with the recap). IA_AUTORUN_ONLY=answers runs just this.
 */
export async function checkAnswers(
  panel: BrowserWindow,
  sessions: Sessions,
  shot: (name: string) => Promise<string>,
  deps: AnswersDeps,
): Promise<Record<string, unknown>> {
  const { background, answerer } = deps;
  const js = (code: string) => panel.webContents.executeJavaScript(code, true);
  const click = async (selector: string) => {
    await js(`document.querySelector(${JSON.stringify(selector)})?.click()`);
    await sleep(350);
  };
  // As typing or picking would, so React sees the change.
  const setValue = (selector: string, value: string) =>
    js(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false;
      const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype
        : el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, "value").set.call(el, ${JSON.stringify(value)});
      el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
      return true; })()`) as Promise<boolean>;
  const result: Record<string, unknown> = {};

  // A fresh run starts in the first-run setup.
  await click('[data-action="setup-skip"]');

  // A resume and a job description, as the user would have.
  await seedBackground(panel, background);
  const noStories = background.compose();

  // Stories: one through the sheet, as a user adds one, and one more straight into the store.
  await click('[data-action="background"]');
  await click('[data-action="story-add"]');
  const editor: Record<string, unknown> = {
    title: await js(`document.querySelector(".settings.background h2")?.textContent`),
    kind: await js(`document.querySelector('[data-setting="doc-kind"]')?.value`),
    placeholder: String(await js(`document.querySelector('[data-setting="doc-text"]')?.placeholder ?? ""`)).slice(0, 60),
  };
  await setValue('[data-setting="doc-name"]', TEAMMATE.name);
  await setValue('[data-setting="doc-text"]', TEAMMATE.text);
  await sleep(200);
  await shot("30a-story-editor");
  await click('[data-action="doc-save"]');
  // The second one through "Paste text", switched to a story in the editor.
  await js(`[...document.querySelectorAll(".settings.background .row button")].find((b) => b.textContent === "Paste text…")?.click()`);
  await sleep(350);
  await setValue('[data-setting="doc-kind"]', "story");
  await setValue('[data-setting="doc-name"]', INCIDENT.name);
  await setValue('[data-setting="doc-text"]', INCIDENT.text);
  await sleep(200);
  const switchedTitle = await js(`document.querySelector(".settings.background h2")?.textContent`);
  await click('[data-action="doc-save"]');
  editor.switchedTitle = switchedTitle;
  const sheet = (await js(`(() => {
    const group = document.querySelector('[data-group="story"]');
    return { stories: [...(group?.querySelectorAll(".doc-name") ?? [])].map((el) => el.textContent),
      budgets: [...document.querySelectorAll(".settings.background .budget")].map((el) => el.textContent) };
  })()`)) as { stories: string[]; budgets: string[] };
  await shot("30b-stories-sheet");
  await click('[aria-label="Close background"]');
  const composed = background.compose();
  result.stories = {
    editor,
    sheet,
    bar: await js(`document.querySelector(".bgbar .bg-summary")?.textContent`),
    state: { storyUsed: background.state().storyUsed, storyLimit: background.state().storyLimit },
    composedHasSection: hasStories(composed),
    storyTags: composed.match(/<story name="[^"]*">/g),
    // A session without stories sends exactly what it did before there were stories.
    unchangedWithout: composed.startsWith(noStories) && !hasStories(noStories),
  };

  // Instructions, typed in Settings → Answers and saved when the box loses focus.
  await click('[aria-label="Settings"]');
  await click('[data-settings-tab="answers"]');
  await js(`document.querySelector('[data-setting="instructions"]')?.focus()`);
  await setValue('[data-setting="instructions"]', "Draft that gets replaced.");
  await js(`document.querySelector('[data-setting="instructions"]')?.blur()`);
  await sleep(300);
  const afterBlur = getSettings().instructions;
  // Closed while still in the box: saved as Settings goes away.
  await js(`document.querySelector('[data-setting="instructions"]')?.focus()`);
  await setValue('[data-setting="instructions"]', INSTRUCTIONS);
  await sleep(200);
  await shot("30c-instructions");
  await click('[aria-label="Close settings"]');
  const afterClose = getSettings().instructions;

  // Adaptive, picked in the bar above the transcript.
  await setValue('.stylebar [data-setting="answer-style"]', "adaptive");
  await sleep(300);
  const styleBar = await js(`document.querySelector(".stylebar .bg-summary")?.textContent`);
  await shot("30d-auto-style");

  // Saved with a profile: changed afterwards, both come back when the profile is picked.
  await click('[data-action="background"]');
  await click('[data-action="profile-save"]');
  await setValue('[data-setting="profile-name"]', "Contoso – Staff Engineer");
  await sleep(100);
  await click('[data-action="profile-save-confirm"]');
  await click('[aria-label="Close background"]');
  const profile = background.state().profiles.at(-1);
  await js(`window.api.updateSettings({ instructions: "Something else.", answerStyle: "concise" })`);
  await setValue('[data-setting="profile"]', profile?.id ?? "");
  await sleep(500);
  result.settings = {
    afterBlur,
    afterClose,
    styleBar,
    savedWithProfile: { instructions: profile?.instructions, answerStyle: profile?.answerStyle },
    afterPicking: { instructions: getSettings().instructions, answerStyle: getSettings().answerStyle },
  };

  // A session captures all three as it starts, and its prompts carry them.
  sessions.start();
  const session = sessions.active!;
  const system = systemPrompt(session.background, session.answerStyle, session.instructions);
  const reminders = texts(buildUserTurn([], "latest", null, [], session.background)).slice(-2);
  result.session = {
    answerStyle: session.answerStyle,
    instructions: session.instructions,
    hasStories: hasStories(session.background),
    // Where each section opens (a tag on its own line; the intros name them mid-sentence).
    promptOrder: ["<user_instructions>", "<about_user>", "<about_role>", "<my_stories>"].map((tag) =>
      system.indexOf(`\n${tag}\n`),
    ),
    storiesIntro: system.includes("<my_stories> holds stories"),
    autoShape: system.includes("shaped by what it asks"),
    reminders,
    // The same prompt without stories or instructions keeps its old shape.
    withoutBoth: {
      noInstructions: !systemPrompt(noStories, "adaptive").includes("<user_instructions>"),
      oldIntro: systemPrompt(noStories, "adaptive").includes("It is the only source"),
      oldReminder: texts(buildUserTurn([], "latest", null, [], noStories))
        .at(-1)
        ?.startsWith("(Asked about something they've done, with no example"),
    },
  };

  if (process.env.IA_AUTORUN_MODELS !== "1") {
    sessions.active = null; // left unfinished, in this run's own data; no recap, so no model call
    return result;
  }

  // Five questions from Them, each answered as Ctrl+Enter would.
  const answers: Record<string, unknown> = {};
  for (const [i, question] of QUESTIONS.entries()) {
    sessions.updateLine({ key: `them-${i}`, speaker: "them", text: question.text, done: true });
    const before = session.conversation.turns.length;
    await deps.askLatest();
    await answerer.idle();
    const last = session.conversation.turns.at(-1);
    const text = session.conversation.turns.length > before && last?.role === "assistant" ? last.text : "";
    answers[question.id] = {
      text,
      startsAsInstructed: /^\**short version:?\**/i.test(text.trim()),
      star: /\*\*Situation\*\*/.test(text) && /\*\*Result\*\*/.test(text),
      placeholders: (text.match(/\[[^\]\n]{3,}\]/g) ?? []).length,
      code: text.includes("```"),
      complexity: /O\([^)]+\)/.test(text),
      teammateStory: /prototype|120 ms/i.test(text),
      incidentStory: /212|Black Friday|retry/i.test(text),
    };
    await sleep(500);
  }
  await shot("30e-answers");
  result.answers = answers;
  result.ended = await sessions.end();
  return result;
}
