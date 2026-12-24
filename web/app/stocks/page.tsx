"use client";

import { useEffect, useMemo, useState } from "react";
import { useApp } from "@/components/AppShell";
import { Card, CardBody, CardHeader, EmptyState, Skeleton } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { SymbolLink } from "@/components/stock/StockPreview";
import { StarButton } from "@/components/stock/StarButton";
import { BUCKET_LABEL } from "@/lib/states";
import { downloadCsv, fmtInt, fmtNum } from "@/lib/format";
import type { Bucket, DayStatus, StockRow } from "@/lib/types";
import type { GlossaryKey } from "@/lib/glossary";
import { ALL_BUCKETS } from "@/lib/types";
import { cn } from "@/lib/utils";
import { InfoTip } from "@/components/ui/info";

type SortKey = "symbol" | "bucket" | "rel_vol" | "close" | "volume" | "above";

export default function StocksPage() {
  const { status, ema, dataVersion } = useApp();
  const [date, setDate] = useState<string>("");
  const [dates, setDates] = useState<string[]>([]);
  const [rows, setRows] = useState<StockRow[] | null>(null);
  const [dayStatus, setDayStatus] = useState<DayStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [bucket, setBucket] = useState<Bucket>("ALL");
  const [q, setQ] = useState("");
  const [show, setShow] = useState<"all" | "valid" | "excluded">("all");
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "rel_vol", dir: -1 });

  useEffect(() => {
    let live = true;
    fetch("/api/breadth", { cache: "no-store" }).then((r) => r.json()).then((b) => {
      if (!live) return;
      const ds = Array.from(new Set<string>((b.rows ?? []).map((r: { date: string }) => r.date))).sort().reverse();
      setDates(ds);
      setDate((d) => d || ds[0] || "");
    }).catch((e) => live && setError(String(e)));
    return () => { live = false; };
  }, [dataVersion]);

  useEffect(() => {
    if (!date) return;
    let live = true; // ignore a slow response for a date the user has already left
    setRows(null);
    setError(null);
    fetch(`/api/day/${date}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((b) => {
        if (!live) return;
        setRows(b.rows ?? []);
        setDayStatus(b.status ?? null);
        setNote(b.note ?? null);
        if (b.error) setError(b.error);
      })
      .catch((e) => live && setError(String(e)));
    return () => { live = false; };
  }, [date, dataVersion]);

  const view = useMemo(() => {
    if (!rows) return [];
    const ql = q.trim().toUpperCase();
    const out = rows.filter((r) =>
      (bucket === "ALL" || r.bucket === bucket) &&
      (!ql || r.symbol.includes(ql)) &&
      (show === "all" || (show === "valid" ? r.valid : !r.valid)));
    const key = sort.key;
    const val = (r: StockRow): number | string => {
      if (key === "symbol") return r.symbol;
      if (key === "bucket") return ALL_BUCKETS.indexOf(r.bucket);
      if (key === "above") return (r.above_ema10 ? 1 : 0) + (r.above_ema20 ? 1 : 0) + (r.above_ema50 ? 1 : 0);
      return (r[key] as number | null) ?? -Infinity;
    };
    return [...out].sort((a, b) => {
      const va = val(a);
      const vb = val(b);
      return (va < vb ? -1 : va > vb ? 1 : 0) * sort.dir;
    });
  }, [rows, bucket, q, show, sort]);

  const symbols = useMemo(() => view.map((r) => r.symbol), [view]);
  const th = (key: SortKey, label: string, right = false, info?: GlossaryKey) => (
    <th className={cn("cursor-pointer select-none py-1.5 pr-3 font-medium hover:text-ink", right && "text-right")}
      tabIndex={0}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.currentTarget.click(); } }}
      onClick={() => setSort((s) => ({ key, dir: s.key === key ? ((-s.dir) as 1 | -1) : key === "symbol" ? 1 : -1 }))}
      aria-sort={sort.key === key ? (sort.dir === 1 ? "ascending" : "descending") : "none"}>
      <span className={cn("inline-flex items-center gap-1", right && "flex-row-reverse")}>
        <span>{label}{sort.key === key ? (sort.dir === 1 ? " ↑" : " ↓") : ""}</span>
        {info ? <InfoTip k={info} /> : null}
      </span>
    </th>
  );
  const nExcl = rows?.filter((r) => !r.valid).length ?? 0;

  return (
    <Card>
      <CardHeader
        page
        title="Stocks"
        info="stocks_table"
        subtitle={`Per-stock inputs for ${date || "–"}. Rel. volume = volume ÷ 20-session average (before today). Above/below uses split-adjusted closes.`}
        actions={
          <>
            <select aria-label="Session" value={date} onChange={(e) => setDate(e.target.value)} className="h-8 rounded-md border border-line bg-surface px-2 text-xs tabular">
              {dates.map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
            <select aria-label="Bucket" value={bucket} onChange={(e) => setBucket(e.target.value as Bucket)} className="h-8 rounded-md border border-line bg-surface px-2 text-xs">
              {ALL_BUCKETS.map((b) => <option key={b} value={b}>{b === "ALL" ? "All buckets" : BUCKET_LABEL[b]}</option>)}
            </select>
            <select aria-label="Show" value={show} onChange={(e) => setShow(e.target.value as typeof show)} className="h-8 rounded-md border border-line bg-surface px-2 text-xs">
              <option value="all">All symbols</option>
              <option value="valid">Valid only</option>
              <option value="excluded">Excluded only ({nExcl})</option>
            </select>
            <input aria-label="Search symbol" placeholder="Symbol…" value={q} onChange={(e) => setQ(e.target.value)} className="h-8 w-32 rounded-md border border-line bg-surface px-2 text-xs" />
            <Button size="sm" variant="ghost" onClick={() => downloadCsv(`stocks_${date}.csv`, view as unknown as Record<string, unknown>[])}>CSV</Button>
          </>
        }
      />
      <CardBody>
        {dayStatus && dayStatus.status !== "ok" ? (
          <p className="mb-2 rounded bg-surface-2 px-2 py-1 text-xs">Data for this day: <b>{dayStatus.status}</b> · source {dayStatus.source ?? "?"}{dayStatus.notes?.length ? ` · ${dayStatus.notes.join("; ")}` : ""}</p>
        ) : null}
        {note ? <p className="mb-2 text-xs text-muted">{note}</p> : null}
        {error ? <EmptyState title="No per-stock data for this day" reason={error} /> : !rows ? (
          <Skeleton className="h-64" label="Loading stocks" />
        ) : !rows.length ? (
          <EmptyState title="No symbols" reason={status?.latestDate ? "The archive has no rows for this date." : "No data yet."} />
        ) : (
          <div className="max-h-[70vh] overflow-auto">
            <table className="w-full text-sm tabular">
              <thead className="sticky top-0 z-10 bg-surface text-left text-xs text-muted">
                <tr className="border-b border-line">
                  {th("symbol", "Symbol")}
                  {th("bucket", "Bucket", false, "buckets")}
                  {th("close", "Close", true, "close_adj")}
                  {th("volume", "Volume", true)}
                  {th("rel_vol", "Rel. volume", true, "rel_vol")}
                  {th("above", "EMA 10 · 20 · 50", false, "ema_flags")}
                  <th className="py-1.5 pr-3 font-medium"><span className="inline-flex items-center gap-1">Status <InfoTip k="stock_status" /></span></th>
                  <th className="py-1.5 font-medium"><span className="inline-flex items-center gap-1">Archive <InfoTip k="archive" /></span></th>
                </tr>
              </thead>
              <tbody>
                {view.map((r) => (
                  <tr key={r.symbol} className={cn("border-b border-line/60 hover:bg-surface-2", !r.valid && "text-ink-2")}>
                    <td className="whitespace-nowrap py-1 pr-3 font-medium"><StarButton symbol={r.symbol} className="mr-0.5 text-sm" /><SymbolLink symbol={r.symbol} list={symbols} /></td>
                    <td className="py-1 pr-3 text-xs">{BUCKET_LABEL[r.bucket] ?? r.bucket}</td>
                    <td className="py-1 pr-3 text-right">{fmtNum(r.close)}{r.adj_factor && r.adj_factor !== 1 ? <span className="ml-1 text-[10px] text-muted" title="split-adjusted factor">÷{r.adj_factor}</span> : null}</td>
                    <td className="py-1 pr-3 text-right">{fmtInt(r.volume)}</td>
                    <td className="py-1 pr-3 text-right">
                      <span className={cn(r.rel_vol != null && r.rel_vol >= 1.5 && "font-semibold")}>{fmtNum(r.rel_vol)}</span>
                      {r.valid && r.rel_vol != null ? (r.rel_vol >= 1.5 ? <span className="ml-1 text-[10px]">▲ high</span> : r.rel_vol < 0.5 ? <span className="ml-1 text-[10px]">▼ low</span> : null) : null}
                    </td>
                    <td className="py-1 pr-3">
                      {r.valid ? (
                        <span className="inline-flex gap-1">
                          {([10, 20, 50] as const).map((e) => {
                            const up = r[`above_ema${e}`];
                            return (
                              <span key={e} title={`EMA${e}: ${fmtNum(r[`ema${e}`])}`}
                                className={cn("inline-flex w-[4.5rem] justify-center whitespace-nowrap rounded px-1 text-[11px]", e === ema ? "font-semibold" : "", up ? "bg-[color-mix(in_srgb,var(--accent)_15%,transparent)]" : "bg-[color-mix(in_srgb,var(--critical)_15%,transparent)]")}>
                                {up ? "▲ above" : "▼ below"}
                              </span>
                            );
                          })}
                        </span>
                      ) : <span className="text-xs text-muted">–</span>}
                    </td>
                    <td className="py-1 pr-3 text-xs">{r.valid ? "valid" : <span title="excluded from counts">excluded: {r.reason}</span>}</td>
                    <td className="py-1 text-xs"><a className="underline" href={`/api/download/stock/${encodeURIComponent(r.symbol)}`}>OHLCV</a></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-2 text-xs text-muted">{view.length} of {rows.length} symbols shown · {nExcl} excluded from that day&apos;s counts</p>
          </div>
        )}
      </CardBody>
    </Card>
  );
}
