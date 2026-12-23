import { openMic, openSystemAudio, playTestTone, tapStream } from "./audio.js";
import { DeepgramStream, summarize, type SttResult } from "./deepgram.js";
import type { AudioSelfTest, AudioSourceCheck, CaptureVerdict, LabConfig } from "../shared/types";

type Speaker = "you" | "them";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const message = (err: unknown) => (err instanceof Error ? err.message : String(err));
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const pct = (x: number) => `${Math.round(x * 100)}%`;
const ms = (v: number | null) => (v === null ? "—" : `${v} ms`);
const shortcut = (accelerator: string) => accelerator.replace("CommandOrControl", "Ctrl");

const results: Record<string, unknown> = {};
let config: LabConfig;

function line(text: string): HTMLElement {
  const div = document.createElement("div");
  div.textContent = text;
  return div;
}

function fileLink(label: string, file: string): HTMLElement {
  const button = document.createElement("button");
  button.className = "link";
  button.textContent = `${label}: ${file}`;
  button.onclick = () => window.lab.openPath(file);
  return button;
}

function tableRow(cell: "th" | "td", values: string[]): HTMLTableRowElement {
  const tr = document.createElement("tr");
  for (const value of values) {
    const c = document.createElement(cell);
    c.textContent = value;
    tr.append(c);
  }
  return tr;
}

// ---- 1. Hidden from screen-share

const VERDICT_TEXT: Record<CaptureVerdict, string> = {
  hidden: "PASS: the probe is missing from the capture.",
  "black-box": "PARTIAL: the probe shows as a black box (older Windows display-affinity mode).",
  visible: "FAIL: the probe is visible in the capture.",
  inconclusive: "INCONCLUSIVE: the probe wasn't captured even with protection off. Is it covered or off-screen?",
};

async function runCaptureTest(): Promise<void> {
  const out = $("capture-result");
  out.className = "result";
  out.textContent = "Capturing…";
  try {
    const r = await window.lab.runCaptureTest();
    results.captureExclusion = r;
    out.className = `result ${r.verdict === "hidden" ? "pass" : r.verdict === "black-box" ? "warn" : "fail"}`;
    out.replaceChildren(
      line(VERDICT_TEXT[r.verdict]),
      line(
        `Windows build ${r.windowsBuild ?? "?"} (exclude-from-capture ${r.excludeFromCaptureSupported ? "supported" : "NOT supported"}) · ` +
          `Electron reports protected: ${r.electronReportsProtected}`,
      ),
      line(
        `Magenta in capture: unprotected ${pct(r.control.magentaFraction)}, protected ${pct(r.protected.magentaFraction)} ` +
          `(black ${pct(r.protected.blackFraction)})`,
      ),
      fileLink("Unprotected capture", r.control.screenshot),
      fileLink("Protected capture", r.protected.screenshot),
    );
    $<HTMLInputElement>("capture-protect").checked = true;
  } catch (err) {
    out.className = "result fail";
    out.textContent = message(err);
  }
}

// ---- 2. Audio capture + live transcript

const live = {
  stops: [] as (() => void)[],
  stt: {} as Partial<Record<Speaker, DeepgramStream>>,
  sttStatus: {} as Partial<Record<Speaker, string>>,
  timer: 0,
};

function setAudioButtons(state: "idle" | "running" | "busy"): void {
  $<HTMLButtonElement>("audio-start").disabled = state !== "idle";
  $<HTMLButtonElement>("audio-stop").disabled = state !== "running";
  $<HTMLButtonElement>("audio-selftest").disabled = state !== "idle";
}

function setMeter(speaker: Speaker, rms: number): void {
  $<HTMLMeterElement>(`meter-${speaker}`).value = rms;
}

async function startAudio(): Promise<void> {
  setAudioButtons("running");
  $("tx-you").replaceChildren();
  $("tx-them").replaceChildren();
  // System audio first: getDisplayMedia() needs the click's user activation.
  const sources: [Speaker, () => Promise<MediaStream>][] = [
    ["them", openSystemAudio],
    ["you", openMic],
  ];
  for (const [speaker, open] of sources) {
    try {
      const stream = await open();
      $(`dev-${speaker}`).textContent = stream.getAudioTracks()[0]?.label || "(unnamed device)";
      const stt = config.deepgramKey
        ? new DeepgramStream(config, (r) => showTranscript(speaker, r), (s) => setSttStatus(speaker, s))
        : undefined;
      live.stt[speaker] = stt;
      live.stops.push(
        await tapStream(stream, (chunk) => {
          setMeter(speaker, chunk.rms);
          stt?.send(chunk);
        }),
      );
    } catch (err) {
      $(`dev-${speaker}`).textContent = `failed: ${message(err)}`;
    }
  }
  if (!config.deepgramKey) $("stt-status").textContent = "No DEEPGRAM_API_KEY in spikes/.env: showing audio meters only.";
  live.timer = window.setInterval(renderSttStats, 1000);
}

function stopAudio(): void {
  for (const stop of live.stops) stop();
  for (const stt of Object.values(live.stt)) stt?.close();
  window.clearInterval(live.timer);
  renderSttStats();
  live.stops = [];
  live.stt = {};
  setMeter("you", 0);
  setMeter("them", 0);
  setAudioButtons("idle");
}

function setSttStatus(speaker: Speaker, status: string): void {
  live.sttStatus[speaker] = status;
  $("stt-status").textContent =
    `Deepgram ${config.deepgramModel} · you: ${live.sttStatus.you ?? "—"} · them: ${live.sttStatus.them ?? "—"}`;
}

function showTranscript(speaker: Speaker, result: SttResult): void {
  const box = $(`tx-${speaker}`);
  let interim = box.querySelector<HTMLElement>(".interim");
  if (!interim) {
    interim = document.createElement("p");
    interim.className = "interim";
    box.append(interim);
  }
  if (!result.isFinal) {
    interim.textContent = result.text;
  } else {
    const p = document.createElement("p");
    p.textContent = result.text;
    if (result.latencyMs !== null) {
      const badge = document.createElement("span");
      badge.className = "badge";
      badge.textContent = `${Math.round(result.latencyMs)} ms`;
      p.append(" ", badge);
    }
    interim.before(p);
    interim.textContent = "";
  }
  box.scrollTop = box.scrollHeight;
}

function renderSttStats(): void {
  const rows = (["you", "them"] as const).flatMap((speaker) => {
    const stt = live.stt[speaker];
    return stt
      ? [{ speaker, final: summarize(stt.finalLatencies), utteranceEnd: summarize(stt.utteranceEndLatencies) }]
      : [];
  });
  if (!rows.length) return;
  results.stt = { model: config.deepgramModel, language: config.deepgramLanguage, rows };
  $("stt-stats").replaceChildren(
    tableRow("th", ["Speaker", "Final results", "p50", "p95", "Utterance ends", "p50", "p95"]),
    ...rows.map((r) =>
      tableRow("td", [
        r.speaker,
        String(r.final.count),
        ms(r.final.p50),
        ms(r.final.p95),
        String(r.utteranceEnd.count),
        ms(r.utteranceEnd.p50),
        ms(r.utteranceEnd.p95),
      ]),
    ),
  );
}

/** Opens both sources, records 1 s of baseline, plays a quiet tone and checks it arrives on the system-audio capture. */
async function audioSelfTest(): Promise<AudioSelfTest> {
  const levels = { mic: [] as number[], baseline: [] as number[], tone: [] as number[] };
  let phase: "baseline" | "tone" = "baseline";
  const result: AudioSelfTest = { mic: { ok: false }, system: { ok: false }, toneDetected: false };
  const stops: (() => void)[] = [];

  try {
    const system = await openSystemAudio();
    result.system = { ok: true, device: system.getAudioTracks()[0]?.label };
    stops.push(await tapStream(system, (chunk) => levels[phase].push(chunk.rms)));
  } catch (err) {
    result.system = { ok: false, error: message(err) };
  }
  try {
    const mic = await openMic();
    result.mic = { ok: true, device: mic.getAudioTracks()[0]?.label };
    stops.push(await tapStream(mic, (chunk) => levels.mic.push(chunk.rms)));
  } catch (err) {
    result.mic = { ok: false, error: message(err) };
  }

  await sleep(1000);
  phase = "tone";
  await playTestTone(1200);
  for (const stop of stops) stop();

  if (result.system.ok) {
    result.system.chunks = levels.baseline.length + levels.tone.length;
    result.system.baselineRms = mean(levels.baseline);
    result.system.toneRms = mean(levels.tone);
    result.toneDetected = result.system.toneRms > Math.max(0.005, result.system.baselineRms * 3);
  }
  if (result.mic.ok) {
    result.mic.chunks = levels.mic.length;
    result.mic.rms = mean(levels.mic);
  }
  return result;
}

async function runAudioSelfTest(): Promise<void> {
  const out = $("selftest-result");
  out.className = "result";
  out.textContent = "Listening for 1 s, then playing a short tone…";
  setAudioButtons("busy");
  const describe = (c: AudioSourceCheck) => (c.ok ? c.device || "(unnamed device)" : `failed: ${c.error}`);
  try {
    const r = await audioSelfTest();
    results.audioSelfTest = r;
    out.className = `result ${r.toneDetected && r.mic.ok ? "pass" : "fail"}`;
    out.replaceChildren(
      line(
        `System audio: ${describe(r.system)}` +
          (r.system.ok
            ? ` · level ${r.system.baselineRms?.toFixed(4)} → ${r.system.toneRms?.toFixed(4)} with tone · tone ${r.toneDetected ? "detected" : "NOT detected"}`
            : ""),
      ),
      line(`Microphone: ${describe(r.mic)}` + (r.mic.ok ? ` · ${r.mic.chunks} chunks, avg level ${r.mic.rms?.toFixed(4)}` : "")),
    );
  } finally {
    setAudioButtons("idle");
  }
}

// ---- 3. Hotkeys

function renderHotkeys(): void {
  results.hotkeys = config.hotkeys;
  results.pushToTalk = config.pushToTalk;
  $("hotkey-table").replaceChildren(
    tableRow("th", ["Action", "Shortcut", "Registered"]),
    ...config.hotkeys.map((h) =>
      tableRow("td", [
        h.action,
        shortcut(h.accelerator),
        h.registered ? "yes" : `NO: ${h.error ?? "taken by another app"}`,
      ]),
    ),
  );
  $("ptt-key").textContent = config.pushToTalk.key;
  $("ptt-state").textContent = config.pushToTalk.ok ? "idle (hold the key)" : `unavailable: ${config.pushToTalk.error}`;
}

function logHotkey(text: string): void {
  const li = document.createElement("li");
  li.textContent = `${new Date().toLocaleTimeString()}  ${text}`;
  $("hotkey-log").prepend(li);
}

// ---- 4. FQA PDF

async function makeSamplePdf(): Promise<void> {
  const out = $("fqa-result");
  out.className = "result";
  out.textContent = "Rendering…";
  try {
    const file = await window.lab.makeSamplePdf();
    results.fqaPdf = { file };
    out.className = "result pass";
    out.replaceChildren(fileLink("Open PDF", file));
  } catch (err) {
    out.className = "result fail";
    out.textContent = message(err);
  }
}

async function saveResults(): Promise<void> {
  const checks = document.querySelectorAll<HTMLInputElement>("input[data-check]");
  results.manualChecks = Object.fromEntries([...checks].map((input) => [input.dataset.check, input.checked]));
  $("save-status").textContent = `Saved ${await window.lab.saveResults(results)}`;
}

async function init(): Promise<void> {
  config = await window.lab.getConfig();
  renderHotkeys();
  $("fqa-dir").textContent = config.fqaDir;

  $("capture-run").onclick = runCaptureTest;
  $<HTMLInputElement>("capture-protect").onchange = (e) =>
    window.lab.setProtection((e.target as HTMLInputElement).checked);
  $("audio-start").onclick = startAudio;
  $("audio-stop").onclick = stopAudio;
  $("audio-selftest").onclick = runAudioSelfTest;
  $("fqa-make").onclick = makeSamplePdf;
  $("fqa-open-folder").onclick = async () => {
    const error = await window.lab.openPath(config.fqaDir);
    $("fqa-result").textContent = error ? `${error} (generate a PDF first)` : "";
  };
  $("save-results").onclick = saveResults;

  window.lab.onHotkey((press) => {
    let detail = "";
    if (press.id === "clickThrough") detail = ` (click-through ${press.clickThrough ? "on" : "off"})`;
    if (press.id === "opacityUp" || press.id === "opacityDown") detail = ` (opacity ${pct(press.overlayOpacity)})`;
    logHotkey(`${shortcut(press.accelerator)} → ${press.id}${detail}`);
  });
  window.lab.onPushToTalk((event) => {
    $("ptt-state").textContent = event.state === "down" ? "● held: would be recording" : `released after ${event.heldMs} ms`;
    logHotkey(`push-to-talk ${event.state}${event.heldMs ? ` (${event.heldMs} ms)` : ""}`);
  });
}

window.labAudioSelfTest = audioSelfTest;
void init();
