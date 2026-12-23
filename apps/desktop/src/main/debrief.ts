import type { Recap } from "./recap";
import type { LineRecord } from "./store";
import type { CallStats, Debrief } from "../shared/types";

export { statsLine } from "../shared/debrief";

/**
 * Filler words and phrases, as speech recognition writes them. "um" and "uh" only show up because the mic's stream
 * asks Deepgram for filler words. Plain "like" is left out: it's too often a real word to count.
 */
const FILLERS = ["um", "uh", "erm", "you know", "i mean", "basically", "actually", "literally", "kind of", "sort of"];
const FILLER_PATTERN = new RegExp(`\\b(${FILLERS.map((f) => f.replace(" ", "\\s+")).join("|")})\\b`, "gi");

/** A turn of the user's longer than this counts as a long answer. */
export const LONG_ANSWER_MS = 120_000;
/** Speaking pace needs at least this much of the user's speech to mean anything. */
const PACE_MIN_MS = 20_000;

const words = (text: string) => text.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;

/** How the user spoke, counted from the transcript: no model involved. */
export function callStats(lines: LineRecord[]): CallStats {
  const spoken = lines.filter((line) => line.text.trim());
  const you = spoken.filter((line) => line.speaker === "you");
  const youWords = you.reduce((n, line) => n + words(line.text), 0);
  const themWords = spoken.filter((line) => line.speaker === "them").reduce((n, line) => n + words(line.text), 0);

  // Pace from lines that know when they ended (saved since debriefs came in).
  let paceWords = 0;
  let paceMs = 0;
  for (const line of you) {
    if (line.endMs == null || line.endMs <= line.atMs) continue;
    paceWords += words(line.text);
    paceMs += line.endMs - line.atMs;
  }

  const counts = new Map<string, number>();
  for (const line of you) {
    for (const match of line.text.matchAll(FILLER_PATTERN)) {
      const word = match[1].toLowerCase().replace(/\s+/g, " ").replace(/^i /, "I ");
      counts.set(word, (counts.get(word) ?? 0) + 1);
    }
  }
  const fillers = [...counts].map(([word, count]) => ({ word, count })).sort((a, b) => b.count - a.count || a.word.localeCompare(b.word));
  const fillerCount = fillers.reduce((n, f) => n + f.count, 0);

  // A turn is what the user said between two of Them's lines.
  const turns: number[] = [];
  let turn: { from: number; to: number } | null = null;
  for (const line of spoken) {
    if (line.speaker === "them") {
      if (turn) turns.push(turn.to - turn.from);
      turn = null;
      continue;
    }
    const to = Math.max(line.endMs ?? line.atMs, line.atMs);
    turn = turn ? { from: turn.from, to: Math.max(turn.to, to) } : { from: line.atMs, to };
  }
  if (turn) turns.push(turn.to - turn.from);
  const timed = you.some((line) => line.endMs != null);

  return {
    youWords,
    themWords,
    talkShare: youWords + themWords ? youWords / (youWords + themWords) : null,
    wordsPerMinute: paceMs >= PACE_MIN_MS ? Math.round(paceWords / (paceMs / 60_000)) : null,
    fillers,
    fillerCount,
    fillersPer100: youWords ? Math.round((fillerCount / youWords) * 1000) / 10 : null,
    longAnswers: turns.filter((ms) => ms > LONG_ANSWER_MS).length,
    longestAnswerSec: timed && turns.length ? Math.round(Math.max(...turns) / 1000) : null,
  };
}

/**
 * The debrief History and the PDF show: the transcript's numbers, and the recap's take when there is one. `background`
 * is the session's (Background.compose), for the job description the missed keywords must come from.
 */
export function debriefOf(lines: LineRecord[], recap: Recap | null, background: string): Debrief | null {
  if (!lines.some((line) => line.text.trim())) return null;
  const said = lines
    .filter((line) => line.speaker === "you")
    .map((line) => line.text)
    .join(" ");
  const role = /<about_role>\n([\s\S]*?)\n<\/about_role>/.exec(background)?.[1] ?? "";
  return {
    stats: callStats(lines),
    strengths: recap?.strengths ?? [],
    improve: recap?.improve ?? [],
    // The model's list, checked: GPT-OSS added skills from the resume, and things the user did say.
    missedKeywords: (recap?.missedKeywords ?? []).filter((word) => mentions(role, word) && !mentions(said, word)),
  };
}

/**
 * Whether `text` mentions `keyword`, loosely: each of its words, or for a long word its first five letters, starts a
 * word in `text`. So "mentoring" matches "mentor", and "idempotency" matches "idempotent", but "Go" needs "Go".
 */
export function mentions(text: string, keyword: string): boolean {
  const words = keyword.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  if (!words.length) return false;
  const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return words.every((word) =>
    new RegExp(`(^|[^\\p{L}\\p{N}])${escape(word.length > 4 ? word.slice(0, 5) : word)}${word.length > 4 ? "" : "(?![\\p{L}\\p{N}])"}`, "iu").test(text),
  );
}
