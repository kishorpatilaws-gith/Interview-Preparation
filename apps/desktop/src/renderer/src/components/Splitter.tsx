import type { KeyboardEvent, PointerEvent } from "react";
import { TRANSCRIPT_SIZE } from "../appearance";

interface Props {
  /** Share of the panel's height the transcript takes. */
  size: number;
  collapsed: boolean;
  /** Lines in the transcript, shown while it's hidden. */
  lines: number;
  /** While dragging: the size to show. */
  onDrag(size: number): void;
  /** When a drag or key press ends: the size to keep. */
  onResize(size: number): void;
  onToggle(): void;
}

const clamp = (size: number) => Math.min(TRANSCRIPT_SIZE.max, Math.max(TRANSCRIPT_SIZE.min, size));

/**
 * The bar between the transcript and the answers: drag it to share the panel's height between them, double-click it
 * to go back to the usual split, or hide the transcript to give the answers all the room. It must come straight after
 * the transcript.
 */
export function Splitter({ size, collapsed, lines, onDrag, onResize, onToggle }: Props) {
  const startDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (collapsed || event.button !== 0 || (event.target as HTMLElement).closest("button")) return;
    const bar = event.currentTarget;
    const app = bar.closest(".app");
    const transcript = bar.previousElementSibling;
    if (!app || !transcript) return;
    event.preventDefault();
    const height = app.getBoundingClientRect().height;
    const top = transcript.getBoundingClientRect().top;
    let current = size;
    bar.setPointerCapture(event.pointerId);
    bar.classList.add("dragging");
    const move = (e: globalThis.PointerEvent) => {
      current = clamp((e.clientY - top) / height);
      onDrag(current);
    };
    const end = () => {
      bar.removeEventListener("pointermove", move);
      bar.removeEventListener("pointerup", end);
      bar.removeEventListener("pointercancel", end);
      bar.classList.remove("dragging");
      onResize(current);
    };
    bar.addEventListener("pointermove", move);
    bar.addEventListener("pointerup", end);
    bar.addEventListener("pointercancel", end);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget || collapsed) return;
    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      event.preventDefault();
      onResize(clamp(size + (event.key === "ArrowUp" ? -0.05 : 0.05)));
    }
  };

  if (collapsed) {
    return (
      <div className="splitter collapsed">
        <span>
          Transcript hidden{lines ? ` · ${lines === 1 ? "1 line" : `${lines} lines`}` : ""}
        </span>
        <button className="link" data-action="show-transcript" onClick={onToggle}>
          Show
        </button>
      </div>
    );
  }

  return (
    <div
      className="splitter"
      role="separator"
      aria-orientation="horizontal"
      aria-label="Resize the transcript"
      aria-valuemin={Math.round(TRANSCRIPT_SIZE.min * 100)}
      aria-valuemax={Math.round(TRANSCRIPT_SIZE.max * 100)}
      aria-valuenow={Math.round(size * 100)}
      tabIndex={0}
      title="Drag to resize · double-click for the usual size"
      onPointerDown={startDrag}
      onDoubleClick={() => onResize(TRANSCRIPT_SIZE.initial)}
      onKeyDown={onKeyDown}
    >
      <span className="grip" aria-hidden />
      <button
        className="icon tiny"
        aria-label="Hide transcript"
        title="Hide transcript"
        data-action="hide-transcript"
        onClick={onToggle}
      >
        <svg viewBox="0 0 16 16" aria-hidden>
          <path d="M4 10l4-4 4 4" />
        </svg>
      </button>
    </div>
  );
}
