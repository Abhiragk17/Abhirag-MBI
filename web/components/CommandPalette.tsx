"use client";

import { Search } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { useApp } from "@/components/AppShell";
import { usePreview } from "@/components/stock/StockPreview";
import { useIndices } from "@/lib/indices";
import { chartHref, useLookup } from "@/lib/lookup";
import { cn } from "@/lib/utils";

interface Item { kind: "page" | "stock" | "group" | "index"; label: string; hint?: string; href: string; symbol?: string }

const PAGES: Item[] = [
  { kind: "page", label: "Dashboard", href: "/" }, { kind: "page", label: "Themes", href: "/themes" },
  { kind: "page", label: "Scanner", href: "/scanner" }, { kind: "page", label: "Watchlist", href: "/watchlist" },
  { kind: "page", label: "Stocks", href: "/stocks" }, { kind: "page", label: "Indices", href: "/indices" }, { kind: "page", label: "Futures & Options (F&O)", href: "/fno" }, { kind: "page", label: "Data & Quality", href: "/data" }, { kind: "page", label: "Config", href: "/config" },
];
const MAX = 40;

/** "/" or ⌘⇧K / Ctrl+Shift+K (⌘K stays with Ask AI) jump box: stocks (preview), theme groups (new tab) and pages. */
export function CommandPalette() {
  const { ema, dataVersion } = useApp();
  const router = useRouter();
  const pathname = usePathname();
  const { open: preview } = usePreview();
  const [show, setShow] = useState(false);
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const lookup = useLookup(dataVersion, show);
  const indexRows = useIndices(dataVersion, show);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing = !!t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable);
      if ((e.key.toLowerCase() === "k" && e.shiftKey && (e.metaKey || e.ctrlKey)) || (e.key === "/" && !typing && !pathname.startsWith("/stocks/") && !e.metaKey && !e.ctrlKey)) {
        e.preventDefault();
        setShow((s) => !s);
        setQ(""); setSel(0);
      }
    };
    const onOpen = () => { setShow(true); setQ(""); setSel(0); };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mbi:quickfind", onOpen);
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener("mbi:quickfind", onOpen); };
  }, [pathname]);
  useEffect(() => { if (show) input.current?.focus(); }, [show]);

  const items = useMemo<Item[]>(() => {
    const needle = q.trim().toLowerCase();
    const pages = PAGES.filter((p) => !needle || p.label.toLowerCase().includes(needle));
    const idx: Item[] = needle ? (indexRows ?? []).filter((r) => r.label.toLowerCase().includes(needle) || r.key.toLowerCase().includes(needle))
      .map((r) => ({ kind: "index", label: r.label, hint: "NSE index", href: chartHref(r.key, ema) })) : [];
    if (!lookup) return [...idx, ...pages];
    const { ix, data, rowOf, groups } = lookup;
    const stocks: Item[] = [];
    if (needle) {
      const up = needle.toUpperCase();
      const hits = Array.from(rowOf.keys()).filter((s) => s.includes(up)).sort((a, b) => (a.startsWith(up) ? 0 : 1) - (b.startsWith(up) ? 0 : 1) || a.length - b.length || a.localeCompare(b));
      for (const s of hits.slice(0, MAX)) stocks.push({ kind: "stock", label: s, symbol: s, hint: String(data.rows[rowOf.get(s)!][ix.col.group] ?? ""), href: chartHref(s, ema) });
    }
    const gs: Item[] = needle ? groups.filter((g) => g.name.toLowerCase().includes(needle)).slice(0, 10).map((g) => ({ kind: "group", label: g.name, hint: "theme group", href: `/themes/${g.slug}?ema=${ema}` })) : [];
    return [...idx, ...stocks, ...gs, ...pages].slice(0, MAX);
  }, [q, lookup, indexRows, ema]);

  const go = (it: Item, newTab: boolean) => {
    setShow(false);
    if (it.kind === "stock" && !newTab) preview(it.symbol!, items.filter((i) => i.kind === "stock").map((i) => i.symbol!));
    else if (newTab || it.kind === "group") window.open(it.href, "_blank", "noopener");
    else router.push(it.kind === "index" ? it.href : `${it.href}?ema=${ema}`);   // chartHref already carries ?ema
  };

  if (!show) return null;
  return (
    <div role="dialog" aria-modal="true" aria-label="Quick find" className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 px-4 pt-[12vh]" onMouseDown={(e) => { if (e.target === e.currentTarget) setShow(false); }}>
      <div className="w-full max-w-xl overflow-hidden rounded-xl border border-line bg-surface shadow-2xl">
        <div className="flex items-center gap-2 border-b border-line px-4">
        <Search aria-hidden className="h-4 w-4 shrink-0 text-muted" />
        <input ref={input} value={q} aria-label="Search stocks, themes and pages" placeholder="Search a symbol, theme or page…" autoComplete="off"
          onChange={(e) => { setQ(e.target.value); setSel(0); }}
          onKeyDown={(e) => {
            if (e.key === "Escape") { e.preventDefault(); setShow(false); }
            else if (e.key === "ArrowDown") { e.preventDefault(); setSel((s) => Math.min(s + 1, items.length - 1)); }
            else if (e.key === "ArrowUp") { e.preventDefault(); setSel((s) => Math.max(s - 1, 0)); }
            else if (e.key === "Enter" && items[sel]) { e.preventDefault(); go(items[sel], e.metaKey || e.ctrlKey); }
          }}
          className="h-12 w-full bg-transparent text-sm outline-none focus-visible:outline-none" />
        <kbd className="rounded border border-line px-1.5 text-[10px] text-muted">Esc</kbd>
        </div>
        <ul role="listbox" className="max-h-[50vh] overflow-y-auto py-1">
          {items.length === 0 ? <li className="px-4 py-3 text-xs text-muted">No matches.</li> : items.map((it, i) => (
            <li key={`${it.kind}:${it.label}`} role="option" aria-selected={i === sel} onMouseEnter={() => setSel(i)} onClick={(e) => go(it, e.metaKey || e.ctrlKey)}
              ref={(el) => { if (el && i === sel) el.scrollIntoView({ block: "nearest" }); }}
              className={cn("flex cursor-pointer items-center gap-2 px-4 py-1.5 text-sm", i === sel && "bg-surface-2")}>
              <span className="w-12 shrink-0 text-[10px] uppercase tracking-wide text-muted">{it.kind}</span>
              <span className="font-medium">{it.label}</span>
              {it.hint ? <span className="truncate text-xs text-ink-2">{it.hint}</span> : null}
              {it.kind !== "page" ? <span className="ml-auto text-[10px] text-muted">{it.kind === "stock" ? "↵ preview · ⌘↵ chart ↗" : it.kind === "index" ? "↵ opens chart" : "↵ opens ↗"}</span> : null}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
