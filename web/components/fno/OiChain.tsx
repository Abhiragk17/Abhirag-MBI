"use client";

import type { EChartsOption } from "echarts";
import { useMemo, useState } from "react";
import { axisStyle, baseOption, chartTokens, EChart } from "@/components/charts/EChart";
import { Segmented } from "@/components/ui/button";
import { compact, type FnoSymbol } from "@/lib/fno";

/**
 * Option chain as a butterfly: put OI to the left, call OI to the right, one row per strike. The paler overlay is
 * today's change in OI (fresh writing or unwinding). Spot and max pain are marked on the strike axis.
 */
export function OiChain({ chain, dark }: { chain: FnoSymbol["chain"]; dark: boolean }) {
  const t = chartTokens(dark);
  const [mode, setMode] = useState<"oi" | "chg">("oi");
  const option = useMemo<EChartsOption | null>(() => {
    const s = chain.strikes;
    if (!s.length) return null;
    const ax = axisStyle(t), base = baseOption(t);
    const strikes = s.map((r) => String(r.strike));
    const near = (v: number | null | undefined) => (v == null ? -1 : s.reduce((bi, r, i) => (Math.abs(r.strike - v) < Math.abs(s[bi].strike - v) ? i : bi), 0));
    const spotI = near(chain.spot), painI = near(chain.max_pain);
    const callC = "#d03b3b", putC = "#0ca30c";
    const k = mode === "oi" ? { ce: s.map((r) => r.ce_oi), pe: s.map((r) => -r.pe_oi) } : { ce: s.map((r) => r.ce_chg), pe: s.map((r) => r.pe_chg) };
    const label = (i: number, text: string, c: string) => ({ name: text, yAxis: i, lineStyle: { color: c, type: "dashed" as const, width: 1.25 }, label: { formatter: text, color: c, fontSize: 10, position: "insideEndTop" as const } });
    const marks = [spotI >= 0 ? label(spotI, `spot ${chain.spot}`, t.ink) : null, painI >= 0 && painI !== spotI ? label(painI, `max pain ${chain.max_pain}`, "#c08400") : null].filter(Boolean);
    return {
      ...base, grid: { left: 64, right: 24, top: 28, bottom: 28 },
      legend: { top: 0, left: 0, textStyle: { color: t.ink2, fontSize: 11 }, itemHeight: 8, data: ["Put OI", "Call OI"].map((x) => (mode === "oi" ? x : `${x} change`)) },
      tooltip: {
        ...(base.tooltip as object), trigger: "axis", axisPointer: { type: "shadow" },
        formatter: (p: unknown) => {
          const i = (p as { dataIndex: number }[])[0].dataIndex, r = s[i];
          const row = (a: string, b: string) => `<div style="display:flex;justify-content:space-between;gap:16px"><span>${a}</span><b>${b}</b></div>`;
          return `<div style="min-width:190px"><b>Strike ${r.strike}</b>${row("Call OI", `${compact(r.ce_oi)} (${r.ce_chg >= 0 ? "+" : ""}${compact(r.ce_chg)})`)}${row("Put OI", `${compact(r.pe_oi)} (${r.pe_chg >= 0 ? "+" : ""}${compact(r.pe_chg)})`)}${row("Call / put price", `${r.ce_px ?? "–"} / ${r.pe_px ?? "–"}`)}</div>`;
        },
      },
      xAxis: { type: "value", ...ax, axisLabel: { ...ax.axisLabel, formatter: (v: number) => compact(Math.abs(v)) } },
      yAxis: { type: "category", data: strikes, ...ax, splitLine: { show: false }, inverse: true },
      series: [
        { name: mode === "oi" ? "Put OI" : "Put OI change", type: "bar", stack: "x", data: k.pe, barWidth: "70%", itemStyle: { color: putC, opacity: 0.8 }, markLine: marks.length ? { silent: true, symbol: "none", data: marks as never } : undefined },
        { name: mode === "oi" ? "Call OI" : "Call OI change", type: "bar", stack: "x", data: k.ce, barWidth: "70%", itemStyle: { color: callC, opacity: 0.8 } },
      ],
    } as EChartsOption;
  }, [chain, mode, t]);
  if (!option) return <p className="py-10 text-center text-xs text-muted">No option contracts for this expiry.</p>;
  return (
    <div>
      <div className="mb-2 flex items-center gap-2"><Segmented label="Bars" value={mode} onChange={setMode} options={[{ value: "oi", label: "Open interest" }, { value: "chg", label: "Change today" }]} />
        <span className="text-[11px] text-muted">Left: puts · right: calls · {chain.strikes.length} strikes</span></div>
      <EChart option={option} height={Math.max(320, chain.strikes.length * 18 + 60)} replace ariaLabel="Option chain open interest by strike" />
    </div>
  );
}
