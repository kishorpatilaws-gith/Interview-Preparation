import { useEffect, useRef, useState, type ReactNode } from "react";
import { setLevel } from "../levels";
import { LiveTranscriber, type SourceStatus } from "../stt/transcriber";
import { MicSelect } from "./MicSelect";
import { Level } from "./Transcript";
import type { MicAccess, MicDevice, Speaker } from "../../../shared/types";

// Speech or the test sound rather than room noise (which the mic's gain control lifts): this loud on the meters' RMS
// scale, for this many 100 ms chunks in a row. Transcribed words count straight away.
const HEARD_LEVEL = 0.04;
const HEARD_CHUNKS = 3;
// The test sound can leak from speakers into the mic, so mic results are ignored while it plays and this long after.
const LEAK_MS = 1500;
const TEST_SENTENCE = "This is the InterviewAssistance sound check. Your computer's sound is working.";

interface SourceCheck {
  status: SourceStatus | null;
  detail?: string;
  /** What was heard: transcribed words, or "sound" when only the level showed it. */
  heard: string | null;
}

const NOT_YET: SourceCheck = { status: null, heard: null };

/**
 * Listens to the microphone and the computer's sound the way a session does (same capture and transcription), so
 * a working check means a working call. Stops when it's closed.
 */
export function SoundCheck({ mic: picked, onMic }: { mic: MicDevice | null; onMic(mic: MicDevice | null): void }) {
  const [mic, setMic] = useState<MicAccess | null>(null);
  /** Set when the picked microphone isn't available and another stands in. */
  const [standIn, setStandIn] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [checks, setChecks] = useState<Record<Speaker, SourceCheck>>({ you: NOT_YET, them: NOT_YET });
  const transcriber = useRef<LiveTranscriber | null>(null);
  /** performance.now() until which mic results are ignored (the test sound is playing). */
  const micIgnoredUntil = useRef(0);
  /** Loud chunks in a row, per source. */
  const loudRun = useRef<Record<Speaker, number>>({ you: 0, them: 0 });

  useEffect(() => {
    void window.api.getMicAccess().then(setMic);
    return () => {
      transcriber.current?.stop();
      window.speechSynthesis?.cancel();
    };
  }, []);

  // Another microphone is another check: forget what the last one heard, and listen on this one.
  useEffect(() => {
    if (!transcriber.current) return;
    loudRun.current.you = 0;
    setChecks((current) => ({ ...current, you: { ...current.you, heard: null } }));
    void transcriber.current.reopen("you");
  }, [picked?.id]);

  const ignored = (speaker: Speaker) => speaker === "you" && performance.now() < micIgnoredUntil.current;
  const heard = (speaker: Speaker, what: string, replace: boolean) =>
    setChecks((current) =>
      current[speaker].heard && !replace ? current : { ...current, [speaker]: { ...current[speaker], heard: what } },
    );

  const start = async () => {
    const config = await window.api.getSttConfig();
    const live = new LiveTranscriber(
      config.provider === "demo" ? { provider: "none", reason: "Demo mode: sound levels only." } : config,
      {
        onLevel: (speaker, rms) => {
          setLevel(speaker, rms);
          const run = rms >= HEARD_LEVEL && !ignored(speaker) ? loudRun.current[speaker] + 1 : 0;
          loudRun.current[speaker] = run;
          if (run >= HEARD_CHUNKS) heard(speaker, "sound", false);
        },
        onLine: ({ speaker, text }) => {
          if (text.trim() && !ignored(speaker)) heard(speaker, text.trim(), true);
        },
        onStatus: (speaker, status, detail) =>
          setChecks((current) => ({ ...current, [speaker]: { ...current[speaker], status, detail } })),
        onMic: (name, missing) =>
          setStandIn(missing && `"${missing}" isn't available, so this is using ${name || "the default microphone"}.`),
      },
    );
    transcriber.current = live;
    setRunning(true);
    await live.start();
  };

  const playTestSound = () => {
    micIgnoredUntil.current = performance.now() + 30_000;
    const finished = () => (micIgnoredUntil.current = performance.now() + LEAK_MS);
    const synth = window.speechSynthesis;
    if (!synth) return beep(finished);
    const sentence = new SpeechSynthesisUtterance(TEST_SENTENCE);
    let started = false;
    let fellBack = false;
    // Without a text-to-speech voice nothing plays; a few tones do instead.
    const fallBack = () => {
      if (started || fellBack) return;
      fellBack = true;
      synth.cancel();
      beep(finished);
    };
    sentence.onstart = () => (started = true);
    sentence.onend = finished;
    sentence.onerror = () => (started ? finished() : fallBack());
    synth.cancel();
    synth.speak(sentence);
    window.setTimeout(fallBack, 1500);
  };

  return (
    <div className="soundcheck">
      {mic === "denied" && (
        <div className="problem">
          <p>Windows is blocking the microphone for desktop apps.</p>
          <small>Turn on "Let desktop apps access your microphone", then start the check again.</small>
          <button onClick={() => window.api.openMicSettings()}>Open microphone settings</button>
        </div>
      )}
      {!running && (
        <button className="primary" data-action="setup-test-audio" onClick={() => void start()}>
          Start the sound check
        </button>
      )}
      <MicSelect value={picked} onChange={onMic} />
      {standIn && <small className="stand-in">{standIn}</small>}
      <SourceRow
        speaker="you"
        title="Microphone"
        hint='Say something, like "testing, one, two, three".'
        check={checks.you}
        running={running}
      />
      <SourceRow
        speaker="them"
        title="Computer sound"
        hint="Play the test sound, or any video with sound."
        check={checks.them}
        running={running}
        action={
          running && (
            <button data-action="setup-play-sound" onClick={playTestSound}>
              Play test sound
            </button>
          )
        }
      />
    </div>
  );
}

interface RowProps {
  speaker: Speaker;
  title: string;
  hint: string;
  check: SourceCheck;
  running: boolean;
  action?: ReactNode;
}

function SourceRow({ speaker, title, hint, check, running, action }: RowProps) {
  const failed = check.status === "failed" || check.status === "lost";
  const ok = Boolean(check.heard);
  let verdict = "";
  let note = running ? hint : "";
  if (ok && failed) {
    verdict = "Sound, no transcript";
    note = `Heard sound, but transcription isn't working: ${check.detail ?? "unknown error"}`;
  } else if (ok) {
    verdict = "✓ Working";
    note = check.heard === "sound" ? "Heard sound." : `Heard: "${check.heard}"`;
    if (check.status === "levels only" && check.detail) note += ` ${check.detail}`;
  } else if (failed) {
    verdict = "Not working";
    note = check.detail ?? "It couldn't be opened.";
  } else if (running) {
    verdict = "Listening…";
  }
  return (
    <div className={`check-row ${speaker}`} data-check={speaker} data-heard={ok}>
      <div className="row">
        <strong>{title}</strong>
        {running && <Level speaker={speaker} />}
        <span className={`verdict${ok && !failed ? " ok" : failed ? " bad" : ""}`}>{verdict}</span>
      </div>
      {note && <small>{note}</small>}
      {action}
    </div>
  );
}

/** Three short tones, for when there's no text-to-speech voice. */
function beep(done: () => void): void {
  const context = new AudioContext();
  const gain = context.createGain();
  gain.gain.value = 0.2;
  gain.connect(context.destination);
  [660, 880, 990].forEach((frequency, i) => {
    const tone = context.createOscillator();
    tone.frequency.value = frequency;
    tone.connect(gain);
    tone.start(context.currentTime + i * 0.35);
    tone.stop(context.currentTime + i * 0.35 + 0.25);
  });
  window.setTimeout(() => {
    void context.close();
    done();
  }, 1200);
}
