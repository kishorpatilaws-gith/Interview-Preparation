import { clock } from "./clock";
import { hasStories } from "./llm/prompt";
import { providerFor } from "./llm/providers";
import type { AskRecord, LineRecord } from "./store";
import { findModel, speakerLabel, type ModelChoice } from "../shared/types";

export interface RecapItem {
  category: string;
  question: string;
  /** "mm:ss" into the session. */
  at: string;
  youSaid: string | null;
  /** 1-based number of the assistant answer that covers the question. */
  assistantAnswer: number | null;
  /** Written by the recap when no assistant answer covers the question. Markdown. */
  suggestedAnswer: string | null;
  /** On what the user said: what worked, what was missing. Null when they said nothing. */
  feedback: string | null;
  /** 1 to 5 for what the user said; null when they said nothing. */
  score: number | null;
}

export interface Recap {
  title: string;
  summary: string;
  /** In the order asked; the PDF groups them by category. */
  questions: RecapItem[];
  /** The debrief: up to three each. Empty in recaps saved before debriefs. */
  strengths: string[];
  improve: string[];
  /** Skills and terms <about_role> stresses that the user never said. */
  missedKeywords: string[];
}

const nullable = (type: string, description: string) => ({ type: [type, "null"], description });
const strings = (description: string) => ({ type: "array", items: { type: "string" }, description });

// Strict form, as structured outputs require: every property required, nullable ones typed [x, "null"]. Kept flat
// (category is a field, not a nesting level): Groq checks the JSON after generating it, and nested arrays failed.
const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["title", "summary", "questions", "strengths", "improve", "missedKeywords"],
  properties: {
    title: { type: "string", description: "Short title for the call, e.g. the role and company if mentioned" },
    summary: { type: "string", description: "Two or three sentences on how the call went" },
    questions: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["category", "question", "at", "youSaid", "assistantAnswer", "suggestedAnswer", "feedback", "score"],
        properties: {
          category: { type: "string", description: "e.g. Introduction, Experience, System design, Coding, Behavioral" },
          question: { type: "string", description: "The question, cleaned up" },
          at: { type: "string", description: "mm:ss time it was asked, from the transcript" },
          youSaid: nullable("string", "One to three sentences on what the user said in reply"),
          assistantAnswer: nullable("integer", "Number of the assistant answer [A#] that covers the question"),
          suggestedAnswer: nullable("string", "Only when no assistant answer covers it: a concise answer in Markdown, in the user's voice"),
          feedback: nullable("string", "One or two sentences on the user's reply: what worked, what was missing"),
          score: nullable("integer", "1 to 5 for the user's reply"),
        },
      },
    },
    strengths: strings("Up to three things the user did well in this call, one short sentence each"),
    improve: strings("Up to three things to do better next time, most important first, one short sentence each"),
    missedKeywords: strings("Up to eight skills, tools or duties named in <about_role> that the user never mentioned"),
  },
};

const SYSTEM =
  "You write the recap of a finished call, usually a job interview, for the user to review afterwards. " +
  "Stay faithful to the transcript. Speech recognition makes mistakes, so read for the intended words.";

export function recapPrompt(lines: LineRecord[], asks: AskRecord[], background = ""): string {
  const transcript = lines.map((l) => `[${clock(l.atMs)}] ${speakerLabel(l.speaker, l.voice)}: ${l.text}`);
  const answers = asks.map((ask, i) => `[A${i + 1}] at ${clock(ask.atMs)}, ${describeAsk(ask)}:\n${ask.answer.trim()}`);
  const stories = hasStories(background);
  return [
    ...(background
      ? [
          stories
            ? "What the user shared before the call: <about_user> is about them and <my_stories> holds stories of " +
              "things they've done (together the only source for their experience), <about_role> is about the job."
            : "What the user shared before the call: <about_user> is about them (the only source for their experience), " +
              "<about_role> about the job.",
          background,
        ]
      : []),
    `<transcript>\n${transcript.join("\n") || "(no transcript)"}\n</transcript>`,
    `<assistant_answers>\n${answers.join("\n\n") || "(none)"}\n</assistant_answers>`,
    "",
    "List every question Them asked the user, in order, each with one of a few categories such as Introduction, " +
      "Experience, System design, Coding and Behavioral. List a question once even if it was repeated. Skip small " +
      "talk. Also include questions the user typed or " +
      "spoke to the assistant, and problems the user shared from their screen (the assistant's answer says what " +
      "the screen showed).",
    "For each question: give its category; clean up its wording; give its mm:ss time; summarise in one to three sentences what the " +
      "user actually said in reply (null if nothing); give the number of the assistant answer that covers it (null " +
      "if none); and only when no assistant answer covers it, write a concise suggested answer (otherwise null)" +
      (stories
        ? ", drawing on <about_user> and the story in <my_stories> that fits, and claiming only experience they list."
        : background
          ? ", drawing on <about_user> where it fits and claiming only experience it lists."
          : "."),
    "Then judge each reply the user gave, as a fair interviewer would, from what they actually said: one or two " +
      "sentences of feedback (what worked, what was missing for this question and role) and a score: 5 excellent, 4 " +
      "good, 3 adequate but generic or incomplete, 2 weak, 1 missed the question. Null for both when they said nothing. " +
      "Speech recognition drops and mangles words, so don't mark them down for that.",
    "Also give the call a short title and a two- or three-sentence summary, then debrief the user: up to three " +
      "strengths and up to three things to improve, each one short sentence specific to this call" +
      (background
        ? "; and up to eight skills, tools or duties named in <about_role> (not in <about_user>, and not the job title) " +
          "that the user never mentioned in what they said, in <about_role>'s words (an empty list if they covered " +
          "them, or if there's no <about_role>)."
        : "; missedKeywords is an empty list, as there's no job description."),
  ].join("\n");
}

function describeAsk(ask: AskRecord): string {
  if (ask.kind === "typed") return `the user asked the assistant: "${ask.question}"`;
  if (ask.kind === "line") return `answering a question from Them ("${ask.question}")`;
  if (ask.kind === "screen") {
    const count = ask.screenshots.length === 1 ? "a screenshot" : `${ask.screenshots.length} screenshots`;
    return `the user shared ${count} of their screen`;
  }
  return ask.question ? `answering the latest question ("${ask.question}")` : "answering the latest question";
}

/** Asks `choice`'s model for the recap. Throws a readable message when it can't. */
export async function writeRecap(
  lines: LineRecord[],
  asks: AskRecord[],
  choice: ModelChoice,
  background = "",
): Promise<Recap> {
  const info = findModel(choice.model);
  if (!info?.structured) throw new Error(`${info?.label ?? choice.model} can't write recaps; pick another in Settings → Answers.`);
  const provider = providerFor(info.provider);
  const unavailable = provider.unavailable();
  if (unavailable) throw new Error(unavailable);
  try {
    const raw = await provider.json({
      model: info.id,
      effort: choice.effort,
      system: SYSTEM,
      prompt: recapPrompt(lines, asks, background),
      schema: SCHEMA,
      schemaName: "call_recap",
    });
    return checked(raw, asks.length);
  } catch (err) {
    throw new Error(provider.describeError(err) ?? (err instanceof Error ? err.message : String(err)));
  }
}

/**
 * Trusts the schema, but not blindly: drops malformed entries and answer numbers that point nowhere. Also reads
 * recaps saved before a field existed, which lack it.
 */
export function checked(raw: unknown, answers: number): Recap {
  const recap = raw as Partial<Recap> | null;
  if (!recap || !Array.isArray(recap.questions)) throw new Error("The recap came back in an unexpected shape.");
  return {
    title: String(recap.title ?? "").trim(),
    summary: String(recap.summary ?? "").trim(),
    questions: recap.questions
      .filter((item) => typeof item?.question === "string" && item.question.trim())
      .map((item) => ({
        category: String(item.category ?? "").trim() || "Questions",
        question: item.question.trim(),
        at: String(item.at ?? ""),
        youSaid: item.youSaid?.trim() || null,
        assistantAnswer:
          Number.isInteger(item.assistantAnswer) && item.assistantAnswer! >= 1 && item.assistantAnswer! <= answers
            ? item.assistantAnswer
            : null,
        suggestedAnswer: item.suggestedAnswer?.trim() || null,
        feedback: (item.youSaid?.trim() && typeof item.feedback === "string" && item.feedback.trim()) || null,
        score:
          item.youSaid?.trim() && Number.isInteger(item.score) && item.score! >= 1 && item.score! <= 5 ? item.score! : null,
      })),
    strengths: stringList(recap.strengths, 3),
    improve: stringList(recap.improve, 3),
    missedKeywords: stringList(recap.missedKeywords, 8),
  };
}

function stringList(value: unknown, max: number): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((v): v is string => typeof v === "string")
    .map((v) => v.trim())
    .filter(Boolean)
    .slice(0, max);
}
