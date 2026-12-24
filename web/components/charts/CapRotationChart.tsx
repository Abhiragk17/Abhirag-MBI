"use client";

import type { EChartsOption } from "echarts";
import { useMemo } from "react";
import { fmtNum } from "@/lib/format";
import { BUCKET_COLORS } from "@/lib/states";
import type { Bucket } from "@/lib/types";
import { axisStyle, baseOption, ChartTokens, EChart } from "./EChart";

export interface IndexHistory { dates: string[]; series: Record<string, { close: (number | null)[]; volume: (number | null)[] }> }

/** Each cap tier's index divided by the large-cap index, rebased to 100 at the first plotted session. */
export const RATIOS: { key: string; label: string; bucket: Bucket }[] = [
  { key: "IDX_NIFTYMID150", label: "Midcap 150 ÷ Nifty 100", bucket: "MIDCAP" },
  { key: "IDX_NIFTYSML250", label: "Smallcap 250 ÷ Nifty 100", bucket: "SMALLCAP" },
  { key: "IDX_NIFTYMICRO250", label: "Microcap 250 ÷ Nifty 100", bucket: "MICROCAP" },
];
const BASE = "IDX_NIFTY100";
const AVG = 50;

export interface RatioRow { key: string; label: string; bucket: Bucket; values: (number | null)[]; last: number | null; avg: number | null }

/** Ratio lines for the last `n` sessions (0 = all); `last`/`avg` compare today's ratio with its own 50-session mean. */
export function buildRatios(h: IndexHistory, n: number): { dates: string[]; rows: RatioRow[] } {
  const base = h.series[BASE]?.close;
  if (!base) return { dates: [], rows: [] };
  const from = n > 0 ? Math.max(0, h.dates.length - n) : 0;
  const rows = RATIOS.flatMap((r) => {
    const num = h.series[r.key]?.close;
    if (!num) return [];
    const ratio = h.dates.map((_, i) => (num[i] != null && base[i] ? num[i]! / base[i]! : null));
    const first = ratio.slice(from).find((v) => v != null) ?? null;
    const values = ratio.slice(from).map((v) => (v != null && first ? (v / first) * 100 : null));
    const tail = ratio.slice(-AVG).filter((v): v is number => v != null);
    const last = ratio.at(-1) ?? null;
    return [{ ...r, values, last, avg: tail.length ? tail.reduce((a, b) => a + b, 0) / tail.length : null }];
  });
  return { dates: h.dates.slice(from), rows };
}

export function CapRotationChart({ history, n, t, height = 300 }: { history: IndexHistory; n: number; t: ChartTokens; height?: number }) {
  const { dates, rows } = useMemo(() => buildRatios(history, n), [history, n]);
  const option = useMemo<EChartsOption>(() => ({
    ...baseOption(t),
    grid: { left: 44, right: 16, top: 28, bottom: 28 },
    legend: { top: 0, left: 0, textStyle: { color: t.ink2, fontSize: 11 }, icon: "roundRect", itemWidth: 12, itemHeight: 3 },
    tooltip: { ...baseOption(t).tooltip, trigger: "axis" },
    xAxis: { type: "category", data: dates, boundaryGap: false, ...axisStyle(t), splitLine: { show: false } },
    yAxis: { type: "value", scale: true, ...axisStyle(t), axisLabel: { color: t.muted, fontSize: 11, formatter: (v: number) => fmtNum(v, 0) } },
    series: rows.map((r) => ({
      name: r.label, type: "line", data: r.values, showSymbol: false, connectNulls: true, lineStyle: { width: 2 },
      color: BUCKET_COLORS[r.bucket][t.dark ? "dark" : "light"],
      ...(r === rows[0] ? { markLine: { silent: true, symbol: "none", label: { show: false }, lineStyle: { color: t.axis, type: "dashed" }, data: [{ yAxis: 100 }] } } : {}),
    })),
  }), [dates, rows, t]);
  if (!rows.length) return null;
  return <EChart option={option} height={height} replace ariaLabel="Cap-tier rotation: each cap index divided by Nifty 100, rebased to 100" />;
}
