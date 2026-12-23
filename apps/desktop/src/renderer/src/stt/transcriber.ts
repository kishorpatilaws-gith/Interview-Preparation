import { openMic, openSystemAudio, tapStream } from "../audio/capture";
import { DeepgramStream, type DeepgramAccess, type StreamStatus } from "./deepgram";
import type { LineUpdate, Speaker, SttConfig } from "../../../shared/types";

export type SourceStatus = "starting" | "live" | "reconnecting" | "levels only" | "lost" | "failed";

export interface TranscriberEvents {
  onLevel(speaker: Speaker, rms: number): void;
  onLine(update: LineUpdate): void;
  onStatus(speaker: Speaker, status: SourceStatus, detail?: string): void;
  /** An audio source stopped on its own, e.g. its device went away. */
  onLost?(speaker: Speaker): void;
  /** The mic was opened: its name, and the picked one it's standing in for, if that isn't available. */
  onMic?(name: string, missing: string | null): void;
}

export interface Transcriber {
  start(): Promise<void>;
  stop(): void;
  /** Hold-to-speak: from now on, mic speech is a question for the assistant, not part of the call transcript. */
  startDictation(): void;
  /** Ends dictation and resolves to what was said. */
  stopDictation(): Promise<string>;
  /** Opens a source again; system audio needs a user activation. Resolves to whether it worked. */
  reopen(speaker: Speaker): Promise<boolean>;
  /** After sleep: fresh transcription sockets and both sources opened again. */
  recover(): Promise<void>;
}

const SPEAKERS = ["you", "them"] as const;
// How often the time sent for transcription is reported.
const USAGE_REPORT_MS = 60_000;
const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

/**
 * Turns interim and final results into one growing line per utterance, sent again each time it changes. With voices
 * told apart, a line is one voice's: final text in another voice finishes it and starts the next.
 */
export class UtteranceBuilder {
  // Keys must stay unique across a panel reload mid-session, so each builder starts from its own prefix.
  private readonly prefix = `${Date.now().toString(36)}-`;
  private count = 0;
  private finals = "";
  private interim = "";
  /** The line's voice: from its first final text, or its interim text until then. */
  private voice: number | undefined;

  constructor(
    private readonly speaker: Speaker,
    private readonly emit: (update: LineUpdate) => void,
  ) {}

  interimText(text: string, voice?: number): void {
    this.interim = text;
    // Interim voices are guesses; only final text may switch a line that has some.
    if (!this.finals && voice !== undefined) this.voice = voice;
    this.push(false);
  }

  finalText(text: string, voice?: number): void {
    if (voice !== undefined && this.finals && voice !== this.voice) {
      // Someone else is speaking: what came before is the last voice's line. This text replaces the interim.
      this.interim = "";
      this.end();
    }
    if (!this.finals && voice !== undefined) this.voice = voice;
    this.finals = join(this.finals, text);
    this.interim = "";
    this.push(false);
  }

  end(): void {
    this.finals = join(this.finals, this.interim);
    this.interim = "";
    if (!this.finals) return;
    this.push(true);
    this.count++;
    this.finals = "";
    this.voice = undefined;
  }

  private push(done: boolean): void {
    const text = join(this.finals, this.interim);
    if (!text) return;
    const key = `${this.prefix}${this.speaker}-${this.count}`;
    this.emit({ key, speaker: this.speaker, text, done, ...(this.voice !== undefined && { voice: this.voice }) });
  }
}

const join = (a: string, b: string) => (a && b ? `${a} ${b}` : a || b);

const STREAM_STATUS: Record<StreamStatus, SourceStatus> = {
  connecting: "starting",
  live: "live",
  reconnecting: "reconnecting",
  failed: "failed",
};

/** "You" from the microphone and "Them" from the system audio, each with its own Deepgram stream. */
export class LiveTranscriber implements Transcriber {
  private readonly sources: Partial<Record<Speaker, { stream: MediaStream; stopTap: () => void }>> = {};
  private readonly stt: Partial<Record<Speaker, DeepgramStream>> = {};
  private readonly builders: Record<Speaker, UtteranceBuilder>;
  private stopped = false;
  private usageTimer: number | undefined;
  /** Each source is opened one at a time, so two re-opens can't both leave a stream running. */
  private readonly opening: Record<Speaker, Promise<unknown>> = { you: Promise.resolve(), them: Promise.resolve() };
  /** Mic utterances while the hold-to-speak key is down: finished ones, and the one still being said. */
  private dictation: { finished: string[]; open: string } | null = null;

  /** `micOnly`: no system audio, e.g. for practice, where there's no call to hear. */
  constructor(
    private readonly config: SttConfig,
    private readonly events: TranscriberEvents,
    private readonly micOnly = false,
  ) {
    this.builders = {
      you: new UtteranceBuilder("you", (update) => this.routeYou(update)),
      them: new UtteranceBuilder("them", events.onLine),
    };
  }

  startDictation(): void {
    // Whatever was said before the key went down stays in the transcript.
    this.builders.you.end();
    this.dictation = { finished: [], open: "" };
  }

  async stopDictation(): Promise<string> {
    const dictation = this.dictation;
    if (!dictation) return "";
    await this.stt.you?.finalize();
    this.builders.you.end();
    this.dictation = null;
    // The mic's stream keeps "um"s for the debrief; a question doesn't need them.
    return [...dictation.finished, dictation.open]
      .join(" ")
      .replace(/(^|\s)(um+|uh+|erm)\b[,.]?/gi, "$1")
      .replace(/\s+/g, " ")
      .trim();
  }

  private routeYou(update: LineUpdate): void {
    const dictation = this.dictation;
    if (!dictation) return this.events.onLine(update);
    if (update.done) {
      dictation.finished.push(update.text);
      dictation.open = "";
    } else {
      dictation.open = update.text;
    }
  }

  async start(): Promise<void> {
    // System audio first: getDisplayMedia() needs the click's user activation, which expires.
    if (!this.micOnly) await this.startSource("them", openSystemAudio);
    await (this.opening.you = this.startSource("you", this.openYou));
    navigator.mediaDevices.addEventListener("devicechange", this.followMic);
    window.addEventListener("online", this.reconnectStt);
    this.usageTimer = window.setInterval(this.reportUsage, USAGE_REPORT_MS);
  }

  stop(): void {
    this.stopped = true;
    navigator.mediaDevices.removeEventListener("devicechange", this.followMic);
    window.removeEventListener("online", this.reconnectStt);
    window.clearInterval(this.usageTimer);
    for (const speaker of SPEAKERS) {
      this.sources[speaker]?.stopTap();
      this.stt[speaker]?.close();
      this.builders[speaker].end();
      this.events.onLevel(speaker, 0);
    }
    this.reportUsage();
  }

  /** Transcription time counts against the plan when signed in (the main process ignores it otherwise). */
  private readonly reportUsage = () => {
    const seconds = SPEAKERS.reduce((sum, speaker) => sum + (this.stt[speaker]?.takeSentSeconds() ?? 0), 0);
    if (seconds > 0) window.api.reportSttSeconds(Math.round(seconds));
  };

  private async startSource(speaker: Speaker, open: () => Promise<MediaStream>): Promise<void> {
    this.events.onStatus(speaker, "starting");
    const config = this.config;
    const builder = this.builders[speaker];
    if (config.provider === "deepgram") {
      const key = config.key;
      const access: DeepgramAccess = key
        ? async () => ({ protocols: ["token", key] })
        : async () => {
            const result = await window.api.getSttToken();
            return result.ok
              ? { protocols: ["bearer", result.grant.token], model: result.grant.model }
              : { error: result.message, retryable: result.retryable };
          };
      // Only the computer's sound can have several voices; the mic is the user.
      const diarize = config.diarize && speaker === "them";
      // The user's own "um"s, for the debrief; nobody needs Them's.
      const fillerWords = speaker === "you";
      this.stt[speaker] = new DeepgramStream(
        { access, model: config.model, language: config.language, label: speaker, diarize, fillerWords },
        {
          onTranscript: (parts, isFinal, speechFinal) => {
            if (!isFinal) {
              const text = parts.map((part) => part.text).filter(Boolean).join(" ");
              if (text) builder.interimText(text, parts[0]?.voice);
              return;
            }
            for (const part of parts) if (part.text) builder.finalText(part.text, part.voice);
            if (speechFinal) builder.end();
          },
          onUtteranceEnd: () => builder.end(),
          onStatus: (status, detail) => this.events.onStatus(speaker, STREAM_STATUS[status], detail),
        },
      );
    }
    try {
      await this.attach(speaker, await open());
      if (config.provider === "none") this.events.onStatus(speaker, "levels only", config.reason);
    } catch (err) {
      this.stt[speaker]?.close();
      delete this.stt[speaker];
      this.events.onStatus(speaker, "failed", message(err));
    }
  }

  private async attach(speaker: Speaker, stream: MediaStream): Promise<void> {
    const stt = this.stt[speaker];
    const stopTap = await tapStream(stream, (chunk) => {
      this.events.onLevel(speaker, chunk.rms);
      stt?.send(chunk);
    });
    stream.getAudioTracks()[0]?.addEventListener("ended", () => {
      if (this.stopped || this.sources[speaker]?.stream !== stream) return;
      this.events.onStatus(speaker, "lost", speaker === "them" ? "System audio stopped; reconnecting." : "Microphone disconnected.");
      this.events.onLost?.(speaker);
    });
    this.sources[speaker] = { stream, stopTap };
  }

  private readonly openYou = async (): Promise<MediaStream> => {
    const { stream, missing } = await openMic();
    // Windows' default is labelled "Default - <name>".
    this.events.onMic?.(stream.getAudioTracks()[0]?.label.replace(/^Default - /, "") ?? "", missing);
    return stream;
  };

  reopen(speaker: Speaker): Promise<boolean> {
    const next = this.opening[speaker].then(() => this.reopenNow(speaker));
    this.opening[speaker] = next;
    return next;
  }

  private async reopenNow(speaker: Speaker): Promise<boolean> {
    if (this.stopped) return false;
    try {
      const stream = await (speaker === "them" ? openSystemAudio() : this.openYou());
      if (this.stopped) {
        for (const track of stream.getTracks()) track.stop();
        return false;
      }
      this.sources[speaker]?.stopTap();
      await this.attach(speaker, stream);
      // With transcription, its socket reports "live" itself once it's connected.
      const stt = this.stt[speaker];
      if (!stt) this.events.onStatus(speaker, "levels only");
      else if (stt.isOpen) this.events.onStatus(speaker, "live");
      return true;
    } catch (err) {
      this.events.onStatus(speaker, "lost", message(err));
      return false;
    }
  }

  async recover(): Promise<void> {
    this.reconnectStt();
    for (const speaker of SPEAKERS) if (!(this.micOnly && speaker === "them")) await this.reopen(speaker);
  }

  /** Re-opens the mic when a device is plugged in or removed: the picked one if it's there, else the default. */
  private readonly followMic = () => {
    if (this.sources.you) void this.reopen("you");
  };

  private readonly reconnectStt = () => {
    for (const speaker of SPEAKERS) {
      const stt = this.stt[speaker];
      if (stt && !stt.isOpen) stt.reconnect();
    }
  };
}
