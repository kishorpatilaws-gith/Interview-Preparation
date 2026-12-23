// Repairs for how models write maths and diagrams, shared by the panel and the FQA PDF.

const CODE = /(```[\s\S]*?(?:```|$)|`[^`\n]*`)/;
// $$…$$ or \[…\] (display), \(…\) or $…$ (inline). A single-$ span can't start or end with a space, so prices
// like "$5 and $10" aren't read as maths.
const MATH = /\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|\$(?![\s$])([^$\n]+?)(?<!\s)\$/g;

/**
 * Replaces each piece of maths outside code with `render(tex, display)`. Models use all four delimiters, and Markdown
 * reads \[ and \( as escaped brackets, so they need finding before Markdown sees them.
 */
export function mapMath(markdown: string, render: (tex: string, display: boolean) => string): string {
  return markdown
    .split(CODE)
    .map((part, i) =>
      i % 2 ? part : part.replace(MATH, (_match, block, bracket, paren, inline) =>
        render(block ?? bracket ?? paren ?? inline, Boolean(block ?? bracket)),
      ),
    )
    .join("");
}

/** Rewrites maths into the only delimiters remark-math reads: $$…$$ and $…$. */
export const normalizeMath = (markdown: string): string =>
  mapMath(markdown, (tex, display) => (display ? `$$${tex}$$` : `$${tex}$`));

/**
 * Mermaid rejects punctuation such as parentheses in unquoted flowchart labels, e.g. `A[Redis (shared)]` or
 * `-->|refill (Lua)|`, which models write often. Quoting those labels fixes most of them.
 */
export function quoteMermaidLabels(source: string): string {
  return source
    .replace(/\[([^\]"\n]+)\]/g, (match, label: string) => (/[()]/.test(label) ? `["${label}"]` : match))
    .replace(/\|([^|"\n]+)\|/g, (_match, label: string) => `|"${label}"|`);
}
