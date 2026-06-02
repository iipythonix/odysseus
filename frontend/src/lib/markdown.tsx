import { ReactNode } from "react";
import { cn } from "@/lib/utils";

// Tiny dependency-free markdown renderer. Returns JSX nodes (never raw HTML), so
// React escapes all text — no XSS surface. Covers the subset chat models emit:
// fenced code, headings, bold/italic, inline code, links, and lists.

function inline(text: string, keyBase: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const re = /(`[^`]+`)|(\*\*[^*]+\*\*)|(\*[^*]+\*)|(\[[^\]]+\]\([^)\s]+\))/g;
  let last = 0; let m: RegExpExecArray | null; let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) nodes.push(text.slice(last, m.index));
    const tok = m[0];
    if (tok.startsWith("`")) nodes.push(<code key={keyBase + i} className="rounded bg-muted px-1 py-0.5 text-[0.85em] font-mono">{tok.slice(1, -1)}</code>);
    else if (tok.startsWith("**")) nodes.push(<strong key={keyBase + i}>{tok.slice(2, -2)}</strong>);
    else if (tok.startsWith("*")) nodes.push(<em key={keyBase + i}>{tok.slice(1, -1)}</em>);
    else { const lm = /\[([^\]]+)\]\(([^)\s]+)\)/.exec(tok)!; nodes.push(<a key={keyBase + i} href={lm[2]} target="_blank" rel="noreferrer" className="text-primary underline break-words">{lm[1]}</a>); }
    last = m.index + tok.length; i++;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

export function Markdown({ text }: { text: string }) {
  const lines = text.split("\n");
  const blocks: ReactNode[] = [];
  let i = 0; let k = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.trimStart().startsWith("```")) {
      const buf: string[] = []; i++;
      while (i < lines.length && !lines[i].trimStart().startsWith("```")) { buf.push(lines[i]); i++; }
      i++;
      blocks.push(<pre key={k++} className="my-2 overflow-x-auto rounded-md border border-border/50 bg-background/60 p-3 text-[12px] font-mono"><code>{buf.join("\n")}</code></pre>);
      continue;
    }
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) { blocks.push(<div key={k} className={cn("font-semibold mt-2", h[1].length <= 2 ? "text-base" : "text-sm")}>{inline(h[2], `h${k}`)}</div>); k++; i++; continue; }
    if (/^\s*([-*]|\d+\.)\s+/.test(line)) {
      const items: ReactNode[] = [];
      while (i < lines.length && /^\s*([-*]|\d+\.)\s+/.test(lines[i])) {
        const content = lines[i].replace(/^\s*([-*]|\d+\.)\s+/, "");
        items.push(<li key={items.length}>{inline(content, `li${k}-${items.length}`)}</li>);
        i++;
      }
      blocks.push(<ul key={k++} className="my-1 ml-5 list-disc space-y-0.5">{items}</ul>);
      continue;
    }
    if (line.trim() === "") { i++; continue; }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() !== "" && !lines[i].trimStart().startsWith("```") && !/^(#{1,6})\s/.test(lines[i]) && !/^\s*([-*]|\d+\.)\s+/.test(lines[i])) { para.push(lines[i]); i++; }
    blocks.push(<p key={k++} className="my-1 whitespace-pre-wrap leading-relaxed">{inline(para.join("\n"), `p${k}`)}</p>);
  }
  return <div className="space-y-0.5">{blocks}</div>;
}
