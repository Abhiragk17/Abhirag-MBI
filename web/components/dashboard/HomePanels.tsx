"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { useApp } from "@/components/AppShell";
import { Card, CardBody, CardHeader, Skeleton } from "@/components/ui/card";
import { Segmented } from "@/components/ui/button";
import { SymbolLink } from "@/components/stock/StockPreview";
import { useLookup, type Lookup } from "@/lib/lookup";
import { emptyScan, fmtCell, runScan, scanCatalog, signColor, stageScan } from "@/lib/screener";
import { useMostViewed } from "@/lib/views";
import { flagColor, useWatchlists } from "@/lib/watchlist";
import { cn } from "@/lib/utils";

const cellOf = (l: Lookup, sym: string, key: string) => {
  const r = l.rowOf.get(sym);
  return r == null ? null : l.data.rows[r][l.ix.col[key]];
};

function Chg({ l, sym, k = "ret_1d" }: { l: Lookup | null; sym: string; k?: string }) {
  const v = l ? cellOf(l, sym, k) : null;
  if (typeof v !== "number") return <span className="text-muted">–</span>;
  return <span className="tabular" style={{ color: signColor(l!.ix.field[k], v) }}>{v > 0 ? "▲" : v < 0 ? "▼" : ""} {Math.abs(v).toFixed(2)}%</span>;
}

const Empty = ({ children }: { children: React.ReactNode }) => <p className="py-6 text-center text-xs text-muted">{children}</p>;

export function MostViewed({ l }: { l: Lookup | null }) {
  const [days, setDays] = useState(1);
  const rows = useMostViewed(days);
  return (
    <Card>
      <CardHeader title="Most viewed" info="home_viewed" subtitle="Stocks you previewed or opened most, kept in this browser."
        actions={<Segmented<number> label="Window" value={days} onChange={setDays} options={[{ value: 1, label: "Daily" }, { value: 7, label: "Weekly" }]} />} />
      <CardBody>
        {rows.length === 0 ? <Empty>Nothing yet. Click a stock anywhere to preview it and it will show up here.</Empty> : (
          <ol className="divide-y divide-line/60">
            {rows.map((r, i) => (
              <li key={r.symbol} className="flex items-center gap-3 py-1.5 text-sm">
                <span className="tabular w-4 text-center text-base font-semibold text-muted">{i + 1}</span>
                <SymbolLink symbol={r.symbol} list={rows.map((x) => x.symbol)} className="font-medium" />
                <span className="text-xs text-muted">{r.n}×</span>
                <span className="tabular ml-auto text-right"><Chg l={l} sym={r.symbol} /></span>
              </li>
            ))}
          </ol>
        )}
      </CardBody>
    </Card>
  );
}

export function ScansMostMatched({ l }: { l: Lookup | null }) {
  const router = useRouter();
  const { ema } = useApp();
  const top = useMemo(() => (l ? scanCatalog(l.data, l.ix).filter((s) => s.hits.length).sort((a, b) => b.hits.length - a.hits.length).slice(0, 6) : null), [l]);
  return (
    <Card>
      <CardHeader title="Scans with most matches" info="home_scans" subtitle={l ? `Among ${l.data.n_stocks} stocks as of ${l.data.date}. Click to run it.` : "Ready-made and saved scans"} />
      <CardBody>
        {!top ? <Skeleton className="h-40" label="Loading scans" /> : top.length === 0 ? <Empty>No scan has matches right now.</Empty> : (
          <ul className="flex flex-col gap-1">
            {top.map((s) => (
              <li key={s.id}>
                <button type="button" title={s.desc} onClick={() => { stageScan(s.scan); router.push(`/scanner?ema=${ema}`); }}
                  className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
                  <span className="truncate">{s.label}</span>
                  <span className="tabular ml-auto rounded-full bg-surface-2 px-2 py-0.5 text-xs">{s.hits.length}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </CardBody>
    </Card>
  );
}

export function PinnedWatchlist({ l }: { l: Lookup | null }) {
  const wl = useWatchlists();
  const { ema } = useApp();
  const names = Object.keys(wl.lists);
  return (
    <Card>
      <CardHeader title="Watchlist" info="home_watchlist" subtitle="Last close and 1-day change."
        actions={
          <select aria-label="Watchlist" value={wl.active} onChange={(e) => wl.setActive(e.target.value)} className="h-8 max-w-[10rem] rounded-md border border-line bg-surface px-2 text-xs">
            {names.map((n) => <option key={n} value={n}>{n} ({wl.lists[n].length})</option>)}
          </select>
        } />
      <CardBody>
        {wl.list.length === 0 ? <Empty>This list is empty. Star a stock to add it.</Empty> : (
          <>
            <ul className="max-h-60 divide-y divide-line/60 overflow-y-auto">
              {wl.list.map((s) => (
                <li key={s} className="flex items-center gap-2 py-1.5 text-sm">
                  <span aria-hidden className={cn("h-2 w-2 shrink-0 rounded-full", !wl.flags[s] && "bg-transparent")} style={{ background: flagColor(wl.flags[s]) }} title={wl.flags[s] ? `${wl.flags[s]} flag` : undefined} />
                  <SymbolLink symbol={s} list={wl.list} className="font-medium" />
                  <span className="tabular ml-auto text-xs text-ink-2">{l ? fmtCell(l.ix.field.close, cellOf(l, s, "close") as number | null) : "–"}</span>
                  <span className="tabular w-20 text-right text-xs"><Chg l={l} sym={s} /></span>
                </li>
              ))}
            </ul>
            <Link href={`/watchlist?ema=${ema}`} className="mt-2 inline-block text-xs underline">Open watchlist →</Link>
          </>
        )}
      </CardBody>
    </Card>
  );
}

type MoverTab = "gainers" | "losers" | "high" | "low";
const PERIODS = [{ value: "ret_1d", label: "1D" }, { value: "ret_1w", label: "1W" }, { value: "ret_1m", label: "1M" }];

export function MarketMovers({ l }: { l: Lookup | null }) {
  const [tab, setTab] = useState<MoverTab>("gainers");
  const [period, setPeriod] = useState("ret_1d");
  const rows = useMemo(() => {
    if (!l) return null;
    const { data, ix } = l;
    const base = runScan(data, ix, emptyScan());            // liquid, traded today, no unadjusted jumps
    const val = (i: number, k: string) => data.rows[i][ix.col[k]] as number | null;
    const pool = tab === "high" ? base.filter((i) => val(i, "high_52w_days") === 0) : tab === "low" ? base.filter((i) => val(i, "low_52w_days") === 0) : base;
    const dir = tab === "losers" || tab === "low" ? 1 : -1;
    return pool.filter((i) => val(i, period) != null).sort((a, b) => dir * ((val(a, period) as number) - (val(b, period) as number))).slice(0, 10)
      .map((i) => data.rows[i][ix.col.symbol] as string);
  }, [l, tab, period]);
  const tabs: [MoverTab, string][] = [["gainers", "Gainers"], ["losers", "Losers"], ["high", "52W high"], ["low", "52W low"]];
  return (
    <Card>
      <CardHeader title="Market movers" info="home_movers" subtitle="Liquid stocks only (traded ≥ ₹1 Cr/day). 52W tabs list stocks at a new 52-week extreme today."
        actions={<>
          <Segmented<MoverTab> label="Movers" value={tab} onChange={setTab} options={tabs.map(([value, label]) => ({ value, label }))} />
          <Segmented<string> label="Period" value={period} onChange={setPeriod} options={PERIODS} />
        </>} />
      <CardBody>
        {!rows || !l ? <Skeleton className="h-48" label="Loading movers" /> : rows.length === 0 ? <Empty>No stocks to show.</Empty> : (
          <div className="overflow-x-auto"><table className="w-full text-sm tabular">
            <thead className="text-left text-xs text-muted"><tr className="border-b border-line">
              <th className="py-1.5 pr-3 font-medium">Symbol</th><th className="py-1.5 pr-3 font-medium">Group</th>
              <th className="py-1.5 pr-3 text-right font-medium">Close</th><th className="py-1.5 text-right font-medium">{PERIODS.find((p) => p.value === period)?.label} return</th>
            </tr></thead>
            <tbody>
              {rows.map((s) => (
                <tr key={s} className="border-b border-line/60 hover:bg-surface-2">
                  <td className="py-1 pr-3 font-medium"><SymbolLink symbol={s} list={rows} /></td>
                  <td className="max-w-[16rem] truncate py-1 pr-3 text-xs text-ink-2">{String(cellOf(l, s, "group") ?? "–")}</td>
                  <td className="py-1 pr-3 text-right">{fmtCell(l.ix.field.close, cellOf(l, s, "close") as number | null)}</td>
                  <td className="py-1 text-right"><Chg l={l} sym={s} k={period} /></td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </CardBody>
    </Card>
  );
}

/** Row of home panels shown at the top of the dashboard. */
export function HomePanels() {
  const { dataVersion } = useApp();
  const l = useLookup(dataVersion);
  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-4 lg:grid-cols-3">
        <PinnedWatchlist l={l} />
        <MostViewed l={l} />
        <ScansMostMatched l={l} />
      </div>
      <MarketMovers l={l} />
    </div>
  );
}
