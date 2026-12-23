import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { app, BrowserWindow, desktopCapturer, ipcMain, net, protocol, session, shell } from "electron";
import { loadEnv, REPO_DIR, RESULTS_DIR, saveResults } from "../common/env";
import { createProbeOverlay, runCaptureExclusionTest } from "./capture-exclusion";
import { writeFqaPdf } from "./fqa-pdf";
import { SAMPLE_SESSION } from "./fqa-sample";
import { registerHotkeys, startPushToTalk, stopPushToTalk, unregisterHotkeys } from "./hotkeys";
import type { HotkeyPress, HotkeyResult, LabConfig, PushToTalkStatus } from "../shared/types";

const AUTO = process.argv.includes("--auto");
const RENDERER_DIR = path.join(__dirname, "..", "renderer");
const PRELOAD = path.join(__dirname, "..", "preload", "preload.js");

loadEnv();

// Serve the lab UI from lab://app/ rather than file:// so ES modules and the audio worklet load normally.
protocol.registerSchemesAsPrivileged([
  { scheme: "lab", privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

let lab: BrowserWindow | null = null;
let overlay: BrowserWindow;
let hotkeys: HotkeyResult[] = [];
let pushToTalk: PushToTalkStatus = { ok: false, key: pttKey(), error: "not started" };
let clickThrough = false;

function pttKey(): string {
  return process.env.PTT_KEY || "CtrlRight";
}

/** Documents\InterviewAssistance\FQA unless FQA_DIR is set. getPath follows a Documents folder moved to OneDrive. */
function fqaDir(): string {
  return process.env.FQA_DIR || path.join(app.getPath("documents"), "InterviewAssistance", "FQA");
}

function environment() {
  return {
    savedAt: new Date().toISOString(),
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    os: `${os.version()} (${os.release()})`,
  };
}

function serveRenderer(): void {
  protocol.handle("lab", (request) => {
    const file = path.join(RENDERER_DIR, decodeURIComponent(new URL(request.url).pathname));
    if (!file.startsWith(RENDERER_DIR + path.sep)) return new Response("Not found", { status: 404 });
    return net.fetch(pathToFileURL(file).toString());
  });
}

function allowSystemAudioLoopback(): void {
  // getDisplayMedia() in the lab gets the primary screen plus system audio (WASAPI loopback), with no picker.
  session.defaultSession.setDisplayMediaRequestHandler((_request, callback) => {
    desktopCapturer.getSources({ types: ["screen"] }).then(
      (sources) => callback(sources[0] ? { video: sources[0], audio: "loopback" } : null),
      () => callback(null),
    );
  });
}

function onHotkey(hotkey: HotkeyResult): void {
  if (hotkey.id === "clickThrough") {
    clickThrough = !clickThrough;
    overlay.setIgnoreMouseEvents(clickThrough, { forward: true });
  } else if (hotkey.id === "opacityUp") {
    overlay.setOpacity(Math.min(1, overlay.getOpacity() + 0.1));
  } else if (hotkey.id === "opacityDown") {
    overlay.setOpacity(Math.max(0.2, overlay.getOpacity() - 0.1));
  }
  const press: HotkeyPress = {
    id: hotkey.id,
    accelerator: hotkey.accelerator,
    at: Date.now(),
    overlayOpacity: overlay.getOpacity(),
    clickThrough,
  };
  lab?.webContents.send("hotkeys:pressed", press);
}

function registerIpc(): void {
  ipcMain.handle(
    "lab:config",
    (): LabConfig => ({
      // Spike only: the renderer opens the Deepgram socket with the raw key. The real app uses short-lived tokens.
      deepgramKey: process.env.DEEPGRAM_API_KEY || null,
      deepgramModel: process.env.DEEPGRAM_MODEL || "nova-3",
      deepgramLanguage: process.env.DEEPGRAM_LANGUAGE || "en",
      fqaDir: fqaDir(),
      resultsDir: RESULTS_DIR,
      hotkeys,
      pushToTalk,
    }),
  );
  ipcMain.handle("capture:test", () => runCaptureExclusionTest(overlay, RESULTS_DIR));
  ipcMain.handle("capture:set", (_event, on: boolean) => {
    overlay.setContentProtection(on);
    return overlay.isContentProtected();
  });
  ipcMain.handle("fqa:sample", () => writeFqaPdf(SAMPLE_SESSION, fqaDir()));
  ipcMain.handle("shell:open", (_event, target: string) => {
    const resolved = path.resolve(target);
    const allowed = [REPO_DIR, fqaDir()].some((root) => resolved.startsWith(path.resolve(root)));
    return allowed ? shell.openPath(resolved) : "Refused: outside the project";
  });
  ipcMain.handle("results:save", (_event, data: object) => saveResults("lab", { ...environment(), ...data }));
}

async function createLabWindow(): Promise<BrowserWindow> {
  const win = new BrowserWindow({
    width: 1180,
    height: 900,
    title: "InterviewAssistance · Phase 0 lab",
    backgroundColor: "#0f1115",
    webPreferences: {
      preload: PRELOAD,
      sandbox: true,
      contextIsolation: true,
      autoplayPolicy: "no-user-gesture-required",
    },
  });
  win.on("closed", () => app.quit());
  await win.loadURL("lab://app/index.html");
  return win;
}

/** Runs every check that needs no human, prints the results and quits. */
async function runAuto(labWindow: BrowserWindow): Promise<void> {
  const errorOf = (err: unknown) => ({ error: err instanceof Error ? err.message : String(err) });
  const results: Record<string, unknown> = environment();

  results.captureExclusion = await runCaptureExclusionTest(overlay, RESULTS_DIR).catch(errorOf);
  results.hotkeys = registerHotkeys(() => {});
  unregisterHotkeys();
  results.pushToTalk = await startPushToTalk(pttKey(), () => {});
  stopPushToTalk();
  results.fqaPdf = await writeFqaPdf(SAMPLE_SESSION, fqaDir()).then((file) => ({ file }), errorOf);
  // userGesture: getDisplayMedia() requires a user activation.
  results.audio = await labWindow.webContents.executeJavaScript("window.labAudioSelfTest()", true).catch(errorOf);

  const file = saveResults("auto", results);
  console.log(JSON.stringify(results, null, 2));
  console.log(`\nSaved ${file}`);
  app.quit();
}

app.whenReady().then(async () => {
  serveRenderer();
  allowSystemAudioLoopback();
  registerIpc();
  overlay = await createProbeOverlay("lab://app/overlay.html");
  if (!AUTO) {
    hotkeys = registerHotkeys(onHotkey);
    pushToTalk = await startPushToTalk(pttKey(), (event) => lab?.webContents.send("ptt", event));
  }
  lab = await createLabWindow();
  if (AUTO) await runAuto(lab);
});

app.on("will-quit", () => {
  unregisterHotkeys();
  stopPushToTalk();
});
