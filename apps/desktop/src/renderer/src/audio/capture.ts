import { findMic, listMics } from "./devices";

export const TARGET_RATE = 16000;
export const CHUNK_MS = 100;

export interface AudioChunk {
  pcm: ArrayBuffer;
  rms: number;
  /** performance.now() when the chunk reached the page. */
  capturedAt: number;
}

let context: AudioContext | null = null;

async function audioContext(): Promise<AudioContext> {
  if (!context) {
    context = new AudioContext();
    await context.audioWorklet.addModule("pcm-worklet.js");
  }
  if (context.state === "suspended") await context.resume();
  return context;
}

const MIC_AUDIO: MediaTrackConstraints = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };

/**
 * The microphone picked in Settings, or Windows' default. When the picked one isn't connected, or won't open, the
 * default stands in and `missing` names the picked one.
 */
export async function openMic(): Promise<{ stream: MediaStream; missing: string | null }> {
  const { micDevice } = await window.api.getSettings();
  const open = (audio: MediaTrackConstraints) => navigator.mediaDevices.getUserMedia({ audio, video: false });
  const found = micDevice && findMic(await listMics(), micDevice);
  if (found) {
    try {
      return { stream: await open({ ...MIC_AUDIO, deviceId: { exact: found.deviceId } }), missing: null };
    } catch (err) {
      window.api.logError(`open the picked microphone: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return { stream: await open(MIC_AUDIO), missing: micDevice?.label ?? null };
}

/** System audio via WASAPI loopback; main grants it in setDisplayMediaRequestHandler. */
export async function openSystemAudio(): Promise<MediaStream> {
  const stream = await navigator.mediaDevices.getDisplayMedia({ audio: true, video: true });
  // getDisplayMedia() always comes with a screen track; only the audio is needed.
  for (const track of stream.getVideoTracks()) track.stop();
  if (stream.getAudioTracks().length === 0) throw new Error("no system-audio track (loopback unavailable)");
  return stream;
}

/** Feeds `stream` through the PCM worklet. Returns a function that stops the stream and tears the graph down. */
export async function tapStream(stream: MediaStream, onChunk: (chunk: AudioChunk) => void): Promise<() => void> {
  const ac = await audioContext();
  const source = ac.createMediaStreamSource(stream);
  const tap = new AudioWorkletNode(ac, "pcm-tap", {
    processorOptions: { targetRate: TARGET_RATE, chunkSamples: (TARGET_RATE * CHUNK_MS) / 1000 },
  });
  // A muted path to the destination keeps the worklet pulled without echoing the audio.
  const mute = ac.createGain();
  mute.gain.value = 0;
  source.connect(tap).connect(mute).connect(ac.destination);
  tap.port.onmessage = (e: MessageEvent<{ pcm: ArrayBuffer; rms: number }>) =>
    onChunk({ ...e.data, capturedAt: performance.now() });

  return () => {
    tap.port.onmessage = null;
    source.disconnect();
    tap.disconnect();
    mute.disconnect();
    for (const track of stream.getTracks()) track.stop();
  };
}
