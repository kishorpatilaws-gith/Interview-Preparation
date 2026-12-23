// Reading what the model writes in practice mode; the main process and the panel both use these.

import type { PracticeQuestion } from "./types";

/** "Score: 4/5" (or "**Score:** 4 / 5", "Score 4 out of 5") on a line of its own. */
const SCORE_LINE = /^[ \t>*_#]*score[*_]*\s*:?[*_]*\s*([1-5](?:\.\d)?)\s*(?:\/|out of)\s*5\b[^\n]*(?:\n|$)/im;

/**
 * Each "**Label:**" section on a paragraph of its own. Models often write "**A stronger answer:**" straight after a
 * list, which Markdown would fold into the last bullet.
 */
const tidy = (text: string) => text.replace(/\n(?=[ \t]*\*\*[^*\n]{2,40}:?\*\*)/g, "\n\n").trim();

/** The score the feedback starts with, and the feedback without that line. */
export function splitScore(text: string): { score: number | null; body: string } {
  const match = SCORE_LINE.exec(text);
  if (!match) return { score: null, body: tidy(text) };
  return { score: Number(match[1]), body: tidy(text.slice(0, match.index) + text.slice(match.index + match[0].length)) };
}

/** "Introduction: Can you…" or "**Behavioral** – Tell me…", when a model names the category without brackets. */
const NAMED_CATEGORY =
  /^(?:\*\*)?(introduction|experience|behaviou?ral|technical|system design|coding|closing|culture|leadership)(?:\*\*)?\s*[:–—-]\s*(?:\*\*)?\s*(.+)$/i;

/** Questions from lines like "1. [Behavioral] Tell me about…"; lines that aren't questions are skipped. */
export function parseQuestions(text: string, count: number): PracticeQuestion[] {
  const questions: PracticeQuestion[] = [];
  for (const raw of text.split("\n")) {
    const match = /^\s*(?:\d+\s*[.):]|[-*•])\s*(?:\*\*)?\s*(?:\[([^\]]{1,40})\]\s*)?(?:\*\*)?\s*(.+?)\s*$/.exec(raw);
    if (!match) continue;
    let question = match[2].replace(/^\*\*|\*\*$/g, "").trim();
    let category = match[1]?.trim();
    const named = category ? null : NAMED_CATEGORY.exec(question);
    if (named) {
      category = named[1][0].toUpperCase() + named[1].slice(1).toLowerCase();
      question = named[2].trim();
    }
    if (question.length < 10) continue;
    questions.push({ category: category || "Question", text: question });
  }
  return questions.slice(0, count);
}
