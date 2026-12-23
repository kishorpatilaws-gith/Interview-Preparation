import { clock } from "../clock";
import { statsLine } from "../../shared/debrief";
import { speakerLabel } from "../../shared/types";
import type { LineRecord } from "../store";
import type { FqaSession } from "./fqa-pdf";

/** A session as Markdown: what its PDF has (summary, questions and answers), then the whole transcript. */
export function fqaMarkdown(session: FqaSession, lines: LineRecord[]): string {
  const start = Date.parse(session.startedAt);
  const out: string[] = [`# ${session.title}`, "", meta(session)];
  if (session.summary) out.push("", session.summary);

  const debrief = session.debrief;
  if (debrief) {
    out.push("", "## How it went", "", statsLine(debrief.stats));
    if (debrief.stats.fillers.length) out.push("", `Fillers: ${debrief.stats.fillers.map((f) => `${f.word} ${f.count}`).join(", ")}`);
    if (debrief.strengths.length) out.push("", "**Went well:**", ...debrief.strengths.map((s) => `- ${s}`));
    if (debrief.improve.length) out.push("", "**Work on:**", ...debrief.improve.map((s) => `- ${s}`));
    if (debrief.missedKeywords.length) out.push("", `**Not mentioned from the job description:** ${debrief.missedKeywords.join(", ")}`);
  }

  if (session.items.length) {
    out.push("", "## Questions");
    let category: string | undefined;
    for (const item of session.items) {
      if (item.category && item.category !== category) {
        category = item.category;
        out.push("", `### ${category}`);
      }
      out.push("", `#### ${item.question}`, "", `_Asked at ${clock(Date.parse(item.askedAt) - start)}_`);
      if (item.youSaid) out.push("", `**You said:** ${item.youSaid}`);
      if (item.feedback) out.push("", `**Feedback${item.score ? ` (${item.score}/5)` : ""}:** ${item.feedback}`);
      if (item.answer.trim()) {
        const label = item.answerLabel ?? "Answer";
        out.push("", `**${label}${item.model ? ` (${item.model})` : ""}:**`, "", item.answer.trim());
      }
    }
  }

  const spoken = lines.filter((line) => line.text.trim());
  if (spoken.length) {
    out.push("", "## Transcript", "");
    for (const line of spoken) {
      out.push(`**[${clock(line.atMs)}] ${speakerLabel(line.speaker, line.voice)}:** ${line.text.trim()}  `);
    }
  }
  return `${out.join("\n")}\n`;
}

function meta({ startedAt, endedAt }: FqaSession): string {
  const start = new Date(startedAt);
  const end = new Date(endedAt);
  const date = start.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const time = (d: Date) => d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  const minutes = Math.max(1, Math.round((end.getTime() - start.getTime()) / 60_000));
  return `${date}, ${time(start)}–${time(end)} (${minutes} min)`;
}
