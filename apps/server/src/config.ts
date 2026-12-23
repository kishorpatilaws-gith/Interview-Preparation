import fs from "node:fs";

export interface Config {
  port: number;
  databasePath: string;
  /** "open": anyone can create an account. "closed": only `npm run admin -- add`. */
  signup: "open" | "closed";
  deepgramKey: string | null;
  deepgramModel: string;
  /** The desktop app's update files, served at /updates/. */
  updatesDir: string;
}

/** Reads .env (if present) into the environment, where the model providers also find their keys. */
export function loadConfig(): Config {
  if (fs.existsSync(".env")) process.loadEnvFile(".env");
  return {
    port: Number(process.env.PORT) || 8787,
    databasePath: process.env.DATABASE_PATH || "data/server.db",
    signup: process.env.SIGNUP === "closed" ? "closed" : "open",
    deepgramKey: process.env.DEEPGRAM_API_KEY || null,
    deepgramModel: process.env.DEEPGRAM_MODEL || "nova-3",
    updatesDir: process.env.UPDATES_DIR || "data/updates",
  };
}
