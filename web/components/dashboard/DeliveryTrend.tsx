"use client";

import type { EChartsOption } from "echarts";
import { useEffect, useMemo, useState } from "react";
import { useApp } from "@/components/AppShell";
import { axisStyle, baseOption, chartTokens, EChart, monthAxisLabel } from "@/components/charts/EChart";
import { Card, CardBody, CardHeader, EmptyState, Skeleton } from "@/components/ui/card";
import { BUCKET_COLORS, BUCKET_LABEL } from "@/lib/states";
import type { Bucket } from "@/lib/types";

interface Summary { date: string | null; dates: string[]; series: Record<string, (number | null)[]> }
const KEYS: Bucket[] = ["ALL", "LARGECAP", "MIDCAP", "SMALLCAP", "MICROCAP", "NANOCAP"];

const avg = (v: (number | null)[]) => { const x = v.filter((n): n is number => n != null); return x.length ? x.reduce((a, b) => a + b, 0) / x.length : null; };

/** Traded-value-weighted delivery % per size bucket: a rising line with a rising market is genuine participation. */
export function DeliveryTrend() {
  const { dataVersion, dark } = useApp();
  const [data, setData] = useState<Summary | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [only, setOnly] = useState<Bucket>("ALL");

  useEffect(() => {
    let live = true;
    fetch("/api/delivery/summary", { cache: "no-store" })
      .then(async (r) => { const b = await r.json(); if (!live) return; if (!r.ok) setErr(b.error ?? `HTTP ${r.status}`); else setData(b); })
      .catch((e) => live && setErr(String(e)));
    return () => { live = false; };
  }, [dataVersion]);

  const tiles = useMemo(() => KEYS.map((k) => {
    const s = data?.series[k] ?? [];
    const li = s.length - 1 - [...s].reverse().findIndex((v) => v != null);       // index of the last non-null value
    const last = li < s.length && li >= 0 ? s[li] : null;
    const base = last == null ? null : avg(s.slice(Math.max(0, li - 50), li));
    return { k, last, d: last != null && base != null ? last - base : null };
  }), [data]);

  const option = useMemo<EChartsOption | null>(() => {
    if (!data || !data.dates.length) return null;
    const t = chartTokens(dark);
    const ax = axisStyle(t);
    const base = baseOption(t);
    const shown = only === "ALL" ? KEYS : (["ALL", only] as Bucket[]);
    return {
      ...base,
      grid: { left: 44, right: 16, top: 48, bottom: 52 },
      legend: { top: 0, left: 0, textStyle: { color: t.ink2, fontSize: 11 }, itemHeight: 8, data: shown.map((k) => BUCKET_LABEL[k]) },
      tooltip: { ...(base.tooltip as object), trigger: "axis", valueFormatter: (v: unknown) => (typeof v === "number" ? `${v.toFixed(1)}%` : "–") },
      xAxis: { type: "category", data: data.dates, ...ax, splitLine: { show: false }, axisLabel: monthAxisLabel(data.dates, ax.axisLabel) },
      yAxis: { type: "value", name: "Delivery % of traded value", nameTextStyle: { color: t.muted, fontSize: 10, align: "left" }, scale: true, ...ax, axisLabel: { ...ax.axisLabel, formatter: "{value}%" } },
      dataZoom: [{ type: "inside", filterMode: "none", start: 50, end: 100 }, { type: "slider", height: 16, bottom: 6, filterMode: "none", borderColor: t.grid, textStyle: { color: t.muted, fontSize: 10 }, start: 50, end: 100 }],
      series: shown.map((k) => ({
        name: BUCKET_LABEL[k], type: "line", data: data.series[k], showSymbol: false, sampling: "lttb",
        lineStyle: { width: k === "ALL" ? 2.5 : 1.25, color: BUCKET_COLORS[k][dark ? "dark" : "light"] }, itemStyle: { color: BUCKET_COLORS[k][dark ? "dark" : "light"] },
      })),
    } as EChartsOption;
  }, [data, dark, only]);

  return (
    <Card>
      <CardHeader title="Delivery % by market-cap bucket" info="deliv_trend_card"
        subtitle="Share of traded value taken for delivery (not squared off intraday). High and rising = holders are buying, not day-trading; spikes in the small-cap lines often mark speculative bursts."
        actions={<span className="text-xs text-ink-2 tabular">{data?.date ? `to ${data.date}` : null}</span>} />
      <CardBody>
        {err ? <EmptyState title="No delivery data yet" reason={err} />
          : !option ? <Skeleton className="h-[320px]" label="Loading delivery trend" /> : (
            <>
              <div className="mb-2 flex flex-wrap gap-2">
                {tiles.map((x) => (
                  <button key={x.k} type="button" onClick={() => setOnly(x.k)} aria-pressed={only === x.k}
                    className={`min-w-[104px] rounded-md border px-2.5 py-1.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${only === x.k ? "border-ink/40 bg-surface-2" : "border-line hover:bg-surface-2"}`}>
                    <div className="flex items-center gap-1.5 text-[11px] text-ink-2"><span aria-hidden className="inline-block h-2 w-2 rounded-full" style={{ background: BUCKET_COLORS[x.k][dark ? "dark" : "light"] }} />{BUCKET_LABEL[x.k]}</div>
                    <div className="tabular text-sm font-semibold">{x.last == null ? "–" : `${x.last.toFixed(1)}%`}</div>
                    <div className="tabular text-[11px] text-muted">{x.d == null ? "" : `${x.d > 0 ? "▲ +" : x.d < 0 ? "▼ −" : ""}${Math.abs(x.d).toFixed(1)} vs 50D`}</div>
                  </button>
                ))}
              </div>
              <EChart option={option} height={300} replace ariaLabel="Delivery percentage by market-cap bucket over time" />
            </>
          )}
      </CardBody>
    </Card>
  );
}
