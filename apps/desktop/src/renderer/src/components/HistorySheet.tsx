import { Fragment, useEffect, useState } from "react";
import { clock, duration, when } from "../format";
import { Markdown } from "./Answers";
import { ScoreBadge } from "./PracticeSheet";
import { speakerLabel, type Debrief, type ExportResult, type HistoryItem, type PastSession, type SessionDetail } from "../../../shared/types";

interface Props {
  list(query: string): Promise<PastSession[]>;
  get(id: number): Promise<SessionDetail | null>;
  exportMarkdown(id: number): Promise<ExportResult>;
  /** Resolves to an error message, or null once deleted. */
  remove(id: number): Promise<string | null>;
  openPdf(id: number): void;
  /** Opens a file in the FQA folder. */
  openPath(path: string): void;
  onClose(): void;
}

/** What History says about the last thing done, since the panel's own notices are hidden under it. */
type Status = { error: boolean; text: string; path?: string } | null;

function StatusLine({ status, openPath }: { status: Status; openPath(path: string): void }) {
  if (!status) return null;
  return (
    <p className={`status-line${status.error ? " error" : ""}`} role="status">
      {status.text}
      {status.path && (
        <button className="link" onClick={() => openPath(status.path!)}>
          Open
        </button>
      )}
    </p>
  );
}

/** Past calls: search them, read their questions, answers and transcript, export to Markdown, or delete them. */
export function HistorySheet({ list, get, exportMarkdown, remove, openPdf, openPath, onClose }: Props) {
  const [query, setQuery] = useState("");
  const [sessions, setSessions] = useState<PastSession[] | null>(null);
  const [openId, setOpenId] = useState<number | null>(null);
  const [version, setVersion] = useState(0);
  const [status, setStatus] = useState<Status>(null);
  const open = (id: number | null) => {
    setStatus(null);
    setOpenId(id);
  };

  useEffect(() => {
    let cancelled = false;
    // While typing, search once the typing pauses.
    const timer = window.setTimeout(() => void list(query).then((found) => !cancelled && setSessions(found)), query ? 200 : 0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query, version]);

  return (
    <section className="sheet history" aria-label="History">
      <header>
        {openId === null ? (
          <h2>History</h2>
        ) : (
          <button className="link back" data-action="history-back" onClick={() => open(null)}>
            ‹ All sessions
          </button>
        )}
        <button className="icon small" aria-label="Close history" onClick={onClose}>
          ×
        </button>
      </header>

      {openId === null ? (
        <>
          <input
            type="search"
            className="search"
            data-setting="history-search"
            placeholder="Search titles, transcripts and answers"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <div className="sheet-body">
            <StatusLine status={status} openPath={openPath} />
            {sessions === null ? (
              <p className="muted">Loading…</p>
            ) : sessions.length === 0 ? (
              <p className="muted">{query.trim() ? `Nothing matches “${query.trim()}”.` : "No finished sessions yet."}</p>
            ) : (
              <ul className="sessions">
                {sessions.map((session) => (
                  <li key={session.id}>
                    <button className="session-row" data-session={session.id} onClick={() => open(session.id)}>
                      <span className="row-title">{session.title}</span>
                      <span className="muted">
                        {[
                          when(session.startedAt),
                          duration(session.startedAt, session.endedAt),
                          session.questions === null ? "" : `${session.questions} questions`,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </button>
                    <button disabled={!session.hasPdf} title={session.hasPdf ? "Open the PDF" : "No PDF"} onClick={() => openPdf(session.id)}>
                      PDF
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      ) : (
        <SessionView
          key={openId}
          id={openId}
          get={get}
          status={status}
          openPath={openPath}
          openPdf={openPdf}
          exportMarkdown={async (id) => {
            const result = await exportMarkdown(id);
            setStatus(
              result.ok
                ? { error: false, text: "Saved as Markdown in the FQA folder.", path: result.path }
                : { error: true, text: `Couldn't export: ${result.message}` },
            );
          }}
          remove={async (id, title) => {
            const error = await remove(id);
            if (error) return setStatus({ error: true, text: `Couldn't delete: ${error}` });
            setOpenId(null);
            setVersion((v) => v + 1);
            setStatus({ error: false, text: `Deleted “${title}”. Its PDF is still in the FQA folder.` });
          }}
        />
      )}
    </section>
  );
}

interface ViewProps {
  id: number;
  get(id: number): Promise<SessionDetail | null>;
  status: Status;
  openPath(path: string): void;
  exportMarkdown(id: number): Promise<void>;
  remove(id: number, title: string): Promise<void>;
  openPdf(id: number): void;
}

function SessionView({ id, get, status, openPath, exportMarkdown, remove, openPdf }: ViewProps) {
  const [detail, setDetail] = useState<SessionDetail | null | undefined>(undefined);
  const [tab, setTab] = useState<"questions" | "debrief" | "transcript">("questions");
  const [confirm, setConfirm] = useState(false);

  useEffect(() => {
    void get(id).then(setDetail);
  }, [id]);

  if (detail === undefined) return <p className="muted sheet-body">Loading…</p>;
  if (detail === null) return <p className="sheet-body">That session isn't in the log any more.</p>;

  const start = Date.parse(detail.startedAt);
  return (
    <div className="sheet-body session-view">
      <h3>{detail.title}</h3>
      <p className="muted">{[when(detail.startedAt), duration(detail.startedAt, detail.endedAt)].filter(Boolean).join(" · ")}</p>
      <div className="row actions">
        <button disabled={!detail.hasPdf} onClick={() => openPdf(detail.id)}>
          Open PDF
        </button>
        <button data-action="history-export" onClick={() => void exportMarkdown(detail.id)}>
          Export Markdown
        </button>
        {confirm ? (
          <>
            <button className="danger" data-action="history-delete-confirm" onClick={() => void remove(detail.id, detail.title)}>
              Delete for good
            </button>
            <button onClick={() => setConfirm(false)}>Keep</button>
          </>
        ) : (
          <button data-action="history-delete" onClick={() => setConfirm(true)}>
            Delete…
          </button>
        )}
      </div>
      {confirm && (
        <small className="confirm">
          This removes the transcript, answers and snips from the app. The PDF stays in the FQA folder.
        </small>
      )}
      <StatusLine status={status} openPath={openPath} />

      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === "questions"} data-tab="questions" onClick={() => setTab("questions")}>
          Questions · {detail.items.length}
        </button>
        {detail.debrief && (
          <button role="tab" aria-selected={tab === "debrief"} data-tab="debrief" onClick={() => setTab("debrief")}>
            How it went
          </button>
        )}
        <button role="tab" aria-selected={tab === "transcript"} data-tab="transcript" onClick={() => setTab("transcript")}>
          Transcript · {detail.lines.length} lines
        </button>
      </div>

      {tab === "debrief" && detail.debrief ? (
        <DebriefView debrief={detail.debrief} items={detail.items} hasRecap={detail.hasRecap} />
      ) : tab === "questions" ? (
        <div className="qa-list">
          {detail.summary && <p className="summary">{detail.summary}</p>}
          {!detail.hasRecap && (
            <small className="muted">There's no recap for this session, so only the assistant's answers are listed.</small>
          )}
          {detail.items.length === 0 && <p className="muted">No questions were recorded.</p>}
          {detail.items.map((item, i) => (
            <Fragment key={i}>
              {item.category && item.category !== detail.items[i - 1]?.category && <h4 className="category">{item.category}</h4>}
              <article className="qa">
                <p className="q">
                  {item.question}
                  <span className="muted"> · {clock(Date.parse(item.askedAt) - start)}</span>
                </p>
                {item.youSaid && (
                  <p className="you-said">
                    <span>You said</span> {item.youSaid}
                  </p>
                )}
                {item.feedback && (
                  <p className="feedback">
                    <span>Feedback{item.score ? ` · ${item.score}/5` : ""}</span> {item.feedback}
                  </p>
                )}
                {item.answer.trim() && (
                  <>
                    <p className="answer-label">
                      {item.answerLabel ?? "Answer"}
                      {item.model && <span className="muted"> · {item.model}</span>}
                    </p>
                    <Markdown text={item.answer} />
                  </>
                )}
                {item.screenshots > 0 && (
                  <small className="muted">{item.screenshots === 1 ? "1 snip" : `${item.screenshots} snips`}, shown in the PDF</small>
                )}
              </article>
            </Fragment>
          ))}
        </div>
      ) : (
        <div className="history-transcript">
          {detail.lines.length === 0 && <p className="muted">No transcript.</p>}
          {detail.lines.map((line, i) => (
            <p key={i} className={`line ${line.speaker}`}>
              <span className="at">{clock(line.atMs)}</span>
              <span className="who">{speakerLabel(line.speaker, line.voice)}</span>
              {line.text}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}

const minSec = (sec: number) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;

/** After a call: the transcript's numbers, then the recap's scores, strengths, things to work on and missed keywords. */
function DebriefView({ debrief, items, hasRecap }: { debrief: Debrief; items: HistoryItem[]; hasRecap: boolean }) {
  const { stats } = debrief;
  const scored = items.filter((item) => item.score);
  const average = scored.length ? Math.round((scored.reduce((n, item) => n + item.score!, 0) / scored.length) * 10) / 10 : null;
  return (
    <div className="debrief">
      <dl className="stats">
        {stats.talkShare !== null && (
          <>
            <dt>You spoke</dt>
            <dd data-stat="talk-share">
              {Math.round(stats.talkShare * 100)}% of the words
              <small className="muted"> · {stats.youWords.toLocaleString("en")} of {(stats.youWords + stats.themWords).toLocaleString("en")}</small>
            </dd>
          </>
        )}
        <dt>Pace</dt>
        <dd data-stat="pace">
          {stats.wordsPerMinute !== null ? (
            <>
              {stats.wordsPerMinute} words a minute
              <small className="muted"> · 130 to 160 is easy to follow</small>
            </>
          ) : (
            <span className="muted">Not enough timed speech to tell.</span>
          )}
        </dd>
        <dt>Fillers</dt>
        <dd data-stat="fillers">
          {stats.fillerCount ? (
            <>
              {stats.fillerCount}
              {stats.fillersPer100 !== null && <small className="muted"> · {stats.fillersPer100} per 100 words</small>}
              <br />
              <small className="muted">{stats.fillers.map((f) => `“${f.word}” ${f.count}`).join(", ")}</small>
            </>
          ) : stats.youWords ? (
            "None"
          ) : (
            <span className="muted">You didn't speak.</span>
          )}
        </dd>
        <dt>Long answers</dt>
        <dd data-stat="long-answers">
          {stats.longAnswers ? `${stats.longAnswers} over 2 minutes` : "None over 2 minutes"}
          {stats.longestAnswerSec !== null && <small className="muted"> · longest {minSec(stats.longestAnswerSec)}</small>}
        </dd>
      </dl>

      {!hasRecap && <small className="muted">There's no recap for this session, so there are only the numbers above.</small>}

      {scored.length > 0 && (
        <>
          <h4 className="category">
            Your answers{average !== null && <span className="muted"> · {average} / 5 on average</span>}
          </h4>
          <ol className="scores">
            {scored.map((item, i) => (
              <li key={i} title={item.feedback}>
                <ScoreBadge score={item.score} />
                <span>{item.question}</span>
              </li>
            ))}
          </ol>
        </>
      )}
      {debrief.strengths.length > 0 && (
        <>
          <h4 className="category">Went well</h4>
          <ul data-list="strengths">
            {debrief.strengths.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ul>
        </>
      )}
      {debrief.improve.length > 0 && (
        <>
          <h4 className="category">Work on</h4>
          <ul data-list="improve">
            {debrief.improve.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ul>
        </>
      )}
      {debrief.missedKeywords.length > 0 && (
        <>
          <h4 className="category">Not mentioned from the job description</h4>
          <p className="keywords" data-list="missed-keywords">
            {debrief.missedKeywords.map((word) => (
              <span key={word} className="chip">
                {word}
              </span>
            ))}
          </p>
        </>
      )}
    </div>
  );
}
