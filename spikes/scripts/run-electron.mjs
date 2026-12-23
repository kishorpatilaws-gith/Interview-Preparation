// Starts the lab in Electron. Shells hosted by VS Code set ELECTRON_RUN_AS_NODE=1, which makes Electron behave as
// plain Node, so it is removed here.
import { spawn } from "node:child_process";
import { createRequire } from "node:module";

const electronBinary = createRequire(import.meta.url)("electron");
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;

const child = spawn(electronBinary, [".", ...process.argv.slice(2)], { stdio: "inherit", env });
child.on("exit", (code) => process.exit(code ?? 0));
