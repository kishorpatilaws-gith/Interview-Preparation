import type { LineUpdate } from "../../../shared/types";

// Them's words from this long ago or less can come back through the speakers into the mic.
const THEM_WINDOW_MS = 8000;
// A shorter "You" line is held back until it grows or finishes; when finished, every word must match to count as echo.
const MIN_WORDS = 3;
const ECHO_RATIO = 0.75;
// Them's transcript of the same moment can arrive a little after the mic's, so a finished line waits this long.
const SETTLE_MS = 1000;
// Sometimes Them's transcript lags by many seconds; a finished line can still be withdrawn for this long.
const LATE_WINDOW_MS = 15_000;
// Withdrawing a finished line takes a closer match, so an answer the interviewer repeats back is kept.
const LATE_ECHO_RATIO = 0.9;

interface YouLine {
  update: LineUpdate;
  shown: boolean;
  timer?: ReturnType<typeof setTimeout>;
}

/**
 * Drops "You" lines that are really Them's audio leaking from the speakers into the microphone: mic lines made
 * mostly of words Them said in the last few seconds. A line already passed on is withdrawn (sent again with empty
 * text) if it turns out to be echo, even shortly after it finished.
 */
export class EchoFilter {
  private readonly them = new Map<string, { words: string[]; at: number }>();
  private readonly you = new Map<string, YouLine>();
  /** Finished "You" lines passed on recently, which Them's late transcript may still show to be echo. */
  private readonly finished = new Map<string, { update: LineUpdate; at: number }>();

  constructor(
    private readonly emit: (update: LineUpdate) => void,
    private readonly now: () => number = () => performance.now(),
  ) {}

  handle(update: LineUpdate): void {
    if (update.speaker === "them") {
      this.them.set(update.key, { words: words(update.text), at: this.now() });
      this.emit(update);
      this.recheckFinished();
      return;
    }
    const line = this.you.get(update.key) ?? { update, shown: false };
    line.update = update;
    this.you.set(update.key, line);
    if (update.done) {
      clearTimeout(line.timer);
      line.timer = setTimeout(() => this.settle(update.key), SETTLE_MS);
    } else {
      this.decide(line, false);
    }
  }

  /** Decides every line still waiting, e.g. when the session stops. */
  flush(): void {
    for (const key of [...this.you.keys()]) this.settle(key);
  }

  private settle(key: string): void {
    const line = this.you.get(key);
    if (!line) return;
    clearTimeout(line.timer);
    this.you.delete(key);
    this.decide(line, true);
  }

  private decide(line: YouLine, final: boolean): void {
    const mine = words(line.update.text);
    const tooShortToTell = !final && mine.length < MIN_WORDS;
    if (tooShortToTell || this.isEcho(mine, this.now() - THEM_WINDOW_MS, ECHO_RATIO)) {
      if (line.shown) this.emit({ ...line.update, text: "", done: final });
      line.shown = false;
      return;
    }
    line.shown = true;
    this.emit({ ...line.update, done: final });
    if (final) this.finished.set(line.update.key, { update: line.update, at: this.now() });
  }

  private recheckFinished(): void {
    const cutoff = this.now() - LATE_WINDOW_MS;
    for (const [key, entry] of this.finished) {
      if (entry.at < cutoff) {
        this.finished.delete(key);
      } else if (this.isEcho(words(entry.update.text), entry.at - THEM_WINDOW_MS, LATE_ECHO_RATIO)) {
        // Them's words from shortly before the line finished up to now: a lagging transcript arrives in pieces.
        this.finished.delete(key);
        this.emit({ ...entry.update, text: "", done: true });
      }
    }
  }

  /** Whether `mine` is mostly words Them said since `since`. */
  private isEcho(mine: string[], since: number, ratio: number): boolean {
    if (!mine.length) return false;
    const forgetBefore = this.now() - LATE_WINDOW_MS - THEM_WINDOW_MS;
    const heard = new Map<string, number>();
    for (const [key, line] of this.them) {
      if (line.at < forgetBefore) this.them.delete(key);
      if (line.at < since) continue;
      for (const word of line.words) heard.set(word, (heard.get(word) ?? 0) + 1);
    }
    let matched = 0;
    for (const word of mine) {
      const left = heard.get(word) ?? 0;
      if (left > 0) {
        matched++;
        heard.set(word, left - 1);
      }
    }
    return matched / mine.length >= (mine.length < MIN_WORDS ? 1 : ratio);
  }
}

function words(text: string): string[] {
  return text.toLowerCase().split(/[^\p{L}\p{N}']+/u).filter(Boolean);
}
