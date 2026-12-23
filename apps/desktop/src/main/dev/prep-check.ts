import fs from "node:fs";
import path from "node:path";
import { app, type BrowserWindow } from "electron";
import type { JsonRequest } from "@interview-assistance/llm";
import type { Background } from "../background";
import { callStats, debriefOf, mentions } from "../debrief";
import { providerFor } from "../llm/providers";
import { checked as checkedRecap } from "../recap";
import type { Sessions } from "../sessions";
import { getSettings } from "../settings";
import type { LineRecord } from "../store";
import { findModel, type SessionDetail } from "../../shared/types";
import { seedBackground } from "./answers-check";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export interface PrepDeps {
  background: Background;
}

/** What the model would send back, for a run with no model calls. */
const CANNED_PREP = {
  focus: "Contoso wants a staff engineer who can own payments reliability. Lead with the Kafka migration and idempotency work.",
  questions: [
    { category: "Introduction", question: "Walk me through your background.", why: "Every interview opens this way.", answer: "I'm a senior backend engineer at Northwind Freight…", needsStory: false, story: null },
    { category: "Experience", question: "Tell me about the Kafka migration at Northwind.", why: "The job needs Kafka; your resume leads with it.", answer: "We moved the order pipeline from nightly batches to Kafka streams; p99 fell from 900 ms to 120 ms.", needsStory: false, story: null },
    { category: "Behavioral", question: "Tell me about a time you disagreed with a teammate.", why: "Staff engineers settle design disagreements.", answer: "**Situation** [what you disagreed about]\n\n**Task** [what was at stake]\n\n**Action** [what you did]\n\n**Result** [how it ended]", needsStory: true, story: "Disagreed with a teammate" },
    { category: "Technical", question: "How would you make payouts idempotent?", why: "You'd design the payouts service.", answer: "With idempotency keys, as I did for checkout at Fabrikam…", needsStory: false, story: null },
  ],
  gaps: ["Mentoring six engineers: your resume doesn't mention mentoring. Say how you'd approach it, without claiming you have."],
  toAsk: ["What's behind the 99.99% target for payouts?", "How do the ledger and payouts teams split the work?"],
};

const CANNED_RECAP = {
  title: "Contoso staff engineer interview",
  summary: "Three questions on Kafka, idempotency and ledgers.",
  questions: [
    { category: "Experience", question: "Tell me about the Kafka migration.", at: "00:10", youSaid: "Moved batches to Kafka; latency 900 to 120 ms.", assistantAnswer: null, suggestedAnswer: "…", feedback: "Clear result with numbers; say what you owned.", score: 4 },
    { category: "Technical", question: "How do you stop double charges?", at: "00:20", youSaid: "Idempotency keys at Fabrikam.", assistantAnswer: null, suggestedAnswer: "…", feedback: "Right idea; explain where the keys are stored.", score: 3 },
    { category: "Experience", question: "Have you worked on a ledger?", at: "00:30", youSaid: null, assistantAnswer: null, suggestedAnswer: "…", feedback: "Should be dropped: no reply.", score: 2 },
  ],
  strengths: ["Concrete numbers"],
  improve: ["Fewer fillers", "Say what you owned"],
  // "Kafka" was said and Kubernetes is from the resume, so the debrief drops both.
  missedKeywords: ["Kafka", "ledger design", "mentoring", "Kubernetes"],
};

/** A short interview, with fillers, typed straight into the session as if Deepgram had heard it. */
const EXCHANGE: [them: string, you: string][] = [
  [
    "Tell me about the Kafka migration you led at Northwind.",
    "Um, so basically we moved the order pipeline from nightly batches to Kafka streams, and, uh, latency went from 900 milliseconds to 120 at p99.",
  ],
  [
    "How do you make sure payments aren't charged twice?",
    "Uh, I mean, at Fabrikam I added idempotency keys on checkout, you know, so a retried request returns the first result instead of charging again.",
  ],
  [
    "Have you worked on a ledger or on payouts?",
    "Not directly, um, but I'd start from double-entry bookkeeping and make every write idempotent, kind of like the checkout work.",
  ],
];

const line = (speaker: "you" | "them", text: string, atS: number, endS: number | null): LineRecord => ({
  speaker,
  text,
  atMs: atS * 1000,
  endMs: endS === null ? null : endS * 1000,
});

/**
 * Batch 3 of the competitor plan: the prep sheet and the debrief. The counting and the checks on model output run
 * with no model. The panel part writes a prep sheet, follows its "Write story…" to the story editor and back, then has
 * a short call and reads its debrief in History. With no model the provider's JSON call is stood in for; with
 * IA_AUTORUN_MODELS=1 the sheet is written twice (before and after the story) and the recap is real: three calls.
 * IA_AUTORUN_ONLY=prep.
 */
export async function checkPrep(
  panel: BrowserWindow,
  sessions: Sessions,
  shot: (name: string) => Promise<string>,
  deps: PrepDeps,
): Promise<Record<string, unknown>> {
  const js = (code: string) => panel.webContents.executeJavaScript(code, true);
  const click = async (selector: string) => {
    await js(`document.querySelector(${JSON.stringify(selector)})?.click()`);
    await sleep(350);
  };
  const setValue = (selector: string, value: string) =>
    js(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false;
      const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, "value").set.call(el, ${JSON.stringify(value)});
      el.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
  const waitFor = async (code: string, ms: number) => {
    for (const until = Date.now() + ms; Date.now() < until; await sleep(250)) if (await js(code)) return true;
    return false;
  };
  const models = process.env.IA_AUTORUN_MODELS === "1";
  const result: Record<string, unknown> = { models };

  // --- Counting, with no model ---
  const timed = [
    line("them", "Tell me about yourself.", 0, 2),
    line("you", "Um, so basically I'm a backend engineer, you know, working on payments.", 3, 7),
    line("you", "Uh, I mean I've led the Kafka migration at Northwind.", 8, 12),
    line("them", "Great. Walk me through the migration.", 13, 15),
    line("you", "Sure. We had nightly batches and the orders waited hours for them.", 16, 80),
    line("you", "So we moved to streams, partitioned by order, and latency fell a lot.", 81, 150),
  ];
  const old = timed.map((l) => ({ ...l, endMs: null }));
  result.stats = { timed: callStats(timed), withoutEndTimes: callStats(old), nothing: callStats([]) };
  const recapWithDebrief = checkedRecap(CANNED_RECAP, 0);
  result.recapChecks = {
    // Saved before debriefs: none of the new fields.
    old: checkedRecap({ title: "t", summary: "s", questions: [{ category: "C", question: "Q?", at: "00:01", youSaid: "x", assistantAnswer: null, suggestedAnswer: "y" }] }, 0),
    feedbackWithoutReply: recapWithDebrief.questions[2],
    outOfRange: checkedRecap({ ...CANNED_RECAP, questions: [{ ...CANNED_RECAP.questions[0], score: 7 }] }, 0).questions[0].score,
    missedAfterFilter: debriefOf(
      timed,
      recapWithDebrief,
      "<about_user>\n<document>Skills: Go, Kafka, Kubernetes.</document>\n</about_user>\n<about_role>\n<document>Design the ledger, mentor six engineers. Go, Kafka and PostgreSQL.</document>\n</about_role>",
    )?.missedKeywords,
    mentions: {
      mentoringInMentor: mentions("mentor six engineers", "mentoring"),
      goInGood: mentions("a good design", "Go"),
      goInGo: mentions("Go, Kafka", "Go"),
      uptime: mentions("for 99.99% uptime.", "99.99% uptime"),
      idempotency: mentions("make every write idempotent", "idempotency"),
    },
  };

  // --- The prep sheet ---
  const recapModel = findModel(getSettings().recapModel.model)!;
  const provider = providerFor(recapModel.provider);
  const realJson = provider.json.bind(provider);
  const calls: string[] = [];
  provider.json = async (request: JsonRequest) => {
    calls.push(request.schemaName);
    if (models) return realJson(request);
    return request.schemaName === "interview_prep" ? CANNED_PREP : CANNED_RECAP;
  };

  try {
    await click('[data-action="setup-skip"]');
    await seedBackground(panel, deps.background);
    await click('[data-action="prep"]');
    await sleep(500);
    result.intro = {
      shown: await js(`Boolean(document.querySelector(".sheet.prep [data-action='prep-create']"))`),
      basedOn: await js(`document.querySelector(".sheet.prep .field small")?.textContent`),
    };
    await shot("50a-prep-intro");
    await click('[data-action="prep-create"]');
    const written = await waitFor(`document.querySelectorAll(".prep-q").length > 0`, 180_000);
    const firstNeedsStory = `document.querySelector(".prep-q[data-needs-story]")`;
    await js(`[...document.querySelectorAll(".prep-q")].slice(0, 2).forEach((d) => (d.open = true)); ${firstNeedsStory}?.setAttribute("open", "")`);
    await sleep(300);
    const sheet = () =>
      js(`(() => ({
        title: document.querySelector(".sheet.prep h2")?.textContent,
        questions: [...document.querySelectorAll(".prep-q")].map((d) => ({
          question: d.querySelector("summary span")?.textContent,
          needsStory: d.hasAttribute("data-needs-story"),
          fromStory: [...d.querySelectorAll("small")].map((s) => s.textContent).find((t) => t.startsWith("From your story")) ?? null,
        })),
        gaps: [...document.querySelectorAll('[data-list="gaps"] li')].map((li) => li.textContent),
        toAsk: [...document.querySelectorAll('[data-list="to-ask"] li')].map((li) => li.textContent),
        stale: Boolean(document.querySelector('[data-notice="prep-stale"]')),
        storiesNotice: document.querySelector('[data-notice="prep-stories"]')?.textContent ?? null,
        pdfButton: Boolean(document.querySelector('[data-action="prep-pdf"]')),
        error: document.querySelector(".sheet.prep .error")?.textContent ?? null,
      }))()`);
    const first = (await js("window.api.prepGet()")) as { pdfPath: string | null } | null;
    result.prep = { written, shown: await sheet(), pdfPath: first?.pdfPath, pdfExists: Boolean(first?.pdfPath && fs.existsSync(first.pdfPath)) };
    await shot("50b-prep-sheet");
    await js(`document.querySelector(".sheet.prep .sheet-body").scrollTop = 1e6`);
    await sleep(300);
    await shot("50c-prep-end");

    // "Write story…": the story editor opens on a new story named for the question, and saving goes back to the sheet.
    await js(`${firstNeedsStory}?.querySelector('[data-action="prep-write-story"]')?.click()`);
    await sleep(500);
    result.storyEditor = {
      title: await js(`document.querySelector(".settings.background h2")?.textContent`),
      name: await js(`document.querySelector('[data-setting="doc-name"]')?.value`),
      kind: await js(`document.querySelector('[data-setting="doc-kind"]')?.value`),
      forQuestion: await js(`document.querySelector("[data-for-question]")?.textContent`),
    };
    await shot("50d-story-editor");
    await setValue(
      '[data-setting="doc-text"]',
      [
        "Situation: at Northwind, a teammate wanted to keep the nightly batch for order exports while I wanted to move them onto the Kafka stream.",
        "Task: we had to agree before the Q3 freeze, two weeks away.",
        "Action: I wrote a one-page comparison with the replay cost, ran both for a week on a copy of the data, and we reviewed the numbers together.",
        "Result: the stream version used 30% less compute; my teammate proposed the cut-over plan himself, and we shipped it before the freeze.",
      ].join("\n"),
    );
    await click('[data-action="doc-save"]');
    await sleep(600);
    result.afterStory = {
      backgroundSheetOpen: await js(`Boolean(document.querySelector(".settings.background"))`),
      prepSheetOpen: await js(`Boolean(document.querySelector(".sheet.prep"))`),
      stories: deps.background.state().docs.filter((d) => d.kind === "story").map((d) => d.name),
      stale: await js(`Boolean(document.querySelector('[data-notice="prep-stale"]'))`),
    };
    await js(`document.querySelector(".sheet.prep .sheet-body").scrollTop = 0`);
    await sleep(300);
    await shot("50e-prep-stale");

    // With a model, again: the question the story answers should now tell it.
    if (models) {
      await click('.sheet.prep [data-action="prep-create"]');
      await waitFor(`!document.querySelector(".sheet.prep [data-action='prep-create'][disabled]") && document.querySelectorAll(".prep-q").length > 0`, 180_000);
      await js(`[...document.querySelectorAll(".prep-q")].forEach((d) => (d.open = d.querySelector("summary span")?.textContent.includes("disagree") ?? false))`);
      await sleep(300);
      result.again = await sheet();
      await shot("50f-prep-again");
    }

    // Kept: closed and opened again, it's the same sheet.
    await click('[aria-label="Close prep"]');
    await click('[data-action="prep"]');
    await sleep(600);
    result.reopened = { ...(await sheet()), file: fs.existsSync(path.join(app.getPath("userData"), "prep.json")) };
    await click('[aria-label="Close prep"]');

    // --- A short call, and its debrief ---
    await click('[data-action="start"]');
    for (let i = 0; i < 50 && !sessions.active; i++) await sleep(100);
    const session = sessions.active;
    if (!session) throw new Error("The session didn't start.");
    await sleep(9000); // the demo script's own lines
    for (const [i, [them, you]] of EXCHANGE.entries()) {
      sessions.updateLine({ key: `check-them-${i}`, speaker: "them", text: them, done: true });
      await sleep(500);
      sessions.updateLine({ key: `check-you-${i}`, speaker: "you", text: you.split(" ").slice(0, 4).join(" "), done: false });
      await sleep(7000); // about 170 words a minute
      sessions.updateLine({ key: `check-you-${i}`, speaker: "you", text: you, done: true });
      await sleep(300);
    }
    await click('[data-action="stop"]');
    for (let i = 0; i < 1800 && sessions.lastEnded?.id !== session.id; i++) await sleep(100);
    const ended = sessions.lastEnded;
    const detail = (await js(`window.api.historyGet(${session.id})`)) as SessionDetail | null;
    result.ended = ended;
    result.debrief = detail?.debrief;
    result.items = detail?.items.map(({ question, youSaid, feedback, score }) => ({ question, youSaid, feedback, score }));

    await click('[aria-label="Settings"]');
    await click('[data-action="history"]');
    await sleep(800);
    await click(`.sheet .session-row[data-session="${session.id}"]`);
    await sleep(1200);
    await click('[data-tab="debrief"]');
    await sleep(300);
    result.debriefShown = await js(`(() => ({
      stats: Object.fromEntries([...document.querySelectorAll(".debrief [data-stat]")].map((dd) => [dd.dataset.stat, dd.textContent])),
      scores: [...document.querySelectorAll(".debrief .scores li")].map((li) => li.textContent),
      strengths: [...document.querySelectorAll('[data-list="strengths"] li')].map((li) => li.textContent),
      improve: [...document.querySelectorAll('[data-list="improve"] li')].map((li) => li.textContent),
      missed: [...document.querySelectorAll('[data-list="missed-keywords"] .chip')].map((c) => c.textContent),
    }))()`);
    await shot("51a-debrief");
    await click('[data-tab="questions"]');
    result.feedbackShown = await js(`[...document.querySelectorAll(".qa-list .feedback")].map((p) => p.textContent)`);
    await shot("51b-feedback");
    const exported = (await js(`window.api.historyExport(${session.id})`)) as { ok: boolean; path?: string };
    const markdown = exported.ok && exported.path ? fs.readFileSync(exported.path, "utf8") : "";
    result.markdown = {
      path: exported.path,
      debrief: markdown.slice(markdown.indexOf("## How it went"), markdown.indexOf("## Questions")),
      feedbackLines: markdown.split("\n").filter((l) => l.startsWith("**Feedback")).length,
    };
    await click('[aria-label="Close history"]');
  } finally {
    provider.json = realJson;
    result.jsonCalls = calls;
  }
  return result;
}
