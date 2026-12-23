// The contract between the main process, the preload bridge and the panel UI.

import type { AccountInfo, SttGrant } from "@interview-assistance/llm/api";
import type { Effort, ModelChoice } from "@interview-assistance/llm/models";
import type { AnswerStyle } from "./answer-style";
import type { ShortcutTarget } from "./hotkeys";

// The model catalogue lives in the shared LLM package, which the server uses too.
export { findModel, MODELS, modelLabel, PROVIDER_LABELS } from "@interview-assistance/llm/models";
export type { Effort, ModelChoice, ModelInfo, ProviderId } from "@interview-assistance/llm/models";
export type { AccountInfo } from "@interview-assistance/llm/api";
export { ANSWER_STYLES, isAnswerStyle } from "./answer-style";
export type { AnswerStyle } from "./answer-style";

export type Speaker = "you" | "them";

/**
 * How a line's speaker is shown and sent to models. `voice` tells the people on Them's side apart when "Separate
 * voices" is on: the first voice Deepgram hears (0) stays "Them", the others are "Them 2", "Them 3"…
 */
export function speakerLabel(speaker: Speaker, voice?: number | null): string {
  if (speaker === "you") return "You";
  return voice ? `Them ${voice + 1}` : "Them";
}

/** Electron accelerators, e.g. "CommandOrControl+Enter". */
export interface Hotkeys {
  answer: string;
  snip: string;
  multiSnip: string;
  clickThrough: string;
  opacityUp: string;
  opacityDown: string;
  togglePanel: string;
  /** Scroll the answers while focus stays in the call app. */
  scrollUp: string;
  scrollDown: string;
  /** Move the panel, e.g. while click-through is on and it can't be dragged. */
  moveLeft: string;
  moveRight: string;
  moveUp: string;
  moveDown: string;
}

/** The panel's colours. "contrast" is high contrast: white on black, brighter accents. */
export type Theme = "dark" | "light" | "contrast";

export interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A microphone picked in Settings. The name finds it again if its id has changed. */
export interface MicDevice {
  id: string;
  label: string;
}

export interface Settings {
  /** Bumped when a default changes in a way saved settings should pick up. */
  version: number;
  /** Model for live answers (Ctrl+Enter and typed questions). */
  answerModel: ModelChoice;
  /** How answers are shaped, from the next session on. */
  answerStyle: AnswerStyle;
  /** The user's own instructions for answers (tone, what to stress), from the next session on; empty for none. */
  instructions: string;
  /** Model for anything with screenshots; must read images. */
  screenModel: ModelChoice;
  /** Model that writes the end-of-session recap; must return structured JSON. */
  recapModel: ModelChoice;
  hideFromScreenShare: boolean;
  opacity: number;
  /** Where a PDF of each finished session's questions and answers is saved. */
  fqaDir: string;
  sttLanguage: string;
  /** Null: Windows' default microphone. */
  micDevice: MicDevice | null;
  /** Drop mic lines that repeat what Them just said: their audio leaking from the speakers into the mic. */
  filterEcho: boolean;
  /** Tell the voices on Them's side apart ("Them", "Them 2"), from the next session on. */
  separateVoices: boolean;
  hotkeys: Hotkeys;
  /** Held to ask by voice; a uiohook-napi key name, e.g. "CtrlRight". */
  holdToSpeakKey: string;
  panelBounds?: Bounds;
  /** The first-run setup was finished or skipped. */
  setupDone: boolean;
  theme: Theme;
  /** Text size, 1 = 13 px. */
  fontScale: number;
  /** Share of the panel's height the transcript takes. */
  transcriptSize: number;
  transcriptCollapsed: boolean;
  /** Answer Them's questions as they finish, without Ctrl+Enter. */
  autoAnswer: boolean;
}

export type ShortcutResult = { ok: true; settings: Settings } | { ok: false; message: string };

/** Whether Windows lets desktop apps use the microphone (Settings → Privacy → Microphone). */
export type MicAccess = "granted" | "denied" | "unknown";

export type SttConfig =
  | {
      provider: "deepgram";
      model: string;
      language: string;
      /** Label the voices in the computer's sound (Deepgram diarization). */
      diarize: boolean;
      /** Developer mode only. Signed in, the panel gets a short-lived token from the server for each connection. */
      key?: string;
    }
  | { provider: "demo" }
  | { provider: "none"; reason: string };

export type SttTokenResult = { ok: true; grant: SttGrant } | { ok: false; message: string; retryable: boolean };

export interface AccountState {
  server: string;
  /** Signed in: the account; null when signed out, or when the server couldn't be reached to fetch it. */
  account: AccountInfo | null;
  signedIn: boolean;
  /** Set when signed in but the server couldn't be reached. */
  error?: string;
}

export type SignInResult = { ok: true; account: AccountInfo } | { ok: false; message: string };

/**
 * What a background document describes: the user (resume, their notes), which answers may claim as experience; the
 * role (job description, company notes), which they only link that experience to; or a story the user wrote about
 * something they did, which answers tell when asked about that kind of thing.
 */
export type BackgroundKind = "me" | "role" | "story";

export const isBackgroundKind = (value: unknown): value is BackgroundKind =>
  value === "me" || value === "role" || value === "story";

/** Most characters of the user's own instructions. */
export const INSTRUCTIONS_LIMIT = 1_500;

/** A resume, job description or notes that answers and the recap draw on. */
export interface BackgroundDoc {
  id: string;
  name: string;
  kind: BackgroundKind;
  text: string;
  /** Sent with sessions from the next one on. */
  enabled: boolean;
  /** The file it was read from, if any. */
  source: string | null;
}

/**
 * One interview's setup: which background documents (stories too) are switched on, the models to use, the answer
 * style and the user's instructions.
 */
export interface Profile {
  id: string;
  name: string;
  docIds: string[];
  /** Null: leave the model as it is. */
  answerModel: ModelChoice | null;
  screenModel: ModelChoice | null;
  answerStyle: AnswerStyle;
  /** Missing in profiles saved before there were instructions: leave them as they are. */
  instructions?: string;
}

export interface BackgroundState {
  docs: BackgroundDoc[];
  /** Most characters of resume, notes and job descriptions a session sends. */
  limit: number;
  /** Characters of those that are switched on. */
  used: number;
  /** Most characters of stories a session sends; they have their own allowance. */
  storyLimit: number;
  /** Characters of the stories switched on. */
  storyUsed: number;
  profiles: Profile[];
  /** The profile last picked or saved; sessions are named after it. */
  activeProfile: string | null;
  /** The documents switched on now differ from the active profile's. */
  profileChanged: boolean;
}

/** After picking a profile: its documents switched on, and its models set. */
export interface ProfileApplied {
  background: BackgroundState;
  settings: Settings;
}

export type BackgroundResult = { ok: true; state: BackgroundState } | { ok: false; message: string; state: BackgroundState };

/** The installed app's updates, as Settings shows them. */
export type UpdateState =
  /** Development build: updates only apply to an installed app. */
  | { state: "unsupported" }
  | { state: "idle" }
  | { state: "checking" }
  | { state: "current" }
  /** Found during a session; it downloads when the session ends. */
  | { state: "waiting"; version: string }
  | { state: "downloading"; version: string; percent: number }
  /** Installs when the app quits, or on Restart. */
  | { state: "ready"; version: string }
  | { state: "error"; message: string };

export type UpdateStatus = UpdateState & {
  /** This app's version. */
  current: string;
  /** ISO time of the last finished check. */
  checkedAt: string | null;
};

export interface SessionInfo {
  id: number;
  title: string;
  startedAt: string;
}

export interface SessionEnded {
  id: number;
  title: string;
  /** Questions in the PDF. */
  questions: number;
  fqaPath: string | null;
  fqaError?: string;
  /** Set when the recap couldn't be written and the PDF only has the assistant's answers. */
  recapError?: string;
}

/** A finished session, for the history list. */
export interface PastSession {
  id: number;
  title: string;
  startedAt: string;
  endedAt: string | null;
  hasPdf: boolean;
  /** Questions the recap found; null without a recap. */
  questions: number | null;
}

/** A question and its answer in a past session, as its PDF has them. */
export interface HistoryItem {
  category?: string;
  question: string;
  askedAt: string;
  youSaid?: string;
  /** The recap's take on what the user said: what worked, what was missing. */
  feedback?: string;
  /** 1 to 5, for what the user said. */
  score?: number;
  /** Markdown. */
  answer: string;
  answerLabel?: string;
  model?: string;
  screenshots: number;
}

/** Counted from a call's transcript, with no model. */
export interface CallStats {
  youWords: number;
  themWords: number;
  /** The user's share of the words spoken, 0 to 1; null when nobody spoke. */
  talkShare: number | null;
  /** The user's speaking pace; null when there's too little to tell, or the lines have no end times (older sessions). */
  wordsPerMinute: number | null;
  /** Filler words and phrases the user said, most frequent first. */
  fillers: { word: string; count: number }[];
  fillerCount: number;
  /** Fillers per 100 of the user's words; null without words. */
  fillersPer100: number | null;
  /** The user's turns (everything they said between two of Them's lines) longer than two minutes. */
  longAnswers: number;
  /** Seconds, for the user's longest turn; null without timing. */
  longestAnswerSec: number | null;
}

/** After a call: how it went, from the recap and the transcript. */
export interface Debrief {
  stats: CallStats;
  /** From the recap; empty when there's none, or it was written before debriefs. */
  strengths: string[];
  improve: string[];
  /** Skills and terms the job description stresses that the user never said. */
  missedKeywords: string[];
}

/** Everything History shows about one past session. */
export interface SessionDetail extends PastSession {
  summary: string | null;
  debrief: Debrief | null;
  /** From the recap (every question asked), or the assistant's answers alone when there's no recap. */
  items: HistoryItem[];
  hasRecap: boolean;
  lines: { speaker: Speaker; text: string; atMs: number; voice: number | null }[];
}

export type ExportResult = { ok: true; path: string } | { ok: false; message: string };

/** A likely question on the prep sheet, with an answer drawn only from the user's background. */
export interface PrepQuestion {
  /** e.g. Introduction, Experience, Behavioral, Technical, Role fit. */
  category: string;
  question: string;
  /** Why they'd likely ask it: what in the job description or resume points to it. */
  why: string;
  /** Markdown, first person. Only [bracketed prompts] when it needs a story the user hasn't written. */
  answer: string;
  /** A question about something the user has done, with no story of theirs that fits. */
  needsStory: boolean;
  /** The user's story the answer tells; with needsStory, a name for the story to write. */
  story: string | null;
}

/** Likely questions and how to answer them, from the background, written before an interview. */
export interface Prep {
  /** The profile it was written for; null for none. */
  profileId: string | null;
  title: string;
  createdAt: string;
  /** What the role cares about most, in two or three sentences. */
  focus: string;
  questions: PrepQuestion[];
  /** What the role asks for that the background doesn't show, and how to answer honestly. */
  gaps: string[];
  /** Questions to ask them. */
  toAsk: string[];
  pdfPath: string | null;
  pdfError?: string;
  /** The background switched on now differs from what it was written from. */
  stale?: boolean;
}

/** What a practice interview asks about. */
export type PracticeFocus = "mixed" | "behavioral" | "technical" | "system-design";

export interface PracticeOptions {
  /** Questions to ask, 3 to 8. */
  count: number;
  focus: PracticeFocus;
}

export interface PracticeQuestion {
  /** e.g. Introduction, Behavioral, Technical. */
  category: string;
  text: string;
}

export interface PracticeStarted {
  title: string;
  questions: PracticeQuestion[];
}

export interface PracticeFeedback {
  /** 1 to 5; null if the model gave none. */
  score: number | null;
  /** Markdown, without the score line. */
  text: string;
}

export interface PracticeResult {
  /** Average of the scores given; null if none were. */
  average: number | null;
  /** Markdown. */
  review: string;
  pdfPath: string | null;
  pdfError?: string;
}

/**
 * One utterance, sent repeatedly while it grows; `done` once the speaker finishes it. Empty text withdraws the line,
 * e.g. when it turned out to be speaker echo.
 */
export interface LineUpdate {
  key: string;
  speaker: Speaker;
  text: string;
  done: boolean;
  /** Which of Them's voices said it, with "Separate voices" on; see speakerLabel. */
  voice?: number;
}

/**
 * "latest": answer the latest question in the transcript (Ctrl+Enter). "line": answer a transcript line the user
 * picked. "typed": answer what the user typed or said with hold-to-speak, or a follow-up button. "screen": answer what
 * the attached screenshots show. "helper": one of the buttons that help with the call itself (HelperId), whose answers
 * stay out of the recap and the PDF.
 */
export type AskKind = "latest" | "line" | "typed" | "screen" | "helper";

/** "Catch me up" and "Questions to ask them". */
export type HelperId = "catch-up" | "questions";

/** A screen selection from the snip overlay, in the display's coordinates; null rect means the whole display. */
export interface SnipChoice {
  display: number;
  rect: Bounds | null;
}

/** A snip waiting in the stack, as the panel shows it. */
export interface ShotThumb {
  id: number;
  dataUrl: string;
}

export type AskStatus = "done" | "cancelled" | "refused" | "error";

export interface AskStarted {
  id: number;
  kind: AskKind;
  /** Asked by auto-answer rather than the user. */
  auto?: boolean;
  question: string | null;
  model: string;
  effort: Effort;
  screenshots: number;
}

export interface AskFinished {
  id: number;
  status: AskStatus;
  message?: string;
  servedBy?: string;
  firstTextMs?: number;
  totalMs?: number;
}

export interface PanelState {
  opacity: number;
  clickThrough: boolean;
  hiddenFromShare: boolean;
}

export interface Notice {
  level: "info" | "warn" | "error";
  text: string;
  /** A file or folder the notice can open. */
  path?: string;
}

/** Events the main process pushes to the panel. */
export interface MainEvents {
  "ask:started": AskStarted;
  "ask:delta": { id: number; text: string };
  "ask:finished": AskFinished;
  "panel:state": PanelState;
  /** The multi-snip stack changed. */
  "shots:changed": ShotThumb[];
  /** The hold-to-speak key went down or up. */
  "hold-to-speak": { down: boolean };
  notice: Notice;
  update: UpdateStatus;
  /** The models that can answer changed (signed in or out, or the plan changed): their ids. */
  "models:changed": string[];
  /** A scroll shortcut: a page up (-1) or down (1) in the answers. */
  "answers:scroll": { direction: 1 | -1 };
  /** Practice feedback as it's written: for question `index`, or the closing review (index -1). */
  "practice:delta": { index: number; text: string };
}

/** What the preload script exposes to the panel as `window.api`. */
export interface DesktopApi {
  getSettings(): Promise<Settings>;
  updateSettings(patch: Partial<Settings>): Promise<Settings>;
  /** Ids of the models that have a key (signed in: on the server, and in the plan), for the model pickers. */
  getModels(): Promise<string[]>;
  /** Opens a folder picker; resolves to the settings, changed or not. */
  chooseFqaDir(): Promise<Settings>;
  getPanelState(): Promise<PanelState>;
  /** While the shortcut editor waits for a key press: releases every shortcut, so the press reaches the panel. */
  recordShortcut(on: boolean): void;
  /** Assigns a shortcut, or the hold-to-speak key. Refused with a message when it clashes. */
  setShortcut(target: ShortcutTarget, value: string): Promise<ShortcutResult>;
  /** Every shortcut and the hold-to-speak key back to their defaults. */
  resetShortcuts(): Promise<Settings>;
  getSttConfig(): Promise<SttConfig>;
  /** Signed in: a short-lived Deepgram token for one connection. */
  getSttToken(): Promise<SttTokenResult>;
  /** Seconds of audio sent for transcription, which count against the plan. */
  reportSttSeconds(seconds: number): void;

  getAccount(): Promise<AccountState>;
  signIn(email: string, password: string, create: boolean): Promise<SignInResult>;
  signOut(): Promise<void>;

  getBackground(): Promise<BackgroundState>;
  /** Opens a file picker and adds what was chosen. */
  addBackgroundFiles(): Promise<BackgroundResult>;
  /** Adds a document (no id) or changes one. */
  saveBackgroundDoc(id: string | null, name: string, kind: BackgroundKind, text: string): Promise<BackgroundResult>;
  setBackgroundEnabled(id: string, enabled: boolean): Promise<BackgroundState>;
  removeBackgroundDoc(id: string): Promise<BackgroundState>;
  /** Saves what's switched on now, the models, the answer style and the instructions as a new profile (no id) or over one. */
  saveProfile(id: string | null, name: string): Promise<BackgroundResult>;
  /**
   * Switches on a profile's documents, sets its models, style and instructions; null leaves everything as it is, with
   * no profile.
   */
  applyProfile(id: string | null): Promise<ProfileApplied>;
  removeProfile(id: string): Promise<BackgroundState>;

  getMicAccess(): Promise<MicAccess>;
  /** Opens Windows' microphone privacy settings. */
  openMicSettings(): void;

  getUpdateStatus(): Promise<UpdateStatus>;
  checkForUpdates(): Promise<UpdateStatus>;
  /** Restarts into a downloaded update; refused during a session. */
  installUpdate(): Promise<string | null>;

  startSession(): Promise<SessionInfo>;
  renameSession(title: string): Promise<void>;
  stopSession(): Promise<SessionEnded | null>;
  updateLine(update: LineUpdate): void;
  /** Finished sessions, newest first; `query` matches titles, transcripts, answers and recaps. */
  historyList(query: string): Promise<PastSession[]>;
  historyGet(id: number): Promise<SessionDetail | null>;
  /** Writes a session's questions, answers and transcript as Markdown in the FQA folder. */
  historyExport(id: number): Promise<ExportResult>;
  /** Deletes a session from the log, with its snips; its PDF stays. Resolves to an error message, or null. */
  historyDelete(id: number): Promise<string | null>;
  openSessionPdf(id: number): Promise<string>;
  /** Asks the main process to re-open an audio source; system audio needs a user activation only it can grant. */
  recoverAudio(speaker: Speaker): void;
  /** Records an error in the local log. */
  logError(message: string): void;
  /** The panel has installed its hooks; after a reload, the main process can resume the session now. */
  panelReady(): void;

  /** Answers `text`, with the multi-snip stack attached if there is one. */
  ask(text: string): Promise<void>;
  /** Answers one transcript line (by its key), with the multi-snip stack attached if there is one. */
  askLine(key: string): Promise<void>;
  /** Asks about the last answer; `label` is what the answer card shows. The multi-snip stack stays for later. */
  followUp(text: string, label: string): Promise<void>;
  /** "Catch me up" or "Questions to ask them". The multi-snip stack stays for later. */
  askHelper(id: HelperId): Promise<void>;
  cancelAsk(): void;
  removeShot(id: number): void;

  /** Starts a practice interview: the answer model writes its questions. Refused during a session. */
  practiceStart(options: PracticeOptions): Promise<PracticeStarted>;
  /** Feedback on the answer to question `index`, streamed as "practice:delta" events as it's written. */
  practiceFeedback(index: number, answer: string): Promise<PracticeFeedback>;
  /** The closing review (streamed as index -1) and the practice PDF. */
  practiceFinish(): Promise<PracticeResult>;
  /** Stops whatever practice is writing, and forgets the practice. */
  practiceCancel(): void;

  /** The prep sheet last written for the active profile (or with none); null if there isn't one. */
  prepGet(): Promise<Prep | null>;
  /** Writes a new prep sheet, and its PDF, from the background switched on now. */
  prepCreate(): Promise<Prep>;

  /** Used by the snip overlay. */
  finishSnip(choice: SnipChoice): void;
  cancelSnip(): void;

  setOpacity(opacity: number): void;
  toggleClickThrough(): void;
  hidePanel(): void;
  openPath(target: string): Promise<string>;
  quit(): void;

  on<E extends keyof MainEvents>(event: E, listener: (payload: MainEvents[E]) => void): () => void;
}

/** Functions the panel exposes as `window.panelHooks`, which the main process calls with a user activation. */
export interface PanelHooks {
  /** Re-opens one audio source, or both after sleep. */
  recoverAudio(speaker: Speaker | "all"): Promise<void>;
  /** After the panel was reloaded mid-call: picks the session back up and restarts capture. */
  resumeSession(session: SessionInfo): Promise<void>;
  /** Draws Mermaid sources as SVG for the FQA PDF; null where a source doesn't parse. */
  renderDiagrams(sources: string[]): Promise<(string | null)[]>;
}
