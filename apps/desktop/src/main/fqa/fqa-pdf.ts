import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { BrowserWindow } from "electron";
import { statsLine } from "../../shared/debrief";
import { mapMath } from "../../shared/markdown";
import type { Debrief } from "../../shared/types";

// KaTeX's stylesheet, with its fonts next to it, for maths in the PDF.
const KATEX_CSS = pathToFileURL(require.resolve("katex/dist/katex.min.css")).href;

export interface FqaItem {
  question: string;
  /** Markdown; may be empty when there's no answer to show. */
  answer: string;
  /** Heading for the answer, e.g. "Assistant's answer". */
  answerLabel?: string;
  category?: string;
  askedAt: string;
  model?: string;
  /** What the user actually said, from the transcript. */
  youSaid?: string;
  /** The recap's take on what the user said, and its score out of 5. */
  feedback?: string;
  score?: number;
  /** A line under the question, e.g. why they'd ask it. */
  note?: string;
  /** File paths or data: URLs. */
  screenshots?: string[];
}

export interface FqaSession {
  title: string;
  startedAt: string;
  endedAt: string;
  summary?: string;
  /** How the call went; shown before the questions. */
  debrief?: Debrief | null;
  /** Replaces the line under the title (date, time, length, question count), for documents that aren't calls. */
  metaLine?: string;
  /** Sections after the questions, e.g. a prep sheet's questions to ask. Markdown. */
  extras?: { title: string; markdown: string }[];
  items: FqaItem[];
}

/** Draws Mermaid sources as SVG (null where one doesn't parse). The PDF window runs no scripts, so the panel does it. */
export type DiagramRenderer = (sources: string[]) => Promise<(string | null)[]>;

const MERMAID_BLOCK = /```mermaid\n([\s\S]*?)```/g;

/** Writes a finished session's questions and answers to a PDF in `outDir` and returns its path. */
export async function writeFqaPdf(
  session: FqaSession,
  outDir: string,
  renderDiagrams?: DiagramRenderer,
): Promise<string> {
  const { marked } = await import("marked");
  const { default: katex } = await import("katex");

  const sources = [...session.items.map((item) => item.answer), ...(session.extras ?? []).map((extra) => extra.markdown)].flatMap(
    (md) => [...md.matchAll(MERMAID_BLOCK)].map((match) => match[1]),
  );
  const drawn = sources.length && renderDiagrams ? await renderDiagrams(sources.map(forPrint)).catch(() => []) : [];
  const diagrams = new Map(sources.map((source, i) => [source, drawn[i] ?? null]));

  const html = renderFqaHtml(session, (md) => {
    // Diagrams and maths become HTML first, kept out of Markdown's way behind placeholders.
    const blocks: string[] = [];
    const hold = (html: string) => `@@block${blocks.push(html) - 1}@@`;
    const withPlaceholders = mapMath(
      md.replace(MERMAID_BLOCK, (block, source: string) => {
        const svg = diagrams.get(source);
        return svg ? `\n\n${hold(`<div class="diagram">${svg}</div>`)}\n\n` : block;
      }),
      (tex, display) => hold(katex.renderToString(tex, { displayMode: display, throwOnError: false, output: "html" })),
    );
    return marked.parse(withPlaceholders, { async: false }).replace(/@@block(\d+)@@/g, (_m, i) => blocks[Number(i)]);
  });

  // Loaded from a temp file rather than a data: URL, which Chromium caps at 2 MB (screenshots blow past that).
  const tmp = path.join(os.tmpdir(), `fqa-${process.pid}-${Date.now()}.html`);
  fs.writeFileSync(tmp, html, "utf8");
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, javascript: false } });
  try {
    await win.loadFile(tmp);
    const pdf = await win.webContents.printToPDF({
      pageSize: "A4",
      printBackground: true,
      margins: { top: 0.6, bottom: 0.7, left: 0.6, right: 0.6 },
      displayHeaderFooter: true,
      headerTemplate: "<span></span>",
      footerTemplate: `<div style="width:100%;font-size:8px;color:#888;text-align:center">${escapeHtml(session.title)} · <span class="pageNumber"></span>/<span class="totalPages"></span></div>`,
      generateDocumentOutline: true,
    });
    fs.mkdirSync(outDir, { recursive: true });
    const file = uniquePath(outDir, fqaFileName(session));
    fs.writeFileSync(file, pdf);
    return file;
  } finally {
    win.destroy();
    fs.rmSync(tmp, { force: true });
  }
}

/** e.g. 2026-10-26_14-30_Senior-Backend-Engineer-Acme.pdf */
export function fqaFileName(session: FqaSession): string {
  const d = new Date(session.startedAt);
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}`;
  const slug =
    session.title
      .replace(/[<>:"/\\|?*\x00-\x1f]+/g, "")
      .replace(/[\s–—-]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 60) || "session";
  return `${stamp}_${slug}.pdf`;
}

export function renderFqaHtml(session: FqaSession, markdown: (md: string) => string): string {
  let n = 0;
  const sections = groupByCategory(session.items)
    .map(
      ([category, items]) => `
<section>
  <h2>${escapeHtml(category)}</h2>
  ${items.map((item) => renderItem(item, ++n, markdown)).join("\n")}
</section>`,
    )
    .join("\n");

  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>${escapeHtml(session.title)}</title>
<link rel="stylesheet" href="${KATEX_CSS}"><style>${CSS}</style></head>
<body>
<header>
  <h1>${escapeHtml(session.title)}</h1>
  <p class="meta">${escapeHtml(session.metaLine ?? `${formatRange(session)} · ${session.items.length} questions`)}</p>
  ${session.summary ? `<p class="summary">${escapeHtml(session.summary)}</p>` : ""}
</header>
${session.debrief ? renderDebrief(session.debrief) : ""}
${sections}
${(session.extras ?? []).map((extra) => `<section>\n  <h2>${escapeHtml(extra.title)}</h2>\n  <div class="extra">${markdown(extra.markdown)}</div>\n</section>`).join("\n")}
</body>
</html>`;
}

function renderItem(item: FqaItem, n: number, markdown: (md: string) => string): string {
  // A prep sheet's questions haven't been asked: no time.
  const meta = [item.askedAt ? formatTime(item.askedAt) : "", item.model].filter(Boolean).join(" · ");
  const said = item.youSaid
    ? `<div class="said"><div class="label">What you said</div>${escapeHtml(item.youSaid)}</div>`
    : "";
  const feedback = item.feedback
    ? `<div class="feedback"><div class="label">Feedback${item.score ? ` · ${item.score} / 5` : ""}</div>${escapeHtml(item.feedback)}</div>`
    : "";
  const shots = (item.screenshots ?? [])
    .map((src) => `<img src="${escapeHtml(src.startsWith("data:") ? src : pathToFileURL(src).href)}" alt="">`)
    .join("\n");
  return `
<article>
  <h3><span class="num">Q${n}</span>${escapeHtml(item.question)}</h3>
  ${meta ? `<p class="meta">${escapeHtml(meta)}</p>` : ""}
  ${item.note ? `<p class="note">${escapeHtml(item.note)}</p>` : ""}
  ${said}
  ${feedback}
  ${item.answer.trim() ? `<div class="answer"><div class="label">${escapeHtml(item.answerLabel ?? "Suggested answer")}</div>${markdown(item.answer)}</div>` : ""}
  ${shots}
</article>`;
}

/** How the call went: the transcript's numbers, then the recap's strengths, things to improve and missed keywords. */
function renderDebrief(debrief: Debrief): string {
  const { stats } = debrief;
  const list = (items: string[]) => `<ul>${items.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>`;
  const fillers = stats.fillers.length
    ? `<p class="meta">Fillers: ${escapeHtml(stats.fillers.map((f) => `${f.word} ${f.count}`).join(", "))}</p>`
    : "";
  const columns = [
    debrief.strengths.length ? `<div><div class="label">Went well</div>${list(debrief.strengths)}</div>` : "",
    debrief.improve.length ? `<div><div class="label">Work on</div>${list(debrief.improve)}</div>` : "",
  ].join("");
  return `
<section class="debrief">
  <h2>How it went</h2>
  <p>${escapeHtml(statsLine(stats))}</p>
  ${fillers}
  ${columns ? `<div class="columns">${columns}</div>` : ""}
  ${debrief.missedKeywords.length ? `<p><span class="label">Not mentioned from the job description</span><br>${escapeHtml(debrief.missedKeywords.join(", "))}</p>` : ""}
</section>`;
}

/** Diagrams print in Mermaid's light theme; the panel's own drawings use the dark one. */
function forPrint(source: string): string {
  return `%%{init: {"theme": "default"}}%%\n${source}`;
}

function groupByCategory(items: FqaItem[]): [string, FqaItem[]][] {
  const groups = new Map<string, FqaItem[]>();
  for (const item of items) {
    const key = item.category ?? "Questions";
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  return [...groups];
}

function formatRange(session: FqaSession): string {
  const start = new Date(session.startedAt);
  const end = new Date(session.endedAt);
  const minutes = Math.round((end.getTime() - start.getTime()) / 60000);
  const day = start.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
  return `${day}, ${formatTime(session.startedAt)}–${formatTime(session.endedAt)} (${minutes} min)`;
}

function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}

function uniquePath(dir: string, name: string): string {
  let file = path.join(dir, name);
  for (let n = 2; fs.existsSync(file); n++) file = path.join(dir, name.replace(/\.pdf$/, `-${n}.pdf`));
  return file;
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

const CSS = `
body { font-family: "Segoe UI", "Nirmala UI", "Microsoft YaHei", sans-serif; font-size: 10.5pt; line-height: 1.45; color: #1f2328; }
h1 { font-size: 18pt; margin: 0 0 4px; }
h2 { font-size: 13pt; margin: 22px 0 6px; padding-bottom: 4px; border-bottom: 1px solid #d0d7de; }
h3 { font-size: 11pt; margin: 16px 0 2px; break-after: avoid; }
.num { color: #0969da; margin-right: 6px; }
.meta { color: #656d76; font-size: 9pt; margin: 0 0 8px; }
.label { color: #656d76; font-size: 8pt; text-transform: uppercase; letter-spacing: .04em; margin-bottom: 2px; }
.said { background: #f6f8fa; border-left: 3px solid #d0d7de; padding: 6px 10px; margin: 6px 0; white-space: pre-wrap; }
.answer { border-left: 3px solid #0969da; padding: 2px 10px; margin: 6px 0; }
.answer p { margin: 4px 0; }
pre { background: #f6f8fa; border-radius: 4px; padding: 8px 10px; font-size: 9pt; white-space: pre-wrap; word-break: break-word; break-inside: avoid; }
code { font-family: "Cascadia Mono", Consolas, monospace; }
img { max-width: 100%; border: 1px solid #d0d7de; margin-top: 6px; break-inside: avoid; }
.summary { margin: 6px 0 0; color: #1f2328; }
.note { color: #656d76; font-style: italic; margin: 0 0 6px; }
.feedback { border-left: 3px solid #bf8700; padding: 2px 10px; margin: 6px 0; }
.debrief p { margin: 4px 0; }
.debrief .columns { display: flex; gap: 24px; }
.debrief .columns > div { flex: 1; }
.debrief ul { margin: 2px 0 6px; padding-left: 18px; }
.extra p { margin: 4px 0; }
.diagram { margin: 8px 0; break-inside: avoid; }
.diagram svg { max-width: 100%; height: auto; }
`;
