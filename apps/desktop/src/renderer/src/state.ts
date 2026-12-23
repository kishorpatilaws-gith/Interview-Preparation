import type {
  AskFinished,
  AskKind,
  AskStarted,
  AskStatus,
  LineUpdate,
  Notice,
  PanelState,
  SessionInfo,
  Settings,
  ShotThumb,
  Speaker,
} from "../../shared/types";
import type { SourceStatus } from "./stt/transcriber";

export interface Line {
  key: string;
  speaker: Speaker;
  text: string;
  done: boolean;
  /** Which of Them's voices, with "Separate voices" on. */
  voice?: number;
}

export interface Answer {
  id: number;
  kind: AskKind;
  /** Asked by auto-answer. */
  auto?: boolean;
  question: string | null;
  model: string;
  screenshots: number;
  text: string;
  /** "thinking" until the first words arrive. */
  status: "thinking" | "streaming" | AskStatus;
  message?: string;
  servedBy?: string;
  firstTextMs?: number;
}

export interface SourceState {
  status: SourceStatus | "off";
  detail?: string;
}

export interface NoticeItem extends Notice {
  id: number;
}

export interface State {
  settings: Settings | null;
  panel: PanelState;
  session: SessionInfo | null;
  /** Between Stop and the FQA PDF being written. */
  ending: boolean;
  lines: Line[];
  sources: Record<Speaker, SourceState>;
  answers: Answer[];
  /** The multi-snip stack. */
  shots: ShotThumb[];
  /** The hold-to-speak key is down, or its speech is being finished. */
  dictating: boolean;
  notices: NoticeItem[];
}

export type Action =
  | { type: "settings"; settings: Settings }
  | { type: "panel"; panel: PanelState }
  | { type: "session-started"; session: SessionInfo }
  | { type: "session-ending" }
  | { type: "session-ended" }
  | { type: "line"; update: LineUpdate }
  | { type: "source"; speaker: Speaker; status: SourceStatus; detail?: string }
  | { type: "ask-started"; ask: AskStarted }
  | { type: "ask-delta"; id: number; text: string }
  | { type: "ask-finished"; finished: AskFinished }
  | { type: "shots"; shots: ShotThumb[] }
  | { type: "dictating"; dictating: boolean }
  | { type: "notice"; notice: NoticeItem }
  | { type: "dismiss-notice"; id: number };

const OFF: Record<Speaker, SourceState> = { you: { status: "off" }, them: { status: "off" } };
const MAX_LINES = 400;
const MAX_ANSWERS = 50;

export const initialState: State = {
  settings: null,
  panel: { opacity: 1, clickThrough: false, hiddenFromShare: true },
  session: null,
  ending: false,
  lines: [],
  sources: OFF,
  answers: [],
  shots: [],
  dictating: false,
  notices: [],
};

let lastNoticeId = 0;
export const noticeAction = (notice: Notice): Action => ({ type: "notice", notice: { ...notice, id: ++lastNoticeId } });

export function reducer(state: State, action: Action): State {
  switch (action.type) {
    case "settings":
      return { ...state, settings: action.settings };
    case "panel":
      return { ...state, panel: action.panel };
    case "session-started":
      return { ...state, session: action.session, ending: false, lines: [], answers: [] };
    case "session-ending":
      return { ...state, ending: true };
    case "session-ended":
      return { ...state, session: null, ending: false, sources: OFF, shots: [], dictating: false };
    case "line": {
      const { key, speaker, text, done, voice } = action.update;
      const index = state.lines.findLastIndex((line) => line.key === key);
      if (!text.trim()) {
        // Withdrawn, e.g. speaker echo.
        return index === -1 ? state : { ...state, lines: state.lines.toSpliced(index, 1) };
      }
      const lines =
        index === -1
          ? [...state.lines, { key, speaker, text, done, voice }].slice(-MAX_LINES)
          : state.lines.with(index, { key, speaker, text, done, voice });
      return { ...state, lines };
    }
    case "source":
      return { ...state, sources: { ...state.sources, [action.speaker]: { status: action.status, detail: action.detail } } };
    case "ask-started": {
      const { id, kind, auto, question, model, screenshots } = action.ask;
      const answer: Answer = { id, kind, auto, question, model, screenshots, text: "", status: "thinking" };
      return { ...state, answers: [...state.answers, answer].slice(-MAX_ANSWERS) };
    }
    case "ask-delta":
      return updateAnswer(state, action.id, (a) => ({ ...a, status: "streaming", text: a.text + action.text }));
    case "ask-finished": {
      const { id, status, message, servedBy, firstTextMs } = action.finished;
      return updateAnswer(state, id, (a) => ({ ...a, status, message, servedBy, firstTextMs }));
    }
    case "shots":
      return { ...state, shots: action.shots };
    case "dictating":
      return { ...state, dictating: action.dictating };
    case "notice":
      return { ...state, notices: [...state.notices, action.notice].slice(-4) };
    case "dismiss-notice":
      return { ...state, notices: state.notices.filter((n) => n.id !== action.id) };
  }
}

function updateAnswer(state: State, id: number, update: (answer: Answer) => Answer): State {
  const index = state.answers.findLastIndex((a) => a.id === id);
  return index === -1 ? state : { ...state, answers: state.answers.with(index, update(state.answers[index])) };
}
