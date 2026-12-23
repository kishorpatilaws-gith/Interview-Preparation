import { useEffect, useState } from "react";
import {
  acceleratorFromKey,
  HOLD_KEYS,
  HOTKEY_LABELS,
  shortcutLabel,
  shortcutProblem,
  type ShortcutTarget,
} from "../../../shared/hotkeys";
import type { Hotkeys } from "../../../shared/types";
import { holdKeyLabel } from "../format";

export interface ShortcutEditorProps {
  hotkeys: Hotkeys;
  holdKey: string;
  /** Releases the app's shortcuts while a key press is awaited, and takes them back after. */
  onRecord(on: boolean): void;
  /** Resolves to why it was refused, or null. */
  onSet(target: ShortcutTarget, value: string): Promise<string | null>;
  onReset(): void;
}

/** Settings' list of shortcuts: click one and press its new keys. */
export function ShortcutEditor({ hotkeys, holdKey, onRecord, onSet, onReset }: ShortcutEditorProps) {
  const [recording, setRecording] = useState<keyof Hotkeys | null>(null);
  const [problem, setProblem] = useState<{ target: ShortcutTarget; message: string } | null>(null);

  const assign = (target: ShortcutTarget, value: string) =>
    void onSet(target, value).then((message) => setProblem(message ? { target, message } : null));

  useEffect(() => {
    if (!recording) return;
    onRecord(true);
    const stop = () => setRecording(null);
    const onKey = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === "Escape") {
        setProblem(null);
        return stop();
      }
      const value = acceleratorFromKey(event);
      if (!value) return; // only modifiers so far
      const message = shortcutProblem(recording, value, hotkeys, holdKey);
      if (message) return setProblem({ target: recording, message }); // and wait for other keys
      stop();
      assign(recording, value);
    };
    // A click anywhere else gives up, before it does whatever it was for.
    const onMouseDown = (event: MouseEvent) => {
      if (!(event.target as Element).closest(`[data-shortcut="${recording}"]`)) stop();
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("mousedown", onMouseDown, true);
    window.addEventListener("blur", stop);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("mousedown", onMouseDown, true);
      window.removeEventListener("blur", stop);
      onRecord(false);
    };
  }, [recording]);

  const error = (target: ShortcutTarget) =>
    problem?.target === target && <small className="error">{problem.message}</small>;

  return (
    <div className="shortcut-editor">
      {(Object.keys(HOTKEY_LABELS) as (keyof Hotkeys)[]).map((action) => (
        <div className="shortcut-row" key={action}>
          <span>{HOTKEY_LABELS[action]}</span>
          <button
            data-shortcut={action}
            aria-label={`Change the shortcut for: ${HOTKEY_LABELS[action]}`}
            className={recording === action ? "recording" : undefined}
            onClick={(event) => {
              // Unfocused, so that Space or Enter as the new key doesn't also click it.
              event.currentTarget.blur();
              setProblem(null);
              setRecording(recording === action ? null : action);
            }}
          >
            {recording === action ? "Press keys…" : shortcutLabel(hotkeys[action])}
          </button>
          {error(action)}
        </div>
      ))}
      <div className="shortcut-row">
        <span>Hold to ask by voice</span>
        <select
          data-shortcut="holdToSpeak"
          aria-label="Hold-to-speak key"
          value={holdKey}
          onChange={(e) => assign("holdToSpeak", e.target.value)}
        >
          {HOLD_KEYS.map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
          {/* A key set by hand in settings.json. */}
          {!HOLD_KEYS.some(([id]) => id === holdKey) && <option value={holdKey}>{holdKeyLabel(holdKey)}</option>}
        </select>
        {error("holdToSpeak")}
      </div>
      <small>
        Click a shortcut, then press the new keys; Esc cancels. If nothing happens, another app has those keys. Outside a
        session only show / hide works.
      </small>
      <div className="row">
        <button
          data-action="shortcuts-reset"
          onClick={() => {
            setProblem(null);
            onReset();
          }}
        >
          Reset to defaults
        </button>
      </div>
    </div>
  );
}
