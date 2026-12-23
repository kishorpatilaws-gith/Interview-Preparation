import { useEffect, useState } from "react";
import { quoteMermaidLabels } from "../../../shared/markdown";

type MermaidApi = typeof import("mermaid").default;

// Mermaid is large, so it's only loaded the first time an answer contains a diagram.
let loading: Promise<MermaidApi> | null = null;
function loadMermaid(): Promise<MermaidApi> {
  loading ??= import("mermaid").then(({ default: mermaid }) => {
    mermaid.initialize({ startOnLoad: false, theme: "dark", securityLevel: "strict", suppressErrorRendering: true });
    return mermaid;
  });
  return loading;
}

let renders = 0;

/** SVG for a Mermaid source, retrying with quoted labels (a common model mistake); throws if it still won't parse. */
async function renderSvg(source: string): Promise<string> {
  const mermaid = await loadMermaid();
  const id = `mermaid-${++renders}`;
  try {
    return (await mermaid.render(id, source)).svg;
  } catch {
    return (await mermaid.render(`${id}q`, quoteMermaidLabels(source))).svg;
  }
}

/** For the FQA PDF: one SVG per source, in order, null where a source doesn't parse. */
export async function renderDiagrams(sources: string[]): Promise<(string | null)[]> {
  const svgs: (string | null)[] = [];
  // One at a time: Mermaid renders through shared global state.
  for (const source of sources) svgs.push(await renderSvg(source).catch(() => null));
  return svgs;
}

/**
 * Draws a ```mermaid block. While an answer streams, the diagram is usually incomplete and fails to parse; the last
 * good drawing (or the source, before there is one) stays up until the next version parses.
 */
export function MermaidDiagram({ source }: { source: string }) {
  const [svg, setSvg] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(() => {
      renderSvg(source).then(
        (result) => !cancelled && setSvg(result),
        () => {}, // not valid (yet): keep what's shown
      );
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [source]);

  // Mermaid's own output, sanitised by its "strict" security level.
  if (svg) return <div className="mermaid" dangerouslySetInnerHTML={{ __html: svg }} />;
  return (
    <pre>
      <code>{source}</code>
    </pre>
  );
}
