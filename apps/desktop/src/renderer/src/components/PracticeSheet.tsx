import { useEffect, useRef, useState } from "react";
import { backgroundSummary } from "./Background";
import { Markdown } from "./Answers";
import { Level } from "./Transcript";
import { errorMessage } from "../format";
import { setLevel } from "../levels";
import { LiveTranscriber } from "../stt/transcriber";
import { splitScore } from "../../../shared/practice";
import {
  modelLabel,
  type BackgroundState,
  type PracticeFocus,
  type PracticeQuestion,
  type PracticeResult,
  type Settings,
} from "../../../shared/types";

const api = window.api;

const FOCUSES: [PracticeFocus, string][] = [
  ["mixed", "A mix, like a real interview"],
  ["behavioral", "Behavioral"],
  ["technical", "Technical"],
  ["system-design", "System design"],
];
const COUNTS = [3, 5, 8];
const OPTIONS_KEY = "practice-options";

interface Options {
  count: number;
  focus: PracticeFocus;
  readAloud: boolean;
}

function savedOptions(): Options {
  const fallback: Options = { count: 5, focus: "mixed", readAloud: true };
  try {
    return { ...fallback, ...JSON.parse(localStorage.getItem(OPTIONS_KEY) ?? "{}") };
  } catch {
    return fallback;
  }
}

type Stage =
  | { name: "setup"; error?: string }
  | { name: "starting" }
  | { name: "question"; index: number; speaking: boolean }
  | { name: "feedback"; index: number; text: string; done: boolean; error?: string }
  | { name: "finishing"; review: string; error?: string }
  | { name: "results"; result: PracticeResult };

/** How the microphone is doing: transcribing, or typing only (with why). */
type Mic = { state: "off" | "starting" | "live" } | { state: "typing"; why: string };

interface Props {
  settings: Settings;
  background: BackgroundState | null;
  onOpenBackground(): void;
  /** Opens a file in the FQA folder. */
  openPath(path: string): void;
  onClose(): void;
}

const join = (a: string, b: string) => (a && b ? `${a} ${b}` : a || b);

/**
 * Practice mode: the answer model plays the interviewer, using the background. Each question is read aloud (unless
 * that's off), the answer is transcribed from the microphone or typed, and feedback with a score comes back.
 */
export function PracticeSheet({ settings, background, onOpenBackground, openPath, onClose }: Props) {
  const [options, setOptions] = useState<Options>(savedOptions);
  const [stage, setStage] = useState<Stage>({ name: "setup" });
  const [title, setTitle] = useState("");
  const [questions, setQuestions] = useState<PracticeQuestion[]>([]);
  const [scores, setScores] = useState<(number | null | undefined)[]>([]);
  const [answer, setAnswer] = useState("");
  /** The words being said now, not yet finished. */
  const [hearing, setHearing] = useState("");
  const [mic, setMic] = useState<Mic>({ state: "off" });

  const transcriber = useRef<LiveTranscriber | null>(null);
  const listening = useRef(false);
  /** performance.now() until which the mic is ignored: the question is being read aloud through the speakers. */
  const ignoreUntil = useRef(0);
  /** Lines that began while the mic was ignored; the rest of them is ignored too. */
  const ignoredLines = useRef(new Set<string>());

  useEffect(() => localStorage.setItem(OPTIONS_KEY, JSON.stringify(options)), [options]);

  // Feedback and the review arrive a few words at a time.
  useEffect(
    () =>
      api.on("practice:delta", ({ index, text }) =>
        setStage((current) => {
          if (current.name === "feedback" && current.index === index && !current.done) return { ...current, text: current.text + text };
          if (current.name === "finishing" && index === -1) return { ...current, review: current.review + text };
          return current;
        }),
      ),
    [],
  );

  // Leaving practice stops everything it started.
  useEffect(
    () => () => {
      transcriber.current?.stop();
      window.speechSynthesis?.cancel();
      api.practiceCancel();
    },
    [],
  );

  const startMic = async () => {
    const config = await api.getSttConfig();
    if (config.provider !== "deepgram") {
      setMic({ state: "typing", why: config.provider === "demo" ? "Demo mode has no microphone." : config.reason });
      return;
    }
    setMic({ state: "starting" });
    const live = new LiveTranscriber(
      config,
      {
        onLevel: setLevel,
        onLine: (update) => {
          if (update.speaker !== "you") return;
          if (performance.now() < ignoreUntil.current || ignoredLines.current.has(update.key) || !listening.current) {
            ignoredLines.current.add(update.key);
            return;
          }
          if (update.done) {
            setAnswer((current) => join(current, update.text.trim()));
            setHearing("");
          } else {
            setHearing(update.text);
          }
        },
        onStatus: (speaker, status, detail) => {
          if (speaker !== "you") return;
          if (status === "live") setMic({ state: "live" });
          else if (status === "failed" || status === "lost") setMic({ state: "typing", why: detail ?? "The microphone isn't available." });
          else setMic({ state: "starting" });
        },
      },
      true,
    );
    transcriber.current = live;
    await live.start();
  };

  /** Reads `text` aloud, then calls `then`; the mic is ignored meanwhile, and briefly after, for the echo. */
  const speak = (text: string, then: () => void) => {
    const synth = window.speechSynthesis;
    if (!options.readAloud || !synth) return then();
    synth.cancel();
    let finished = false;
    const done = () => {
      if (finished) return;
      finished = true;
      ignoreUntil.current = performance.now() + 700;
      then();
    };
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.onend = done;
    utterance.onerror = done;
    ignoreUntil.current = Infinity;
    synth.speak(utterance);
    // Without a voice nothing plays and nothing ends, so the question mustn't wait for it.
    window.setTimeout(() => !synth.speaking && done(), 1500);
    window.setTimeout(done, 3000 + text.length * 90);
  };

  const ask = (index: number, list = questions) => {
    const question = list[index];
    listening.current = false;
    setAnswer("");
    setHearing("");
    setStage({ name: "question", index, speaking: options.readAloud });
    speak(question.text, () => {
      listening.current = true;
      setStage((current) => (current.name === "question" && current.index === index ? { ...current, speaking: false } : current));
    });
  };

  const start = async () => {
    setStage({ name: "starting" });
    try {
      const started = await api.practiceStart({ count: options.count, focus: options.focus });
      setTitle(started.title);
      setQuestions(started.questions);
      setScores(started.questions.map(() => undefined));
      if (!transcriber.current) void startMic();
      ask(0, started.questions);
    } catch (err) {
      setStage({ name: "setup", error: errorMessage(err) });
    }
  };

  const submit = async (index: number) => {
    const said = join(answer.trim(), hearing.trim());
    listening.current = false;
    window.speechSynthesis?.cancel();
    setHearing("");
    setStage({ name: "feedback", index, text: "", done: false });
    try {
      const feedback = await api.practiceFeedback(index, said);
      setScores((current) => current.with(index, feedback.score));
      setStage({ name: "feedback", index, text: feedback.text, done: true });
    } catch (err) {
      setStage({ name: "feedback", index, text: "", done: true, error: errorMessage(err) });
    }
  };

  const finish = async () => {
    listening.current = false;
    window.speechSynthesis?.cancel();
    transcriber.current?.stop();
    transcriber.current = null;
    setMic({ state: "off" });
    setStage({ name: "finishing", review: "" });
    try {
      setStage({ name: "results", result: await api.practiceFinish() });
    } catch (err) {
      setStage({ name: "finishing", review: "", error: errorMessage(err) });
    }
  };

  const answered = scores.filter((s) => s !== undefined).length;
  /** Ends early: with answers, to the review; without, straight out. */
  const end = () => (answered ? void finish() : onClose());

  const header = (
    <header>
      <h2>{stage.name === "setup" || stage.name === "starting" ? "Practice interview" : title}</h2>
      <div className="row">
        {(stage.name === "question" || stage.name === "feedback") && (
          <button data-action="practice-end" onClick={end}>
            {answered ? "End and review" : "End"}
          </button>
        )}
        <button className="icon small" aria-label="Close practice" onClick={onClose}>
          ×
        </button>
      </div>
    </header>
  );

  return (
    <section className="sheet practice" aria-label="Practice interview">
      {header}
      <div className="sheet-body">
        {(stage.name === "setup" || stage.name === "starting") && (
          <Setup
            options={options}
            settings={settings}
            background={background}
            starting={stage.name === "starting"}
            error={stage.name === "setup" ? stage.error : undefined}
            onChange={setOptions}
            onOpenBackground={onOpenBackground}
            onStart={() => void start()}
          />
        )}

        {stage.name === "question" && (
          <>
            <QuestionHead index={stage.index} questions={questions} />
            <button
              className="link"
              disabled={stage.speaking}
              onClick={() => {
                listening.current = false;
                setStage({ ...stage, speaking: true });
                speak(questions[stage.index].text, () => {
                  listening.current = true;
                  setStage((current) => (current.name === "question" ? { ...current, speaking: false } : current));
                });
              }}
            >
              {stage.speaking ? "Reading the question…" : "Read it again"}
            </button>
            <MicLine mic={mic} speaking={stage.speaking} />
            <textarea
              className="practice-answer"
              data-setting="practice-answer"
              rows={7}
              placeholder={
                mic.state === "typing" ? "Type your answer." : "Your answer appears here as you speak. You can also type or edit it."
              }
              value={answer}
              onChange={(e) => setAnswer(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && e.ctrlKey) {
                  e.preventDefault();
                  void submit(stage.index);
                }
              }}
            />
            {hearing && <p className="hearing">{hearing}</p>}
            <div className="row actions">
              <button
                className="primary"
                data-action="practice-submit"
                disabled={!join(answer.trim(), hearing.trim())}
                onClick={() => void submit(stage.index)}
              >
                Get feedback
              </button>
              <button
                data-action="practice-skip"
                onClick={() => (stage.index + 1 < questions.length ? ask(stage.index + 1) : end())}
              >
                Skip
              </button>
              <small className="muted">Ctrl+Enter also gets feedback.</small>
            </div>
          </>
        )}

        {stage.name === "feedback" && (
          <>
            <QuestionHead index={stage.index} questions={questions} />
            <FeedbackView text={stage.text} done={stage.done} error={stage.error} score={scores[stage.index]} />
            {stage.done && (
              <div className="row actions">
                {stage.error ? (
                  <button className="primary" onClick={() => ask(stage.index)}>
                    Answer again
                  </button>
                ) : stage.index + 1 < questions.length ? (
                  <button className="primary" data-action="practice-next" onClick={() => ask(stage.index + 1)}>
                    Next question
                  </button>
                ) : (
                  <button className="primary" data-action="practice-finish" onClick={() => void finish()}>
                    See my review
                  </button>
                )}
                {!stage.error && (
                  <button data-action="practice-retry" onClick={() => ask(stage.index)}>
                    Try this one again
                  </button>
                )}
              </div>
            )}
          </>
        )}

        {stage.name === "finishing" && (
          <>
            <p className="muted">{stage.error ? "" : "Writing your review and the PDF…"}</p>
            {stage.review && <Markdown text={stage.review} />}
            {stage.error && (
              <>
                <p className="error">{stage.error}</p>
                <div className="row actions">
                  <button className="primary" onClick={() => void finish()}>
                    Try again
                  </button>
                  <button onClick={onClose}>Close</button>
                </div>
              </>
            )}
          </>
        )}

        {stage.name === "results" && (
          <Results
            result={stage.result}
            questions={questions}
            scores={scores}
            openPath={openPath}
            onAgain={() => setStage({ name: "setup" })}
            onClose={onClose}
          />
        )}
      </div>
    </section>
  );
}

interface SetupProps {
  options: Options;
  settings: Settings;
  background: BackgroundState | null;
  starting: boolean;
  error?: string;
  onChange(options: Options): void;
  onOpenBackground(): void;
  onStart(): void;
}

function Setup({ options, settings, background, starting, error, onChange, onOpenBackground, onStart }: SetupProps) {
  const summary = backgroundSummary(background);
  return (
    <div className="practice-setup">
      <p>
        The AI plays the interviewer. It asks each question out loud, you answer by speaking or typing, and you get a score
        out of 5, what worked, what to improve and a stronger answer. At the end there's a review, and a PDF in the FQA
        folder.
      </p>
      <div className="field">
        <span>Questions based on</span>
        <div className="row">
          <small>{summary ?? "No resume or job description: the questions will be general."}</small>
          <button className="link" onClick={onOpenBackground}>
            {summary ? "Change" : "Add your resume"}
          </button>
        </div>
      </div>
      <div className="field">
        <span>Questions</span>
        <div className="segmented" role="radiogroup" aria-label="Number of questions">
          {COUNTS.map((count) => (
            <button
              key={count}
              role="radio"
              aria-checked={options.count === count}
              data-count={count}
              onClick={() => onChange({ ...options, count })}
            >
              {count}
            </button>
          ))}
        </div>
      </div>
      <label className="field">
        <span>Focus</span>
        <select
          data-setting="practice-focus"
          value={options.focus}
          onChange={(e) => onChange({ ...options, focus: e.target.value as PracticeFocus })}
        >
          {FOCUSES.map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <label className="check">
        <input
          type="checkbox"
          data-setting="practice-read-aloud"
          checked={options.readAloud}
          onChange={(e) => onChange({ ...options, readAloud: e.target.checked })}
        />
        <span>Read the questions aloud</span>
      </label>
      <small className="under-check">The microphone ignores the question while it's read. Headphones work best.</small>
      <small className="muted">
        Questions and feedback come from {modelLabel(settings.answerModel.model)}, the answer model. Each counts as an
        answer toward your plan: about {options.count * 2 + 2} for this practice.
      </small>
      {error && <p className="error">{error}</p>}
      <div className="row actions">
        <button className="primary" data-action="practice-start" disabled={starting} onClick={onStart}>
          {starting ? "Writing questions…" : "Start practice"}
        </button>
      </div>
    </div>
  );
}

function QuestionHead({ index, questions }: { index: number; questions: PracticeQuestion[] }) {
  const question = questions[index];
  return (
    <div className="practice-question">
      <small className="muted">
        Question {index + 1} of {questions.length} · {question.category}
      </small>
      <p className="question-text">{question.text}</p>
    </div>
  );
}

function MicLine({ mic, speaking }: { mic: Mic; speaking: boolean }) {
  if (mic.state === "typing") return <p className="mic-line muted">Typing only: {mic.why}</p>;
  return (
    <p className="mic-line">
      <span className="who">Mic</span>
      <Level speaker="you" />
      <span className="muted">
        {mic.state !== "live" ? "Starting the microphone…" : speaking ? "Waiting for the question to finish" : "Listening: say your answer"}
      </span>
    </p>
  );
}

export function ScoreBadge({ score }: { score: number | null | undefined }) {
  if (score === undefined) return <span className="score none">–</span>;
  if (score === null) return <span className="score none">?</span>;
  return <span className={`score s${Math.round(score)}`}>{score}/5</span>;
}

/**
 * While feedback streams in, its score is read from the text; once done, the text comes without the score line, and
 * `score` is the one the main process read.
 */
function FeedbackView({ text, done, error, score }: { text: string; done: boolean; error?: string; score: number | null | undefined }) {
  if (error) return <p className="error">{error}</p>;
  const parsed = splitScore(text);
  return (
    <div className="practice-feedback">
      <div className="row">
        <ScoreBadge score={done ? (score ?? null) : (parsed.score ?? undefined)} />
        {!done && <span className="thinking">Feedback</span>}
      </div>
      {parsed.body && <Markdown text={parsed.body} />}
    </div>
  );
}

interface ResultsProps {
  result: PracticeResult;
  questions: PracticeQuestion[];
  scores: (number | null | undefined)[];
  openPath(path: string): void;
  onAgain(): void;
  onClose(): void;
}

function Results({ result, questions, scores, openPath, onAgain, onClose }: ResultsProps) {
  return (
    <div className="practice-results">
      {result.average !== null && (
        <p className="average">
          <span>{result.average}</span> / 5 average
        </p>
      )}
      <ol className="scores">
        {questions.map((question, i) => (
          <li key={i}>
            <ScoreBadge score={scores[i]} />
            <span>{question.text}</span>
          </li>
        ))}
      </ol>
      {result.review && <Markdown text={result.review} />}
      {result.pdfError && <p className="error">Couldn't save the PDF: {result.pdfError}</p>}
      {!result.review && !result.pdfPath && <p className="muted">No answers were given, so there's nothing to review.</p>}
      <div className="row actions">
        {result.pdfPath && (
          <button className="primary" data-action="practice-pdf" onClick={() => openPath(result.pdfPath!)}>
            Open PDF
          </button>
        )}
        <button data-action="practice-again" onClick={onAgain}>
          Practice again
        </button>
        <button onClick={onClose}>Close</button>
      </div>
    </div>
  );
}
