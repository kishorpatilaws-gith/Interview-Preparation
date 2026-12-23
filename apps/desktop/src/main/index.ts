import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  app,
  BrowserWindow,
  desktopCapturer,
  dialog,
  ipcMain,
  net,
  powerMonitor,
  protocol,
  session,
  shell,
  systemPreferences,
} from "electron";
import { AutoAnswer } from "./auto-answer";
import { runAutorun } from "./dev/autorun";
import { DEMO, loadDevEnv } from "./env";
import type { DiagramRenderer } from "./fqa/fqa-pdf";
import {
  ALWAYS_HOTKEYS,
  isAvailable,
  registerHotkeys,
  SESSION_HOTKEYS,
  unregisterHotkeys,
  unwatchHoldKey,
  watchHoldKey,
  type HotkeyAction,
} from "./hotkeys";
import type { SttGrant } from "@interview-assistance/llm";
import { account, SERVER_URL, ServerError } from "./account";
import { Background, guessKind } from "./background";
import { DOC_EXTENSIONS, readDocText } from "./doc-text";
import { Answerer } from "./llm/answerer";
import { HELPERS } from "./llm/prompt";
import { readyModelIds } from "./llm/providers";
import { catchUnhandled, logError } from "./log";
import { Practice } from "./practice";
import { PrepSheets } from "./prep";
import {
  allowPanelClose,
  createPanel,
  hidePanel,
  movePanel,
  nudgeOpacity,
  panelState,
  sendToPanel,
  setHiddenFromShare,
  setOpacity,
  setPanelTheme,
  showPanel,
  toggleClickThrough,
  togglePanel,
} from "./panel";
import type { ActiveSession } from "./session";
import { Sessions } from "./sessions";
import { FONT_SCALE, getSettings, inRange, isMicDevice, THEMES, TRANSCRIPT_SIZE, updateSettings } from "./settings";
import { captureShot, thumbnail, type Shot } from "./shots";
import { chooseRegion } from "./snip";
import { SessionStore } from "./store";
import { createTray, refreshTray } from "./tray";
import { Updater } from "./updater";
import {
  DEFAULT_HOLD_KEY,
  DEFAULT_HOTKEYS,
  shortcutLabel,
  shortcutProblem,
  type ShortcutTarget,
} from "../shared/hotkeys";
import {
  findModel,
  INSTRUCTIONS_LIMIT,
  isAnswerStyle,
  isBackgroundKind,
  modelLabel,
  type AccountState,
  type AskKind,
  type HelperId,
  type BackgroundKind,
  type BackgroundResult,
  type ExportResult,
  type MicAccess,
  type PracticeOptions,
  type ProfileApplied,
  type LineUpdate,
  type SessionEnded,
  type SessionInfo,
  type Settings,
  type ShortcutResult,
  type SignInResult,
  type Speaker,
  type SttConfig,
  type SttTokenResult,
} from "../shared/types";

const RENDERER_DIR = path.join(__dirname, "../renderer");
const PRELOAD = path.join(__dirname, "../preload/index.js");
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "connect-src 'self' wss://api.deepgram.com",
].join("; ");

// Built UI is served from app://panel/ rather than file:// so ES modules and the audio worklet load normally.
protocol.registerSchemesAsPrivileged([
  { scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

// The end-to-end test (--autorun): development, or an installer built with IA_TEST_BUILD=1. It gets its own settings,
// session log and FQA folder, so test sessions never mix with real ones.
const AUTORUN = (!app.isPackaged || __TEST_BUILD__) && process.env.IA_AUTORUN;
if (AUTORUN) {
  app.setPath("userData", path.join(AUTORUN, "user-data"));
  app.setPath("documents", path.join(AUTORUN, "documents"));
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  catchUnhandled();
  loadDevEnv();
  app.on("second-instance", () => showPanel());
  void app.whenReady().then(main);
}

async function main(): Promise<void> {
  let panel: BrowserWindow | null = null;
  /** Runs one of the panel's hooks; with a user activation, which getDisplayMedia() needs. */
  const callPanel = <T>(code: string, fallback: T): Promise<T> =>
    panel && !panel.isDestroyed() ? panel.webContents.executeJavaScript(code, true) : Promise.resolve(fallback);
  const renderDiagrams: DiagramRenderer = (sources) =>
    callPanel(`window.panelHooks.renderDiagrams(${JSON.stringify(sources)})`, sources.map(() => null));
  const recoverAudio = (speaker: Speaker | "all") =>
    callPanel(`window.panelHooks.recoverAudio(${JSON.stringify(speaker)})`, undefined).catch((err) =>
      logError("recover audio", err),
    );

  const store = new SessionStore();
  const answerer = new Answerer(store, sendToPanel);
  const background = new Background();
  background.load();
  const sessions = new Sessions(store, answerer, renderDiagrams, background);
  const practice = new Practice(answerer, background, sendToPanel, renderDiagrams);
  const prep = new PrepSheets(background, renderDiagrams);
  let announced = "";
  const updater = new Updater(
    () => Boolean(sessions.active),
    (status) => {
      sendToPanel("update", status);
      if (status.state !== "ready" || announced === status.version) return;
      announced = status.version;
      sendToPanel("notice", {
        level: "info",
        text: `Version ${status.version} is ready. It installs when you quit, or restart now from Settings → General.`,
      });
    },
  );

  const onHotkey = (action: HotkeyAction) => {
    if (action === "answer") void askLatest();
    else if (action === "snip") void snip(true);
    else if (action === "multiSnip") void snip(false);
    else if (action === "clickThrough") toggleClickThrough();
    else if (action === "opacityUp") nudgeOpacity(0.1);
    else if (action === "opacityDown") nudgeOpacity(-0.1);
    else if (action === "togglePanel") togglePanel();
    else if (action === "scrollUp") sendToPanel("answers:scroll", { direction: -1 });
    else if (action === "scrollDown") sendToPanel("answers:scroll", { direction: 1 });
    else if (action === "moveLeft") movePanel(-1, 0);
    else if (action === "moveRight") movePanel(1, 0);
    else if (action === "moveUp") movePanel(0, -1);
    else if (action === "moveDown") movePanel(0, 1);
  };

  const warnTaken = (failed: HotkeyAction[]) => {
    if (!failed.length) return;
    const keys = failed.map((action) => shortcutLabel(getSettings().hotkeys[action]));
    sendToPanel("notice", { level: "warn", text: `Another app already uses ${keys.join(", ")}.` });
  };

  const sendShots = (session: ActiveSession) =>
    sendToPanel(
      "shots:changed",
      session.shots.map((shot) => ({ id: shot.id, dataUrl: thumbnail(shot) })),
    );

  /**
   * Answers with the multi-snip stack attached, if any (unless `stack` is false), plus `extra`. Screenshots switch to
   * the screen model. `label` is what the answer card shows instead of `typed`; `auto` marks auto-answer's asks.
   */
  const ask = async (
    kind: AskKind,
    typed: string | null,
    {
      extra = [],
      stack = true,
      label,
      auto,
    }: { extra?: Shot[]; stack?: boolean; label?: string; auto?: boolean } = {},
  ) => {
    const session = sessions.active;
    if (!session) return;
    const settings = getSettings();
    const limit = findModel(settings.screenModel.model)?.maxImages ?? 1;
    const shots = [...(stack ? session.shots : []), ...extra].slice(-limit);
    if (stack && session.shots.length) {
      session.shots = [];
      sendShots(session);
    }
    const choice = shots.length ? settings.screenModel : settings.answerModel;
    const asked = kind === "latest" && shots.length ? "screen" : kind;
    await answerer.ask(session, asked, typed, choice, shots, { label, auto });
  };

  // Stacked snips wait for the user's own next question, so auto-answer leaves them alone.
  const autoAnswer = new AutoAnswer({
    active: () => sessions.active,
    enabled: () => getSettings().autoAnswer,
    busy: () => answerer.busy,
    idle: () => answerer.idle(),
    answer: (session, text) => (sessions.active === session ? ask("line", text, { stack: false, auto: true }) : Promise.resolve()),
  });

  const askLatest = () => ask("latest", null);

  /** Ctrl+9 answers the selected region straight away; Ctrl+8 adds it to the stack for the next question. */
  const snip = async (andAnswer: boolean) => {
    const session = sessions.active;
    if (!session) return;
    const choice = await chooseRegion(PRELOAD, loadRenderer);
    if (!choice || sessions.active !== session) return;
    let shot: Shot;
    try {
      shot = await captureShot(choice);
    } catch (err) {
      sendToPanel("notice", { level: "error", text: err instanceof Error ? err.message : String(err) });
      return;
    }
    if (andAnswer) return ask("screen", null, { extra: [shot] });

    const { model } = getSettings().screenModel;
    const limit = findModel(model)?.maxImages ?? 1;
    if (session.shots.length >= limit) {
      const count = limit === 1 ? "1 screenshot" : `${limit} screenshots`;
      sendToPanel("notice", {
        level: "info",
        text: `${modelLabel(model)} reads up to ${count} at a time, so the oldest was dropped.`,
      });
    }
    session.shots = [...session.shots, shot].slice(-limit);
    sendShots(session);
  };

  /** The shortcuts that only work during a call, and hold-to-speak. */
  const bindSessionShortcuts = () => {
    const settings = getSettings();
    warnTaken(registerHotkeys(settings.hotkeys, SESSION_HOTKEYS, onHotkey));
    void watchHoldKey(settings.holdToSpeakKey, (down) => sendToPanel("hold-to-speak", { down })).then(
      (error) => error && sendToPanel("notice", { level: "warn", text: error }),
    );
  };

  // While the shortcut editor waits for a key press, nothing is registered, so the press reaches the panel.
  let recording = false;
  const setRecording = (on: boolean) => {
    if (on === recording) return;
    recording = on;
    panel?.webContents.setIgnoreMenuShortcuts(on);
    if (on) {
      unregisterHotkeys(getSettings().hotkeys, [...ALWAYS_HOTKEYS, ...SESSION_HOTKEYS]);
      unwatchHoldKey();
    } else {
      warnTaken(registerHotkeys(getSettings().hotkeys, ALWAYS_HOTKEYS, onHotkey));
      if (sessions.active) bindSessionShortcuts();
    }
  };

  const setShortcut = (target: ShortcutTarget, value: string): ShortcutResult => {
    if (target !== "holdToSpeak" && !Object.hasOwn(DEFAULT_HOTKEYS, target)) {
      return { ok: false, message: "There's no such shortcut." };
    }
    // Released first: it unregisters the old keys, and leaves only other apps able to hold the new ones.
    setRecording(true);
    const { hotkeys, holdToSpeakKey } = getSettings();
    let message = shortcutProblem(target, value, hotkeys, holdToSpeakKey);
    if (!message && target !== "holdToSpeak" && !isAvailable(value)) {
      message = `Another app already uses ${shortcutLabel(value)}.`;
    }
    if (!message) {
      updateSettings(target === "holdToSpeak" ? { holdToSpeakKey: value } : { hotkeys: { ...hotkeys, [target]: value } });
    }
    setRecording(false);
    return message ? { ok: false, message } : { ok: true, settings: getSettings() };
  };

  const startSession = (): SessionInfo => {
    // A real call takes over from practice.
    practice.cancel();
    setRecording(false);
    const wasActive = Boolean(sessions.active);
    const info = sessions.start();
    if (!wasActive) bindSessionShortcuts();
    return info;
  };

  const stopSession = async (): Promise<SessionEnded | null> => {
    autoAnswer.cancel();
    unregisterHotkeys(getSettings().hotkeys, SESSION_HOTKEYS);
    unwatchHoldKey();
    sendToPanel("shots:changed", []);
    const ended = await sessions.end();
    updater.sessionEnded();
    return ended;
  };

  const applySettings = (patch: Partial<Settings>): Settings => {
    // The panel may change these; the rest are set by the app itself.
    const { hideFromScreenShare, opacity, sttLanguage, filterEcho, setupDone } = patch;
    const separateVoices = typeof patch.separateVoices === "boolean" ? patch.separateVoices : undefined;
    const theme = patch.theme && THEMES.includes(patch.theme) ? patch.theme : undefined;
    const fontScale = inRange(patch.fontScale, FONT_SCALE) ?? undefined;
    const transcriptSize = inRange(patch.transcriptSize, TRANSCRIPT_SIZE) ?? undefined;
    const transcriptCollapsed =
      typeof patch.transcriptCollapsed === "boolean" ? patch.transcriptCollapsed : undefined;
    const autoAnswerOn = typeof patch.autoAnswer === "boolean" ? patch.autoAnswer : undefined;
    const answerModel = patch.answerModel && findModel(patch.answerModel.model) ? patch.answerModel : undefined;
    const screenModel =
      patch.screenModel && findModel(patch.screenModel.model)?.maxImages ? patch.screenModel : undefined;
    const recapModel =
      patch.recapModel && findModel(patch.recapModel.model)?.structured ? patch.recapModel : undefined;
    const answerStyle = isAnswerStyle(patch.answerStyle) ? patch.answerStyle : undefined;
    const instructions =
      typeof patch.instructions === "string" ? patch.instructions.slice(0, INSTRUCTIONS_LIMIT) : undefined;
    // Null is a choice too: back to Windows' default.
    const micDevice = patch.micDevice === null || isMicDevice(patch.micDevice) ? patch.micDevice : undefined;
    const allowed = Object.fromEntries(
      Object.entries({
        answerModel,
        answerStyle,
        instructions,
        micDevice,
        screenModel,
        recapModel,
        hideFromScreenShare,
        opacity,
        sttLanguage,
        filterEcho,
        separateVoices,
        setupDone,
        theme,
        fontScale,
        transcriptSize,
        transcriptCollapsed,
        autoAnswer: autoAnswerOn,
      }).filter(([, v]) => v !== undefined),
    ) as Partial<Settings>;
    const settings = updateSettings(allowed);
    if (hideFromScreenShare !== undefined) {
      setHiddenFromShare(hideFromScreenShare);
      refreshTray();
    }
    if (opacity !== undefined) setOpacity(opacity);
    if (theme) setPanelTheme(theme);
    if (autoAnswerOn === false) autoAnswer.cancel();
    return settings;
  };

  const sttConfig = (): SttConfig => {
    if (DEMO) return { provider: "demo" };
    const model = process.env.DEEPGRAM_MODEL || "nova-3";
    const { sttLanguage: language, separateVoices: diarize } = getSettings();
    // Signed in, the panel asks for a short-lived token per connection and never holds a Deepgram key.
    if (account.signedIn) return { provider: "deepgram", model, language, diarize };
    const key = process.env.DEEPGRAM_API_KEY;
    if (!key) return { provider: "none", reason: "Sign in under Settings → General to get a live transcript." };
    // Developer mode: the key from apps/desktop/.env.
    return { provider: "deepgram", key, model, language, diarize };
  };

  const accountState = async (): Promise<AccountState> => {
    const state: AccountState = { server: SERVER_URL, account: null, signedIn: account.signedIn };
    try {
      state.account = await account.info();
    } catch (err) {
      state.error = err instanceof Error ? err.message : String(err);
    }
    state.signedIn = account.signedIn;
    // The account info just fetched may have a new plan, or the server new keys.
    void pushModels();
    return state;
  };

  /** Tells the panel which models to offer, after anything that can change them: signing in or out, a new plan. */
  const pushModels = async () => sendToPanel("models:changed", await readyModelIds());

  account.load();
  account.onSignedOut = () => {
    sendToPanel("notice", { level: "warn", text: "Your sign-in expired. Sign in again under Settings → General." });
    void pushModels();
  };

  ipcMain.handle("settings:get", () => getSettings());
  ipcMain.handle("settings:update", (_event, patch: Partial<Settings>) => applySettings(patch));
  ipcMain.handle("models:get", () => readyModelIds());
  ipcMain.on("shortcuts:record", (_event, on: boolean) => setRecording(Boolean(on)));
  ipcMain.handle("shortcuts:set", (_event, target: ShortcutTarget, value: string) =>
    setShortcut(String(target) as ShortcutTarget, String(value)),
  );
  ipcMain.handle("shortcuts:reset", (): Settings => {
    setRecording(true);
    updateSettings({ hotkeys: { ...DEFAULT_HOTKEYS }, holdToSpeakKey: DEFAULT_HOLD_KEY });
    setRecording(false);
    return getSettings();
  });
  ipcMain.handle("settings:choose-fqa-dir", async () => {
    const result = await dialog.showOpenDialog({
      title: "Folder for interview Q&A PDFs",
      defaultPath: getSettings().fqaDir,
      properties: ["openDirectory", "createDirectory"],
    });
    return result.canceled || !result.filePaths[0] ? getSettings() : updateSettings({ fqaDir: result.filePaths[0] });
  });
  ipcMain.handle("panel:get-state", () => panelState());
  ipcMain.handle("stt:config", () => sttConfig());
  ipcMain.handle("stt:token", async (): Promise<SttTokenResult> => {
    try {
      const response = await account.request("/v1/stt/token", { method: "POST" });
      return { ok: true, grant: (await response.json()) as SttGrant };
    } catch (err) {
      const retryable = err instanceof ServerError ? err.retryable : true;
      return { ok: false, message: err instanceof Error ? err.message : String(err), retryable };
    }
  });
  ipcMain.on("stt:usage", (_event, seconds: number) => {
    if (!account.signedIn || !(seconds > 0)) return;
    void account
      .request("/v1/stt/usage", { method: "POST", body: JSON.stringify({ seconds }) })
      .catch((err) => logError("report transcription time", err));
  });
  ipcMain.handle("account:get", () => accountState());
  ipcMain.handle("account:sign-in", async (_event, email: string, password: string, create: boolean): Promise<SignInResult> => {
    try {
      const signedIn = await account.signIn(email, password, create);
      void pushModels();
      return { ok: true, account: signedIn };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
  });
  ipcMain.handle("account:sign-out", async () => {
    await account.signOut();
    void pushModels();
  });
  ipcMain.handle("background:get", () => background.state());
  ipcMain.handle("background:add-files", async (): Promise<BackgroundResult> => {
    const result = await dialog.showOpenDialog({
      title: "Add your resume, a job description, notes or stories",
      filters: [{ name: "PDF, Word, text or Markdown", extensions: DOC_EXTENSIONS }],
      properties: ["openFile", "multiSelections"],
    });
    const failed: string[] = [];
    for (const file of result.canceled ? [] : result.filePaths) {
      const name = path.basename(file);
      try {
        background.add(path.parse(name).name, guessKind(name), await readDocText(file), name);
      } catch (err) {
        failed.push(`${name}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    const state = background.state();
    return failed.length ? { ok: false, message: failed.join("\n"), state } : { ok: true, state };
  });
  ipcMain.handle(
    "background:save",
    (_event, id: string | null, name: string, kind: BackgroundKind, text: string): BackgroundResult => {
      try {
        const checkedKind: BackgroundKind = isBackgroundKind(kind) ? kind : "me";
        const state = id ? background.update(id, name, checkedKind, text) : background.add(name, checkedKind, text, null);
        return { ok: true, state };
      } catch (err) {
        return { ok: false, message: err instanceof Error ? err.message : String(err), state: background.state() };
      }
    },
  );
  ipcMain.handle("background:set-enabled", (_event, id: string, enabled: boolean) => background.setEnabled(id, enabled));
  ipcMain.handle("background:remove", (_event, id: string) => background.remove(id));
  ipcMain.handle("profiles:save", (_event, id: string | null, name: string): BackgroundResult => {
    const { answerModel, screenModel, answerStyle, instructions } = getSettings();
    const picks = { answerModel, screenModel, answerStyle, instructions };
    const state = background.saveProfile(id ? String(id) : null, String(name), picks);
    return { ok: true, state };
  });
  ipcMain.handle("profiles:apply", (_event, id: string | null): ProfileApplied => {
    const { state, picks } = background.applyProfile(id ? String(id) : null);
    // applySettings drops a model the catalogue no longer has.
    const settings = applySettings({
      ...(picks?.answerModel && { answerModel: picks.answerModel }),
      ...(picks?.screenModel && { screenModel: picks.screenModel }),
      ...(picks && { answerStyle: picks.answerStyle }),
      // Profiles saved before there were instructions leave them as they are.
      ...(typeof picks?.instructions === "string" && { instructions: picks.instructions }),
    });
    return { background: state, settings };
  });
  ipcMain.handle("profiles:remove", (_event, id: string) => background.removeProfile(String(id)));
  ipcMain.handle("setup:mic-access", (): MicAccess => {
    const status = systemPreferences.getMediaAccessStatus("microphone");
    return status === "granted" ? "granted" : status === "denied" || status === "restricted" ? "denied" : "unknown";
  });
  ipcMain.on("setup:open-mic-settings", () => void shell.openExternal("ms-settings:privacy-microphone"));
  ipcMain.handle("update:status", () => updater.status);
  ipcMain.handle("update:check", () => updater.check());
  ipcMain.handle("update:install", () => updater.install());
  ipcMain.handle("session:start", () => startSession());
  ipcMain.handle("session:rename", (_event, title: string) => sessions.rename(title));
  ipcMain.handle("session:stop", () => stopSession());
  ipcMain.on("session:line", (_event, update: LineUpdate) => {
    sessions.updateLine(update);
    autoAnswer.onLine(update);
  });
  ipcMain.handle("ask", (_event, text: string) => {
    if (!sessions.active) throw new Error("Start a session first.");
    void ask("typed", text);
  });
  ipcMain.handle("ask:line", (_event, key: string) => {
    const session = sessions.active;
    if (!session) throw new Error("Start a session first.");
    // The main process's copy of the line, not the panel's.
    const text = session.lineText(String(key));
    if (!text) throw new Error("That line is no longer in the transcript.");
    session.answeredLines.add(String(key));
    void ask("line", text);
  });
  ipcMain.handle("ask:follow-up", (_event, text: string, label: string) => {
    if (!sessions.active) throw new Error("Start a session first.");
    void ask("typed", String(text), { stack: false, label: String(label).slice(0, 300) });
  });
  ipcMain.handle("ask:helper", (_event, id: HelperId) => {
    if (!sessions.active) throw new Error("Start a session first.");
    const helper = HELPERS[id];
    if (!helper) throw new Error(`Unknown helper "${id}".`);
    void ask("helper", helper.request, { stack: false, label: helper.label });
  });
  ipcMain.on("ask:cancel", () => answerer.cancel());
  ipcMain.handle("practice:start", (_event, options: PracticeOptions) => {
    if (sessions.active) throw new Error("Stop the session before practising.");
    return practice.start({ count: Number(options?.count), focus: options?.focus });
  });
  ipcMain.handle("practice:feedback", (_event, index: number, answer: string) =>
    practice.feedback(Number(index), String(answer ?? "")),
  );
  ipcMain.handle("practice:finish", () => practice.finish());
  ipcMain.on("practice:cancel", () => practice.cancel());

  ipcMain.handle("prep:get", () => prep.get());
  ipcMain.handle("prep:create", () => prep.create());
  ipcMain.on("shots:remove", (_event, id: number) => {
    const session = sessions.active;
    if (!session) return;
    session.shots = session.shots.filter((shot) => shot.id !== id);
    sendShots(session);
  });
  ipcMain.on("panel:set-opacity", (_event, opacity: number) => setOpacity(opacity));
  ipcMain.on("panel:toggle-click-through", () => toggleClickThrough());
  ipcMain.on("panel:hide", () => hidePanel());
  ipcMain.handle("shell:open-path", (_event, target: string) => {
    // Only the FQA folder and what's in it.
    const root = path.resolve(getSettings().fqaDir);
    const resolved = path.resolve(target);
    if (resolved !== root && !resolved.startsWith(root + path.sep)) return "Refused: outside the FQA folder";
    if (resolved === root) fs.mkdirSync(root, { recursive: true });
    return shell.openPath(resolved);
  });
  ipcMain.handle("history:list", (_event, query: string) => sessions.history(String(query ?? "").slice(0, 200)));
  ipcMain.handle("history:get", (_event, id: number) => sessions.detail(Number(id)));
  ipcMain.handle("history:export", (_event, id: number): ExportResult => {
    try {
      return { ok: true, path: sessions.exportMarkdown(Number(id)) };
    } catch (err) {
      logError("export Markdown", err);
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
  });
  ipcMain.handle("history:delete", (_event, id: number): string | null => {
    try {
      sessions.delete(Number(id));
      return null;
    } catch (err) {
      logError("delete session", err);
      return err instanceof Error ? err.message : String(err);
    }
  });
  ipcMain.handle("history:open", (_event, id: number) => {
    // The path comes from the session log, not the panel.
    const file = sessions.pdfPath(id);
    return file ? shell.openPath(file) : "That session has no PDF.";
  });
  ipcMain.on("audio:recover", (_event, speaker: Speaker) => void recoverAudio(speaker));
  ipcMain.on("log:error", (_event, text: string) => logError("panel", String(text).slice(0, 4000)));
  ipcMain.on("app:quit", () => app.quit());

  serveRenderer();
  allowMediaCapture();

  let quitting = false;
  app.on("before-quit", (event) => {
    if (quitting) return;
    // Ending the session writes its FQA PDF, so quitting waits for it.
    event.preventDefault();
    quitting = true;
    void stopSession()
      .catch((err) => logError("end session on quit", err))
      .finally(() => {
        allowPanelClose();
        app.quit();
      });
  });

  const panelWindow = await createPanel(PRELOAD, loadRenderer);
  panel = panelWindow;
  createTray({
    togglePanel,
    isHiddenFromShare: () => panelState().hiddenFromShare,
    setHiddenFromShare: (hidden) => applySettings({ hideFromScreenShare: hidden }),
    quit: () => app.quit(),
  });
  warnTaken(registerHotkeys(getSettings().hotkeys, ALWAYS_HOTKEYS, onHotkey));
  updater.start();

  // The shortcuts come back even if the editor never says it's done: the user left the panel, or its page died.
  panelWindow.on("blur", () => setRecording(false));
  panelWindow.on("hide", () => setRecording(false));

  // If the panel's renderer dies mid-call, reload it and, once it says it's ready, carry on capturing into the same
  // session.
  let resumeWhenReady = false;
  panelWindow.webContents.on("render-process-gone", (_event, details) => {
    logError("panel renderer", `${details.reason} (exit code ${details.exitCode})`);
    if (quitting) return;
    setRecording(false);
    resumeWhenReady = true;
    void loadRenderer(panelWindow).catch((err) => logError("reload panel", err));
  });
  ipcMain.on("panel:ready", () => {
    const active = sessions.active;
    if (!resumeWhenReady || !active) return;
    resumeWhenReady = false;
    const info = { id: active.id, title: active.title, startedAt: new Date(active.startedAt).toISOString() };
    void callPanel(`window.panelHooks.resumeSession(${JSON.stringify(info)})`, undefined).catch((err) =>
      logError("resume session", err),
    );
  });

  // After sleep, devices and sockets are often gone: re-open both audio sources.
  powerMonitor.on("resume", () => {
    if (sessions.active) void recoverAudio("all");
  });

  // A crash or forced quit during a call left its session open: finish it now so its PDF isn't lost.
  void sessions.recoverUnfinished().then((recovered) => {
    for (const ended of recovered) {
      if (!ended.fqaPath) continue;
      sendToPanel("notice", {
        level: "info",
        text: `Recovered "${ended.title}" from last time: ${ended.questions} questions saved to a PDF.`,
        path: ended.fqaPath,
      });
    }
  });

  if (AUTORUN) {
    await runAutorun(AUTORUN, {
      panel: panelWindow,
      sessions,
      answerer,
      askLatest,
      snip,
      recoverAudio,
      updater,
      background,
    }).catch((err) => logError("autorun", err));
    app.quit();
  }
}

/** Loads a page of the UI: the panel (index.html) or the snip overlay. */
async function loadRenderer(win: BrowserWindow, page = "index.html"): Promise<void> {
  const devServer = process.env.ELECTRON_RENDERER_URL;
  const base = !app.isPackaged && devServer ? devServer.replace(/\/?$/, "/") : "app://panel/";
  await win.loadURL(new URL(page, base).toString());
}

function serveRenderer(): void {
  protocol.handle("app", async (request) => {
    const file = path.join(RENDERER_DIR, decodeURIComponent(new URL(request.url).pathname));
    if (!file.startsWith(RENDERER_DIR + path.sep)) return new Response("Not found", { status: 404 });
    const response = await net.fetch(pathToFileURL(file).toString());
    const headers = new Headers(response.headers);
    headers.set("Content-Security-Policy", CSP);
    return new Response(response.body, { status: response.status, headers });
  });
}

function allowMediaCapture(): void {
  // The panel may use the microphone and copy answers; nothing else.
  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) =>
    callback(permission === "media" || permission === "clipboard-sanitized-write"),
  );
  // getDisplayMedia() gets the primary screen plus system audio (WASAPI loopback), with no picker.
  session.defaultSession.setDisplayMediaRequestHandler((_request, callback) => {
    desktopCapturer.getSources({ types: ["screen"] }).then(
      (sources) => callback(sources[0] ? { video: sources[0], audio: "loopback" } : null),
      () => callback(null),
    );
  });
}

app.on("will-quit", () => unregisterHotkeys(getSettings().hotkeys, [...ALWAYS_HOTKEYS, ...SESSION_HOTKEYS]));
