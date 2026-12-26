"use client";

import type { EChartsOption } from "echarts";
import { useEffect, useMemo, useState } from "react";
import { useApp } from "@/components/AppShell";
import { axisStyle, baseOption, chartTokens, EChart, monthAxisLabel } from "@/components/charts/EChart";
import { Card, CardBody, CardHeader, Skeleton } from "@/components/ui/card";
import { InfoTip } from "@/components/ui/info";
import { fmtNum } from "@/lib/format";
import type { GlossaryKey } from "@/lib/glossary";
import { useLookup } from "@/lib/lookup";

interface History { symbol: string; dates: string[]; close?: (number | null)[]; amt_cr?: (number | null)[] }

/** Margin trading book of one stock: the latest figures from the screener table and its history against price. */
export function StockMtf({ symbol }: { symbol: string }) {
  const { dataVersion, dark } = useApp();
  const l = useLookup(dataVersion);
  const [hist, setHist] = useState<History | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setHist(null); setErr(null);
    fetch(`/api/mtf/${encodeURIComponent(symbol)}`, { cache: "no-store" })
      .then(async (r) => { const b = await r.json(); if (!live) return; if (!r.ok) setErr(b.error ?? `HTTP ${r.status}`); else setHist(b); })
      .catch((e) => live && setErr(String(e)));
    return () => { live = false; };
  }, [symbol, dataVersion]);

  const n = (k: string) => {
    const i = l?.rowOf.get(symbol);
    const v = l && i != null && k in l.ix.col ? l.data.rows[i][l.ix.col[k]] : null;
    return typeof v === "number" ? v : null;
  };
  const kpis: { label: string; info: GlossaryKey; value: string }[] = [
    { label: "MTF book", info: "mtf_book", value: n("mtf_amt_cr") == null ? "–" : `₹ ${fmtNum(n("mtf_amt_cr"), 1)} cr` },
    ...([1, 5, 20] as const).map((d) => {
      const v = n(`mtf_chg_${d}d_pct`);
      return { label: `Change ${d}D`, info: "mtf_chg" as GlossaryKey, value: v == null ? "–" : `${v > 0 ? "+" : ""}${fmtNum(v, 1)}%` };
    }),
    { label: "Days of traded value", info: "mtf_days", value: n("mtf_days") == null ? "–" : fmtNum(n("mtf_days"), 2) },
    { label: "% of market cap", info: "mtf_mcap", value: n("mtf_pct_mcap") == null ? "–" : `${fmtNum(n("mtf_pct_mcap"), 2)}%` },
  ];

  const option = useMemo<EChartsOption | null>(() => {
    if (!hist?.dates.length) return null;
    const t = chartTokens(dark);
    const ax = axisStyle(t);
    const base = baseOption(t);
    const blue = dark ? "#3987e5" : "#2a78d6";
    return {
      ...base,
      grid: { left: 56, right: 56, top: 40, bottom: 52 },
      legend: { top: 0, left: 0, textStyle: { color: t.ink2, fontSize: 11 }, itemHeight: 8, data: ["MTF book (₹ cr)", "Close"] },
      tooltip: { ...(base.tooltip as object), trigger: "axis", valueFormatter: (v: unknown) => (typeof v === "number" ? fmtNum(v, 2) : "–") },
      xAxis: { type: "category", data: hist.dates, ...ax, splitLine: { show: false }, axisLabel: monthAxisLabel(hist.dates, ax.axisLabel) },
      yAxis: [
        { type: "value", scale: true, ...ax },
        { type: "value", scale: true, ...ax, splitLine: { show: false } },
      ],
      dataZoom: [{ type: "inside", filterMode: "none" }, { type: "slider", height: 16, bottom: 6, filterMode: "none", borderColor: t.grid, textStyle: { color: t.muted, fontSize: 10 } }],
      series: [
        { name: "MTF book (₹ cr)", type: "line", data: hist.amt_cr, showSymbol: false, areaStyle: { opacity: 0.12 }, lineStyle: { width: 1.5, color: blue }, itemStyle: { color: blue } },
        { name: "Close", type: "line", yAxisIndex: 1, data: hist.close, showSymbol: false, lineStyle: { width: 1.5, color: t.muted }, itemStyle: { color: t.muted } },
      ],
    } as EChartsOption;
  }, [hist, dark]);

  return (
    <Card>
      <CardHeader title="Margin trading (MTF)" info="mtf_book"
        subtitle={`NSE only, published a session late${hist?.dates.length ? `; chart to ${hist.dates[hist.dates.length - 1]}` : ""}. Descriptive, not a recommendation.`} />
      <CardBody className="flex flex-col gap-3">
        <div className="flex flex-wrap gap-2">
          {kpis.map((k) => (
            <div key={k.label} className="min-w-[96px] rounded-md bg-surface-2 px-2.5 py-1.5">
              <div className="flex items-center gap-1 text-[11px] text-ink-2">{k.label}<InfoTip k={k.info} /></div>
              <div className="tabular text-sm font-semibold text-ink">{k.value}</div>
            </div>
          ))}
        </div>
        {err ? <p className="text-xs text-muted">MTF history unavailable: {err}</p>
          : !hist ? <Skeleton className="h-[260px]" label="Loading MTF history" />
          : option ? <EChart option={option} height={260} replace ariaLabel={`${symbol} margin trading book and close by session`} />
          : <p className="text-xs text-muted">No margin trading book for {symbol} in the archived files.</p>}
      </CardBody>
    </Card>
  );
}
