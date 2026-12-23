import { spawn } from "node:child_process";

/**
 * Speaks `text` through the default output device with Windows' built-in text-to-speech. `voice` names an installed
 * voice, e.g. "Microsoft Zira Desktop"; Windows' default otherwise.
 */
export function speak(text: string, voice?: string): Promise<void> {
  const script = [
    "Add-Type -AssemblyName System.Speech",
    "$s = New-Object System.Speech.Synthesis.SpeechSynthesizer",
    "if ($env:IA_SAY_VOICE) { $s.SelectVoice($env:IA_SAY_VOICE) }",
    "$s.Speak($env:IA_SAY_TEXT)",
  ].join("; ");
  return new Promise((resolve) => {
    const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
      env: { ...process.env, IA_SAY_TEXT: text, IA_SAY_VOICE: voice ?? "" },
      stdio: "ignore",
      windowsHide: true,
    });
    child.on("exit", () => resolve());
    child.on("error", () => resolve());
  });
}
