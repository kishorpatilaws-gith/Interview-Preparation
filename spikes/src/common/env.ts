import fs from "node:fs";
import path from "node:path";

// Compiled files live in dist/<area>/, two levels below the spikes folder.
export const SPIKES_DIR = path.resolve(__dirname, "..", "..");
export const REPO_DIR = path.resolve(SPIKES_DIR, "..");
export const RESULTS_DIR = path.join(SPIKES_DIR, "results");

export function loadEnv(): void {
  const file = path.join(SPIKES_DIR, ".env");
  if (fs.existsSync(file)) process.loadEnvFile(file);
}

export function saveResults(kind: string, data: object): string {
  fs.mkdirSync(RESULTS_DIR, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const file = path.join(RESULTS_DIR, `${kind}-${stamp}.json`);
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
  return file;
}
