import type { ActiveSession } from "./session";
import type { LineUpdate } from "../shared/types";

/** How long after Them finishes a line to wait for more, in case they pause mid-question. */
const SETTLE_MS = 1000;

/** Words that open a question, after any lead-in such as "So," or "Great." */
const QUESTION_START =
  /^(?:(?:so|and|ok|okay|great|right|now|alright|well|then|next|cool|perfect|thanks|nice)[,.!]?\s+)*(?:what|what's|how|how's|why|when|where|who|which|whose|can|could|would|will|should|do|does|did|are|is|was|were|have|has|had|tell me|describe|explain|walk me through|talk me through|take me through|give me|share|imagine|suppose|let's say|say you|if you)\b/i;

/** Questions that aren't for answering: greetings and checks that the call works. */
const SMALL_TALK =
  /^(?:how are you|how's it going|how is it going|how have you been|can you hear me|can you see my screen|can you see me|are you there|are you able to hear|is my (?:audio|screen|video)|am i audible|does that make sense|is that clear|is that okay|is that ok|shall we (?:start|begin)|are you ready|ready to (?:start|begin)|any questions so far)\b/i;

/** Whether a line Them finished is a question worth answering: it ends in "?" or opens like a question. */
export function looksLikeQuestion(text: string): boolean {
  const sentences = text.trim().split(/(?<=[.!?])\s+/).filter(Boolean);
  const last = sentences.at(-1) ?? "";
  // The question is the sentence with the question mark, or the last one.
  const question = sentences.findLast((sentence) => sentence.endsWith("?")) ?? last;
  const words = question.split(/\s+/).length;
  if (words < 3 || SMALL_TALK.test(question.replace(/^\W+/, ""))) return false;
  return question.endsWith("?") || QUESTION_START.test(question);
}

interface Deps {
  /** The session lines go to, if any. */
  active(): ActiveSession | null;
  enabled(): boolean;
  /** An answer is coming in. */
  busy(): boolean;
  /** Resolves when no answer is coming in. */
  idle(): Promise<void>;
  /** Answers `text` as a picked line, marked as automatic. */
  answer(session: ActiveSession, text: string): Promise<void>;
}

/**
 * Answers Them's questions as they finish, when Settings → auto-answer is on. A question waits while an answer is
 * coming in; if several arrive meanwhile, only the newest is answered. Lines the user already had answered (Answer on
 * the line, or Ctrl+Enter after it) are skipped.
 */
export class AutoAnswer {
  private timer: NodeJS.Timeout | null = null;
  private pending: { session: ActiveSession; text: string; index: number } | null = null;
  private waiting = false;

  constructor(private readonly deps: Deps) {}

  /** Called with every transcript update, after the session has applied it. */
  onLine(update: LineUpdate): void {
    if (update.speaker !== "them" || !this.deps.enabled()) return;
    this.clearTimer();
    // Still talking: wait for the line to finish.
    if (!update.done || !update.text.trim()) return;
    const session = this.deps.active();
    if (session) this.timer = setTimeout(() => this.check(session), SETTLE_MS);
  }

  /** Forgets anything waiting, e.g. when the session ends or auto-answer is switched off. */
  cancel(): void {
    this.clearTimer();
    this.pending = null;
  }

  private clearTimer(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private check(session: ActiveSession): void {
    this.timer = null;
    if (session !== this.deps.active() || !this.deps.enabled()) return;
    const { lines } = session;
    // Them started another line: its end will check again.
    if (lines.some((line) => line.speaker === "them" && !line.done && line.text.trim())) return;
    const from = Math.max(session.autoFrom, session.linesAtLastAsk);
    let index = -1;
    for (let i = lines.length - 1; i >= from; i--) {
      const line = lines[i];
      if (line.speaker !== "them" || !line.text.trim() || session.answeredLines.has(line.key)) continue;
      if (looksLikeQuestion(line.text)) {
        index = i;
        break;
      }
    }
    if (index === -1) return;
    const line = lines[index];
    session.autoFrom = index + 1;
    session.answeredLines.add(line.key);
    // A short line is often the end of a question begun in the line before ("…in your last job?").
    const before = lines.slice(from, index).findLast((l) => l.speaker === "them" && l.text.trim());
    const text = line.text.trim().length < 25 && before ? `${before.text.trim()} ${line.text.trim()}` : line.text.trim();
    void this.answerWhenFree({ session, text, index });
  }

  private async answerWhenFree(item: { session: ActiveSession; text: string; index: number }): Promise<void> {
    this.pending = item;
    if (this.waiting) return;
    this.waiting = true;
    try {
      while (this.deps.busy()) await this.deps.idle();
    } finally {
      this.waiting = false;
    }
    const next = this.pending;
    this.pending = null;
    if (!next || next.session !== this.deps.active() || !this.deps.enabled()) return;
    // Ctrl+Enter after the question already answered it.
    if (next.session.linesAtLastAsk > next.index) return;
    await this.deps.answer(next.session, next.text);
  }
}
