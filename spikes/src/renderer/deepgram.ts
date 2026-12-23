import { CHUNK_MS, TARGET_RATE, type AudioChunk } from "./audio.js";
import type { LabConfig } from "../shared/types";

export interface SttResult {
  text: string;
  isFinal: boolean;
  speechFinal: boolean;
  /** Time from the end of the last spoken word to this result arriving, or null before audio starts. */
  latencyMs: number | null;
}

interface DeepgramResults {
  type: "Results";
  start: number;
  duration: number;
  is_final?: boolean;
  speech_final?: boolean;
  channel: { alternatives: { transcript: string; words?: { end: number }[] }[] };
}

/** One live Deepgram socket per audio source, recording how long after the speaker's last word each result arrives. */
export class DeepgramStream {
  readonly finalLatencies: number[] = [];
  readonly utteranceEndLatencies: number[] = [];
  private readonly ws: WebSocket;
  private pending: ArrayBuffer[] = [];
  private audioZero: number | null = null;

  constructor(
    config: LabConfig,
    private readonly onResult: (result: SttResult) => void,
    onStatus: (status: string) => void,
  ) {
    const params = new URLSearchParams({
      model: config.deepgramModel,
      language: config.deepgramLanguage,
      encoding: "linear16",
      sample_rate: String(TARGET_RATE),
      channels: "1",
      interim_results: "true",
      endpointing: "300",
      smart_format: "true",
    });
    this.ws = new WebSocket(`wss://api.deepgram.com/v1/listen?${params}`, ["token", config.deepgramKey ?? ""]);
    this.ws.onopen = () => {
      onStatus("connected");
      for (const buffer of this.pending) this.ws.send(buffer);
      this.pending = [];
    };
    this.ws.onerror = () => onStatus("error");
    this.ws.onclose = (e) => onStatus(`closed (${e.code}${e.reason ? ` ${e.reason}` : ""})`);
    this.ws.onmessage = (e) => this.handle(JSON.parse(String(e.data)));
  }

  send(chunk: AudioChunk): void {
    // Deepgram's timestamps start at the first sample sent, captured one chunk before it reached the page.
    this.audioZero ??= chunk.capturedAt - CHUNK_MS;
    if (this.ws.readyState === WebSocket.OPEN) this.ws.send(chunk.pcm);
    else if (this.ws.readyState === WebSocket.CONNECTING) this.pending.push(chunk.pcm);
  }

  close(): void {
    if (this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify({ type: "CloseStream" }));
  }

  private handle(message: { type?: string }): void {
    if (message.type !== "Results") return;
    const results = message as DeepgramResults;
    const alt = results.channel.alternatives[0];
    if (!alt?.transcript) return;

    const words = alt.words ?? [];
    const speechEnd = words.length ? words[words.length - 1].end : results.start + results.duration;
    const latencyMs = this.audioZero === null ? null : performance.now() - (this.audioZero + speechEnd * 1000);
    if (latencyMs !== null && results.is_final) this.finalLatencies.push(latencyMs);
    if (latencyMs !== null && results.speech_final) this.utteranceEndLatencies.push(latencyMs);
    this.onResult({
      text: alt.transcript,
      isFinal: !!results.is_final,
      speechFinal: !!results.speech_final,
      latencyMs,
    });
  }
}

export function summarize(values: number[]): { count: number; p50: number | null; p95: number | null } {
  if (!values.length) return { count: 0, p50: null, p95: null };
  const sorted = [...values].sort((a, b) => a - b);
  const at = (p: number) => Math.round(sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]);
  return { count: values.length, p50: at(0.5), p95: at(0.95) };
}
