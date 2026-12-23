import { parseClock } from "../clock";
import type { Recap } from "../recap";
import type { AskRecord, LineRecord } from "../store";
import { modelLabel } from "../../shared/types";
import type { FqaItem, FqaSession } from "./fqa-pdf";

interface Base {
  title: string;
  startedAt: string;
  endedAt: string;
}

/** The PDF from a recap: every question asked, by category. */
export function fqaFromRecap(base: Base, recap: Recap, asks: AskRecord[]): FqaSession {
  const start = Date.parse(base.startedAt);
  const placed = new Set<number>();
  const items = recap.questions.map((item): FqaItem => {
    const ask = item.assistantAnswer ? asks[item.assistantAnswer - 1] : undefined;
    if (item.assistantAnswer) placed.add(item.assistantAnswer);
    return {
      category: item.category,
      question: item.question,
      askedAt: new Date(start + (parseClock(item.at) ?? ask?.atMs ?? 0)).toISOString(),
      youSaid: item.youSaid ?? undefined,
      feedback: item.feedback ?? undefined,
      score: item.score ?? undefined,
      answer: ask?.answer ?? item.suggestedAnswer ?? "",
      answerLabel: ask ? "Assistant's answer" : "Suggested answer",
      model: ask ? modelLabel(ask.model) : undefined,
      screenshots: ask?.screenshots,
    };
  });
  // Assistant answers the recap didn't place still belong in the PDF.
  const unplaced = asks.filter((_ask, i) => !placed.has(i + 1)).map((ask) => askItem(ask, start, "Other questions"));
  return { ...base, summary: recap.summary, items: [...items, ...unplaced] };
}

/** The PDF without a recap: just the assistant's answers, each with what You said up to the next one. */
export function fqaFromAnswers(base: Base, asks: AskRecord[], lines: LineRecord[]): FqaSession {
  const start = Date.parse(base.startedAt);
  return {
    ...base,
    items: asks.map((ask, i) => ({
      ...askItem(ask, start),
      youSaid: youSaidBetween(lines, ask.atMs, asks[i + 1]?.atMs ?? Infinity),
    })),
  };
}

function askItem(ask: AskRecord, start: number, category?: string): FqaItem {
  return {
    category,
    question: ask.question ?? (ask.kind === "screen" ? "(From the screen)" : "(Latest question)"),
    askedAt: new Date(start + ask.atMs).toISOString(),
    answer: ask.answer,
    answerLabel: "Assistant's answer",
    model: modelLabel(ask.model),
    screenshots: ask.screenshots,
  };
}

function youSaidBetween(lines: LineRecord[], fromMs: number, toMs: number): string | undefined {
  const text = lines
    .filter((line) => line.speaker === "you" && line.atMs >= fromMs && line.atMs < toMs)
    .map((line) => line.text.trim())
    .join(" ");
  return text ? (text.length > 800 ? `${text.slice(0, 799)}…` : text) : undefined;
}
