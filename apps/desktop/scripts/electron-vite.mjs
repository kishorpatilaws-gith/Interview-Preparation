// Runs the electron-vite CLI.
// - Removes ELECTRON_RUN_AS_NODE, which VS Code-hosted shells set and which makes Electron behave as plain Node.
// - Turns the app's own flags into environment variables:
//     --demo            scripted transcript, and canned answers when no Claude key is set
//     --autorun=<dir>   drive the panel end to end, save screenshots to <dir>, then quit
//     --say=<text>      with --autorun: speak <text> through the speakers as "Them" (Windows text-to-speech)
//     --account=<email>:<password>  with --autorun: sign in to the server first (the account is created if needed)
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(import.meta.url);
const pkgPath = require.resolve("electron-vite/package.json");
const cli = path.join(path.dirname(pkgPath), require(pkgPath).bin["electron-vite"]);

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;

const args = [];
for (const arg of process.argv.slice(2)) {
  if (arg === "--demo") env.IA_DEMO = "1";
  else if (arg.startsWith("--autorun=")) env.IA_AUTORUN = path.resolve(arg.slice("--autorun=".length));
  else if (arg.startsWith("--say=")) env.IA_AUTORUN_SAY = arg.slice("--say=".length);
  else if (arg.startsWith("--account=")) env.IA_AUTORUN_ACCOUNT = arg.slice("--account=".length);
  else args.push(arg);
}

const child = spawn(process.execPath, [cli, ...args], { stdio: "inherit", env });
child.on("exit", (code) => process.exit(code ?? 0));
