import { useEffect, useState } from "react";
import { backgroundSummary } from "./Background";
import { Markdown } from "./Answers";
import { errorMessage } from "../format";
import { modelLabel, type BackgroundState, type Prep, type Settings } from "../../../shared/types";

const api = window.api;

interface Props {
  settings: Settings;
  background: BackgroundState | null;
  onOpenBackground(): void;
  /** Opens the story editor on a new story with this name, for this question. */
  onWriteStory(name: string, question: string): void;
  /** Opens a file in the FQA folder. */
  openPath(path: string): void;
  onClose(): void;
}

/**
 * Before an interview: the questions they'll likely ask, with answers from the user's resume and stories, the
 * questions no story of theirs answers yet, what the role wants that the background doesn't show, and questions to
 * ask them. Kept for each profile, and saved as a PDF.
 */
export function PrepSheet({ settings, background, onOpenBackground, onWriteStory, openPath, onClose }: Props) {
  /** undefined while loading. */
  const [prep, setPrep] = useState<Prep | null | undefined>(undefined);
  const [writing, setWriting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Again when the background changes (a story added, a profile picked), for the sheet that goes with it.
  useEffect(() => {
    if (!writing) void api.prepGet().then(setPrep);
  }, [background]);

  const write = async () => {
    setWriting(true);
    setError(null);
    try {
      setPrep(await api.prepCreate());
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setWriting(false);
    }
  };

  const summary = backgroundSummary(background);
  const needStories = prep?.questions.filter((q) => q.needsStory).length ?? 0;

  return (
    <section className="sheet practice prep" aria-label="Interview prep">
      <header>
        <h2>{prep?.title ?? "Interview prep"}</h2>
        <button className="icon small" aria-label="Close prep" onClick={onClose}>
          ×
        </button>
      </header>
      <div className="sheet-body">
        {prep === undefined ? (
          <p className="muted">Loading…</p>
        ) : !prep || writing ? (
          <div className="practice-setup">
            <p>
              The questions this interview will likely ask, each with an answer from your resume and stories; the ones
              that need a story you haven't written yet; what the role asks for that your background doesn't show; and
              questions to ask them. It's also saved as a PDF in the FQA folder.
            </p>
            <div className="field">
              <span>Based on</span>
              <div className="row">
                <small>{summary ?? "Nothing yet: add your resume and the job description first."}</small>
                <button className="link" onClick={onOpenBackground}>
                  {summary ? "Change" : "Add your resume"}
                </button>
              </div>
            </div>
            <small className="muted">Written by {modelLabel(settings.recapModel.model)}, the recap model, in one request.</small>
            {error && <p className="error">{error}</p>}
            <div className="row actions">
              <button className="primary" data-action="prep-create" disabled={writing || !summary} onClick={() => void write()}>
                {writing ? "Writing your prep sheet…" : "Write my prep sheet"}
              </button>
            </div>
          </div>
        ) : (
          <>
            {prep.stale && (
              <p className="status-line" data-notice="prep-stale">
                Your background has changed since this was written.
                <button className="link" onClick={() => void write()}>
                  Write it again
                </button>
              </p>
            )}
            {prep.focus && <p className="summary">{prep.focus}</p>}
            {needStories > 0 && (
              <p className="muted" data-notice="prep-stories">
                {needStories === 1 ? "1 question needs" : `${needStories} questions need`} a story you haven't written.
                Write {needStories === 1 ? "it" : "them"}, then write the prep sheet again.
              </p>
            )}
            <small className="muted" data-notice="prep-check">
              Drafts from your background: before you use one, check that it says only what's true.
            </small>
            <div className="prep-questions">
              {prep.questions.map((q, i) => (
                <details key={i} className="prep-q" data-question={i} data-needs-story={q.needsStory || undefined}>
                  <summary>
                    <small className="muted">{q.category}</small>
                    <span>{q.question}</span>
                    {q.needsStory && <span className="chip warn">Needs a story</span>}
                  </summary>
                  {q.why && <p className="why">{q.why}</p>}
                  {q.needsStory ? (
                    <div className="row">
                      <button data-action="prep-write-story" onClick={() => onWriteStory(q.story ?? q.question, q.question)}>
                        Write story…
                      </button>
                      <small className="muted">Then answers can tell it instead of leaving [blanks].</small>
                    </div>
                  ) : (
                    q.story && <small className="muted">From your story “{q.story}”</small>
                  )}
                  <Markdown text={q.answer} />
                </details>
              ))}
            </div>
            {prep.gaps.length > 0 && (
              <>
                <h4 className="category">Gaps to prepare for</h4>
                <ul data-list="gaps">
                  {prep.gaps.map((gap, i) => (
                    <li key={i}>{gap}</li>
                  ))}
                </ul>
              </>
            )}
            {prep.toAsk.length > 0 && (
              <>
                <h4 className="category">Questions to ask them</h4>
                <ol data-list="to-ask">
                  {prep.toAsk.map((q, i) => (
                    <li key={i}>{q}</li>
                  ))}
                </ol>
              </>
            )}
            {prep.pdfError && <p className="error">Couldn't save the PDF: {prep.pdfError}</p>}
            {error && <p className="error">{error}</p>}
            <div className="row actions">
              {prep.pdfPath && (
                <button className="primary" data-action="prep-pdf" onClick={() => openPath(prep.pdfPath!)}>
                  Open PDF
                </button>
              )}
              <button data-action="prep-create" disabled={writing} onClick={() => void write()}>
                Write it again
              </button>
              <button onClick={onClose}>Close</button>
            </div>
            <small className="muted">Written {new Date(prep.createdAt).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}.</small>
          </>
        )}
      </div>
    </section>
  );
}
