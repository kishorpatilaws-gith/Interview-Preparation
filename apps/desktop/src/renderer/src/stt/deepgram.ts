import { TARGET_RATE, type AudioChunk } from "../audio/capture";

export type StreamStatus = "connecting" | "live" | "reconnecting" | "failed";

/** Text heard, and with diarization, the voice that said it (Deepgram's speaker number). */
export interface Heard {
  text: string;
  voice?: number;
}

export interface DeepgramHandlers {
  /** `parts`: the result's text, split where the voice changes when diarizing. */
  onTranscript(parts: Heard[], isFinal: boolean, speechFinal: boolean): void;
  onUtteranceEnd(): void;
  /** `detail` says why, for "failed". */
  onStatus(status: StreamStatus, detail?: string): void;
}

/**
 * How a socket authenticates: WebSocket subprotocols, either ["token", key] (a developer key) or ["bearer", token]
 * (a short-lived token from the server, signed in). Asked for on every connection, since tokens expire.
 */
export type DeepgramAccess = () => Promise<
  { protocols: string[]; model?: string } | { error: string; retryable: boolean }
>;

interface DeepgramResults {
  type: "Results";
  is_final?: boolean;
  speech_final?: boolean;
  /** Set on the results a Finalize message produced. */
  from_finalize?: boolean;
  channel: { alternatives: { transcript: string; words?: DeepgramWord[] }[] };
}

/** With diarize=true, each word says which speaker Deepgram thinks it was. */
interface DeepgramWord {
  word: string;
  punctuated_word?: string;
  speaker?: number;
}

/** How long to wait for Deepgram's answer to a Finalize message, e.g. when there was no speech to flush. */
const FINALIZE_TIMEOUT_MS = 1500;

// Audio kept while (re)connecting and replayed once the socket is open. Older audio is dropped.
const MAX_BUFFERED_CHUNKS = 100; // 10 s
// A socket that has never opened is probably a bad key, so it gives up after this many tries. One that has worked
// keeps retrying for as long as the session lasts.
const MAX_FAILED_CONNECTS = 6;
// Connections slower than this are logged, to diagnose a transcript that lags.
const SLOW_CONNECT_MS = 2000;
// 16-bit mono PCM.
const BYTES_PER_SECOND = TARGET_RATE * 2;

/** One live Deepgram socket for one audio source. Reconnects with backoff, replaying audio buffered meanwhile. */
export class DeepgramStream {
  private ws: WebSocket | null = null;
  private buffered: ArrayBuffer[] = [];
  private failedConnects = 0;
  private everOpened = false;
  private closed = false;
  private retryTimer: number | undefined;
  private onFinalized: (() => void) | null = null;
  private sentBytes = 0;

  constructor(
    /** `label` names the source in logs, e.g. "them". */
    private readonly config: {
      access: DeepgramAccess;
      model: string;
      language: string;
      label: string;
      /** Tell the voices apart (diarization); each word then says which one spoke it. */
      diarize?: boolean;
      /** Write "um" and "uh" down instead of dropping them, for the debrief's filler count. */
      fillerWords?: boolean;
    },
    private readonly handlers: DeepgramHandlers,
  ) {
    handlers.onStatus("connecting");
    void this.connect();
  }

  send(chunk: AudioChunk): void {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(chunk.pcm);
      this.sentBytes += chunk.pcm.byteLength;
    } else if (!this.closed) {
      this.buffered.push(chunk.pcm);
      if (this.buffered.length > MAX_BUFFERED_CHUNKS) this.buffered.shift();
    }
  }

  /** Seconds of audio sent since the last call, for the plan's transcription minutes. */
  takeSentSeconds(): number {
    const seconds = this.sentBytes / BYTES_PER_SECOND;
    this.sentBytes = 0;
    return seconds;
  }

  /** Has Deepgram transcribe the audio it holds now, without waiting for a pause. Resolves once it has. */
  finalize(): Promise<void> {
    const ws = this.ws;
    if (ws?.readyState !== WebSocket.OPEN) return Promise.resolve();
    return new Promise((resolve) => {
      const timer = window.setTimeout(() => this.onFinalized?.(), FINALIZE_TIMEOUT_MS);
      this.onFinalized = () => {
        window.clearTimeout(timer);
        this.onFinalized = null;
        resolve();
      };
      ws.send(JSON.stringify({ type: "Finalize" }));
    });
  }

  get isOpen(): boolean {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  /** Drops the socket and opens a new one now, e.g. after sleep or a network change, when the old one may be dead. */
  reconnect(): void {
    if (this.closed) return;
    window.clearTimeout(this.retryTimer);
    const old = this.ws;
    if (old) {
      old.onclose = null;
      old.onmessage = null;
      old.close();
    }
    this.failedConnects = 0;
    this.handlers.onStatus("reconnecting");
    void this.connect();
  }

  /** Asks Deepgram to flush its last results, then closes. */
  close(): void {
    this.closed = true;
    window.clearTimeout(this.retryTimer);
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify({ type: "CloseStream" }));
    else this.ws?.close();
  }

  private async connect(): Promise<void> {
    const access = await this.config.access();
    if (this.closed) return;
    if ("error" in access) {
      // No token, e.g. the plan's minutes are used up (not worth retrying) or the server is unreachable (it is).
      window.api.logError(`Deepgram ${this.config.label}: no access (${access.error})`);
      if (!access.retryable) return this.handlers.onStatus("failed", access.error);
      return this.retryLater(false, access.error);
    }

    const params = new URLSearchParams({
      model: access.model ?? this.config.model,
      language: this.config.language,
      encoding: "linear16",
      sample_rate: String(TARGET_RATE),
      channels: "1",
      interim_results: "true",
      endpointing: "300",
      utterance_end_ms: "1000",
      smart_format: "true",
      ...(this.config.diarize && { diarize: "true" }),
      ...(this.config.fillerWords && { filler_words: "true" }),
    });
    const ws = new WebSocket(`wss://api.deepgram.com/v1/listen?${params}`, access.protocols);
    this.ws = ws;
    let opened = false;
    const startedAt = performance.now();

    ws.onopen = () => {
      if (this.closed) return ws.close();
      const ms = Math.round(performance.now() - startedAt);
      if (ms > SLOW_CONNECT_MS) window.api.logError(`Deepgram ${this.config.label}: connecting took ${ms} ms`);
      opened = this.everOpened = true;
      this.failedConnects = 0;
      this.handlers.onStatus("live");
      for (const buffer of this.buffered) {
        ws.send(buffer);
        this.sentBytes += buffer.byteLength;
      }
      this.buffered = [];
    };
    ws.onmessage = (event) => this.handle(JSON.parse(String(event.data)));
    ws.onclose = (event) => {
      if (this.closed) return;
      window.api.logError(
        `Deepgram ${this.config.label}: socket closed ${opened ? "" : "before opening "}` +
          `(${event.code}${event.reason ? ` ${event.reason}` : ""})`,
      );
      this.retryLater(opened);
    };
  }

  private retryLater(wasOpen: boolean, detail?: string): void {
    if (!wasOpen) this.failedConnects++;
    if (!this.everOpened && this.failedConnects >= MAX_FAILED_CONNECTS) {
      return this.handlers.onStatus("failed", detail ?? "Couldn't connect to Deepgram.");
    }
    this.handlers.onStatus("reconnecting");
    const delay = Math.min(10_000, 500 * 2 ** Math.min(this.failedConnects, 5));
    this.retryTimer = window.setTimeout(() => void this.connect(), delay);
  }

  private handle(message: { type?: string }): void {
    if (message.type === "UtteranceEnd") return this.handlers.onUtteranceEnd();
    if (message.type !== "Results") return;
    const results = message as DeepgramResults;
    this.handlers.onTranscript(
      bySpeaker(results.channel.alternatives[0]),
      Boolean(results.is_final),
      Boolean(results.speech_final),
    );
    if (results.from_finalize) this.onFinalized?.();
  }
}

/**
 * A result's text in runs of one voice each. Without diarization (or with one voice) that's the transcript as is, so
 * its formatting is kept; split, each run is its words, punctuated.
 */
export function bySpeaker(alternative: { transcript: string; words?: DeepgramWord[] } | undefined): Heard[] {
  const transcript = alternative?.transcript ?? "";
  const words = alternative?.words ?? [];
  const voices = new Set(words.map((word) => word.speaker).filter((voice) => voice !== undefined));
  if (voices.size === 0) return [{ text: transcript }];
  if (voices.size === 1) return [{ text: transcript, voice: [...voices][0] }];
  const runs: { voice: number | undefined; words: string[] }[] = [];
  for (const word of words) {
    const text = word.punctuated_word ?? word.word;
    const last = runs.at(-1);
    if (last && last.voice === word.speaker) last.words.push(text);
    else runs.push({ voice: word.speaker, words: [text] });
  }
  return runs.map((run) => ({ text: run.words.join(" "), voice: run.voice }));
}
