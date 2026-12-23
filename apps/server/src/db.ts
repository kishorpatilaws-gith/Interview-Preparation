import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { PlanId } from "./plans";

export interface User {
  id: number;
  email: string;
  plan: PlanId;
  passwordHash: string;
}

export interface Usage {
  answers: number;
  recaps: number;
  sttSeconds: number;
  inputTokens: number;
  outputTokens: number;
}

/** Sign-ins last this long, extended each time the token is used. */
const SESSION_DAYS = 30;
const days = (n: number) => n * 24 * 60 * 60 * 1000;

/** Users, sign-in sessions and daily usage. SQLite for now; this class is the seam for Postgres later. */
export class Db {
  private readonly db: DatabaseSync;

  constructor(file: string) {
    if (file !== ":memory:") fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
    this.db = new DatabaseSync(file);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY,
        email TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        plan TEXT NOT NULL DEFAULT 'free',
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS sessions (
        id INTEGER PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        token_hash TEXT NOT NULL UNIQUE,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS usage (
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        day TEXT NOT NULL,
        answers INTEGER NOT NULL DEFAULT 0,
        recaps INTEGER NOT NULL DEFAULT 0,
        stt_seconds INTEGER NOT NULL DEFAULT 0,
        input_tokens INTEGER NOT NULL DEFAULT 0,
        output_tokens INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (user_id, day)
      );
    `);
  }

  createUser(email: string, passwordHash: string, plan: PlanId = "free"): User {
    const result = this.db
      .prepare("INSERT INTO users (email, password_hash, plan, created_at) VALUES (?, ?, ?, ?)")
      .run(email, passwordHash, plan, new Date().toISOString());
    return { id: Number(result.lastInsertRowid), email, plan, passwordHash };
  }

  userByEmail(email: string): User | undefined {
    return this.db
      .prepare("SELECT id, email, plan, password_hash AS passwordHash FROM users WHERE email = ?")
      .get(email) as User | undefined;
  }

  users(): { email: string; plan: PlanId; createdAt: string }[] {
    return this.db.prepare("SELECT email, plan, created_at AS createdAt FROM users ORDER BY id").all() as never;
  }

  setPlan(email: string, plan: PlanId): boolean {
    return this.db.prepare("UPDATE users SET plan = ? WHERE email = ?").run(plan, email).changes > 0;
  }

  removeUser(email: string): boolean {
    return this.db.prepare("DELETE FROM users WHERE email = ?").run(email).changes > 0;
  }

  createSession(userId: number, tokenHash: string): void {
    const now = Date.now();
    this.db
      .prepare("INSERT INTO sessions (user_id, token_hash, created_at, expires_at) VALUES (?, ?, ?, ?)")
      .run(userId, tokenHash, new Date(now).toISOString(), new Date(now + days(SESSION_DAYS)).toISOString());
  }

  /** The user a session token belongs to, if it hasn't expired; using it extends it. */
  userForToken(tokenHash: string): User | undefined {
    const now = new Date();
    const user = this.db
      .prepare(
        `SELECT users.id, users.email, users.plan, users.password_hash AS passwordHash
         FROM sessions JOIN users ON users.id = sessions.user_id
         WHERE sessions.token_hash = ? AND sessions.expires_at > ?`,
      )
      .get(tokenHash, now.toISOString()) as User | undefined;
    if (user) {
      this.db
        .prepare("UPDATE sessions SET expires_at = ? WHERE token_hash = ?")
        .run(new Date(now.getTime() + days(SESSION_DAYS)).toISOString(), tokenHash);
    }
    return user;
  }

  deleteSession(tokenHash: string): void {
    this.db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(tokenHash);
  }

  usage(userId: number, day: string): Usage {
    const row = this.db
      .prepare(
        `SELECT answers, recaps, stt_seconds AS sttSeconds, input_tokens AS inputTokens, output_tokens AS outputTokens
         FROM usage WHERE user_id = ? AND day = ?`,
      )
      .get(userId, day) as Usage | undefined;
    return row ?? { answers: 0, recaps: 0, sttSeconds: 0, inputTokens: 0, outputTokens: 0 };
  }

  addUsage(userId: number, day: string, delta: Partial<Usage>): void {
    this.db
      .prepare(
        `INSERT INTO usage (user_id, day, answers, recaps, stt_seconds, input_tokens, output_tokens)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (user_id, day) DO UPDATE SET
           answers = answers + excluded.answers,
           recaps = recaps + excluded.recaps,
           stt_seconds = stt_seconds + excluded.stt_seconds,
           input_tokens = input_tokens + excluded.input_tokens,
           output_tokens = output_tokens + excluded.output_tokens`,
      )
      .run(
        userId,
        day,
        delta.answers ?? 0,
        delta.recaps ?? 0,
        delta.sttSeconds ?? 0,
        delta.inputTokens ?? 0,
        delta.outputTokens ?? 0,
      );
  }
}
