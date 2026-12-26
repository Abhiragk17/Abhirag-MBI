"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useApp } from "@/components/AppShell";
import { Card, CardBody, CardHeader, EmptyState, Skeleton } from "@/components/ui/card";
import { MiniChart } from "@/components/stock/MiniChart";
import { ExtensionControl } from "@/components/stock/ExtensionControl";
import { Ret, Th } from "@/components/themes/shared";
import { useBars } from "@/lib/bars";
import { atrOfMini, fmtAtr } from "@/lib/atr";
import { fmtInt, fmtNum, fmtPct } from "@/lib/format";
import { chartHref } from "@/lib/lookup";
import { useIndices, type IndexRow } from "@/lib/indices";
import { BUCKET_LABEL } from "@/lib/states";
import { CapRotationChart, buildRatios, type IndexHistory } from "@/components/charts/CapRotationChart";
import { chartTokens } from "@/components/charts/EChart";

const RANGES = [{ n: 60, label: "3M" }, { n: 120, label: "6M" }, { n: 250, label: "1Y" }];
const inp = "h-8 rounded-md border border-line bg-surface px-2 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent";
const cr = (v: number | null) => (v == null ? "–" : fmtInt(v / 1e7));  // shares -> crore shares

export default function IndicesPage() {
  const { ema, dataVersion, dark } = useApp();
  const rows = useIndices(dataVersion);
  const [q, setQ] = useState("");
  const [n, setN] = useState(120);
  const shown = useMemo<IndexRow[]>(() => (rows ?? []).filter((r) => !q.trim() || r.label.toLowerCase().includes(q.trim().toLowerCase())), [rows, q]);
  const bars = useBars(shown.map((r) => r.key), dataVersion);
  const [hist, setHist] = useState<IndexHistory | null>(null);
  const [rot, setRot] = useState(250);
  useEffect(() => {
    let live = true;
    fetch("/api/indices/history", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).then((h) => live && setHist(h?.dates?.length ? h : null)).catch(() => {});
    return () => { live = false; };
  }, [dataVersion]);
  const ratios = useMemo(() => (hist ? buildRatios(hist, rot).rows : []), [hist, rot]);

  return (
    <div className="flex flex-col gap-3">
      <Card>
        <CardHeader
          page
          title="NSE indices"
          info="idx_page"
          subtitle={rows?.[0] ? `Daily close, volume and valuation as of ${rows[0].date}. Volume is the sum of constituent traded quantity (crore shares).` : "Index price, volume and valuation from NSE's end-of-day index file."}
          actions={
            <>
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search indices…" aria-label="Search indices" className={inp} />
              <select value={n} onChange={(e) => setN(Number(e.target.value))} aria-label="Chart range" className={inp}>
                {RANGES.map((r) => <option key={r.n} value={r.n}>{r.label}</option>)}
              </select>
            </>
          }
        />
        <CardBody>
          {rows == null ? <Skeleton className="h-40" label="Loading indices" /> : !rows.length ? (
            <EmptyState title="No index data yet" reason="Run `python -m mbi indices --from 2025-01-01` to download NSE's index files." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[980px] text-sm">
                <thead className="text-left text-xs text-muted">
                  <tr>
                    <Th>Index</Th><Th>Bucket</Th><Th right>Close</Th><Th right>1D</Th>
                    <Th right info="idx_from_high">From high</Th><Th right info="idx_breadth">% above MA</Th><Th info="idx_signal">Signal</Th>
                    <Th right info="idx_volume">Volume (Cr sh)</Th><Th right>Turnover (₹ Cr)</Th>
                    <Th right info="idx_pe">P/E</Th><Th right info="idx_pb">P/B</Th><Th right info="idx_yield">Div. yield</Th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((r) => (
                    <tr key={r.key} className="border-t border-line/60 hover:bg-surface-2 [&>td]:pr-3">
                      <td className="py-1.5"><Link className="font-medium hover:underline" href={chartHref(r.key, ema)}>{r.label}</Link></td>
                      <td className="text-ink-2">{r.bucket ? BUCKET_LABEL[r.bucket as keyof typeof BUCKET_LABEL] ?? r.bucket : "Reference"}</td>
                      <td className="tabular text-right">{fmtNum(r.close, 2)}</td>
                      <td className="text-right"><Ret v={r.change_pct} digits={2} /></td>
                      <td className="tabular text-right">{r.dist_high == null ? "–" : `${r.dist_high < 0 ? "−" : ""}${Math.abs(r.dist_high).toFixed(1)}%`}</td>
                      <td className="tabular text-right" title={r.pct_above_chg == null ? undefined : `${r.pct_above_chg >= 0 ? "+" : ""}${r.pct_above_chg.toFixed(1)} pts over the divergence window`}>{r.pct_above == null ? "–" : `${r.pct_above.toFixed(0)}%`}</td>
                      <td>{r.divergence ? <span className="rounded px-1.5 py-0.5 font-medium" style={{ background: `color-mix(in srgb, ${r.divergence === "bearish" ? "var(--critical)" : "var(--good)"} 18%, transparent)` }} title={r.divergence === "bearish" ? "Price near its high while breadth is falling" : "Price near its low while breadth is recovering"}>{r.divergence === "bearish" ? "▼ Bearish divergence" : "▲ Bullish divergence"}</span> : <span className="text-muted">–</span>}</td>
                      <td className="tabular text-right">{cr(r.volume)}</td>
                      <td className="tabular text-right">{fmtInt(r.turnover_cr)}</td>
                      <td className="tabular text-right">{fmtNum(r.pe, 1)}</td>
                      <td className="tabular text-right">{fmtNum(r.pb, 2)}</td>
                      <td className="tabular text-right">{fmtPct(r.div_yield, 2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardBody>
      </Card>

      {hist && ratios.length ? (
        <Card>
          <CardHeader
            title="Cap rotation"
            info="cap_rotation"
            subtitle={<>Each cap index ÷ Nifty 100, rebased to 100. Rising = that tier is outperforming large caps.{" "}
              {ratios.map((r) => r.last != null && r.avg != null ? <span key={r.key} className="mr-3 whitespace-nowrap">{r.label.split(" ÷")[0]} {r.last >= r.avg ? "▲ above" : "▼ below"} its 50-session avg</span> : null)}</>}
            actions={
              <select value={rot} onChange={(e) => setRot(Number(e.target.value))} aria-label="Cap rotation range" className={inp}>
                <option value={60}>3M</option><option value={120}>6M</option><option value={250}>1Y</option><option value={0}>All</option>
              </select>
            }
          />
          <CardBody><CapRotationChart history={hist} n={rot} t={chartTokens(dark)} /></CardBody>
        </Card>
      ) : null}

      <ExtensionControl />

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {shown.map((r) => {
          const b = bars[r.key];
          return (
            <Card key={r.key}>
              <CardHeader title={<Link className="hover:underline" href={chartHref(r.key, ema)}>{r.label}</Link>} subtitle={<span className="tabular">{fmtNum(r.close, 2)} · <Ret v={r.change_pct} digits={2} />{b ? <> · ATR {fmtAtr(atrOfMini(b).at(-1), b.c.at(-1)) ?? "–"}</> : null}</span>} />
              <CardBody>{b === undefined ? <Skeleton className="h-[150px]" label={`Loading ${r.label}`} /> : b ? <MiniChart bars={b} n={n} /> : <EmptyState title="No bars" />}</CardBody>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
