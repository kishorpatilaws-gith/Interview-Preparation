import { memo, useImperativeHandle, useState, type Ref } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import rehypeHighlight from "rehype-highlight";
import rehypeKatex from "rehype-katex";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import { normalizeMath } from "../../../shared/markdown";
import type { Answer } from "../state";
import { useStickToBottom } from "../useStickToBottom";
import { MermaidDiagram } from "./Mermaid";
import { modelLabel as labelFor, type AskKind } from "../../../shared/types";

const KIND_LABELS: Record<AskKind, string> = {
  latest: "Latest question",
  line: "Question",
  typed: "You asked",
  screen: "Screen",
  helper: "For you",
};

/** One click asks about the last answer again; the label also heads the new answer card. */
const FOLLOW_UPS = [
  { id: "shorter", label: "Shorter", ask: "Make it shorter: two or three sentences I can say out loud." },
  { id: "detail", label: "More detail", ask: "Go deeper, with the detail and reasoning an interviewer would expect." },
  { id: "example", label: "Example", ask: "Add one concrete example that makes it real." },
  { id: "code", label: "Code", ask: "Show it in code: a short, complete example in one code block." },
] as const;

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/** A follow-up of a follow-up names the original question once: "Code · Shorter · …" becomes "Code · …". */
const EARLIER_FOLLOW_UPS = new RegExp(`^((${FOLLOW_UPS.map((f) => f.label).join("|")}) · )+`);

/** The follow-up's question and the label its card shows. */
export function followUp(answer: Answer, id: (typeof FOLLOW_UPS)[number]["id"]): { text: string; label: string } {
  const choice = FOLLOW_UPS.find((f) => f.id === id)!;
  const question = answer.question?.replace(EARLIER_FOLLOW_UPS, "") || null;
  const about = question ? ` (to "${clip(question, 200)}")` : "";
  return {
    text: `About your last answer${about}: ${choice.ask}`,
    label: `${choice.label} · ${clip(question ?? KIND_LABELS[answer.kind], 120)}`,
  };
}

export interface AnswersHandle {
  /** Scrolls most of a screenful up (-1) or down (1). */
  scrollPage(direction: 1 | -1): void;
}

interface Props {
  answers: Answer[];
  answerKey: string;
  /** Asks a follow-up about the last answer; null outside a session. */
  onFollowUp: ((text: string, label: string) => void) | null;
  handle?: Ref<AnswersHandle>;
}

export function Answers({ answers, answerKey, onFollowUp, handle }: Props) {
  const ref = useStickToBottom<HTMLElement>([answers]);
  useImperativeHandle(handle, () => ({
    scrollPage: (direction) => {
      const el = ref.current;
      el?.scrollBy({ top: direction * el.clientHeight * 0.8, behavior: "smooth" });
    },
  }));
  const last = answers.at(-1);
  return (
    <section className="answers" ref={ref} aria-label="Answers">
      {answers.length === 0 ? (
        <p className="empty">
          Press <kbd>{answerKey}</kbd> to answer the latest question, or type one below.
        </p>
      ) : (
        answers.map((answer) => (
          <AnswerCard
            key={answer.id}
            answer={answer}
            onFollowUp={answer === last && answer.status === "done" ? onFollowUp : null}
          />
        ))
      )}
    </section>
  );
}

const AnswerCard = memo(function AnswerCard({
  answer,
  onFollowUp,
}: {
  answer: Answer;
  /** Only the last answer, once finished, offers follow-ups. */
  onFollowUp: Props["onFollowUp"];
}) {
  return (
    <article className={`answer ${answer.status}`}>
      <header>
        <span className="kind">
          {KIND_LABELS[answer.kind]}
          {answer.auto && <span className="auto-tag"> · Auto</span>}
          {answer.screenshots > 0 && ` · ${answer.screenshots === 1 ? "1 screenshot" : `${answer.screenshots} screenshots`}`}
        </span>
        <span className="meta">
          {modelLabel(answer)}
          {answer.firstTextMs !== undefined && ` · ${(answer.firstTextMs / 1000).toFixed(1)} s`}
        </span>
        {answer.status === "done" && <CopyButton text={answer.text} />}
      </header>
      {answer.question && <p className="question">{answer.question}</p>}
      {answer.text && <Markdown text={answer.text} />}
      {answer.status === "thinking" && <p className="thinking">Thinking</p>}
      {(answer.status === "error" || answer.status === "refused") && <p className="error">{answer.message}</p>}
      {answer.status === "cancelled" && <p className="muted">Stopped.</p>}
      {onFollowUp && (
        <div className="followups" role="group" aria-label="Follow up">
          {FOLLOW_UPS.map((choice) => (
            <button
              key={choice.id}
              data-follow-up={choice.id}
              onClick={() => {
                const { text, label } = followUp(answer, choice.id);
                onFollowUp(text, label);
              }}
            >
              {choice.label}
            </button>
          ))}
        </div>
      )}
    </article>
  );
});

/** The model asked for, and the one that answered if a refusal fallback stepped in. */
function modelLabel({ model, servedBy }: Answer): string {
  if (servedBy === "demo") return "Demo";
  return servedBy && servedBy !== model ? `${labelFor(model)} → ${labelFor(servedBy)}` : labelFor(model);
}

/** The bits of a hast node read here. */
interface HastNode {
  type: string;
  tagName?: string;
  value?: string;
  properties?: { className?: unknown };
  children?: HastNode[];
}

const textOf = (node: HastNode): string => node.value ?? (node.children ?? []).map(textOf).join("");

const MARKDOWN_COMPONENTS: Components = {
  a: ({ node: _node, ...props }) => <a {...props} target="_blank" rel="noreferrer" />,
  // ```mermaid blocks become diagrams; other code blocks render as usual.
  pre: ({ node, children, ...props }) => {
    const code = (node as HastNode | undefined)?.children?.[0];
    const classes = code?.tagName === "code" ? code.properties?.className : undefined;
    if (Array.isArray(classes) && classes.includes("language-mermaid")) return <MermaidDiagram source={textOf(code!)} />;
    return (
      <div className="codeblock">
        <pre {...props}>{children}</pre>
        {code && <CopyButton text={textOf(code).replace(/\n$/, "")} className="copy-code" label="Copy code" />}
      </div>
    );
  },
};

export const Markdown = memo(function Markdown({ text }: { text: string }) {
  return (
    <div className="markdown">
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[[rehypeHighlight, { plainText: ["mermaid"] }], rehypeKatex]}
        components={MARKDOWN_COMPONENTS}
      >
        {normalizeMath(text)}
      </ReactMarkdown>
    </div>
  );
});

function CopyButton({ text, className = "copy", label }: { text: string; className?: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      className={className}
      title={label}
      onClick={() =>
        void navigator.clipboard.writeText(text).then(() => {
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1500);
        })
      }
    >
      {copied ? "Copied" : "Copy"}
    </button>
  );
}
