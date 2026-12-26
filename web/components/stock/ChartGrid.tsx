"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useApp } from "@/components/AppShell";
import { useBars } from "@/lib/bars";
import { atrOfMini, fmtAtr } from "@/lib/atr";
import { chartHref, useLookup } from "@/lib/lookup";
import { fmtCell } from "@/lib/screener";
import { cn } from "@/lib/utils";
import { ExtensionControl } from "./ExtensionControl";
import { MiniChart } from "./MiniChart";
import { StarButton } from "./StarButton";
import { SymbolLink, usePreview } from "./StockPreview";

export interface GridItem { symbol: string; sub?: string | null; change?: number | null; badge?: string | null }

const STEP = 24;
export const GRID_COLS = [1, 2, 3, 4];
export const GRID_RANGES = [{ value: 60, label: "3M" }, { value: 120, label: "6M" }, { value: 250, label: "1Y" }];

/** Columns of mini candlestick charts. Renders (and fetches) STEP at a time as the sentinel scrolls into view. */
export function ChartGrid({ items, cols = 3, n = 120 }: { items: GridItem[]; cols?: number; n?: number }) {
  const { dataVersion, ema } = useApp();
  const { open } = usePreview();
  const lookup = useLookup(dataVersion);
  const [shown, setShown] = useState(STEP);
  const sentinel = useRef<HTMLDivElement>(null);
  const all = useMemo(() => items.map((i) => i.symbol), [items]);
  const visible = useMemo(() => items.slice(0, shown), [items, shown]);
  const bars = useBars(useMemo(() => visible.map((i) => i.symbol), [visible]), dataVersion);

  useEffect(() => setShown(STEP), [items]);
  useEffect(() => {
    const el = sentinel.current;
    if (!el || shown >= items.length) return;
    const io = new IntersectionObserver((es) => { if (es[0].isIntersecting) setShown((s) => s + STEP); }, { rootMargin: "600px" });
    io.observe(el);
    return () => io.disconnect();
  }, [shown, items.length]);

  const gridCols = ({ 1: "grid-cols-1", 2: "grid-cols-1 sm:grid-cols-2", 3: "grid-cols-1 sm:grid-cols-2 xl:grid-cols-3", 4: "grid-cols-1 sm:grid-cols-2 xl:grid-cols-4" } as Record<number, string>)[cols] ?? "grid-cols-3";
  const height = cols === 1 ? 260 : cols === 2 ? 200 : 150;

  return (
    <div>
      <div className="mb-2"><ExtensionControl /></div>
      <div className={cn("grid gap-3", gridCols)}>
        {visible.map((it) => {
          const b = bars[it.symbol];
          const last = b ? b.c[b.c.length - 1] : null;
          const rangeRet = b && b.c.length > 1 ? (b.c[b.c.length - 1] / b.c[Math.max(0, b.c.length - n)] - 1) * 100 : null;
          const row = lookup?.rowOf.get(it.symbol);
          const f = (k: string) => (lookup && row != null ? lookup.data.rows[row][lookup.ix.col[k]] as number | null : null);
          const atr = b ? fmtAtr(atrOfMini(b).at(-1), last) : null;
          const hiDist = f("high_52w_dist"), loDist = f("low_52w_dist");
          const ch = it.change ?? (b && b.c.length > 1 ? (b.c[b.c.length - 1] / b.c[b.c.length - 2] - 1) * 100 : null);
          return (
            <div key={it.symbol} className="overflow-hidden rounded-lg border border-line bg-surface transition-colors hover:border-axis">
              <div className="flex items-center gap-2 px-2.5 py-1.5 text-xs">
                <SymbolLink symbol={it.symbol} list={all} className="text-sm font-semibold" />
                {last != null ? <span className="tabular text-ink-2">{last.toFixed(2)}</span> : null}
                {ch != null ? <span className="tabular" style={{ color: ch >= 0 ? "var(--good-text)" : "var(--critical)" }}>{ch >= 0 ? "+" : "−"}{Math.abs(ch).toFixed(2)}%</span> : null}
                <span className="ml-auto flex items-center gap-1">
                  {rangeRet != null ? (
                    <span className="tabular whitespace-nowrap rounded px-1.5 py-0.5 text-[11px] font-medium" title={`Return over the last ${n} sessions`}
                      style={{ color: rangeRet >= 0 ? "var(--good-text)" : "var(--critical)", background: `color-mix(in srgb, ${rangeRet >= 0 ? "var(--good)" : "var(--critical)"} 14%, transparent)` }}>
                      {GRID_RANGES.find((r) => r.value === n)?.label ?? `${n}D`} {rangeRet >= 0 ? "+" : "−"}{Math.abs(rangeRet).toFixed(1)}%
                    </span>
                  ) : null}
                  <StarButton symbol={it.symbol} />
                  <a href={chartHref(it.symbol, ema)} target="_blank" rel="noopener" aria-label={`Open ${it.symbol} chart in a new tab`} title="Open full chart in a new tab"
                    className="rounded px-1 text-ink-2 hover:bg-surface-2 hover:text-ink">↗</a>
                </span>
              </div>
              {it.sub || it.badge ? (
                <p className="flex items-center gap-2 px-2.5 pb-1 text-[11px] text-muted">
                  <span className="min-w-0 flex-1 truncate" title={it.sub ?? undefined}>{it.sub}</span>
                  {it.badge ? <span className="tabular shrink-0 rounded bg-surface-2 px-1 text-ink-2">{it.badge}</span> : null}
                </p>
              ) : null}
              <div className="group relative">
              <button type="button" onClick={() => open(it.symbol, all)} className="block w-full cursor-pointer border-t border-line/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" aria-label={`Preview ${it.symbol}`}>
                {b === undefined ? <div role="status" aria-busy="true" aria-label={`Loading ${it.symbol}`} className="animate-pulse bg-surface-2" style={{ height }} />
                  : b === null ? <div className="flex items-center justify-center text-xs text-muted" style={{ height }}>No data</div>
                  : <MiniChart bars={b} n={n} height={height} />}
              </button>
              <span aria-hidden className="pointer-events-none absolute right-1.5 top-1.5 rounded bg-surface/90 px-1.5 py-0.5 text-xs text-ink-2 opacity-0 shadow transition-opacity group-hover:opacity-100">⤢ preview</span>
              </div>
              {hiDist != null || loDist != null || atr ? (
                <p className="tabular flex flex-wrap justify-between gap-x-3 border-t border-line/60 px-2.5 py-1 text-[11px] text-ink-2">
                  <span title="Average true range over 14 sessions, in ₹ and as % of the close: the typical daily move">ATR <b className="font-medium text-ink">{atr ?? "–"}</b></span>
                  <span title="Distance from the 52-week high">52W high {hiDist != null ? `−${fmtCell(lookup?.ix.field.high_52w_dist, Math.abs(hiDist))}%` : "–"}</span>
                  <span title="Distance above the 52-week low">52W low {loDist != null ? `+${fmtCell(lookup?.ix.field.low_52w_dist, Math.abs(loDist))}%` : "–"}</span>
                </p>
              ) : null}
            </div>
          );
        })}
      </div>
      {shown < items.length ? <div ref={sentinel} className="py-4 text-center text-xs text-muted">Loading more… ({shown} of {items.length})</div> : null}
    </div>
  );
}
