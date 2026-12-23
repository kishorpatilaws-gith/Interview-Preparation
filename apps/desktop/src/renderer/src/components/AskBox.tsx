import { useState } from "react";
import type { HelperId } from "../../../shared/types";

/** Help with the call itself, a click away during a session. */
const HELPERS: { id: HelperId; label: string; title: string }[] = [
  { id: "catch-up", label: "Catch me up", title: "What they've said lately, and the question they're waiting on" },
  { id: "questions", label: "Questions to ask them", title: "Three questions to ask them, from the call and the role" },
];

interface Props {
  disabled: boolean;
  streaming: boolean;
  /** Hold-to-speak is listening. */
  dictating: boolean;
  hints: string;
  onAsk(text: string): void;
  onHelper(id: HelperId): void;
  onCancel(): void;
}

export function AskBox({ disabled, streaming, dictating, hints, onAsk, onHelper, onCancel }: Props) {
  const [text, setText] = useState("");
  const submit = () => {
    const question = text.trim();
    if (!question || disabled) return;
    onAsk(question);
    setText("");
  };

  return (
    <footer className="askbox">
      {dictating && <p className="listening">Listening… release the key to ask</p>}
      {!disabled && (
        <div className="helpers followups" role="group" aria-label="Help with the call">
          {HELPERS.map((helper) => (
            <button
              key={helper.id}
              data-helper={helper.id}
              title={helper.title}
              disabled={streaming}
              onClick={() => onHelper(helper.id)}
            >
              {helper.label}
            </button>
          ))}
        </div>
      )}
      <div className="row">
        <textarea
          value={text}
          rows={Math.min(5, Math.max(1, text.split("\n").length))}
          disabled={disabled}
          placeholder={disabled ? "Start a session to ask" : "Type or paste a question · Enter to ask"}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.ctrlKey) {
              e.preventDefault();
              submit();
            } else if (e.key === "Escape" && streaming) {
              onCancel();
            }
          }}
        />
        {streaming ? (
          <button onClick={onCancel}>Stop</button>
        ) : (
          <button className="primary" disabled={disabled || !text.trim()} onClick={submit}>
            Ask
          </button>
        )}
      </div>
      <p className="hints">{hints}</p>
    </footer>
  );
}
