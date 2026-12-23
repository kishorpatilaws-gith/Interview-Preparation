# Phase 0 spikes

Throwaway tests for the risky parts, run before Phase 1. Only `src/main/fqa-pdf.ts` (the FQA PDF writer) is meant to carry into the app.

| # | Question | How | Pass bar |
|---|---|---|---|
| 1 | Is the panel hidden from screen-share? | Lab §1: automatic pixel test, plus manual checks in Zoom, Teams, Meet, OBS | Verdict `hidden`, and every manual check ticked |
| 2 | Can we capture mic + system audio, and how fast is live transcription? | Lab §2: self-test, then live Deepgram | Tone detected; final-result p50 ≤ 700 ms after the last word |
| 3 | How fast does Claude start answering? | `npm run llm` | Warm first-text ≤ 1.5 s for the live-answer default |
| 4 | Do GhostU's shortcuts work, and what do they break? | Lab §3 | All register; conflicts written down |
| 5 | Does the FQA PDF look right? | Lab §4 | Code, screenshots, Hindi and Chinese render correctly |

## Setup

```powershell
cd spikes
npm install
node node_modules/electron/install.js   # only if npm's install-script allow-list skipped Electron's download
copy .env.example .env                  # then add ANTHROPIC_API_KEY and DEEPGRAM_API_KEY
```

`uiohook-napi`'s install script is denied on purpose (`allowScripts` in package.json): the package ships prebuilt Windows binaries, and its script would compile from source.

## Run

```powershell
npm run lab                        # interactive lab window
npm run lab:auto                   # every check that needs no human; prints JSON, saves to results/
npm run llm                        # Claude latency: 6 configs x (1 cold + 3 warm runs), about $0.30-0.50
npm run llm -- --only haiku --runs 5
```

`lab:auto` shows the magenta probe, opens the mic for about 2 s, and plays a quiet 1 s tone to check that system audio is captured.

Results go to `spikes/results/` (gitignored). FQA PDFs go to `Documents\InterviewAssistance\FQA`; set `FQA_DIR` in `.env` to change it.

## Notes on the measurements

- **Hidden from screen-share:** captures the screen with protection off (the control, which must show the magenta probe) and on. The verdict is `hidden` if the probe is gone, or `black-box` if it shows as a black rectangle (the older Windows mode). The PNG crops are saved as evidence.
- **Speech-to-text latency:** measured from the end of the last spoken word (Deepgram word timestamps) to the result arriving. It includes up to 100 ms of audio chunking. "Utterance end" also includes the 300 ms of silence Deepgram waits for before ending a phrase.
- **Claude latency:** "first text" is the time to the first visible answer word, which is what the user waits for. Opus and Sonnet are called with server-side refusal fallback (`fallbacks: "default"`), as the app will be; runs answered by a fallback model are flagged. The transcript is sent as a cached prefix, so warm runs show prompt-caching speed and cost.

## Results so far

Run on 2026-10-26: Windows 10 22H2 (build 19045), Electron 44.9.3.

| Check | Result |
|---|---|
| Hidden from screen-share (automatic) | **Pass.** Probe 100% visible unprotected, 0% protected, no black box |
| Hotkeys | All 6 registered (Ctrl+Enter, 9, 8, 3, =, -) |
| Push-to-talk hook | Loads; Right Ctrl reports press and release |
| System-audio loopback | **Pass.** Test tone detected (level 0 → 0.07) |
| Microphone | Captured (Default: High Definition Audio Device) |
| FQA PDF | **Pass.** Code, screenshot, Devanagari and Chinese render correctly |
| Manual share tests (Zoom, Teams, Meet, OBS) | Not run yet |
| Hotkey conflicts (Teams/Slack Ctrl+Enter) | Not run yet |
| Deepgram latency | Not run yet (needs `DEEPGRAM_API_KEY`) |
| Claude latency | Not run yet (needs `ANTHROPIC_API_KEY`) |
