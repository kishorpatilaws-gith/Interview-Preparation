import fs from "node:fs";
import path from "node:path";
import { app } from "electron";

/** Scripted transcript, and canned answers when the chosen model's provider has no key (npm run dev:demo). */
export const DEMO = process.env.IA_DEMO === "1";

/** Development keys live in apps/desktop/.env. Packaged builds will get credentials from the backend (Phase 3). */
export function loadDevEnv(): void {
  if (app.isPackaged) return;
  const file = path.join(app.getAppPath(), ".env");
  if (fs.existsSync(file)) process.loadEnvFile(file);
}
