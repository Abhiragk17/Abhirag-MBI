"use client";

import type { EChartsOption } from "echarts";
import { useEffect, useMemo, useState } from "react";
import { useApp } from "@/components/AppShell";
import { axisStyle, baseOption, chartTokens, EChart, monthAxisLabel } from "@/components/charts/EChart";
import { Card, CardBody, CardHeader, EmptyState, Skeleton } from "@/components/ui/card";
import { fmtInt } from "@/lib/format";

interface Summary { date: string | null; dates: string[]; book_cr: (number | null)[]; new_cr: (number | null)[]; closed_cr: (number | null)[] }

const pct = (s: (number | null)[], n: number) => {
  const a = s[s.length - 1], b = s[s.length - 1 - n];
  return a != null && b ? (a / b - 1) * 100 : null;
};
const signed = (v: number | null) => (v == null ? "–" : `${v > 0 ? "▲ +" : v < 0 ? "▼ −" : ""}${Math.abs(v).toFixed(1)}%`);

/** NSE margin trading book: how much leverage is in the market, and whether it is being added or unwound. */
export function MtfTrend() {
  const { dataVersion, dark } = useApp();
  const [data, setData] = useState<Summary | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    fetch("/api/mtf/summary", { cache: "no-store" })
      .then(async (r) => { const b = await r.json(); if (!live) return; if (!r.ok) setErr(b.error ?? `HTTP ${r.status}`); else { setErr(null); setData(b); } })
      .catch((e) => live && setErr(String(e)));
    return () => { live = false; };
  }, [dataVersion]);

  const option = useMemo<EChartsOption | null>(() => {
    if (!data || !data.dates.length) return null;
    const t = chartTokens(dark);
    const ax = axisStyle(t);
    const base = baseOption(t);
    const blue = dark ? "#3987e5" : "#2a78d6";
    const net = data.new_cr.map((v, i) => {
      const x = v != null && data.closed_cr[i] != null ? Math.round((v - data.closed_cr[i]!) * 100) / 100 : null;
      return { value: x, itemStyle: { color: (x ?? 0) >= 0 ? "#0ca30c" : "#d03b3b", opacity: 0.75 } };
    });
    const zoom = { filterMode: "none", start: 50, end: 100 } as const;
    return {
      ...base,
      grid: { left: 64, right: 56, top: 48, bottom: 52 },
      legend: { top: 0, left: 0, textStyle: { color: t.ink2, fontSize: 11 }, itemHeight: 8, data: ["MTF book (₹ cr)", "Net added (₹ cr)"] },
      tooltip: { ...(base.tooltip as object), trigger: "axis", valueFormatter: (v: unknown) => (typeof v === "number" ? `₹ ${fmtInt(Math.round(v))} cr` : "–") },
      xAxis: { type: "category", data: data.dates, ...ax, splitLine: { show: false }, axisLabel: monthAxisLabel(data.dates, ax.axisLabel) },
      yAxis: [
        { type: "value", scale: true, ...ax, axisLabel: { ...ax.axisLabel, formatter: (v: number) => fmtInt(v) } },
        { type: "value", ...ax, splitLine: { show: false }, axisLabel: { ...ax.axisLabel, formatter: (v: number) => fmtInt(v) } },
      ],
      dataZoom: [{ type: "inside", ...zoom }, { type: "slider", height: 16, bottom: 6, borderColor: t.grid, textStyle: { color: t.muted, fontSize: 10 }, ...zoom }],
      series: [
        { name: "MTF book (₹ cr)", type: "line", data: data.book_cr, showSymbol: false, lineStyle: { width: 2, color: blue }, itemStyle: { color: blue } },
        { name: "Net added (₹ cr)", type: "bar", yAxisIndex: 1, data: net, barMaxWidth: 6, itemStyle: { color: t.muted } },
      ],
    } as EChartsOption;
  }, [data, dark]);

  const last = data?.book_cr[data.book_cr.length - 1];

  return (
    <Card>
      <CardHeader title="Margin trading (MTF) book, NSE" info="mtf_book"
        subtitle="Money brokers have lent to buy shares. A rising book is added leverage; a fast fall usually means forced or nervous selling."
        actions={<span className="text-xs text-ink-2 tabular">{data?.date ? `to ${data.date}` : null}</span>} />
      <CardBody>
        {err ? <EmptyState title="No MTF data yet" reason={err} />
          : !option || !data ? <Skeleton className="h-[320px]" label="Loading MTF book" /> : (
            <>
              <p className="tabular mb-2 flex flex-wrap gap-x-5 gap-y-1 text-xs text-ink-2">
                <span>Book <b className="text-sm font-semibold text-ink">{last == null ? "–" : `₹ ${fmtInt(Math.round(last))} cr`}</b></span>
                <span>1D <b className="text-ink">{signed(pct(data.book_cr, 1))}</b></span>
                <span>5D <b className="text-ink">{signed(pct(data.book_cr, 5))}</b></span>
                <span>20D <b className="text-ink">{signed(pct(data.book_cr, 20))}</b></span>
              </p>
              <EChart option={option} height={300} replace ariaLabel="NSE margin trading book and net funding added by session" />
            </>
          )}
      </CardBody>
    </Card>
  );
}
