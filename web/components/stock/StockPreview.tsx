"use client";

import { ChevronDown, ChevronUp, X } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { useApp } from "@/components/AppShell";
import { Segmented } from "@/components/ui/button";
import { WithInfo } from "@/components/ui/info";
import { useBars } from "@/lib/bars";
import { atrOfMini, fmtAtr } from "@/lib/atr";
import { ExtensionControl } from "./ExtensionControl";
import { chartHref, useLookup } from "@/lib/lookup";
import { fmtCell, signColor } from "@/lib/screener";
import { BUCKET_LABEL } from "@/lib/states";
import type { Bucket } from "@/lib/types";
import { recordView } from "@/lib/views";
import { cn } from "@/lib/utils";
import { EMA_COLORS } from "./emaColors";
import { MiniChart } from "./MiniChart";
import { StarButton } from "./StarButton";

interface Ctx { open: (symbol: string, list?: string[]) => void; close: () => void; symbol: string | null }
const PreviewCtx = createContext<Ctx>({ open: () => {}, close: () => {}, symbol: null });
export const usePreview = () => useContext(PreviewCtx);

const RANGES = [{ value: 60, label: "3M" }, { value: 120, label: "6M" }, { value: 250, label: "1Y" }];
const STATS = ["ret_1d", "ret_1w", "ret_1m", "ret_3m", "ret_6m", "ret_12m", "rs_rating", "rel_vol", "high_52w_dist", "tv_20d_cr"];
const warmed = new Set<string>();

/** Hover/focus on "Open chart" warms the (slow) full-history route so the new tab paints sooner. */
const warm = (symbol: string) => {
  if (warmed.has(symbol)) return;
  warmed.add(symbol);
  void fetch(`/api/stock/${encodeURIComponent(symbol)}`).catch(() => {});
};

export function PreviewProvider({ children }: { children: React.ReactNode }) {
  const [symbol, setSymbol] = useState<string | null>(null);
  const [list, setList] = useState<string[]>([]);
  const open = useCallback((s: string, l?: string[]) => { setSymbol(s); setList(l ?? []); recordView(s); }, []);
  const close = useCallback(() => setSymbol(null), []);
  const ctx = useMemo(() => ({ open, close, symbol }), [open, close, symbol]);
  return (
    <PreviewCtx.Provider value={ctx}>
      {children}
      {symbol ? <PreviewPanel symbol={symbol} list={list} onSelect={(x) => { setSymbol(x); recordView(x); }} onClose={close} /> : null}
    </PreviewCtx.Provider>
  );
}

function PreviewPanel({ symbol, list, onSelect, onClose }: { symbol: string; list: string[]; onSelect: (s: string) => void; onClose: () => void }) {
  const { ema, dataVersion } = useApp();
  const [n, setN] = useState(120);
  const lookup = useLookup(dataVersion);
  const bars = useBars([symbol], dataVersion)[symbol];
  const pos = list.indexOf(symbol);

  // saved range, read after mount so the first paint matches the server
  useEffect(() => {
    try { const v = Number(localStorage.getItem("mbi.preview.n")); if (RANGES.some((r) => r.value === v)) setN(v); } catch { /* storage unavailable */ }
  }, []);
  const pick = (v: number) => { setN(v); try { localStorage.setItem("mbi.preview.n", String(v)); } catch { /* storage unavailable */ } };

  const step = useCallback((d: number) => { if (pos >= 0 && list.length) onSelect(list[(pos + d + list.length) % list.length]); }, [pos, list, onSelect]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
      if (e.metaKey || e.ctrlKey || e.altKey || t?.closest("[role=radiogroup]")) return;
      if (e.key === "Escape") onClose();
      else if (pos >= 0 && (e.key === "ArrowDown" || e.key === "j")) { e.preventDefault(); step(1); }
      else if (pos >= 0 && (e.key === "ArrowUp" || e.key === "k")) { e.preventDefault(); step(-1); }
      else if (e.key === "o") window.open(chartHref(symbol, ema), "_blank", "noopener");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, step, symbol, ema, pos]);

  const row = lookup ? lookup.rowOf.get(symbol) : undefined;
  const cell = (k: string) => (lookup && row != null ? lookup.data.rows[row][lookup.ix.col[k]] : null);
  const group = cell("group") as string | null;
  const slug = group && lookup ? lookup.slugOf.get(group) : undefined;
  const bucket = (bars?.bucket ?? cell("bucket")) as Bucket | null;
  const last = bars ? bars.c[bars.c.length - 1] : null;
  const atr = bars ? fmtAtr(atrOfMini(bars).at(-1), last) : null;
  const prev = bars && bars.c.length > 1 ? bars.c[bars.c.length - 2] : null;
  const chg = last != null && prev ? (last / prev - 1) * 100 : null;

  return (
    <aside aria-label={`${symbol} preview`} style={{ top: "var(--header-h, 56px)" }}
      className="fixed bottom-0 right-0 z-30 flex w-full max-w-[440px] flex-col overflow-y-auto border-l border-line bg-surface shadow-xl">
      <div className="flex items-center gap-2 border-b border-line px-4 py-2.5">
        <h2 className="text-base font-bold">{symbol}</h2>
        <StarButton symbol={symbol} />
        {bucket ? <span className="text-xs text-ink-2">{BUCKET_LABEL[bucket] ?? bucket}</span> : null}
        <span className="ml-auto flex items-center gap-1">
          {pos >= 0 ? (
            <>
              <button type="button" onClick={() => step(-1)} aria-label="Previous stock" title="Previous (↑ / k)" className="rounded p-1.5 hover:bg-surface-2"><ChevronUp aria-hidden className="h-4 w-4" /></button>
              <span className="tabular text-xs text-muted">{pos + 1}/{list.length}</span>
              <button type="button" onClick={() => step(1)} aria-label="Next stock" title="Next (↓ / j)" className="rounded p-1.5 hover:bg-surface-2"><ChevronDown aria-hidden className="h-4 w-4" /></button>
            </>
          ) : null}
          <button type="button" onClick={onClose} aria-label="Close preview" title="Close (Esc)" className="rounded p-1.5 hover:bg-surface-2"><X aria-hidden className="h-4 w-4" /></button>
        </span>
      </div>

      <div className="flex flex-col gap-3 p-4">
        <div className="flex items-baseline gap-3">
          <span className="tabular text-2xl font-semibold">{last != null ? last.toFixed(2) : "–"}</span>
          {chg != null ? <span className="tabular text-sm" style={{ color: chg >= 0 ? "var(--good-text)" : "var(--critical)" }}>{chg >= 0 ? "▲" : "▼"} {Math.abs(chg).toFixed(2)}%</span> : null}
          <Segmented className="ml-auto" label="Range" value={n} onChange={pick} options={RANGES} />
        </div>

        <p className="tabular -mt-1.5 flex items-center gap-1 text-xs text-ink-2"><WithInfo k="atr">ATR (14)</WithInfo> <b className="font-semibold text-ink">{atr ?? "–"}</b></p>

        <ExtensionControl />

        <div className="overflow-hidden rounded-md border border-line">
          {bars === undefined ? <div role="status" aria-busy="true" aria-label={`Loading ${symbol}`} className="h-[240px] animate-pulse bg-surface-2" />
            : bars === null ? <p className="flex h-[240px] items-center justify-center text-xs text-muted">No archived price data for {symbol}.</p>
            : <MiniChart bars={bars} n={n} height={240} emas={[10, 20, 50, 200]} />}
        </div>
        <p className="flex gap-3 text-[11px] text-ink-2">
          {([10, 20, 50, 200] as const).map((e) => <span key={e} className="inline-flex items-center gap-1"><span aria-hidden className="inline-block h-0.5 w-3" style={{ background: EMA_COLORS[e] }} />EMA {e}</span>)}
          <span className="ml-auto text-muted">split-adjusted daily</span>
        </p>

        <div className="flex gap-2">
          <a href={chartHref(symbol, ema)} target="_blank" rel="noopener" onMouseEnter={() => warm(symbol)} onFocus={() => warm(symbol)}
            className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-md bg-ink px-3 text-sm font-medium text-page hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
            Open full chart ↗ <kbd className="rounded bg-page/20 px-1 text-[10px]">o</kbd>
          </a>
          {slug ? (
            <a href={`/themes/${slug}?ema=${ema}`} target="_blank" rel="noopener" title={group ?? undefined}
              className="inline-flex h-9 max-w-[45%] items-center truncate rounded-md border border-line px-3 text-sm hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
              <span className="truncate">{group} ↗</span>
            </a>
          ) : null}
        </div>

        {lookup && row != null ? (
          <dl className="grid grid-cols-3 gap-x-3 gap-y-2 text-xs">
            {STATS.filter((k) => lookup.ix.field[k]).map((k) => {
              const f = lookup.ix.field[k], v = cell(k);
              return (
                <div key={k} title={f.desc}>
                  <dt className="truncate text-muted">{f.label}</dt>
                  <dd className={cn("tabular font-medium")} style={{ color: signColor(f, v) }}>{fmtCell(f, v)}{v != null && f.unit === "%" ? "%" : ""}</dd>
                </div>
              );
            })}
          </dl>
        ) : lookup ? <p className="text-xs text-muted">{symbol} is not in the screener table (outside the current universe).</p> : null}
        {group && !slug ? <p className="text-xs text-ink-2">Group: {group}</p> : null}
      </div>
    </aside>
  );
}

/**
 * Symbol that previews on a plain click and behaves as a normal link otherwise: Cmd/Ctrl/middle-click and
 * "open in new tab" go straight to the full chart.
 */
export function SymbolLink({ symbol, list, className, children }: { symbol: string; list?: string[]; className?: string; children?: React.ReactNode }) {
  const { open } = usePreview();
  const { ema } = useApp();
  return (
    <a href={chartHref(symbol, ema)} target="_blank" rel="noopener" className={cn("hover:underline", className)}
      onClick={(e) => {
        if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        open(symbol, list);
      }}>
      {children ?? symbol}
    </a>
  );
}
