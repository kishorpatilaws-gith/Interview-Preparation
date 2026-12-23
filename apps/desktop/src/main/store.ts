import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { app } from "electron";
import type { AskKind, AskStatus, Speaker } from "../shared/types";

export interface SessionRecord {
  id: number;
  title: string;
  startedAt: string;
  endedAt: string | null;
  fqaPath: string | null;
  /** The background the session was given; empty if none. */
  background: string;
}

export interface LineRecord {
  speaker: Speaker;
  text: string;
  /** Milliseconds since the session started. */
  atMs: number;
  /** When the line finished; null (or missing) for lines saved before it was recorded. */
  endMs?: number | null;
  /** Which of Them's voices, with "Separate voices" on; null (or missing) otherwise. */
  voice?: number | null;
}

export interface AskRecord {
  kind: AskKind;
  question: string | null;
  answer: string;
  status: AskStatus;
  error: string | null;
  model: string;
  effort: string;
  atMs: number;
  firstTextMs: number | null;
  totalMs: number | null;
  inputTokens: number | null;
  cacheReadTokens: number | null;
  cacheWriteTokens: number | null;
  outputTokens: number | null;
  /** Saved snip files that went with the question. */
  screenshots: string[];
}

/** Everything stays on this machine, in sessions.db under the app's user-data folder. */
export class SessionStore {
  private readonly db: DatabaseSync;

  constructor(file = path.join(app.getPath("userData"), "sessions.db")) {
    this.db = new DatabaseSync(file);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS sessions (
        id INTEGER PRIMARY KEY,
        title TEXT NOT NULL,
        started_at TEXT NOT NULL,
        ended_at TEXT,
        fqa_path TEXT
      );
      CREATE TABLE IF NOT EXISTS lines (
        id INTEGER PRIMARY KEY,
        session_id INTEGER NOT NULL REFERENCES sessions(id),
        speaker TEXT NOT NULL,
        text TEXT NOT NULL,
        at_ms INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS asks (
        id INTEGER PRIMARY KEY,
        session_id INTEGER NOT NULL REFERENCES sessions(id),
        kind TEXT NOT NULL,
        question TEXT,
        answer TEXT NOT NULL,
        status TEXT NOT NULL,
        error TEXT,
        model TEXT NOT NULL,
        effort TEXT NOT NULL,
        at_ms INTEGER NOT NULL,
        first_text_ms INTEGER,
        total_ms INTEGER,
        input_tokens INTEGER,
        cache_read_tokens INTEGER,
        cache_write_tokens INTEGER,
        output_tokens INTEGER
      );
      CREATE INDEX IF NOT EXISTS lines_session ON lines(session_id);
      CREATE INDEX IF NOT EXISTS asks_session ON asks(session_id);
    `);
    // Columns added after Phase 1; older databases get them here.
    this.addColumn("asks", "screenshots", "TEXT");
    this.addColumn("sessions", "recap", "TEXT");
    this.addColumn("sessions", "background", "TEXT");
    this.addColumn("lines", "voice", "INTEGER");
    this.addColumn("lines", "end_ms", "INTEGER");
  }

  private addColumn(table: string, column: string, type: string): void {
    const columns = this.db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
    if (!columns.some((c) => c.name === column)) this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
  }

  session(id: number): SessionRecord | undefined {
    return this.db
      .prepare(
        `SELECT id, title, started_at AS startedAt, ended_at AS endedAt, fqa_path AS fqaPath,
         COALESCE(background, '') AS background FROM sessions WHERE id = ?`,
      )
      .get(id) as SessionRecord | undefined;
  }

  /** Sessions never ended: the app crashed or was killed during them. */
  unfinishedSessions(): number[] {
    const rows = this.db.prepare("SELECT id FROM sessions WHERE ended_at IS NULL ORDER BY id").all() as { id: number }[];
    return rows.map((row) => row.id);
  }

  /**
   * Finished sessions, newest first, with their recap JSON. A non-empty `query` matches, ignoring case, the title,
   * any transcript line, any question or answer, or the recap.
   */
  findSessions(query: string, limit: number): (SessionRecord & { recap: string | null })[] {
    // "!" escapes LIKE's wildcards, so "100%" or "rate_limit" match as typed.
    const like = `%${query.trim().replace(/[!%_]/g, (c) => "!" + c)}%`;
    return this.db
      .prepare(
        `SELECT id, title, started_at AS startedAt, ended_at AS endedAt, fqa_path AS fqaPath,
         COALESCE(background, '') AS background, recap
         FROM sessions s
         WHERE ended_at IS NOT NULL AND (
           :all OR title LIKE :like ESCAPE '!' OR recap LIKE :like ESCAPE '!'
           OR EXISTS (SELECT 1 FROM lines l WHERE l.session_id = s.id AND l.text LIKE :like ESCAPE '!')
           OR EXISTS (SELECT 1 FROM asks a WHERE a.session_id = s.id
             AND (a.question LIKE :like ESCAPE '!' OR a.answer LIKE :like ESCAPE '!')))
         ORDER BY started_at DESC LIMIT :limit`,
      )
      .all({ all: query.trim() ? 0 : 1, like, limit }) as unknown as (SessionRecord & { recap: string | null })[];
  }

  saveRecap(id: number, recap: object): void {
    this.db.prepare("UPDATE sessions SET recap = ? WHERE id = ?").run(JSON.stringify(recap), id);
  }

  /** The recap saved when the session ended, parsed; null if it has none. */
  recap(id: number): unknown {
    const row = this.db.prepare("SELECT recap FROM sessions WHERE id = ?").get(id) as { recap: string | null } | undefined;
    try {
      return row?.recap ? JSON.parse(row.recap) : null;
    } catch {
      return null;
    }
  }

  /** Removes a session with its transcript and answers. */
  deleteSession(id: number): void {
    this.db.exec("BEGIN");
    try {
      this.db.prepare("DELETE FROM lines WHERE session_id = ?").run(id);
      this.db.prepare("DELETE FROM asks WHERE session_id = ?").run(id);
      this.db.prepare("DELETE FROM sessions WHERE id = ?").run(id);
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  createSession(title: string, startedAt: string, background: string): number {
    const result = this.db
      .prepare("INSERT INTO sessions (title, started_at, background) VALUES (?, ?, ?)")
      .run(title, startedAt, background);
    return Number(result.lastInsertRowid);
  }

  renameSession(id: number, title: string): void {
    this.db.prepare("UPDATE sessions SET title = ? WHERE id = ?").run(title, id);
  }

  endSession(id: number, endedAt: string, fqaPath: string | null): void {
    this.db.prepare("UPDATE sessions SET ended_at = ?, fqa_path = ? WHERE id = ?").run(endedAt, fqaPath, id);
  }

  /** Returns the row id. */
  addLine(sessionId: number, line: LineRecord): number {
    const result = this.db
      .prepare("INSERT INTO lines (session_id, speaker, text, at_ms, end_ms, voice) VALUES (?, ?, ?, ?, ?, ?)")
      .run(sessionId, line.speaker, line.text, line.atMs, line.endMs ?? null, line.voice ?? null);
    return Number(result.lastInsertRowid);
  }

  deleteLine(id: number): void {
    this.db.prepare("DELETE FROM lines WHERE id = ?").run(id);
  }

  addAsk(sessionId: number, ask: AskRecord): void {
    this.db
      .prepare(
        `INSERT INTO asks (session_id, kind, question, answer, status, error, model, effort, at_ms, first_text_ms,
           total_ms, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, screenshots)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        sessionId,
        ask.kind,
        ask.question,
        ask.answer,
        ask.status,
        ask.error,
        ask.model,
        ask.effort,
        ask.atMs,
        ask.firstTextMs,
        ask.totalMs,
        ask.inputTokens,
        ask.cacheReadTokens,
        ask.cacheWriteTokens,
        ask.outputTokens,
        ask.screenshots.length ? JSON.stringify(ask.screenshots) : null,
      );
  }

  lines(sessionId: number): LineRecord[] {
    return this.db
      .prepare("SELECT speaker, text, at_ms AS atMs, end_ms AS endMs, voice FROM lines WHERE session_id = ? ORDER BY at_ms, id")
      .all(sessionId) as unknown as LineRecord[];
  }

  asks(sessionId: number): AskRecord[] {
    const rows = this.db
      .prepare(
        `SELECT kind, question, answer, status, error, model, effort, at_ms AS atMs, first_text_ms AS firstTextMs,
           total_ms AS totalMs, input_tokens AS inputTokens, cache_read_tokens AS cacheReadTokens,
           cache_write_tokens AS cacheWriteTokens, output_tokens AS outputTokens, screenshots
         FROM asks WHERE session_id = ? ORDER BY at_ms, id`,
      )
      .all(sessionId) as unknown as (Omit<AskRecord, "screenshots"> & { screenshots: string | null })[];
    return rows.map((row) => ({ ...row, screenshots: row.screenshots ? JSON.parse(row.screenshots) : [] }));
  }
}
