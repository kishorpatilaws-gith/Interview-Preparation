import { useEffect, useReducer, useRef, useState } from "react";
import { applyAppearance, stepFontScale, TRANSCRIPT_SIZE } from "./appearance";
import { Answers, type AnswersHandle } from "./components/Answers";
import { AnswerStyleBar } from "./components/AnswerStyle";
import { AskBox } from "./components/AskBox";
import { BackgroundBar, BackgroundSheet } from "./components/Background";
import { HistorySheet } from "./components/HistorySheet";
import { PracticeSheet } from "./components/PracticeSheet";
import { PrepSheet } from "./components/PrepSheet";
import { renderDiagrams } from "./components/Mermaid";
import { Notices } from "./components/Notices";
import { SettingsPanel, type SettingsTab } from "./components/SettingsPanel";
import { Setup } from "./components/Setup";
import { ShotsTray } from "./components/ShotsTray";
import { Splitter } from "./components/Splitter";
import { TitleBar } from "./components/TitleBar";
import { Sources, Transcript } from "./components/Transcript";
import { errorMessage, holdKeyLabel, shortcut } from "./format";
import { setLevel } from "./levels";
import { initialState, noticeAction, reducer } from "./state";
import { DemoTranscriber } from "./stt/demo";
import { EchoFilter } from "./stt/echo-filter";
import { LiveTranscriber, type Transcriber, type TranscriberEvents } from "./stt/transcriber";
import type { ShortcutTarget } from "../../shared/hotkeys";
import {
  findModel,
  type AccountState,
  type BackgroundResult,
  type BackgroundState,
  type HelperId,
  type LineUpdate,
  type Notice,
  type SessionEnded,
  type SessionInfo,
  type Settings,
  type Speaker,
  type UpdateStatus,
} from "../../shared/types";

const api = window.api;

/** The title bar's pick answers everything it can: snips too, if it reads images. A text-only pick leaves snips alone. */
function titleBarPick(settings: Settings, model: string): Partial<Settings> {
  const patch: Partial<Settings> = { answerModel: { ...settings.answerModel, model } };
  if (findModel(model)?.maxImages) patch.screenModel = { ...settings.screenModel, model };
  return patch;
}

// A lost audio source is re-opened up to this many times, a little later each time.
const MAX_RECOVERY_ATTEMPTS = 5;

export function App() {
  const [state, dispatch] = useReducer(reducer, initialState);
  const [showSettings, setShowSettings] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>("answers");
  const [showHistory, setShowHistory] = useState(false);
  const [showPractice, setShowPractice] = useState(false);
  const [showPrep, setShowPrep] = useState(false);
  /** A new story the prep sheet asked for, which the background sheet opens on. */
  const [startStory, setStartStory] = useState<{ name: string; question: string } | null>(null);
  const [accountState, setAccountState] = useState<AccountState | null>(null);
  /** Ids of the models that have a key, for the pickers; null until known. */
  const [models, setModels] = useState<string[] | null>(null);
  const [update, setUpdate] = useState<UpdateStatus | null>(null);
  const [background, setBackground] = useState<BackgroundState | null>(null);
  const [showBackground, setShowBackground] = useState(false);
  /** The transcript's size while its splitter is being dragged. */
  const [draggedSize, setDraggedSize] = useState<number | null>(null);
  const answersRef = useRef<AnswersHandle>(null);
  const transcriber = useRef<Transcriber | null>(null);
  const echoFilter = useRef<EchoFilter | null>(null);
  const recoveryAttempts = useRef<Record<Speaker, number>>({ you: 0, them: 0 });
  /** The missing mic already warned about, so that each device change doesn't say it again. */
  const missingMic = useRef<string | null>(null);
  // Handlers registered once still read the current state through this.
  const latest = useRef(state);
  latest.current = state;
  const notify = (notice: Notice) => dispatch(noticeAction(notice));

  useEffect(() => {
    void api.getSettings().then((settings) => dispatch({ type: "settings", settings }));
    void api.getPanelState().then((panel) => dispatch({ type: "panel", panel }));
    void api.getUpdateStatus().then(setUpdate);
    void api.getBackground().then(setBackground);
    void api.getModels().then(setModels);
    const unsubscribe = [
      api.on("models:changed", setModels),
      api.on("ask:started", (ask) => dispatch({ type: "ask-started", ask })),
      api.on("ask:delta", ({ id, text }) => dispatch({ type: "ask-delta", id, text })),
      api.on("ask:finished", (finished) => dispatch({ type: "ask-finished", finished })),
      api.on("panel:state", (panel) => dispatch({ type: "panel", panel })),
      api.on("shots:changed", (shots) => dispatch({ type: "shots", shots })),
      api.on("hold-to-speak", ({ down }) => void holdToSpeak(down)),
      api.on("notice", (notice) => dispatch(noticeAction(notice))),
      api.on("update", setUpdate),
      api.on("answers:scroll", ({ direction }) => answersRef.current?.scrollPage(direction)),
    ];

    window.panelHooks = {
      recoverAudio: async (speaker) => {
        const current = transcriber.current;
        if (!current) return;
        if (speaker === "all") return current.recover();
        if (await current.reopen(speaker)) recoveryAttempts.current[speaker] = 0;
        else retryRecovery(speaker);
      },
      resumeSession: (session) => beginCapture(session),
      renderDiagrams,
    };
    api.panelReady();

    const onError = (event: ErrorEvent) => api.logError(`${event.message} (${event.filename}:${event.lineno})`);
    const onRejection = (event: PromiseRejectionEvent) =>
      api.logError(event.reason instanceof Error ? (event.reason.stack ?? event.reason.message) : String(event.reason));
    // Ctrl + mouse wheel changes the text size, at most a step every 120 ms so a trackpad doesn't race through it.
    let lastStep = 0;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      const scale = latest.current.settings?.fontScale;
      if (scale === undefined || !event.deltaY || event.timeStamp - lastStep < 120) return;
      lastStep = event.timeStamp;
      const next = stepFontScale(scale, event.deltaY < 0 ? 1 : -1);
      if (next !== scale) void updateSettings({ fontScale: next });
    };
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    window.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      unsubscribe.forEach((off) => off());
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
      window.removeEventListener("wheel", onWheel);
    };
  }, []);

  const theme = state.settings?.theme;
  const fontScale = state.settings?.fontScale;
  useEffect(() => {
    if (theme && fontScale) applyAppearance(theme, fontScale);
  }, [theme, fontScale]);

  // A newly picked microphone takes over at once, mid-call too.
  const micId = state.settings?.micDevice?.id;
  useEffect(() => {
    void transcriber.current?.reopen("you");
  }, [micId]);

  /** Asks the main process to re-open a lost source; only it can grant system audio the user activation it needs. */
  const retryRecovery = (speaker: Speaker) => {
    const attempt = ++recoveryAttempts.current[speaker];
    if (attempt > MAX_RECOVERY_ATTEMPTS) {
      notify({ level: "error", text: `Couldn't get the ${speaker === "them" ? "system audio" : "microphone"} back. Stop and start the session.` });
      return;
    }
    window.setTimeout(() => api.recoverAudio(speaker), attempt === 1 ? 500 : 2000 * attempt);
  };

  /** Speech while the key is held becomes a question; it's asked when the key is released. */
  const holdToSpeak = async (down: boolean) => {
    const current = transcriber.current;
    if (!current) return;
    if (down) {
      current.startDictation();
      dispatch({ type: "dictating", dictating: true });
      return;
    }
    const text = await current.stopDictation();
    dispatch({ type: "dictating", dictating: false });
    if (text) ask(text);
    else notify({ level: "info", text: "Didn't catch a question. Hold the key while you speak." });
  };

  /** Starts transcribing into `session`: a new one, or one the main process kept going while the panel reloaded. */
  const beginCapture = async (session: SessionInfo) => {
    dispatch({ type: "session-started", session });
    const config = await api.getSttConfig();
    const emitLine = (update: LineUpdate) => {
      dispatch({ type: "line", update });
      api.updateLine(update);
    };
    const filter = latest.current.settings?.filterEcho === false ? null : new EchoFilter(emitLine);
    echoFilter.current = filter;
    recoveryAttempts.current = { you: 0, them: 0 };
    missingMic.current = null;
    const events: TranscriberEvents = {
      onLevel: setLevel,
      onLine: filter ? (update) => filter.handle(update) : emitLine,
      onStatus: (speaker, status, detail) => dispatch({ type: "source", speaker, status, detail }),
      onLost: retryRecovery,
      onMic: (name, missing) => {
        if (missing && missing !== missingMic.current) {
          notify({ level: "warn", text: `"${missing}" isn't available, so this is using ${name || "the default microphone"}.` });
        }
        missingMic.current = missing;
      },
    };
    transcriber.current = config.provider === "demo" ? new DemoTranscriber(events) : new LiveTranscriber(config, events);
    await transcriber.current.start();
  };

  const startSession = async () => {
    try {
      await beginCapture(await api.startSession());
    } catch (err) {
      notify({ level: "error", text: errorMessage(err) });
    }
  };

  const stopSession = async () => {
    transcriber.current?.stop();
    transcriber.current = null;
    // Lines still waiting for an echo decision go to the session before it ends.
    echoFilter.current?.flush();
    echoFilter.current = null;
    dispatch({ type: "session-ending" });
    try {
      const ended = await api.stopSession();
      if (ended) endedNotices(ended).forEach(notify);
    } catch (err) {
      notify({ level: "error", text: errorMessage(err) });
    } finally {
      dispatch({ type: "session-ended" });
    }
  };

  const updateSettings = async (patch: Partial<Settings>) =>
    dispatch({ type: "settings", settings: await api.updateSettings(patch) });

  /** Assigns a shortcut; resolves to why it was refused, or null. */
  const setShortcut = async (target: ShortcutTarget, value: string): Promise<string | null> => {
    const result = await api.setShortcut(target, value);
    if (!result.ok) return result.message;
    dispatch({ type: "settings", settings: result.settings });
    return null;
  };

  const ask = (text: string) => void api.ask(text).catch((err) => notify({ level: "error", text: errorMessage(err) }));
  const askLine = (key: string) =>
    void api.askLine(key).catch((err) => notify({ level: "error", text: errorMessage(err) }));
  const followUp = (text: string, label: string) =>
    void api.followUp(text, label).catch((err) => notify({ level: "error", text: errorMessage(err) }));
  const askHelper = (id: HelperId) =>
    void api.askHelper(id).catch((err) => notify({ level: "error", text: errorMessage(err) }));

  /** Keeps the dragged size up until the saved one arrives, so the transcript doesn't jump back in between. */
  const resizeTranscript = async (size: number) => {
    setDraggedSize(size);
    await updateSettings({ transcriptSize: size });
    setDraggedSize(null);
  };

  const openPath = async (target: string) => {
    const error = await api.openPath(target);
    if (error) notify({ level: "error", text: error });
  };

  const openSessionPdf = async (id: number) => {
    const error = await api.openSessionPdf(id);
    if (error) notify({ level: "error", text: error });
  };

  const toggleSettings = () => {
    if (!showSettings) void api.getAccount().then(setAccountState);
    setShowSettings(!showSettings);
  };

  const signIn = async (email: string, password: string, create: boolean): Promise<string | null> => {
    const result = await api.signIn(email, password, create);
    if (!result.ok) return result.message;
    setAccountState(await api.getAccount());
    if (session) notify({ level: "info", text: "Signed in. Transcription switches to your account from the next session." });
    return null;
  };

  const signOut = async () => {
    await api.signOut();
    setAccountState(await api.getAccount());
  };

  /** Keeps the panel's copy of the background current; resolves to the error to show, if any. */
  const applyBackground = (result: BackgroundResult): string | null => {
    setBackground(result.state);
    return result.ok ? null : result.message;
  };

  const openBackground = () => {
    setShowSettings(false);
    setShowBackground(true);
  };

  const applyProfile = async (id: string | null) => {
    try {
      const applied = await api.applyProfile(id);
      setBackground(applied.background);
      dispatch({ type: "settings", settings: applied.settings });
    } catch (err) {
      notify({ level: "error", text: errorMessage(err) });
    }
  };

  const deleteSession = async (id: number): Promise<string | null> => {
    try {
      return await api.historyDelete(id);
    } catch (err) {
      return errorMessage(err);
    }
  };

  const installUpdate = async () => {
    const refused = await api.installUpdate();
    if (refused) notify({ level: "info", text: refused });
  };

  const { settings, panel, session } = state;
  const last = state.answers.at(-1);
  const streaming = last?.status === "thinking" || last?.status === "streaming";
  const keys = settings?.hotkeys;
  const hints =
    keys && settings
      ? `${shortcut(keys.answer)} answer · ${shortcut(keys.snip)} snip · ${shortcut(keys.multiSnip)} stack · ` +
        `hold ${holdKeyLabel(settings.holdToSpeakKey)} to ask · ${shortcut(keys.clickThrough)} click-through`
      : "";

  return (
    <div className={`app${panel.clickThrough ? " click-through" : ""}`}>
      <TitleBar
        session={session}
        ending={state.ending}
        settings={settings}
        models={models}
        onStart={startSession}
        onStop={stopSession}
        onRename={(title) => void api.renameSession(title)}
        onModel={(model) => settings && void updateSettings(titleBarPick(settings, model))}
        onAutoAnswer={(on) => void updateSettings({ autoAnswer: on })}
        onSettings={toggleSettings}
        onHide={() => api.hidePanel()}
      />
      {panel.clickThrough && keys && (
        <div className="banner">Click-through is on. Press {shortcut(keys.clickThrough)} to use the panel again.</div>
      )}
      {session ? (
        <Sources sources={state.sources} />
      ) : (
        <>
          <BackgroundBar
            state={background}
            onOpen={openBackground}
            onApplyProfile={(id) => void applyProfile(id)}
            onPrep={() => setShowPrep(true)}
            onPractice={() => setShowPractice(true)}
          />
          {settings && (
            <AnswerStyleBar value={settings.answerStyle} onChange={(answerStyle) => void updateSettings({ answerStyle })} />
          )}
        </>
      )}
      {!settings?.transcriptCollapsed && (
        <Transcript
          lines={state.lines}
          active={Boolean(session)}
          size={draggedSize ?? settings?.transcriptSize ?? TRANSCRIPT_SIZE.initial}
          onAnswer={askLine}
        />
      )}
      <Splitter
        size={draggedSize ?? settings?.transcriptSize ?? TRANSCRIPT_SIZE.initial}
        collapsed={settings?.transcriptCollapsed ?? false}
        lines={state.lines.length}
        onDrag={setDraggedSize}
        onResize={(size) => void resizeTranscript(size)}
        onToggle={() => settings && void updateSettings({ transcriptCollapsed: !settings.transcriptCollapsed })}
      />
      <Answers
        answers={state.answers}
        answerKey={keys ? shortcut(keys.answer) : ""}
        onFollowUp={session ? followUp : null}
        handle={answersRef}
      />
      <Notices
        notices={state.notices}
        onDismiss={(id) => dispatch({ type: "dismiss-notice", id })}
        onOpen={(target) => void openPath(target)}
      />
      <ShotsTray shots={state.shots} onRemove={(id) => api.removeShot(id)} />
      <AskBox
        disabled={!session}
        streaming={streaming}
        dictating={state.dictating}
        hints={hints}
        onAsk={ask}
        onHelper={askHelper}
        onCancel={() => api.cancelAsk()}
      />
      {settings && !settings.setupDone && !session && (
        <Setup
          settings={settings}
          background={background}
          onMic={(micDevice) => void updateSettings({ micDevice })}
          onAddBackgroundFiles={async () => applyBackground(await api.addBackgroundFiles())}
          onOpenBackground={openBackground}
          onFinish={() => void updateSettings({ setupDone: true })}
        />
      )}
      {showSettings && settings && (
        <SettingsPanel
          tab={settingsTab}
          onTab={setSettingsTab}
          settings={settings}
          models={models}
          panel={panel}
          account={accountState}
          onSignIn={signIn}
          onSignOut={() => void signOut()}
          background={background}
          onOpenBackground={openBackground}
          update={update}
          inSession={Boolean(session)}
          onCheckUpdates={() => void api.checkForUpdates().then(setUpdate)}
          onInstallUpdate={() => void installUpdate()}
          onChange={(patch) => void updateSettings(patch)}
          onChooseFqaDir={() => void api.chooseFqaDir().then((s) => dispatch({ type: "settings", settings: s }))}
          onOpenFqaDir={() => void openPath(settings.fqaDir)}
          onOpenHistory={() => {
            setShowSettings(false);
            setShowHistory(true);
          }}
          shortcuts={{
            onRecord: (on) => api.recordShortcut(on),
            onSet: setShortcut,
            onReset: () => void api.resetShortcuts().then((s) => dispatch({ type: "settings", settings: s })),
          }}
          onRunSetup={() => {
            setShowSettings(false);
            void updateSettings({ setupDone: false });
          }}
          onQuit={() => api.quit()}
          onClose={() => setShowSettings(false)}
        />
      )}
      {showPractice && settings && !session && (
        <PracticeSheet
          settings={settings}
          background={background}
          onOpenBackground={() => setShowBackground(true)}
          openPath={(target) => void openPath(target)}
          onClose={() => setShowPractice(false)}
        />
      )}
      {showPrep && settings && !session && (
        <PrepSheet
          settings={settings}
          background={background}
          onOpenBackground={() => setShowBackground(true)}
          onWriteStory={(name, question) => {
            setStartStory({ name, question });
            setShowBackground(true);
          }}
          openPath={(target) => void openPath(target)}
          onClose={() => setShowPrep(false)}
        />
      )}
      {showBackground && background && (
        <BackgroundSheet
          state={background}
          onAddFiles={async () => applyBackground(await api.addBackgroundFiles())}
          onSave={async (id, name, kind, text) => applyBackground(await api.saveBackgroundDoc(id, name, kind, text))}
          onToggle={(id, enabled) => void api.setBackgroundEnabled(id, enabled).then(setBackground)}
          onRemove={(id) => void api.removeBackgroundDoc(id).then(setBackground)}
          onSaveProfile={async (id, name) => applyBackground(await api.saveProfile(id, name))}
          onApplyProfile={(id) => void applyProfile(id)}
          onRemoveProfile={(id) => void api.removeProfile(id).then(setBackground)}
          startStory={startStory}
          onClose={() => {
            setShowBackground(false);
            setStartStory(null);
          }}
        />
      )}
      {showHistory && (
        <HistorySheet
          list={(query) => api.historyList(query)}
          get={(id) => api.historyGet(id)}
          exportMarkdown={(id) => api.historyExport(id)}
          remove={deleteSession}
          openPdf={(id) => void openSessionPdf(id)}
          openPath={(target) => void openPath(target)}
          onClose={() => setShowHistory(false)}
        />
      )}
    </div>
  );
}

function endedNotices(ended: SessionEnded): Notice[] {
  const notices: Notice[] = [];
  const count = ended.questions === 1 ? "1 question" : `${ended.questions} questions`;
  if (ended.fqaPath) notices.push({ level: "info", text: `Saved ${count} from "${ended.title}" to a PDF.`, path: ended.fqaPath });
  else if (ended.fqaError) notices.push({ level: "error", text: `Couldn't save the Q&A PDF: ${ended.fqaError}` });
  else notices.push({ level: "info", text: "Session ended. Nothing was asked, so no PDF." });
  if (ended.recapError) {
    notices.push({ level: "warn", text: `No recap (${ended.recapError}), so the PDF only has the assistant's answers.` });
  }
  return notices;
}
