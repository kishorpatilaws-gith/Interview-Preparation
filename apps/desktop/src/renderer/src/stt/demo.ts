import { UtteranceBuilder, type Transcriber, type TranscriberEvents } from "./transcriber";
import type { Speaker } from "../../../shared/types";

const SCRIPT: [Speaker, string][] = [
  ["them", "Thanks for joining today. Could you start with a quick overview of your background?"],
  ["you", "Sure. I'm a backend engineer, mostly Node and Postgres, and I lead our payments team."],
  ["them", "Great. How would you design a rate limiter for our public API?"],
];

/** A scripted call for --demo: no microphone, no system audio, no Deepgram. */
export class DemoTranscriber implements Transcriber {
  private stopped = false;
  private readonly builders: Record<Speaker, UtteranceBuilder>;

  constructor(private readonly events: TranscriberEvents) {
    this.builders = {
      you: new UtteranceBuilder("you", events.onLine),
      them: new UtteranceBuilder("them", events.onLine),
    };
  }

  async start(): Promise<void> {
    this.events.onStatus("you", "live", "demo");
    this.events.onStatus("them", "live", "demo");
    void this.play();
  }

  stop(): void {
    this.stopped = true;
    this.events.onLevel("you", 0);
    this.events.onLevel("them", 0);
  }

  startDictation(): void {}

  async stopDictation(): Promise<string> {
    return "What's the time complexity of that approach?";
  }

  async reopen(): Promise<boolean> {
    return true;
  }

  async recover(): Promise<void> {}

  private async play(): Promise<void> {
    const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    for (const [speaker, text] of SCRIPT) {
      await sleep(700);
      const words = text.split(" ");
      for (let n = 1; n <= words.length; n++) {
        if (this.stopped) return;
        this.builders[speaker].interimText(words.slice(0, n).join(" "));
        this.events.onLevel(speaker, 0.02 + Math.random() * 0.08);
        await sleep(110);
      }
      this.builders[speaker].finalText(text);
      this.builders[speaker].end();
      this.events.onLevel(speaker, 0);
    }
  }
}
