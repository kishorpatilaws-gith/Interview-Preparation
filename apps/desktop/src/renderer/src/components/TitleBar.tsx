import { useEffect, useState } from "react";
import { ModelOptions } from "./ModelOptions";
import { modelLabel, type SessionInfo, type Settings } from "../../../shared/types";

interface Props {
  session: SessionInfo | null;
  ending: boolean;
  settings: Settings | null;
  /** Ids of the models that have a key; null until known. */
  models: string[] | null;
  onStart(): void;
  onStop(): void;
  onRename(title: string): void;
  onModel(model: string): void;
  onAutoAnswer(on: boolean): void;
  onSettings(): void;
  onHide(): void;
}

/** Also the panel's drag handle: everything that isn't a control moves the window. */
export function TitleBar(props: Props) {
  const { session, ending, settings, models, onStart, onStop, onRename, onModel, onAutoAnswer, onSettings, onHide } = props;
  return (
    <header className="titlebar">
      <div className="status">
        {session ? (
          <>
            <span className="rec" aria-hidden />
            <Elapsed since={session.startedAt} />
          </>
        ) : (
          <span className="idle">{ending ? "Writing recap…" : "Ready"}</span>
        )}
      </div>

      {session ? (
        <input
          key={session.id}
          className="title"
          aria-label="Session title"
          defaultValue={session.title}
          onBlur={(e) => onRename(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
        />
      ) : (
        <span className="title app-name">InterviewAssistance</span>
      )}

      {settings && (
        <button
          className={`auto${settings.autoAnswer ? " on" : ""}`}
          aria-pressed={settings.autoAnswer}
          data-action="auto-answer"
          title={
            settings.autoAnswer
              ? "Auto-answer is on: Them's questions are answered as they finish. Click to turn it off."
              : "Auto-answer: answer Them's questions as they finish, without Ctrl+Enter"
          }
          onClick={() => onAutoAnswer(!settings.autoAnswer)}
        >
          Auto
        </button>
      )}

      {settings && (
        <select
          className="model"
          aria-label="Answer model"
          title={`Answers questions. Snips go to ${modelLabel(settings.screenModel.model)} (Settings → Answers).`}
          value={settings.answerModel.model}
          onChange={(e) => onModel(e.target.value)}
        >
          <ModelOptions ready={models} selected={settings.answerModel.model} />
        </select>
      )}

      {session ? (
        <button data-action="stop" className="stop" onClick={onStop}>
          Stop
        </button>
      ) : (
        <button data-action="start" className="primary" disabled={ending} onClick={onStart}>
          Start
        </button>
      )}
      <button className="icon" aria-label="Settings" title="Settings" onClick={onSettings}>
        <svg viewBox="0 0 16 16" aria-hidden>
          <path d="M2 4h7M13 4h1M2 12h1M7 12h7M2 8h3M9 8h5" />
          <circle cx="11" cy="4" r="1.6" />
          <circle cx="5" cy="12" r="1.6" />
          <circle cx="7" cy="8" r="1.6" />
        </svg>
      </button>
      <button className="icon" aria-label="Hide panel" title="Hide panel (tray icon brings it back)" onClick={onHide}>
        <svg viewBox="0 0 16 16" aria-hidden>
          <path d="M3 8h10" />
        </svg>
      </button>
    </header>
  );
}

function Elapsed({ since }: { since: string }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.floor((now - Date.parse(since)) / 1000));
  const hh = Math.floor(seconds / 3600);
  const mm = String(Math.floor((seconds % 3600) / 60)).padStart(2, "0");
  const ss = String(seconds % 60).padStart(2, "0");
  return <span className="elapsed">{hh ? `${hh}:${mm}:${ss}` : `${mm}:${ss}`}</span>;
}
