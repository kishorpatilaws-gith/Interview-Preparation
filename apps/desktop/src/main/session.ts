import type { Turn } from "@interview-assistance/llm";
import type { Shot } from "./shots";
import type { AnswerStyle, LineUpdate, Speaker } from "../shared/types";

export interface TranscriptLine {
  key: string;
  speaker: Speaker;
  text: string;
  /** Milliseconds since the session started, when the line was first heard. */
  atMs: number;
  /** When it finished, the same way; for the debrief's speaking pace. */
  endMs?: number;
  done: boolean;
  /** Which of Them's voices, with "Separate voices" on (speakerLabel). */
  voice?: number;
  /** Row in the session log, once the line has finished and been saved. */
  savedId?: number;
}

/** What an update did to a line: it finished (save it), or a finished line was withdrawn (delete it). */
export type LineChange = { line: TranscriptLine; change: "finished" | "withdrawn" } | null;

/**
 * The model conversation for a session. It only ever grows (each finished ask appends its user turn and the
 * answer), so every request's prefix matches the previous one and can be served from the provider's prompt cache.
 */
export class Conversation {
  readonly turns: Turn[] = [];
  /** Transcript lines before this index have been sent in a committed turn. */
  sentLines = 0;

  commit(userTurn: Turn, answer: Turn, sentLines: number): void {
    this.turns.push(userTurn, answer);
    this.sentLines = sentLines;
  }
}

export class ActiveSession {
  readonly lines: TranscriptLine[] = [];
  readonly conversation = new Conversation();
  /** Multi-snip stack (Ctrl+8): screenshots waiting to go with the next question. */
  shots: Shot[] = [];
  /** Line count when the previous "latest question" ask started, to find the question asked since. */
  linesAtLastAsk = 0;
  /** Keys of lines already answered on their own: with Answer on the line, or by auto-answer. */
  readonly answeredLines = new Set<string>();
  /** Auto-answer looks for questions from this line on. */
  autoFrom = 0;
  private readonly byKey = new Map<string, TranscriptLine>();

  constructor(
    readonly id: number,
    public title: string,
    readonly startedAt: number,
    /** The user's background as the session started (see Background.compose). */
    readonly background = "",
    /** How answers are shaped, as picked when the session started. */
    readonly answerStyle: AnswerStyle = "standard",
    /** The user's own instructions for answers as the session started; empty for none. */
    readonly instructions = "",
    /** Them's voices are told apart ("Separate voices" was on as the session started). */
    readonly voices = false,
  ) {}

  elapsedMs(): number {
    return Date.now() - this.startedAt;
  }

  /**
   * Applies a growing utterance from the panel. A withdrawn line (empty text, e.g. speaker echo noticed late) keeps
   * its place with no text, which everything downstream skips, so indexes into `lines` stay valid.
   */
  updateLine(update: LineUpdate): LineChange {
    const existing = this.byKey.get(update.key);
    if (existing?.done) {
      // A finished line can only be withdrawn.
      if (update.text.trim() || !existing.text) return null;
      existing.text = "";
      return { line: existing, change: "withdrawn" };
    }
    if (!existing && !update.text.trim()) return null;
    const line = existing ?? { key: update.key, speaker: update.speaker, text: "", atMs: this.elapsedMs(), done: false };
    line.text = update.text;
    line.done = update.done;
    if (line.done) line.endMs = this.elapsedMs();
    if (update.voice !== undefined) line.voice = update.voice;
    if (!existing) {
      this.byKey.set(update.key, line);
      this.lines.push(line);
    }
    return line.done ? { line, change: "finished" } : null;
  }

  /** The text of the line with `key`, as heard so far; null if it isn't in the transcript (or was withdrawn). */
  lineText(key: string): string | null {
    return this.byKey.get(key)?.text.trim() || null;
  }

  /**
   * Best guess at what "the latest question" refers to, for display and the FQA PDF: Them's last line since the
   * previous such ask (else their last line at all), with the line before it when the last is only a few words.
   */
  guessLatestQuestion(): string | null {
    const them = (from: number) => this.lines.slice(from).filter((l) => l.speaker === "them" && l.text.trim());
    const candidates = them(this.linesAtLastAsk).length ? them(this.linesAtLastAsk) : them(0);
    const last = candidates.at(-1)?.text.trim();
    if (!last) return null;
    const before = candidates.at(-2)?.text.trim();
    return truncate(last.length < 25 && before ? `${before} ${last}` : last, 300);
  }

}

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}
