"use client";

import type { EChartsOption } from "echarts";
import { useMemo, useState } from "react";
import { axisStyle, baseOption, chartTokens, EChart, monthAxisLabel } from "@/components/charts/EChart";
import { Segmented } from "@/components/ui/button";
import { Card, CardBody, CardHeader, EmptyState, Skeleton } from "@/components/ui/card";
import { BUILDUPS, BUILDUP_HEX, BUILDUP_LABEL, compact, signed, type FnoHistory, type FnoLatest, type FnoParticipants, type PartKey } from "@/lib/fno";
import type { Lookup } from "@/lib/lookup";
import { cn } from "@/lib/utils";
import { FnoLink } from "./shared";

const zoomOpts = (t: ReturnType<typeof chartTokens>, start = 55) => [
  { type: "inside", filterMode: "none", start, end: 100 },
  { type: "slider", height: 16, bottom: 6, filterMode: "none", borderColor: t.grid, textStyle: { color: t.muted, fontSize: 10 }, start, end: 100 },
];

/** Market-wide build-up breadth: how many F&O stocks are in each of the four build-up states each day. */
export function MarketPulse({ hist, dark }: { hist: FnoHistory | null; dark: boolean }) {
  const t = chartTokens(dark);
  const option = useMemo<EChartsOption | null>(() => {
    if (!hist?.market.dates.length) return null;
    const m = hist.market, ax = axisStyle(t), base = baseOption(t);
    return {
      ...base, grid: { left: 44, right: 52, top: 52, bottom: 52 },
      legend: { top: 0, left: 0, textStyle: { color: t.ink2, fontSize: 11 }, itemHeight: 8 },
      tooltip: { ...(base.tooltip as object), trigger: "axis", axisPointer: { type: "shadow" } },
      xAxis: { type: "category", data: m.dates, ...ax, splitLine: { show: false }, axisLabel: monthAxisLabel(m.dates, ax.axisLabel) },
      yAxis: [
        { type: "value", name: "Stocks", nameTextStyle: { color: t.muted, fontSize: 10, align: "left" }, ...ax },
        { type: "value", name: "Median ATM IV %", nameTextStyle: { color: t.muted, fontSize: 10, align: "right" }, scale: true, ...ax, splitLine: { show: false } },
      ],
      dataZoom: zoomOpts(t),
      series: [
        ...BUILDUPS.map((b) => ({ name: BUILDUP_LABEL[b], type: "bar" as const, stack: "n", data: m.buildup[b], barMaxWidth: 10, itemStyle: { color: BUILDUP_HEX(b, dark), opacity: 0.85 } })),
        { name: "Median ATM IV", type: "line" as const, yAxisIndex: 1, data: m.median_atm_iv, showSymbol: false, lineStyle: { width: 1.5, color: t.ink }, itemStyle: { color: t.ink } },
      ],
    } as EChartsOption;
  }, [hist, t, dark]);
  return (
    <Card>
      <CardHeader title="Market pulse: build-up breadth" info="market_pulse" subtitle="Count of F&O stocks in each build-up state per day. A run of long build-ups and short covering is broad risk-on positioning; short build-ups and long unwinding the opposite. Line: median at-the-money implied volatility." />
      <CardBody>{!option ? <Skeleton className="h-[300px]" label="Loading market pulse" /> : <EChart option={option} height={300} replace ariaLabel="Daily count of F&O stocks by build-up state with median implied volatility" />}</CardBody>
    </Card>
  );
}

/** Net directional futures flow by NSE sector: new longs and short covering count up, new shorts and long unwinding count down. */
export function SectorFlow({ data, l, dark }: { data: FnoLatest; l: Lookup | null; dark: boolean }) {
  const t = chartTokens(dark);
  const rows = useMemo(() => {
    if (!l || !("sector" in l.ix.col)) return null;
    const si = l.ix.col.sector;
    const by = new Map<string, { flow: number; n: number }>();
    for (const r of data.stocks) {
      if (!r.buildup || r.fut_oi_val_cr == null || r.fut_oi_chg_pct == null) continue;
      const ri = l.rowOf.get(r.symbol);
      const sec = (ri != null ? (l.data.rows[ri][si] as string | null) : null) || "Other";
      const g = r.fut_oi_chg_pct / 100;
      const delta = Math.abs(r.fut_oi_val_cr * g / (1 + g));          // value of the OI that was added or removed
      const sign = r.buildup === "LB" || r.buildup === "SC" ? 1 : -1;
      const cur = by.get(sec) ?? { flow: 0, n: 0 };
      by.set(sec, { flow: cur.flow + sign * delta, n: cur.n + 1 });
    }
    return Array.from(by.entries()).map(([sector, v]) => ({ sector, ...v })).sort((a, b) => a.flow - b.flow);
  }, [data, l]);
  const option = useMemo<EChartsOption | null>(() => {
    if (!rows?.length) return null;
    const ax = axisStyle(t), base = baseOption(t);
    return {
      ...base, grid: { left: 150, right: 56, top: 8, bottom: 28 },
      tooltip: { ...(base.tooltip as object), trigger: "item", formatter: (p: unknown) => { const d = p as { name: string; value: number; data: { n: number } }; return `<b>${d.name}</b><br/>Net directional OI flow ${signed(d.value, 0, " cr")}<br/>${d.data.n} stocks with a build-up`; } },
      xAxis: { type: "value", name: "Net directional OI flow (₹ cr)", nameLocation: "middle", nameGap: 22, nameTextStyle: { color: t.muted, fontSize: 10 }, ...ax },
      yAxis: { type: "category", data: rows.map((r) => r.sector), ...ax, splitLine: { show: false }, axisLabel: { ...ax.axisLabel, width: 140, overflow: "truncate" } },
      series: [{ type: "bar", data: rows.map((r) => ({ value: Math.round(r.flow), n: r.n, itemStyle: { color: r.flow >= 0 ? "#0ca30c" : "#d03b3b", opacity: 0.85 } })), barMaxWidth: 14, label: { show: true, color: t.ink2, fontSize: 10, position: "right", formatter: (p: { value: number }) => signed(p.value, 0) } }],
    } as EChartsOption;
  }, [rows, t]);
  return (
    <Card>
      <CardHeader title="Sector flow" info="sector_flow" subtitle="Value of futures OI added or removed today, signed by intent: long build-up and short covering are positive, short build-up and long unwinding negative. Sectors are NSE's own classification." />
      <CardBody>
        {!l ? <Skeleton className="h-[320px]" label="Loading sectors" />
          : !option ? <EmptyState title="Sector data not built yet" reason="Run `python -m mbi securities --all` so NSE sectors are available." />
          : <EChart option={option} height={Math.max(260, (rows?.length ?? 0) * 24 + 40)} replace ariaLabel="Net directional futures OI flow by NSE sector" />}
      </CardBody>
    </Card>
  );
}

const PART_METRICS: { key: PartKey; label: string; pct?: boolean; hint: string }[] = [
  { key: "idx_fut_net", label: "Index futures net", hint: "Long minus short index futures contracts." },
  { key: "idx_fut_long_pct", label: "Index futures % long", pct: true, hint: "Long contracts as a share of long + short index futures." },
  { key: "stk_fut_net", label: "Stock futures net", hint: "Long minus short stock futures contracts." },
  { key: "idx_call_net", label: "Index calls net", hint: "Long minus short index call contracts." },
  { key: "idx_put_net", label: "Index puts net", hint: "Long minus short index put contracts." },
];
const PART_COLOR: Record<string, string> = { FII: "#2a78d6", DII: "#e0a000", Pro: "#8f5fd0", Client: "#1baf7a" };

/** Who holds what: FII / DII / Pro / Client open positions, as a history and as today's long-short split. */
export function Participants({ data, dark }: { data: FnoParticipants | null; dark: boolean }) {
  const t = chartTokens(dark);
  const [metric, setMetric] = useState<PartKey>("idx_fut_net");
  const [who, setWho] = useState<string[]>(["FII", "DII", "Pro", "Client"]);
  const m = PART_METRICS.find((x) => x.key === metric)!;
  const option = useMemo<EChartsOption | null>(() => {
    if (!data?.dates.length) return null;
    const ax = axisStyle(t), base = baseOption(t);
    return {
      ...base, grid: { left: 62, right: 16, top: 36, bottom: 52 },
      legend: { top: 0, left: 0, textStyle: { color: t.ink2, fontSize: 11 }, itemHeight: 8 },
      tooltip: { ...(base.tooltip as object), trigger: "axis", valueFormatter: (v: unknown) => (typeof v === "number" ? (m.pct ? `${v.toFixed(1)}%` : compact(v)) : "–") },
      xAxis: { type: "category", data: data.dates, ...ax, splitLine: { show: false }, axisLabel: monthAxisLabel(data.dates, ax.axisLabel) },
      yAxis: { type: "value", scale: m.pct, ...ax, axisLabel: { ...ax.axisLabel, formatter: (v: number) => (m.pct ? `${v}%` : compact(v)) } },
      dataZoom: zoomOpts(t),
      series: who.filter((w) => data.series[w]).map((w) => ({ name: w, type: "line" as const, data: data.series[w][metric], showSymbol: false, connectNulls: false, lineStyle: { width: w === "FII" ? 2.25 : 1.25, color: PART_COLOR[w] }, itemStyle: { color: PART_COLOR[w] } })),
    } as EChartsOption;
  }, [data, metric, who, t, m]);

  const seg = [
    { label: "Index futures", l: "oi_fi_long", s: "oi_fi_short" }, { label: "Stock futures", l: "oi_fs_long", s: "oi_fs_short" },
    { label: "Index calls", l: "oi_oic_long", s: "oi_oic_short" }, { label: "Index puts", l: "oi_oip_long", s: "oi_oip_short" },
  ];
  return (
    <Card>
      <CardHeader title="Participant positioning" info="participants" subtitle={`NSE's participant-wise open interest${data?.dates.length ? ` to ${data.dates.at(-1)}` : ""}. FII index futures long/short is the most-watched gauge of foreign positioning; Client is mostly retail.`}
        actions={<Segmented<PartKey> label="Metric" value={metric} onChange={setMetric} options={PART_METRICS.map((x) => ({ value: x.key, label: x.label }))} />} />
      <CardBody>
        {!data ? <Skeleton className="h-[300px]" label="Loading participants" /> : !option ? <EmptyState title="No participant data yet" reason="Run `python -m mbi fno --from 2025-01-01`." /> : (
          <>
            <div className="mb-2 flex flex-wrap items-center gap-1.5">
              {Object.keys(PART_COLOR).map((w) => {
                const on = who.includes(w);
                return (
                  <button key={w} type="button" aria-pressed={on} onClick={() => setWho(on ? who.filter((x) => x !== w) : [...who, w])}
                    className={cn("inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent", on ? "border-ink/40 bg-surface-2" : "border-line text-muted")}>
                    <span aria-hidden className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: PART_COLOR[w], opacity: on ? 1 : 0.35 }} />{w}
                  </button>
                );
              })}
              <span className="ml-auto text-[11px] text-muted">{m.hint}</span>
            </div>
            <EChart option={option} height={300} replace ariaLabel={`${m.label} by participant over time`} />
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[640px] text-xs">
                <thead className="text-left text-ink-2"><tr><th className="py-1 font-medium">Today</th>{seg.map((s) => <th key={s.label} className="py-1 pr-4 font-medium">{s.label} <span className="font-normal text-muted">long vs short</span></th>)}</tr></thead>
                <tbody>
                  {["FII", "DII", "Pro", "Client"].map((w) => (
                    <tr key={w} className="border-t border-line/60">
                      <td className="py-1.5 font-medium"><span aria-hidden className="mr-1.5 inline-block h-2 w-2 rounded-full" style={{ background: PART_COLOR[w] }} />{w}</td>
                      {seg.map((s) => {
                        const L = data.latest[w]?.[s.l] ?? null, S = data.latest[w]?.[s.s] ?? null;
                        const tot = (L ?? 0) + (S ?? 0);
                        return (
                          <td key={s.label} className="py-1.5 pr-4">
                            {L == null || S == null || tot <= 0 ? "–" : (
                              <div title={`Long ${L.toLocaleString("en-IN")} · short ${S.toLocaleString("en-IN")}`}>
                                <div className="flex h-2 overflow-hidden rounded-full bg-surface-2" aria-hidden><span style={{ width: `${(L / tot) * 100}%`, background: "var(--good)" }} /><span style={{ width: `${(S / tot) * 100}%`, background: "var(--critical)" }} /></div>
                                <div className="tabular mt-0.5 text-[11px] text-ink-2">{((L / tot) * 100).toFixed(0)}% long · net {compact(L - S)}</div>
                              </div>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </CardBody>
    </Card>
  );
}

/** Market-wide position limit (MWPL) usage: stocks at or near the ban, where fresh positions are blocked. */
export function BanWatch({ data }: { data: FnoLatest }) {
  const top = data.mwpl.filter((r) => (r.usage_pct ?? 0) >= 40).slice(0, 16);
  const banned = data.mwpl.filter((r) => r.banned);
  const hist = data.ban_history.filter((h) => h.banned.length).slice(-8).reverse();
  const color = (v: number) => (v >= 95 ? "var(--critical)" : v >= data.near_ban_pct ? "var(--serious)" : "var(--accent)");
  return (
    <Card>
      <CardHeader title="Ban watch (MWPL)" info="mwpl" subtitle={`Share of each stock's market-wide position limit in use${data.mwpl_date ? ` on ${data.mwpl_date}` : ""}. At 95% a stock enters the ban: no fresh positions, only reductions, until usage falls under 80%.`} />
      <CardBody className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="text-ink-2">In ban today:</span>
          {banned.length ? banned.map((r) => <span key={r.symbol} className="rounded px-1.5 py-0.5 font-medium" style={{ color: "var(--critical)", background: "color-mix(in srgb, var(--critical) 14%, transparent)" }}><FnoLink symbol={r.symbol} className="!font-medium" /></span>) : <span className="text-muted">none</span>}
        </div>
        {top.length === 0 ? <EmptyState title="Nothing near the limit" reason="No stock is above 40% of its MWPL." /> : (
          <ul className="grid gap-x-6 gap-y-1.5 md:grid-cols-2">
            {top.map((r) => (
              <li key={r.symbol} className="flex items-center gap-2 text-xs">
                <FnoLink symbol={r.symbol} className="w-24 shrink-0 truncate" />
                <div className="relative h-2 flex-1 rounded-full bg-surface-2" role="img" aria-label={`${r.symbol} MWPL usage ${r.usage_pct}%`}>
                  <span className="absolute left-0 top-0 h-full rounded-full" style={{ width: `${Math.min(100, r.usage_pct ?? 0)}%`, background: color(r.usage_pct ?? 0) }} />
                  <span aria-hidden className="absolute top-[-2px] h-3 w-px bg-muted" style={{ left: `${data.near_ban_pct}%` }} />
                  <span aria-hidden className="absolute top-[-2px] h-3 w-px bg-muted" style={{ left: "95%" }} />
                </div>
                <span className="tabular w-12 text-right">{(r.usage_pct ?? 0).toFixed(0)}%</span>
              </li>
            ))}
          </ul>
        )}
        {hist.length ? (
          <details className="text-xs">
            <summary className="cursor-pointer text-ink-2">Recent ban lists</summary>
            <ul className="mt-1 space-y-0.5">{hist.map((h) => <li key={h.date}><span className="tabular mr-2 text-muted">{h.date}</span>{h.banned.join(", ")}</li>)}</ul>
          </details>
        ) : null}
        <p className="text-[11px] text-muted">A stock stays in the ban until its OI drops below 80% of MWPL.Open interest near the limit often unwinds quickly, which can move the price.</p>
      </CardBody>
    </Card>
  );
}
