import fs from "node:fs";
import path from "node:path";
import { fqaFromAnswers, fqaFromRecap } from "./fqa/build";
import { fqaFileName, writeFqaPdf, type DiagramRenderer, type FqaSession } from "./fqa/fqa-pdf";
import { fqaMarkdown } from "./fqa/markdown";
import type { Background } from "./background";
import type { Answerer } from "./llm/answerer";
import { logError } from "./log";
import { debriefOf } from "./debrief";
import { checked, writeRecap, type Recap } from "./recap";
import { ActiveSession } from "./session";
import { getSettings } from "./settings";
import { shotsDir } from "./shots";
import type { AskRecord, LineRecord, SessionStore } from "./store";
import type { LineUpdate, PastSession, SessionDetail, SessionEnded, SessionInfo } from "../shared/types";

const DEFAULT_TITLE = "Call";

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

/**
 * Starts and ends sessions. Ending one writes a recap and a PDF of its questions and answers to the FQA folder,
 * working only from the session log, so a session left open by a crash can be finished the same way later.
 */
export class Sessions {
  active: ActiveSession | null = null;
  lastEnded: SessionEnded | null = null;

  constructor(
    private readonly store: SessionStore,
    private readonly answerer: Answerer,
    private readonly renderDiagrams: DiagramRenderer,
    private readonly background: Background,
  ) {}

  start(): SessionInfo {
    if (!this.active) {
      const startedAt = new Date();
      const background = this.background.compose();
      // Named after the interview profile, if one is picked; otherwise the recap names it.
      const title = this.background.activeProfileName() ?? DEFAULT_TITLE;
      const id = this.store.createSession(title, startedAt.toISOString(), background);
      const { answerStyle, instructions, separateVoices } = getSettings();
      this.active = new ActiveSession(
        id,
        title,
        startedAt.getTime(),
        background,
        answerStyle,
        instructions,
        separateVoices,
      );
    }
    return { id: this.active.id, title: this.active.title, startedAt: new Date(this.active.startedAt).toISOString() };
  }

  rename(title: string): void {
    if (!this.active) return;
    this.active.title = title.trim() || DEFAULT_TITLE;
    this.store.renameSession(this.active.id, this.active.title);
  }

  updateLine(update: LineUpdate): void {
    const session = this.active;
    if (!session) return;
    const result = session.updateLine(update);
    if (!result) return;
    const { line, change } = result;
    if (change === "finished" && line.text.trim()) line.savedId = this.store.addLine(session.id, line);
    else if (change === "withdrawn" && line.savedId !== undefined) this.store.deleteLine(line.savedId);
  }

  async end(): Promise<SessionEnded | null> {
    const session = this.active;
    if (!session) return null;
    this.active = null;
    this.answerer.cancel();
    await this.answerer.idle();
    for (const line of session.lines) {
      if (line.done || !line.text.trim()) continue;
      line.done = true;
      line.endMs = session.elapsedMs();
      this.store.addLine(session.id, line);
    }
    this.lastEnded = await this.finish(session.id, new Date());
    return this.lastEnded;
  }

  /** Finishes sessions a crash or forced quit left open, from what the session log already holds. */
  async recoverUnfinished(): Promise<SessionEnded[]> {
    const recovered: SessionEnded[] = [];
    for (const id of this.store.unfinishedSessions()) {
      if (id === this.active?.id) continue;
      try {
        recovered.push(await this.finish(id, null));
      } catch (err) {
        logError("recover session", err);
      }
    }
    return recovered;
  }

  /** Finished sessions, newest first; `query` matches titles, transcripts, answers and recaps. */
  history(query = "", limit = 100): PastSession[] {
    return this.store.findSessions(query, limit).map(({ id, title, startedAt, endedAt, fqaPath, recap }) => ({
      id,
      title,
      startedAt,
      endedAt,
      hasPdf: Boolean(fqaPath),
      questions: questionCount(recap),
    }));
  }

  /** A finished session as History shows it: the questions and answers its PDF has, and the transcript. */
  detail(id: number): SessionDetail | null {
    const built = this.rebuild(id);
    if (!built) return null;
    const { meta, fqa, lines, hasRecap } = built;
    return {
      id,
      title: meta.title,
      startedAt: meta.startedAt,
      endedAt: meta.endedAt,
      hasPdf: Boolean(meta.fqaPath),
      questions: hasRecap ? fqa.items.length : null,
      summary: fqa.summary ?? null,
      debrief: fqa.debrief ?? null,
      hasRecap,
      items: fqa.items.map(({ screenshots, ...item }) => ({ ...item, screenshots: screenshots?.length ?? 0 })),
      lines: lines
        .filter((line) => line.text.trim())
        .map(({ speaker, text, atMs, voice }) => ({ speaker, text, atMs, voice: voice ?? null })),
    };
  }

  /** Writes a finished session as Markdown next to the PDFs; returns the file. */
  exportMarkdown(id: number): string {
    const built = this.rebuild(id);
    if (!built) throw new Error("That session isn't in the log any more.");
    const dir = getSettings().fqaDir;
    fs.mkdirSync(dir, { recursive: true });
    const name = fqaFileName(built.fqa).replace(/\.pdf$/, ".md");
    let file = path.join(dir, name);
    for (let n = 2; fs.existsSync(file); n++) file = path.join(dir, name.replace(/\.md$/, `-${n}.md`));
    fs.writeFileSync(file, fqaMarkdown(built.fqa, built.lines));
    return file;
  }

  /** Deletes a finished session from the log, with its snips. Its PDF stays in the FQA folder. */
  delete(id: number): void {
    if (id === this.active?.id) throw new Error("That session is still running.");
    this.store.deleteSession(id);
    fs.rmSync(shotsDir(id), { recursive: true, force: true });
  }

  /** A finished session's PDF content, rebuilt from the log and its saved recap. */
  private rebuild(id: number): { meta: NonNullable<ReturnType<SessionStore["session"]>> & { endedAt: string }; fqa: FqaSession; lines: LineRecord[]; hasRecap: boolean } | null {
    const meta = this.store.session(id);
    if (!meta?.endedAt) return null;
    const lines = this.store.lines(id);
    const asks = this.store.asks(id).filter(forRecap);
    const recap = savedRecap(this.store.recap(id), asks.length);
    const base = { title: meta.title, startedAt: meta.startedAt, endedAt: meta.endedAt };
    const fqa = recap ? fqaFromRecap(base, recap, asks) : fqaFromAnswers(base, asks, lines);
    fqa.debrief = debriefOf(lines, recap, meta.background);
    return { meta: { ...meta, endedAt: meta.endedAt }, fqa, lines, hasRecap: Boolean(recap) };
  }

  pdfPath(id: number): string | null {
    return this.store.session(id)?.fqaPath ?? null;
  }

  /** Writes the recap and the FQA PDF from the session log, and marks the session ended. */
  private async finish(id: number, endedAt: Date | null): Promise<SessionEnded> {
    const meta = this.store.session(id);
    if (!meta) throw new Error(`No session ${id} in the log.`);
    const lines = this.store.lines(id);
    const asks = this.store.asks(id).filter(forRecap);
    const startMs = Date.parse(meta.startedAt);
    // A recovered session ended around its last recorded words or answer.
    const end = endedAt ?? new Date(startMs + Math.max(0, ...lines.map((l) => l.atMs), ...asks.map((a) => a.atMs)));
    const ended: SessionEnded = { id, title: meta.title, questions: 0, fqaPath: null };

    let recap: Recap | null = null;
    if (asks.length || lines.some((line) => line.speaker === "them")) {
      try {
        recap = await writeRecap(lines, asks, getSettings().recapModel, meta.background);
        this.store.saveRecap(id, recap);
      } catch (err) {
        ended.recapError = message(err);
        logError("recap", err);
      }
    }
    if (recap?.title && meta.title === DEFAULT_TITLE) {
      ended.title = recap.title;
      this.store.renameSession(id, recap.title);
    }

    const base = { title: ended.title, startedAt: meta.startedAt, endedAt: end.toISOString() };
    const fqa = recap ? fqaFromRecap(base, recap, asks) : fqaFromAnswers(base, asks, lines);
    fqa.debrief = debriefOf(lines, recap, meta.background);
    ended.questions = fqa.items.length;
    if (fqa.items.length) {
      try {
        ended.fqaPath = await writeFqaPdf(fqa, getSettings().fqaDir, this.renderDiagrams);
      } catch (err) {
        ended.fqaError = message(err);
        logError("FQA PDF", err);
      }
    }
    this.store.endSession(id, end.toISOString(), ended.fqaPath);
    return ended;
  }
}

/**
 * Answers the recap and the PDF are made from: finished ones, but not the helper buttons' (a catch-up, questions to
 * ask), which are about the call rather than its questions.
 */
const forRecap = (ask: AskRecord) => ask.status === "done" && Boolean(ask.answer.trim()) && ask.kind !== "helper";

/** A saved recap, read the way a new one is (older ones lack the debrief); null without a usable one. */
function savedRecap(saved: unknown, answers: number): Recap | null {
  if (!saved) return null;
  try {
    return checked(saved, answers);
  } catch {
    return null;
  }
}

/** Questions in a saved recap's JSON; null without one. */
function questionCount(recap: string | null): number | null {
  if (!recap) return null;
  try {
    const parsed = JSON.parse(recap) as { questions?: unknown };
    return Array.isArray(parsed.questions) ? parsed.questions.length : null;
  } catch {
    return null;
  }
}
