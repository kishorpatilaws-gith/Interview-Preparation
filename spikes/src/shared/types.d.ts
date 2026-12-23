// Types shared by the Electron main process, the preload bridge and the lab UI.

export type CaptureVerdict = "hidden" | "black-box" | "visible" | "inconclusive";

export interface CaptureProbe {
  label: string;
  samples: number;
  /** Share of sample points inside the probe window that came out magenta in the capture. */
  magentaFraction: number;
  blackFraction: number;
  /** PNG crop of the capture around the probe window. */
  screenshot: string;
}

export interface CaptureTestResult {
  windowsBuild: number | null;
  excludeFromCaptureSupported: boolean;
  electronReportsProtected: boolean;
  control: CaptureProbe;
  protected: CaptureProbe;
  verdict: CaptureVerdict;
}

export type HotkeyId = "answer" | "snip" | "multiSnip" | "clickThrough" | "opacityUp" | "opacityDown";

export interface HotkeyResult {
  id: HotkeyId;
  action: string;
  accelerator: string;
  registered: boolean;
  error?: string;
}

export interface HotkeyPress {
  id: HotkeyId;
  accelerator: string;
  at: number;
  overlayOpacity: number;
  clickThrough: boolean;
}

export interface PushToTalkStatus {
  ok: boolean;
  key: string;
  error?: string;
}

export interface PushToTalkEvent {
  state: "down" | "up";
  heldMs?: number;
}

export interface LabConfig {
  deepgramKey: string | null;
  deepgramModel: string;
  deepgramLanguage: string;
  fqaDir: string;
  resultsDir: string;
  hotkeys: HotkeyResult[];
  pushToTalk: PushToTalkStatus;
}

export interface AudioSourceCheck {
  ok: boolean;
  device?: string;
  error?: string;
  chunks?: number;
  rms?: number;
  baselineRms?: number;
  toneRms?: number;
}

export interface AudioSelfTest {
  mic: AudioSourceCheck;
  system: AudioSourceCheck;
  /** The test tone played through the speakers showed up in the system-audio capture. */
  toneDetected: boolean;
}

export interface FqaItem {
  question: string;
  /** Suggested answer, Markdown. */
  answer: string;
  category?: string;
  askedAt: string;
  model?: string;
  /** What the user actually said, from the transcript. */
  youSaid?: string;
  /** File paths or data: URLs. */
  screenshots?: string[];
}

export interface FqaSession {
  title: string;
  startedAt: string;
  endedAt: string;
  items: FqaItem[];
}

export interface LabApi {
  getConfig(): Promise<LabConfig>;
  runCaptureTest(): Promise<CaptureTestResult>;
  setProtection(on: boolean): Promise<boolean>;
  makeSamplePdf(): Promise<string>;
  openPath(target: string): Promise<string>;
  saveResults(data: object): Promise<string>;
  onHotkey(callback: (press: HotkeyPress) => void): void;
  onPushToTalk(callback: (event: PushToTalkEvent) => void): void;
}

declare global {
  interface Window {
    lab: LabApi;
    labAudioSelfTest(): Promise<AudioSelfTest>;
  }
}
