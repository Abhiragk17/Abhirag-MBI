"use client";

import type { EChartsOption } from "echarts";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useApp } from "@/components/AppShell";
import { axisStyle, baseOption, chartTokens, EChart, monthAxisLabel } from "@/components/charts/EChart";
import { OiChain } from "@/components/fno/OiChain";
import { BuildupChip, Gauge, pcrRead, Stat } from "@/components/fno/shared";
import { Card, CardBody, CardHeader, EmptyState, Skeleton } from "@/components/ui/card";
import { fmtNum } from "@/lib/format";
import { BUILDUPS, BUILDUP_HEX, compact, lakhCr, signed, type FnoSymbol } from "@/lib/fno";
import { chartHref, useLookup } from "@/lib/lookup";
import { AiInsight } from "@/components/ai/AiInsight";
import { useAiContext } from "@/components/ai/AiProvider";

const zoom = (t: ReturnType<typeof chartTokens>) => [
  { type: "inside", filterMode: "none", start: 45, end: 100 },
  { type: "slider", height: 16, bottom: 6, filterMode: "none", borderColor: t.grid, textStyle: { color: t.muted, fontSize: 10 }, start: 45, end: 100 },
];

export default function FnoSymbolPage({ params }: { params: { symbol: string } }) {
  const symbol = decodeURIComponent(params.symbol).toUpperCase();
  const { dark, dataVersion, ema } = useApp();
  const t = chartTokens(dark);
  useAiContext(`F&O page for ${symbol}: futures build-up, option chain, IV and PCR history.`);
  const l = useLookup(dataVersion);
  const [expiry, setExpiry] = useState("");
  const [d, setD] = useState<FnoSymbol | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setErr(null);
    fetch(`/api/fno/symbol/${encodeURIComponent(symbol)}${expiry ? `?expiry=${expiry}` : ""}`, { cache: "no-store" })
      .then(async (r) => { const b = await r.json(); if (!live) return; if (!r.ok) setErr(b.error ?? `HTTP ${r.status}`); else setD(b); })
      .catch((e) => live && setErr(String(e)));
    return () => { live = false; };
  }, [symbol, expiry, dataVersion]);
  useEffect(() => { setD(null); setExpiry(""); }, [symbol]);

  const h = d?.history;
  const i = (h?.dates.length ?? 1) - 1;
  const last = <K extends keyof NonNullable<typeof h>>(k: K) => { const a = h?.[k] as unknown as (number | null)[] | undefined; return a ? a[i] ?? null : null; };

  const priceOi = useMemo<EChartsOption | null>(() => {
    if (!h) return null;
    const ax = axisStyle(t), base = baseOption(t);
    return {
      ...base, grid: { left: 62, right: 56, top: 52, bottom: 52 },
      legend: { top: 0, left: 0, textStyle: { color: t.ink2, fontSize: 11 }, itemHeight: 8 },
      tooltip: { ...(base.tooltip as object), trigger: "axis", axisPointer: { type: "cross", lineStyle: { color: t.axis } } },
      xAxis: { type: "category", data: h.dates, ...ax, splitLine: { show: false }, axisLabel: monthAxisLabel(h.dates, ax.axisLabel) },
      yAxis: [
        { type: "value", name: "Futures OI (shares)", nameTextStyle: { color: t.muted, fontSize: 10, align: "left" }, ...ax, axisLabel: { ...ax.axisLabel, formatter: (v: number) => compact(v) } },
        { type: "value", name: "Spot", scale: true, nameTextStyle: { color: t.muted, fontSize: 10, align: "right" }, ...ax, splitLine: { show: false } },
      ],
      dataZoom: zoom(t),
      series: [
        { name: "Futures OI (bar colour = build-up)", type: "bar", data: h.fut_oi.map((v, k) => ({ value: v, itemStyle: { color: h.buildup[k] ? BUILDUP_HEX(h.buildup[k]!, dark) : t.muted, opacity: 0.7 } })), barMaxWidth: 8 },
        { name: "Spot", type: "line", yAxisIndex: 1, data: h.spot, showSymbol: false, lineStyle: { width: 1.75, color: t.ink }, itemStyle: { color: t.ink } },
      ],
    } as EChartsOption;
  }, [h, t, dark]);

  const volPcr = useMemo<EChartsOption | null>(() => {
    if (!h) return null;
    const ax = axisStyle(t), base = baseOption(t);
    return {
      ...base, grid: { left: 52, right: 52, top: 52, bottom: 52 },
      legend: { top: 0, left: 0, textStyle: { color: t.ink2, fontSize: 11 }, itemHeight: 8 },
      tooltip: { ...(base.tooltip as object), trigger: "axis" },
      xAxis: { type: "category", data: h.dates, ...ax, splitLine: { show: false }, axisLabel: monthAxisLabel(h.dates, ax.axisLabel) },
      yAxis: [
        { type: "value", name: "ATM IV %", scale: true, nameTextStyle: { color: t.muted, fontSize: 10, align: "left" }, ...ax },
        { type: "value", name: "PCR (OI)", scale: true, nameTextStyle: { color: t.muted, fontSize: 10, align: "right" }, ...ax, splitLine: { show: false } },
      ],
      dataZoom: zoom(t),
      series: [
        { name: "ATM IV %", type: "line", data: h.atm_iv, showSymbol: false, lineStyle: { width: 1.75, color: dark ? "#3987e5" : "#2a78d6" }, itemStyle: { color: dark ? "#3987e5" : "#2a78d6" } },
        { name: "PCR (OI)", type: "line", yAxisIndex: 1, data: h.pcr_oi, showSymbol: false, lineStyle: { width: 1.25, color: "#8f5fd0" }, itemStyle: { color: "#8f5fd0" }, markLine: { silent: true, symbol: "none", label: { show: false }, lineStyle: { color: t.axis, type: "dashed" }, data: [{ yAxis: 1 }] } },
      ],
    } as EChartsOption;
  }, [h, t, dark]);

  const carry = useMemo<EChartsOption | null>(() => {
    if (!h) return null;
    const ax = axisStyle(t), base = baseOption(t);
    return {
      ...base, grid: { left: 52, right: 52, top: 52, bottom: 52 },
      legend: { top: 0, left: 0, textStyle: { color: t.ink2, fontSize: 11 }, itemHeight: 8 },
      tooltip: { ...(base.tooltip as object), trigger: "axis" },
      xAxis: { type: "category", data: h.dates, ...ax, splitLine: { show: false }, axisLabel: monthAxisLabel(h.dates, ax.axisLabel) },
      yAxis: [
        { type: "value", name: "Carry % p.a.", nameTextStyle: { color: t.muted, fontSize: 10, align: "left" }, ...ax },
        { type: "value", name: "Rollover %", min: 0, max: 100, nameTextStyle: { color: t.muted, fontSize: 10, align: "right" }, ...ax, splitLine: { show: false } },
      ],
      dataZoom: zoom(t),
      series: [
        { name: "Rollover %", type: "bar", yAxisIndex: 1, data: h.rollover_pct, barMaxWidth: 6, itemStyle: { color: t.muted, opacity: 0.35 } },
        { name: "Carry % p.a.", type: "line", data: h.carry_ann_pct, showSymbol: false, lineStyle: { width: 1.5, color: "#e0a000" }, itemStyle: { color: "#e0a000" } },
      ],
    } as EChartsOption;
  }, [h, t]);

  if (err) return <div className="flex flex-col gap-3"><Link href={`/fno?ema=${ema}`} className="w-fit text-xs text-ink-2 underline">← F&amp;O</Link><EmptyState title={`No derivatives data for ${symbol}`} reason={err} className="mx-auto mt-6 max-w-lg" /></div>;
  if (!d || !h) return <Skeleton className="h-[520px]" label={`Loading ${symbol}`} />;

  const b = h.buildup[i];
  const pcr = pcrRead(last("pcr_oi"));
  const ivp = h.iv_pctile;
  const acc = l?.rowOf.get(symbol) != null ? { score: l.data.rows[l.rowOf.get(symbol)!][l.ix.col.accum_score] as number | null, flag: l.data.rows[l.rowOf.get(symbol)!][l.ix.col.accum_flag], silent: l.data.rows[l.rowOf.get(symbol)!][l.ix.col.silent_accum], dis: l.data.rows[l.rowOf.get(symbol)!][l.ix.col.distrib_flag] } : null;
  const mw = h.mwpl.at(-1);
  const c = d.chain;
  return (
    <div className="flex flex-col gap-4">
      <Link href={`/fno?ema=${ema}`} className="w-fit text-xs text-ink-2 underline">← F&amp;O dashboard</Link>
      <Card>
        <CardBody className="flex flex-col gap-3 pt-3">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h1 className="text-base font-semibold">{symbol}</h1>
            <span className="tabular text-lg font-semibold">{fmtNum(last("spot"), 2)}</span>
            <span className="tabular text-xs" style={{ color: (last("fut_ret_pct") ?? 0) >= 0 ? "var(--good-text)" : "var(--critical)" }}>{signed(last("fut_ret_pct"), 2, "%")} (futures)</span>
            <BuildupChip b={b} />
            {mw?.banned ? <span className="rounded px-1.5 py-0.5 text-[11px] font-semibold" style={{ color: "var(--critical)", background: "color-mix(in srgb, var(--critical) 14%, transparent)" }}>In F&amp;O ban</span> : null}
            <span className="ml-auto flex gap-3 text-xs">
              {h.kind === "stock" ? <Link className="underline" href={chartHref(symbol, ema)}>Price chart →</Link> : null}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4 lg:grid-cols-8">
            <Stat label="Lot size" info="lot_size" value={h.lot ?? "–"} />
            <Stat label="Futures OI" info="fut_oi" value={lakhCr(last("fut_oi_val_cr"))} sub={`${signed(last("fut_oi_chg_pct"), 1, "%")} today`} />
            <Stat label="PCR (OI)" info="pcr" value={<span>{fmtNum(last("pcr_oi"), 2)} <span className="text-[11px] font-normal" style={{ color: pcr.color }}>{pcr.text}</span></span>} />
            <Stat label="ATM IV" info="atm_iv" value={last("atm_iv") == null ? "–" : `${fmtNum(last("atm_iv"), 1)}%`} sub={ivp == null ? "percentile building" : `pctile ${ivp} of 100 (1Y)`} />
            <Stat label="IV skew" info="iv_skew" value={last("iv_skew") == null ? "–" : signed(last("iv_skew"), 1, " pt")} title="95% put IV minus 105% call IV" />
            <Stat label="Basis" info="basis_carry" value={signed(last("basis_pct"), 2, "%")} sub={last("carry_ann_pct") == null ? undefined : `${signed(last("carry_ann_pct"), 1, "%")} p.a.`} />
            <Stat label="Rollover" info="rollover" value={last("rollover_pct") == null ? "–" : `${fmtNum(last("rollover_pct"), 0)}%`} sub="OI beyond near month" />
            <Stat label="MWPL used" info="mwpl" value={mw?.usage_pct == null ? "–" : `${fmtNum(mw.usage_pct, 0)}%`} sub="95% = ban" />
          </div>
          {ivp != null ? <div className="max-w-md"><Gauge value={ivp} min={0} max={100} mid={50} label={`IV percentile ${ivp}`} zones={[{ from: 0, to: 20, color: "var(--accent)" }, { from: 80, to: 100, color: "var(--critical)" }]} /></div> : null}
          {acc && acc.score != null ? (
            <p className="text-xs text-ink-2">Delivery read: accumulation score <b className="text-ink">{acc.score}</b>/100{acc.flag === 1 ? " (accumulation)" : acc.silent === 1 ? " (silent accumulation)" : acc.dis === 1 ? " (distribution)" : ""}.{" "}
              {b === "LB" && acc.flag === 1 ? "Delivered volume agrees with the long build-up." : b === "SB" && acc.dis === 1 ? "Delivered volume agrees with the short build-up." : ""}</p>
          ) : null}
        </CardBody>
      </Card>

      <AiInsight title="AI derivatives read" kind="fnosym" params={{ symbol }} deps={[symbol]} cta="Generate read" />

      <Card>
        <CardHeader title="Futures open interest and price" info="fut_oi" subtitle="Bars: total futures OI across expiries, coloured by that day's build-up (green long build-up, red short build-up, blue short covering, orange long unwinding). Line: spot." />
        <CardBody>{priceOi ? <EChart option={priceOi} height={320} replace ariaLabel={`${symbol} futures open interest and spot price`} /> : null}</CardBody>
      </Card>

      <Card>
        <CardHeader title="Option chain" info="fno_chain" subtitle={c.strikes.length ? `Expiry ${c.expiry} (${c.dte} days) · PCR ${fmtNum(c.pcr_oi, 2)} · max pain ${c.max_pain} · call OI ${compact(c.call_oi)} · put OI ${compact(c.put_oi)}` : "No option contracts"}
          actions={c.expiries.length ? <select value={c.expiry ?? ""} onChange={(e) => setExpiry(e.target.value)} aria-label="Expiry" className="h-8 rounded-md border border-line bg-surface px-2 text-xs">{c.expiries.map((x) => <option key={x} value={x}>{x}</option>)}</select> : null} />
        <CardBody><OiChain chain={c} dark={dark} /></CardBody>
      </Card>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card><CardHeader title="Implied volatility and PCR" info="atm_iv" subtitle="At-the-money IV from settlement prices; PCR above 1 means more put than call open interest." />
          <CardBody>{volPcr ? <EChart option={volPcr} height={280} replace ariaLabel={`${symbol} implied volatility and put-call ratio`} /> : null}</CardBody></Card>
        <Card><CardHeader title="Cost of carry and rollover" info="basis_carry" subtitle="Futures premium over spot, annualised, and the share of OI already in later expiries (jumps in the last week before expiry)." />
          <CardBody>{carry ? <EChart option={carry} height={280} replace ariaLabel={`${symbol} cost of carry and rollover`} /> : null}</CardBody></Card>
      </div>

      {c.term?.length ? (
        <Card><CardHeader title="Futures term structure" info="term_structure" />
          <CardBody>
            <table className="w-full max-w-2xl text-xs">
              <thead className="text-left text-ink-2"><tr><th className="py-1 font-medium">Expiry</th><th className="py-1 text-right font-medium">Days</th><th className="py-1 text-right font-medium">Close</th><th className="py-1 text-right font-medium">Basis</th><th className="py-1 text-right font-medium">OI</th><th className="py-1 text-right font-medium">OI change</th><th className="py-1 text-right font-medium">Volume</th></tr></thead>
              <tbody>{c.term.map((r) => (
                <tr key={r.expiry} className="border-t border-line/60"><td className="py-1">{r.expiry}</td><td className="tabular text-right">{r.dte}</td><td className="tabular text-right">{fmtNum(r.close, 2)}</td>
                  <td className="tabular text-right">{signed(r.basis_pct, 2, "%")}</td><td className="tabular text-right">{compact(r.oi)}</td><td className="tabular text-right">{signed(r.oi_chg, 0)}</td><td className="tabular text-right">{compact(r.volume)}</td></tr>
              ))}</tbody>
            </table>
          </CardBody></Card>
      ) : null}
      <p className="text-[11px] text-muted">Descriptive end-of-day data, not a recommendation. {BUILDUPS.length ? "Build-up compares the near-month future's price change with the change in total futures OI." : ""}</p>
    </div>
  );
}
