import type { CallStats } from "./types";

/** "You spoke 42% of the words · 148 words a minute · 6 fillers (1.2 per 100 words) · 1 answer over 2 minutes". */
export function statsLine(stats: CallStats): string {
  const parts: string[] = [];
  if (stats.talkShare !== null) parts.push(`You spoke ${Math.round(stats.talkShare * 100)}% of the words`);
  if (stats.wordsPerMinute !== null) parts.push(`${stats.wordsPerMinute} words a minute`);
  if (stats.youWords) {
    parts.push(
      stats.fillerCount
        ? `${stats.fillerCount} filler${stats.fillerCount === 1 ? "" : "s"} (${stats.fillersPer100} per 100 words)`
        : "no fillers",
    );
  }
  if (stats.longAnswers) parts.push(`${stats.longAnswers} answer${stats.longAnswers === 1 ? "" : "s"} over 2 minutes`);
  return parts.join(" · ");
}
