"use client";

import type { EChartsOption } from "echarts";
import { useEffect, useMemo, useState } from "react";
import { AiInsight } from "@/components/ai/AiInsight";
import { Button, Segmented } from "@/components/ui/button";
import { BUCKET_COLORS, BUCKET_LABEL, STATE_META, explain } from "@/lib/states";
import { bucketSeries } from "@/lib/series";
import { ALL_BUCKETS, EMAS, type Bucket, type Ema, type HistoryRow, type RegimeConfig, type StateCode } from "@/lib/types";
import { downloadCsv, fmtNum, fmtPct } from "@/lib/format";
import { cn } from "@/lib/utils";
import { BucketToggles } from "./VolumeRatioChart";
import { axisStyle, baseOption, ChartTokens, EChart } from "./EChart";

const VR_MIN = 0.05;
const VR_MAX = 8;
const KEY = "mbi.map.buckets";
// Colour = market-cap bucket, marker shape = EMA, so several of each can share one chart.
const SHAPE: Record<Ema, string> = { 10: "circle", 20: "diamond", 50: "rect" };
const GLYPH: Record<Ema, string> = { 10: "●", 20: "◆", 50: "■" };

function cellState(cell: unknown): { base: StateCode; alt?: StateCode } {
  if (typeof cell === "string") return { base: cell as StateCode };
  const c = cell as { state: StateCode; alt_state: StateCode };
  return { base: c.state, alt: c.alt_state };
}

interface Combo { key: string; bucket: Bucket; ema: Ema; color: string; pts: HistoryRow[] }

/** Volume ratio against % of stocks above an EMA, with the six market states shaded as zones. Pick any caps and EMAs;
 * each pair draws its own history, trail and latest marker. */
export function StateMap({
  rows, ema, t, cfg, csvName,
}: { rows: HistoryRow[]; ema: Ema; t: ChartTokens; cfg: RegimeConfig | null; csvName: string }) {
  const [buckets, setBucketsState] = useState<Bucket[]>(["ALL"]);
  const [emas, setEmas] = useState<Ema[]>([ema]);
  const [trail, setTrail] = useState(10);
  useEffect(() => {
    try {
      const v = JSON.parse(localStorage.getItem(KEY) ?? "null");
      if (Array.isArray(v) && v.length && v.every((b) => (ALL_BUCKETS as readonly string[]).includes(b))) setBucketsState(v);
    } catch { /* storage unavailable */ }
  }, []);
  useEffect(() => setEmas([ema]), [ema]);                 // follows the header EMA; add others with the chips
  const setBuckets = (v: Bucket[]) => {
    const next = v.length ? v : ["ALL" as Bucket];        // never an empty chart
    setBucketsState(next);
    try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* storage unavailable */ }
  };
  const toggleEma = (e: Ema) => setEmas((cur) => (cur.includes(e) ? (cur.length > 1 ? cur.filter((x) => x !== e) : cur) : EMAS.filter((x) => x === e || cur.includes(x))));

  const dates = useMemo(() => Array.from(new Set(rows.map((r) => r.date))).sort(), [rows]);
  const [idx, setIdx] = useState(dates.length - 1);
  useEffect(() => setIdx(dates.length - 1), [dates.length]);
  const endDate = dates[Math.min(idx, dates.length - 1)] ?? "";
  const [aiEnd, setAiEnd] = useState(endDate);                 // settles 400 ms after the replay slider stops
  useEffect(() => { const h = setTimeout(() => setAiEnd(endDate), 400); return () => clearTimeout(h); }, [endDate]);

  const combos = useMemo<Combo[]>(() => {
    const out: Combo[] = [];
    for (const b of ALL_BUCKETS) {
      if (!buckets.includes(b)) continue;
      const series = bucketSeries(rows, b);
      for (const e of EMAS) {
        if (!emas.includes(e)) continue;
        out.push({ key: `${b}:${e}`, bucket: b, ema: e, color: b === "ALL" ? t.ink : BUCKET_COLORS[b][t.dark ? "dark" : "light"], pts: series.filter((r) => r[`pct_ema${e}`] != null) });
      }
    }
    return out;
  }, [rows, buckets, emas, t]);

  const upTo = (c: Combo) => c.pts.filter((r) => r.date <= endDate);
  const latestOf = (c: Combo) => upTo(c).at(-1);
  const label = (c: Combo) => `${BUCKET_LABEL[c.bucket].replace(" (1000)", "")}${emas.length > 1 ? ` ${GLYPH[c.ema]}${c.ema}` : ""}`;

  const option = useMemo<EChartsOption>(() => {
    const ax = axisStyle(t);
    const pz = cfg?.p_zones ?? { L: 20, M: 40, H: 60, VH: 80 };
    const vz = cfg?.vr_zones ?? { mid: 0.5, high: 1, extreme: 2 };
    const pEdges: [string, number, number][] = [["VL", 0, pz.L], ["L", pz.L, pz.M], ["M", pz.M, pz.H], ["H", pz.H, pz.VH], ["VH", pz.VH, 100]];
    const vEdges: [string, number, number][] = [["low", VR_MIN, vz.mid], ["mid", vz.mid, vz.high], ["high", vz.high, VR_MAX]];
    const areas: unknown[] = [];
    const labels: unknown[] = [];
    for (const [pzName, p0, p1] of pEdges) {
      for (const [vzName, v0, v1] of vEdges) {
        const cell = cfg?.table?.[pzName]?.[vzName];
        if (!cell) continue;
        const { base, alt } = cellState(cell);
        areas.push([{ xAxis: p0, yAxis: v0, itemStyle: { color: STATE_META[base].color, opacity: t.dark ? 0.26 : 0.2 } }, { xAxis: p1, yAxis: v1 }]);
        labels.push({ value: [(p0 + p1) / 2, Math.sqrt(v0 * v1)], label: `${STATE_META[base].short}${alt ? "*" : ""}` });
      }
    }
    const pan = cfg?.overrides?.panic;
    if (pan?.enabled) areas.push([{ xAxis: 0, yAxis: pan.vr_min, itemStyle: { color: STATE_META.PA.color, opacity: t.dark ? 0.34 : 0.24 } }, { xAxis: pan.p_max, yAxis: VR_MAX }]);

    const pt = (r: HistoryRow, e: Ema) => [r[`pct_ema${e}`], r.vol_ratio == null ? VR_MAX * 0.9 : Math.min(VR_MAX, Math.max(VR_MIN, r.vol_ratio))];
    const showNames = combos.length <= 6;
    const series: unknown[] = [
      {
        type: "scatter", name: "zones", silent: true, symbolSize: 0, data: labels,
        label: { show: true, formatter: (p: unknown) => (p as { data: { label: string } }).data.label, fontSize: 12, fontWeight: 600, color: t.ink2 },
        markArea: { silent: true, data: areas as never },
        markLine: {
          silent: true, symbol: "none", label: { show: false }, lineStyle: { color: t.axis, type: "solid" as const, width: 1 },
          data: [...[pz.L, pz.M, pz.H, pz.VH].map((x) => ({ xAxis: x })), ...[vz.mid, vz.high, vz.extreme].map((y) => ({ yAxis: y }))] as never,
        },
      },
    ];
    for (const c of combos) {
      const hist = upTo(c);
      const tail = trail ? hist.slice(-trail) : [];
      const last = hist.at(-1);
      const dot = (r: HistoryRow) => ({ value: pt(r, c.ema), date: r.date, key: c.key });
      series.push({ type: "scatter", name: `${c.key} history`, data: hist.map(dot), symbol: SHAPE[c.ema], symbolSize: 5, itemStyle: { color: c.color, opacity: 0.2 } });
      if (tail.length > 1) {
        series.push({
          type: "line", name: `${c.key} trail`, showSymbol: true, symbol: SHAPE[c.ema], z: 4,
          lineStyle: { color: c.color, width: 1.6, opacity: 0.65 }, itemStyle: { color: c.color },
          data: tail.map((r, i) => ({ ...dot(r), symbolSize: 5 + (5 * (i + 1)) / tail.length, itemStyle: { color: c.color, opacity: 0.35 + (0.65 * (i + 1)) / tail.length } })),
        });
      }
      if (last) {
        series.push({
          type: "scatter", name: `${c.key} latest`, z: 6, symbol: SHAPE[c.ema], symbolSize: 17,
          data: [dot(last)], itemStyle: { color: c.color, borderColor: t.surface, borderWidth: 2 },
          label: showNames ? { show: true, position: "right", formatter: label(c), color: t.ink, fontSize: 11, fontWeight: 600 } : { show: false },
        });
      }
    }
    const byKey = new Map(combos.map((c) => [c.key, new Map(c.pts.map((r) => [r.date, r]))]));
    const cmap = new Map(combos.map((c) => [c.key, c]));
    return {
      ...baseOption(t),
      grid: { left: 56, right: 24, top: 16, bottom: 48 },
      xAxis: { type: "value", min: 0, max: 100, name: "% of stocks above the EMA", nameLocation: "middle", nameGap: 28, nameTextStyle: { color: t.muted, fontSize: 11 }, ...ax,
        splitLine: { show: false }, axisLabel: { ...ax.axisLabel, formatter: "{value}%" } },
      yAxis: { type: "log", min: VR_MIN, max: VR_MAX, name: "Volume ratio (log scale)", nameTextStyle: { color: t.muted, fontSize: 11 }, ...ax, splitLine: { show: false } },
      tooltip: {
        ...baseOption(t).tooltip,
        trigger: "item",
        formatter: (p: unknown) => {
          const d = (p as { data?: { date?: string; key?: string } }).data;
          const c = d?.key ? cmap.get(d.key) : undefined;
          const r = c && d?.date ? byKey.get(c.key)?.get(d.date) : undefined;
          if (!c || !r) return "";
          const s = r[`state_ema${c.ema}`] as StateCode | null;
          return `<b>${d!.date}</b> · ${BUCKET_LABEL[c.bucket]} · EMA${c.ema}<br/>% above EMA = <b>${fmtPct(r[`pct_ema${c.ema}`])}</b>, VR = <b>${r.vol_ratio == null ? "n/a" : fmtNum(r.vol_ratio)}</b><br/>${s ? `${STATE_META[s].icon} ${STATE_META[s].name}` : ""}<br/><span style="color:${t.ink2}">${explain(r, c.ema)}</span>`;
        },
      },
      series: series as never,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [combos, endDate, trail, t, cfg, emas.length]);

  if (!dates.length) return null;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-ink-2">Caps</span>
          <BucketToggles value={buckets} onChange={setBuckets} dark={t.dark} />
        </div>
        <div role="group" aria-label="EMAs" className="flex items-center gap-1.5">
          <span className="text-xs font-medium text-ink-2">EMA</span>
          {EMAS.map((e) => (
            <button key={e} type="button" aria-pressed={emas.includes(e)} onClick={() => toggleEma(e)}
              className={cn("inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs", emas.includes(e) ? "border-ink/40 bg-surface-2 text-ink" : "border-line text-muted hover:text-ink-2")}>
              <span aria-hidden>{GLYPH[e]}</span>{e}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1.5">
          <span className="text-xs font-medium text-ink-2">Trail</span>
          <Segmented<number> label="Trail length in sessions" value={trail} onChange={setTrail}
            options={[{ value: 0, label: "Off" }, { value: 5, label: "5" }, { value: 10, label: "10" }, { value: 20, label: "20" }]} />
        </div>
        <Button size="sm" variant="ghost" className="ml-auto" onClick={() => downloadCsv(csvName, combos.flatMap((c) => c.pts.map((r) => ({ date: r.date, bucket: r.bucket, ema: c.ema, pct_above_ema: r[`pct_ema${c.ema}`], vol_ratio: r.vol_ratio, state: r[`state_ema${c.ema}`] }))))}>CSV</Button>
      </div>

      <EChart option={option} replace height={460} ariaLabel={`State map: volume ratio against percent of stocks above the EMA, for ${combos.map(label).join(", ")}`} />

      <div className="flex items-center gap-3 text-xs text-ink-2">
        <label htmlFor="replay" className="whitespace-nowrap">Replay</label>
        <input id="replay" type="range" min={0} max={dates.length - 1} value={Math.min(idx, dates.length - 1)} onChange={(e) => setIdx(Number(e.target.value))} className="w-full accent-[#2a78d6]" />
        <span className="tabular whitespace-nowrap font-medium text-ink">{endDate}</span>
        {idx < dates.length - 1 ? <button className="underline" onClick={() => setIdx(dates.length - 1)}>latest</button> : null}
      </div>

      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs" aria-label="State colours">
        {(Object.keys(STATE_META) as StateCode[]).map((s) => (
          <span key={s} className="inline-flex items-center gap-1.5" title={`${STATE_META[s].name}: ${STATE_META[s].meaning}`}>
            <span aria-hidden className="h-3 w-3 rounded-sm" style={{ background: STATE_META[s].color, opacity: 0.75 }} />
            <span aria-hidden>{STATE_META[s].icon}</span>{STATE_META[s].short}
          </span>
        ))}
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-sm tabular">
          <caption className="sr-only">Readout on {endDate}</caption>
          <thead className="text-left text-xs text-muted"><tr className="border-b border-line">
            <th className="py-1.5 pr-3 font-medium">On {endDate}</th><th className="py-1.5 pr-3 text-right font-medium">% above EMA</th>
            <th className="py-1.5 pr-3 text-right font-medium">Volume ratio</th><th className="py-1.5 pr-3 font-medium">State</th><th className="py-1.5 text-right font-medium">Sessions in state</th>
          </tr></thead>
          <tbody>
            {combos.map((c) => {
              const r = latestOf(c);
              const s = r?.[`state_ema${c.ema}`] as StateCode | null | undefined;
              const days = r?.[`days_in_state_ema${c.ema}`];
              return (
                <tr key={c.key} className="border-b border-line/60">
                  <td className="py-1 pr-3"><span aria-hidden className="mr-1.5" style={{ color: c.color }}>{GLYPH[c.ema]}</span>{BUCKET_LABEL[c.bucket]} · EMA{c.ema}</td>
                  <td className="py-1 pr-3 text-right">{r ? fmtPct(r[`pct_ema${c.ema}`]) : "—"}</td>
                  <td className="py-1 pr-3 text-right">{r?.vol_ratio == null ? "—" : fmtNum(r.vol_ratio)}</td>
                  <td className="py-1 pr-3">{s ? <span className="inline-flex items-center gap-1.5"><span aria-hidden className="h-2.5 w-2.5 rounded-sm" style={{ background: STATE_META[s].color }} />{STATE_META[s].icon} {STATE_META[s].name}</span> : "—"}</td>
                  <td className="py-1 text-right">{days ?? "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <AiInsight
        title="AI read of this map" kind="statemap" cta="Generate read"
        source={`AI, from the last ${trail || 10} sessions to ${aiEnd} (${buckets.map((b) => BUCKET_LABEL[b].replace(" (1000)", "")).join(", ")}; EMA ${emas.join(", ")})`}
        params={{ buckets: buckets.join(","), emas: emas.join(","), days: trail || 10, end: aiEnd }}
        deps={[buckets.join(","), emas.join(","), trail, aiEnd]} />

      <p className="text-[11px] text-muted">
        Each shaded zone is the state the rules give for that mix of breadth and volume (edges from regime_config.json). Colour of a marker = cap, shape = EMA; big marker = the selected date, line = its trail, faint dots = earlier days in the range.
        * = the zone switches to its second state on the trend condition (VR ≥ 0.7 and breadth rising, or breadth falling). The darker band at top-left is the panic override. A day with no volume ratio is drawn at the top. The state in the table is the confirmed state, which can lag the zone the dot sits in.
      </p>
    </div>
  );
}
