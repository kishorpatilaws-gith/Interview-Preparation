import fs from "node:fs";
import path from "node:path";
import { app } from "electron";

// Errors only: what failed and where, never transcripts, answers or screenshots.
const MAX_BYTES = 1_000_000;

const logFile = () => path.join(app.getPath("userData"), "logs", "errors.log");

export function logError(where: string, err: unknown): void {
  const detail = err instanceof Error ? (err.stack ?? err.message) : String(err);
  console.error(`[${where}]`, detail);
  try {
    const file = logFile();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    // Keep one previous file rather than growing forever.
    if (fs.existsSync(file) && fs.statSync(file).size > MAX_BYTES) fs.renameSync(file, `${file}.old`);
    fs.appendFileSync(file, `${new Date().toISOString()} [${where}] ${detail}\n`);
  } catch {
    // Logging must never be what breaks the app.
  }
}

/** Keeps the app running through unexpected errors, and records them. */
export function catchUnhandled(): void {
  process.on("uncaughtException", (err) => logError("uncaught", err));
  process.on("unhandledRejection", (reason) => logError("unhandled rejection", reason));
}
