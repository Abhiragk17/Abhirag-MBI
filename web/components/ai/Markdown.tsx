import Link from "next/link";
import { Fragment } from "react";

// Tiny markdown subset for model output: ### headings, - / 1. lists, **bold**, *italic*, `code`, and links.
// Built as React nodes (never innerHTML); only same-site links are clickable, anything else renders as text.

const INLINE = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)]+\)|\*[^*\n]+\*)/g;

function inline(s: string, k: string) {
  return s.split(INLINE).map((part, i) => {
    const key = `${k}-${i}`;
    if (/^\*\*[^*]+\*\*$/.test(part)) return <strong key={key} className="font-semibold text-ink">{part.slice(2, -2)}</strong>;
    if (/^`[^`]+`$/.test(part)) return <code key={key} className="rounded bg-surface-2 px-1 py-0.5 font-mono text-[0.85em]">{part.slice(1, -1)}</code>;
    if (/^\*[^*\n]+\*$/.test(part)) return <em key={key}>{part.slice(1, -1)}</em>;
    const m = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(part);
    if (m) return /^\/[A-Za-z0-9/_%&.\-?=]*$/.test(m[2]) ? <Link key={key} href={m[2]} className="font-medium text-accent underline underline-offset-2">{m[1]}</Link> : <Fragment key={key}>{m[1]}</Fragment>;
    return <Fragment key={key}>{part}</Fragment>;
  });
}

export function Markdown({ text, className }: { text: string; className?: string }) {
  const blocks: React.ReactNode[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  const flush = () => {
    if (!list) return;
    const Tag = list.ordered ? "ol" : "ul";
    const items = list.items;
    blocks.push(<Tag key={`l${blocks.length}`} className={`my-1 space-y-0.5 pl-5 ${list.ordered ? "list-decimal" : "list-disc"}`}>{items.map((it, i) => <li key={i}>{inline(it, `li${blocks.length}-${i}`)}</li>)}</Tag>);
    list = null;
  };
  text.split("\n").forEach((raw, n) => {
    const line = raw.trimEnd();
    const h = /^#{1,4}\s+(.*)$/.exec(line);
    const li = /^\s*(?:[-*•]|(\d+)[.)])\s+(.*)$/.exec(line);
    if (li) {
      const ordered = !!li[1];
      if (list && list.ordered !== ordered) flush();
      list ??= { ordered, items: [] };
      list.items.push(li[2]);
      return;
    }
    flush();
    if (h) blocks.push(<h3 key={n} className="mb-0.5 mt-2.5 text-xs font-semibold uppercase tracking-wide text-ink-2 first:mt-0">{inline(h[1], `h${n}`)}</h3>);
    else if (line.trim()) blocks.push(<p key={n} className="my-1">{inline(line, `p${n}`)}</p>);
  });
  flush();
  return <div className={className ?? "text-[13px] leading-relaxed text-ink"}>{blocks}</div>;
}
