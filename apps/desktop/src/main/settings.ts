import fs from "node:fs";
import path from "node:path";
import { app } from "electron";
import { DEFAULT_HOLD_KEY, DEFAULT_HOTKEYS } from "../shared/hotkeys";
import { findModel, isAnswerStyle, type MicDevice, type Settings, type Theme } from "../shared/types";

const settingsFile = () => path.join(app.getPath("userData"), "settings.json");

// 2: answers default to Groq (free) during development; older saved model choices are reset to it.
const SETTINGS_VERSION = 2;

export const THEMES: Theme[] = ["dark", "light", "contrast"];
export const FONT_SCALE = { min: 0.8, max: 1.6 };
export const TRANSCRIPT_SIZE = { min: 0.1, max: 0.75, initial: 0.3 };

const clamp = (value: number, { min, max }: { min: number; max: number }) => Math.min(max, Math.max(min, value));
/** A number in range, rounded to 2 places; null when `value` isn't a number. */
export const inRange = (value: unknown, range: { min: number; max: number }): number | null =>
  typeof value === "number" && Number.isFinite(value) ? Math.round(clamp(value, range) * 100) / 100 : null;

function defaults(): Settings {
  return {
    version: SETTINGS_VERSION,
    answerModel: { model: "openai/gpt-oss-120b", effort: "low" },
    answerStyle: "standard",
    instructions: "",
    screenModel:{ model: "qwen/qwen3.8-27b", effort: "low" },
    recapModel: { model: "openai/gpt-oss-120b", effort: "medium" },
    hideFromScreenShare: true,
    opacity: 1,
    // getPath follows a Documents folder that Windows has moved, e.g. into OneDrive.
    fqaDir: path.join(app.getPath("documents"), "InterviewAssistance", "FQA"),
    sttLanguage: "en",
    micDevice: null,
    filterEcho: true,
    separateVoices: false,
    holdToSpeakKey: DEFAULT_HOLD_KEY,
    setupDone: false,
    theme: "dark",
    fontScale: 1,
    transcriptSize: TRANSCRIPT_SIZE.initial,
    transcriptCollapsed: false,
    autoAnswer: false,
    hotkeys: { ...DEFAULT_HOTKEYS },
  };
}

let current: Settings | null = null;

export const isMicDevice = (value: unknown): value is MicDevice =>
  typeof (value as MicDevice | null)?.id === "string" && typeof (value as MicDevice).label === "string";

export function getSettings(): Settings {
  if (!current) {
    const base = defaults();
    let saved: Partial<Settings> = {};
    try {
      saved = JSON.parse(fs.readFileSync(settingsFile(), "utf8"));
    } catch {
      // First run, or an unreadable file: start from defaults.
    }
    if (saved.version !== SETTINGS_VERSION || !findModel(saved.answerModel?.model ?? "")) delete saved.answerModel;
    if (!findModel(saved.screenModel?.model ?? "")?.maxImages) delete saved.screenModel;
    if (!findModel(saved.recapModel?.model ?? "")?.structured) delete saved.recapModel;
    if (!isAnswerStyle(saved.answerStyle)) delete saved.answerStyle;
    if (typeof saved.instructions !== "string") delete saved.instructions;
    if (!isMicDevice(saved.micDevice)) delete saved.micDevice;
    if (!THEMES.includes(saved.theme as Theme)) delete saved.theme;
    if (inRange(saved.fontScale, FONT_SCALE) === null) delete saved.fontScale;
    if (inRange(saved.transcriptSize, TRANSCRIPT_SIZE) === null) delete saved.transcriptSize;
    current = { ...base, ...saved, version: SETTINGS_VERSION, hotkeys: { ...base.hotkeys, ...saved.hotkeys } };
  }
  return current;
}

export function updateSettings(patch: Partial<Settings>): Settings {
  current = { ...getSettings(), ...patch };
  fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
  fs.writeFileSync(settingsFile(), JSON.stringify(current, null, 2));
  return current;
}
