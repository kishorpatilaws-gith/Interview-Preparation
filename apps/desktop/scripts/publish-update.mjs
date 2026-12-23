// Publishes the installer `npm run dist` built, so installed apps update to it:
//   npm run publish-update -w apps/desktop -- [updates folder]      (default: the local server's, ../server/data/updates)
// The installer and its .blockmap go first and latest.yml last, so an app never sees a version whose files aren't
// there yet. Older versions' files stay: the .blockmap of the version an app has lets it download only what changed.
import fs from "node:fs";
import path from "node:path";

const dist = path.join(import.meta.dirname, "..", "dist");
const target = path.resolve(process.argv[2] ?? path.join(import.meta.dirname, "..", "..", "server", "data", "updates"));

const feed = path.join(dist, "latest.yml");
if (!fs.existsSync(feed)) throw new Error("No dist/latest.yml: build the installer first (npm run dist).");
const yml = fs.readFileSync(feed, "utf8");
const version = yml.match(/^version: (.+)$/m)?.[1];
const installer = yml.match(/^path: (.+)$/m)?.[1];
if (!version || !installer) throw new Error("dist/latest.yml has no version or path.");

fs.mkdirSync(target, { recursive: true });
for (const file of [installer, `${installer}.blockmap`]) {
  fs.copyFileSync(path.join(dist, file), path.join(target, file));
}
const staged = path.join(target, `latest.yml.${process.pid}`);
fs.writeFileSync(staged, yml);
fs.renameSync(staged, path.join(target, "latest.yml"));
console.log(`Published ${version} to ${target}`);
