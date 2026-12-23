import { useLevel } from "../levels";
import type { Line, SourceState } from "../state";
import { useStickToBottom } from "../useStickToBottom";
import { speakerLabel, type Speaker } from "../../../shared/types";

const NAMES: Record<Speaker, string> = { you: "You", them: "Them" };

export function Sources({ sources }: { sources: Record<Speaker, SourceState> }) {
  const details = [...new Set((["you", "them"] as const).map((s) => sources[s].detail).filter((d) => d && d !== "demo"))];
  return (
    <div className="sources">
      <div className="row">
        {(["you", "them"] as const).map((speaker) => (
          <div key={speaker} className={`source ${speaker}`}>
            <span className="who">{NAMES[speaker]}</span>
            <Level speaker={speaker} />
            <span className={`state ${sources[speaker].status.replace(" ", "-")}`}>{sources[speaker].status}</span>
          </div>
        ))}
      </div>
      {details.map((detail) => (
        <p key={detail} className="detail">
          {detail}
        </p>
      ))}
    </div>
  );
}

export function Level({ speaker }: { speaker: Speaker }) {
  // Square root so quiet speech still moves the bar.
  const fill = Math.min(1, Math.sqrt(useLevel(speaker)) * 2.2);
  return (
    <span className="level" aria-hidden>
      <span style={{ transform: `scaleX(${fill})` }} />
    </span>
  );
}

interface TranscriptProps {
  lines: Line[];
  active: boolean;
  /** Share of the panel's height. */
  size: number;
  /** Answers a line Them said; only offered during a session. */
  onAnswer(key: string): void;
}

export function Transcript({ lines, active, size, onAnswer }: TranscriptProps) {
  const ref = useStickToBottom<HTMLElement>([lines]);
  return (
    <section className="transcript" ref={ref} aria-label="Transcript" style={{ flexBasis: `${size * 100}%` }}>
      {lines.length === 0 ? (
        <p className="empty">{active ? "Listening…" : "Start a session to see the live transcript."}</p>
      ) : (
        lines.map((line) => (
          <p key={line.key} className={`line ${line.speaker}${line.done ? "" : " open"}`} data-voice={line.voice}>
            <span className="who">{speakerLabel(line.speaker, line.voice)}</span>
            {line.text}
            {active && line.speaker === "them" && (
              <button
                className="line-answer"
                data-action="answer-line"
                title="Answer this question"
                onClick={() => onAnswer(line.key)}
              >
                Answer
              </button>
            )}
          </p>
        ))
      )}
    </section>
  );
}
