import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { BrowserWindow } from "electron";
import type { FqaItem, FqaSession } from "../shared/types";

/** Writes a finished session's questions and answers to a PDF in `outDir` and returns its path. */
export async function writeFqaPdf(session: FqaSession, outDir: string): Promise<string> {
  const { marked } = await import("marked");
  const html = renderFqaHtml(session, (md) => marked.parse(md, { async: false }));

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
<head><meta charset="utf-8"><title>${escapeHtml(session.title)}</title><style>${CSS}</style></head>
<body>
<header>
  <h1>${escapeHtml(session.title)}</h1>
  <p class="meta">${escapeHtml(formatRange(session))} · ${session.items.length} questions</p>
</header>
${sections}
</body>
</html>`;
}

function renderItem(item: FqaItem, n: number, markdown: (md: string) => string): string {
  const meta = [formatTime(item.askedAt), item.model].filter(Boolean).join(" · ");
  const said = item.youSaid
    ? `<div class="said"><div class="label">What you said</div>${escapeHtml(item.youSaid)}</div>`
    : "";
  const shots = (item.screenshots ?? [])
    .map((src) => `<img src="${escapeHtml(src.startsWith("data:") ? src : pathToFileURL(src).href)}" alt="">`)
    .join("\n");
  return `
<article>
  <h3><span class="num">Q${n}</span>${escapeHtml(item.question)}</h3>
  <p class="meta">${escapeHtml(meta)}</p>
  ${said}
  <div class="answer"><div class="label">Suggested answer</div>${markdown(item.answer)}</div>
  ${shots}
</article>`;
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
`;
