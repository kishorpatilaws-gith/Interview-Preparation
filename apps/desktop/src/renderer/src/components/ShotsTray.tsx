import type { ShotThumb } from "../../../shared/types";

/** The multi-snip stack: screenshots that go with the next question. */
export function ShotsTray({ shots, onRemove }: { shots: ShotThumb[]; onRemove(id: number): void }) {
  if (!shots.length) return null;
  return (
    <div className="shots" aria-label="Screenshots for the next question">
      {shots.map((shot) => (
        <figure key={shot.id}>
          <img src={shot.dataUrl} alt="Screenshot" />
          <button className="icon small" aria-label="Remove screenshot" onClick={() => onRemove(shot.id)}>
            ×
          </button>
        </figure>
      ))}
      <span className="muted">Goes with your next question</span>
    </div>
  );
}
