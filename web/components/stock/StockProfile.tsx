"use client";

import type { EChartsOption } from "echarts";
import { useEffect, useMemo, useState } from "react";
import { useApp } from "@/components/AppShell";
import { axisStyle, baseOption, chartTokens, EChart, monthAxisLabel } from "@/components/charts/EChart";
import { Card, CardBody, CardHeader, Skeleton } from "@/components/ui/card";
import { InfoTip } from "@/components/ui/info";
import type { GlossaryKey } from "@/lib/glossary";
import { fmtInt, fmtNum } from "@/lib/format";
import { useLookup } from "@/lib/lookup";
import { cn } from "@/lib/utils";

interface DeliveryHistory {
  symbol: string; dates: string[]; close: (number | null)[]; up: (boolean | null)[]; volume: (number | null)[];
  deliv_qty: (number | null)[]; deliv_per: (number | null)[]; deliv_per_avg20: (number | null)[]; vwap: (number | null)[];
}

type Verdict = { label: string; tone: "good" | "critical" | "warning" | "neutral"; why: string };

/** Crore -> "₹ 1,23,456 cr" below 1 lakh cr, "₹ 12.3 lakh cr" above. */
const fmtCr = (v: number | null) => (v == null ? "–" : v >= 1e5 ? `₹ ${(v / 1e5).toFixed(2)} lakh cr` : `₹ ${Math.round(v).toLocaleString("en-IN")} cr`);

const TONE: Record<Verdict["tone"], string> = {
  good: "var(--good-text)", critical: "var(--critical)", warning: "var(--warning)", neutral: "var(--ink-2)",
};

function Chip({ children, tone = "neutral", title, info }: { children: React.ReactNode; tone?: Verdict["tone"]; title?: string; info?: GlossaryKey }) {
  return (
    <span title={title} className="tabular inline-flex items-center gap-1 rounded-md border border-line px-2 py-0.5 text-xs"
      style={tone === "neutral" ? undefined : { color: TONE[tone], background: `color-mix(in srgb, ${TONE[tone]} 12%, transparent)` }}>
      {children}{info ? <InfoTip k={info} /> : null}
    </span>
  );
}

function Kpi({ label, value, sub, title, info }: { label: string; value: string; sub?: string; title?: string; info?: GlossaryKey }) {
  return (
    <div className="min-w-[96px] rounded-md bg-surface-2 px-2.5 py-1.5" title={title}>
      <div className="flex items-center gap-1 text-[11px] text-ink-2">{label}{info ? <InfoTip k={info} /> : null}</div>
      <div className="tabular text-sm font-semibold text-ink">{value}</div>
      {sub ? <div className="tabular text-[11px] text-muted">{sub}</div> : null}
    </div>
  );
}

/** NSE size, band and surveillance chips + the delivery / accumulation read for one stock. */
export function StockProfile({ symbol }: { symbol: string }) {
  const { dataVersion, dark } = useApp();
  const l = useLookup(dataVersion);
  const [hist, setHist] = useState<DeliveryHistory | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setHist(null); setErr(null);
    fetch(`/api/delivery/${encodeURIComponent(symbol)}`, { cache: "no-store" })
      .then(async (r) => { const b = await r.json(); if (!live) return; if (!r.ok) setErr(b.error ?? `HTTP ${r.status}`); else setHist(b); })
      .catch((e) => live && setErr(String(e)));
    return () => { live = false; };
  }, [symbol, dataVersion]);

  const f = useMemo(() => {
    const i = l?.rowOf.get(symbol);
    if (!l || i == null) return null;
    const row = l.data.rows[i];
    const n = (k: string) => { const v = k in l.ix.col ? row[l.ix.col[k]] : null; return typeof v === "number" ? v : null; };
    const s = (k: string) => { const v = k in l.ix.col ? row[l.ix.col[k]] : null; return typeof v === "string" ? v : null; };
    return { n, s };
  }, [l, symbol]);

  const verdict = useMemo<Verdict | null>(() => {
    if (!f || f.n("accum_score") == null) return null;
    const sc = f.n("accum_score")!;
    if (f.n("distrib_flag") === 1) return { label: "Distribution", tone: "critical", why: "Holders are selling into strength: heavy delivered volume on down days." };
    if (f.n("silent_accum") === 1) return { label: "Silent accumulation", tone: "good", why: "Delivery is rising while price has gone nowhere: absorption before a move." };
    if (f.n("accum_flag") === 1) return { label: "Accumulation", tone: "good", why: "Delivered volume is concentrated on up days that close near the high." };
    return { label: sc >= 45 ? "Leaning positive" : sc >= 30 ? "Neutral" : "Leaning negative", tone: sc >= 45 ? "warning" : "neutral", why: "No clear accumulation or distribution pattern in the last 20 sessions." };
  }, [f]);

  const option = useMemo<EChartsOption | null>(() => {
    if (!hist || !hist.dates.length) return null;
    const t = chartTokens(dark);
    const base = baseOption(t);
    const good = dark ? "#0ca30c" : "#0ca30c", bad = "#d03b3b";
    const bars = hist.deliv_qty.map((v, i) => ({ value: v, itemStyle: { color: hist.up[i] ? good : hist.up[i] === false ? bad : t.muted, opacity: 0.75 } }));
    const ax = axisStyle(t);
    return {
      ...base,
      grid: { left: 56, right: 48, top: 48, bottom: 52 },
      legend: { top: 0, left: 0, textStyle: { color: t.ink2, fontSize: 11 }, itemHeight: 8, data: ["Delivered qty (up day)", "Delivered qty (down day)", "Delivery %", "20D avg"] },
      tooltip: {
        ...(base.tooltip as object), trigger: "axis", axisPointer: { type: "cross", lineStyle: { color: t.axis } },
        formatter: (p: unknown) => {
          const items = p as { dataIndex: number }[];
          const i = items[0].dataIndex;
          const row = (k: string, v: string) => `<div style="display:flex;justify-content:space-between;gap:16px"><span>${k}</span><b>${v}</b></div>`;
          return `<div style="min-width:170px"><div style="margin-bottom:4px">${hist.dates[i]}</div>`
            + row("Close", fmtNum(hist.close[i]))
            + row("Delivery %", hist.deliv_per[i] == null ? "–" : `${hist.deliv_per[i]!.toFixed(1)}%`)
            + row("20D avg", hist.deliv_per_avg20[i] == null ? "–" : `${hist.deliv_per_avg20[i]!.toFixed(1)}%`)
            + row("Delivered", fmtInt(hist.deliv_qty[i])) + row("Traded", fmtInt(hist.volume[i]))
            + row("VWAP", fmtNum(hist.vwap[i])) + "</div>";
        },
      },
      xAxis: { type: "category", data: hist.dates, ...ax, splitLine: { show: false }, axisLabel: monthAxisLabel(hist.dates, ax.axisLabel) },
      yAxis: [
        { type: "value", name: "Delivered shares", nameTextStyle: { color: t.muted, fontSize: 10, align: "left" }, ...ax, axisLabel: { ...ax.axisLabel, formatter: (v: number) => (v >= 1e7 ? `${(v / 1e7).toFixed(1)}cr` : v >= 1e5 ? `${(v / 1e5).toFixed(0)}L` : v >= 1e3 ? `${(v / 1e3).toFixed(0)}k` : String(v)) } },
        { type: "value", name: "Delivery %", min: 0, max: 100, nameTextStyle: { color: t.muted, fontSize: 10, align: "right" }, ...ax, splitLine: { show: false }, axisLabel: { ...ax.axisLabel, formatter: "{value}%" } },
      ],
      dataZoom: [{ type: "inside", filterMode: "none", start: 60, end: 100 }, { type: "slider", height: 16, bottom: 6, filterMode: "none", borderColor: t.grid, textStyle: { color: t.muted, fontSize: 10 }, start: 60, end: 100 }],
      series: [
        { name: "Delivered qty (up day)", type: "bar", data: bars, barMaxWidth: 8, itemStyle: { color: good, opacity: 0.75 } },
        { name: "Delivered qty (down day)", type: "bar", data: [], itemStyle: { color: bad, opacity: 0.75 } },
        { name: "Delivery %", type: "line", yAxisIndex: 1, data: hist.deliv_per, showSymbol: false, lineStyle: { width: 1.5, color: t.dark ? "#3987e5" : "#2a78d6" }, itemStyle: { color: t.dark ? "#3987e5" : "#2a78d6" } },
        { name: "20D avg", type: "line", yAxisIndex: 1, data: hist.deliv_per_avg20, showSymbol: false, lineStyle: { width: 1, type: "dashed", color: t.muted }, itemStyle: { color: t.muted } },
      ],
    } as EChartsOption;
  }, [hist, dark]);

  if (!l) return null;
  if (!f) return null;
  const n = f.n;
  const sector = [f.s("sector"), f.s("industry")].filter(Boolean).join(" › ");
  const asm = [n("asm_lt_stage") ? `ASM long-term stage ${n("asm_lt_stage")}` : "", n("asm_st_stage") ? `ASM short-term stage ${n("asm_st_stage")}` : ""].filter(Boolean);
  const flags: { text: string; tone: Verdict["tone"]; title: string }[] = [
    ...asm.map((t) => ({ text: t, tone: "critical" as const, title: "Additional Surveillance Measure: tighter margins and restrictions." })),
    ...(n("gsm_flag") === 1 ? [{ text: "GSM list", tone: "critical" as const, title: "Graded Surveillance Measure." }] : []),
    ...(n("t2t") === 1 ? [{ text: "Trade-for-trade", tone: "warning" as const, title: "BE / BZ series: delivery only, no intraday." }] : []),
    ...(n("upper_circuit") === 1 ? [{ text: "Upper circuit", tone: "good" as const, title: "Closed at the upper price band today." }] : []),
    ...(n("lower_circuit") === 1 ? [{ text: "Lower circuit", tone: "critical" as const, title: "Closed at the lower price band today." }] : []),
    ...(n("band_changed") === 1 ? [{ text: "Band changed", tone: "warning" as const, title: "The circuit band moved in the last 20 sessions." }] : []),
  ];
  const hasSize = n("mcap_cr") != null || sector;
  const hasDeliv = n("deliv_pct") != null;
  if (!hasSize && !hasDeliv) return null;

  return (
    <Card>
      <CardHeader title="Size, surveillance and delivery" info="stock_profile"
        subtitle={`NSE security data and delivery-based accumulation read as of ${l.data.date}. Descriptive, not a recommendation.`} />
      <CardBody className="flex flex-col gap-3">
        {hasSize ? (
          <div className="flex flex-wrap items-center gap-1.5">
            {n("mcap_cr") != null ? <Chip info="mcap" title="Issued shares × latest close">Mcap {fmtCr(n("mcap_cr"))}</Chip> : null}
            {n("ffmc_cr") != null ? <Chip info="free_float" title="Market cap of shares available to trade">Free-float {fmtCr(n("ffmc_cr"))} ({fmtNum(n("ff_pct"), 0)}%)</Chip> : null}
            {sector ? <Chip info="nse_sector" title="NSE sector › industry">{sector}</Chip> : null}
            {n("band_pct") != null ? <Chip info="price_band" title="Daily price band">{n("band_pct") ? `Band ±${n("band_pct")}%` : "No price band"}</Chip> : null}
            {n("impact_cost") != null ? <Chip info="impact_cost" title="NSE impact cost: lower is more liquid">Impact cost {fmtNum(n("impact_cost"), 2)}%</Chip> : null}
            {n("margin_pct") != null ? <Chip info="margin_pct" title="Applicable margin">Margin {fmtNum(n("margin_pct"), 1)}%</Chip> : null}
            {flags.map((x) => <Chip key={x.text} tone={x.tone} title={x.title} info="surveillance">{x.text}</Chip>)}
            {n("asm_lt_stage") == null && n("band_pct") != null ? <span className="text-[11px] text-muted" title="ASM lists are archived from the day this feature went live">ASM status builds up daily</span> : null}
          </div>
        ) : null}
        {hasDeliv ? (
          <>
            <div className="flex flex-wrap items-stretch gap-2">
              {verdict ? (
                <div className="flex min-w-[220px] max-w-md flex-1 flex-col justify-center rounded-md border border-line px-3 py-1.5">
                  <div className="flex items-baseline gap-2">
                    <span className="text-sm font-semibold" style={{ color: TONE[verdict.tone] }}>{verdict.label}</span>
                    <span className="tabular text-xs text-ink-2">score {fmtNum(n("accum_score"), 0)} / 100</span><InfoTip k="accum_score" />
                  </div>
                  <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-surface-2" aria-hidden>
                    <div className="h-full rounded-full" style={{ width: `${Math.min(100, n("accum_score") ?? 0)}%`, background: TONE[verdict.tone] === TONE.neutral ? "var(--muted)" : TONE[verdict.tone] }} />
                  </div>
                  <p className="mt-1 text-[11px] text-ink-2">{verdict.why}</p>
                </div>
              ) : null}
              <Kpi info="deliv_pct" label="Delivery %" value={`${fmtNum(n("deliv_pct"), 1)}%`} sub={`50D avg ${fmtNum(n("deliv_pct_avg50"), 1)}%`} title="Share of today's traded quantity taken for delivery." />
              <Kpi info="deliv_qty_rel" label="Delivered vs 20D" value={`${fmtNum(n("deliv_qty_rel"), 2)}×`} sub={n("deliv_spike_up") === 1 ? "spike on an up day" : n("deliv_spike_down") === 1 ? "spike on a down day" : undefined} title="Today's delivered quantity over its 20-day average." />
              <Kpi info="deliv_updown" label="Up / down delivery" value={`${fmtNum(n("deliv_updown_20d"), 2)}×`} sub="20 sessions" title="Delivered quantity on up days over down days. 1.5+ is accumulation." />
              <Kpi info="deliv_flow" label="Delivery money flow" value={`${(n("deliv_flow_20d") ?? 0) > 0 ? "+" : ""}${fmtNum(n("deliv_flow_20d"), 0)}`} sub="−100 to +100" title="Close-in-range position weighted by delivered quantity." />
              <Kpi info="accum_days" label="Acc / dist days" value={`${fmtNum(n("accum_days_20d"), 0)} / ${fmtNum(n("dist_days_20d"), 0)}`} sub="last 20" title="Up (down) closes on delivered quantity ≥ 1.25× the 20-day average." />
              <Kpi info="deliv_trend" label="Delivery trend" value={`${(n("deliv_trend") ?? 0) > 0 ? "+" : ""}${fmtNum(n("deliv_trend"), 1)} pp`} sub="10D vs prior 50D" title="Average delivery % of the last 10 sessions minus the 50 before." />
            </div>
            {err ? <p className="text-xs text-muted">Delivery chart unavailable: {err}</p>
              : !option ? <Skeleton className="h-[300px]" label="Loading delivery history" />
              : <EChart option={option} height={300} replace ariaLabel={`${symbol} delivered quantity and delivery percentage by session`} />}
          </>
        ) : <p className={cn("text-xs text-muted")}>No delivery data for {symbol} yet. Run <code>python -m mbi delivery --from 2025-01-01</code>.</p>}
      </CardBody>
    </Card>
  );
}
