"use client";

import { INDICATORS } from "trading-chart-react";
import type { Bar, IndicatorSpec } from "trading-chart-react";
import { STATE_META, STATE_ORDER } from "@/lib/states";

/**
 * Chart indicators that need data from outside the chart's own bars (market breadth), plus a customisable
 * per-symbol volume ratio. The charting library only knows its built-in indicator list, so these are added to
 * its (mutable) registry and drawn like any other. Their settings are the library's numeric fields, so choices
 * are numbers: MA type 0 = SMA / 1 = EMA, universe 0..5 = All / Large / Mid / Small / Micro / Nano.
 */
export const UNIVERSES = ["ALL", "LARGECAP", "MIDCAP", "SMALLCAP", "MICROCAP", "NANOCAP"] as const;
export const PCT_MA = "mbi_pct_ma";
export const STOCK_VR = "mbi_stock_vr";
export const MARKET_VR = "mbi_market_vr";
export const REGIME = "mbi_regime";

type Series = (number | null)[];
interface Aligned { epoch: number[]; series: Record<string, Series>; states: Record<string, (string | null)[]> }

let ma: (Aligned & { lengths: number[] }) | null = null;
let vr: Aligned | null = null;  // market VR and classifier state per universe, one value per breadth date
let loaded: { v: number; p: Promise<void> } | null = null;

const epochOf = (d: string) => Math.floor(Date.parse(`${d.slice(0, 10)}T00:00:00Z`) / 1000);

async function fetchJson<T>(url: string): Promise<T | null> {
  try {
    const r = await fetch(url, { cache: "no-store" });
    return r.ok ? ((await r.json()) as T) : null;
  } catch { return null; }
}

/** Load the breadth series the indicators read. Safe to call repeatedly; refetches when `version` changes. */
export function loadChartExtras(version = 0): Promise<void> {
  if (loaded?.v === version) return loaded.p;
  const p = (async () => {
    const [m, h] = await Promise.all([
      fetchJson<{ dates: string[]; lengths: number[]; series: Record<string, Series> }>("/api/breadth/ma"),
      fetchJson<{ rows: { date: string; bucket: string; vol_ratio: number | null; state_ema10: string | null; state_ema20: string | null; state_ema50: string | null }[] }>("/api/breadth"),
    ]);
    ma = m?.dates?.length ? { epoch: m.dates.map(epochOf), series: m.series, lengths: m.lengths, states: {} } : null;
    if (h?.rows?.length) {
      const dates = Array.from(new Set(h.rows.map((r) => String(r.date).slice(0, 10)))).sort();
      const at = new Map(dates.map((d, i) => [d, i]));
      const series: Record<string, Series> = {};
      const states: Record<string, (string | null)[]> = {};
      for (const u of UNIVERSES) {
        series[u] = dates.map(() => null);
        for (const e of [10, 20, 50]) states[`${u}:${e}`] = dates.map(() => null);
      }
      for (const r of h.rows) {
        const i = at.get(String(r.date).slice(0, 10))!;
        if (!series[r.bucket]) continue;
        series[r.bucket][i] = r.vol_ratio ?? null;
        states[`${r.bucket}:10`][i] = r.state_ema10 ?? null;
        states[`${r.bucket}:20`][i] = r.state_ema20 ?? null;
        states[`${r.bucket}:50`][i] = r.state_ema50 ?? null;
      }
      vr = { epoch: dates.map(epochOf), series, states };
    } else vr = null;
    if (!m && !h) loaded = null;  // both loads failed: let the next call try again instead of keeping the empty answer
  })();
  loaded = { v: version, p };
  return p;
}

/** Value of a dated series for each bar: the latest date inside the bar's span, so weekly/monthly bars read their period's close. */
function alignToBars<T>(bars: Bar[], epoch: number[], values: (T | null)[]): (T | null)[] {
  const out: (T | null)[] = new Array(bars.length).fill(null);
  // the last bar has no successor: its span is one typical bar long, so a later breadth date is never read into it
  const gaps = bars.slice(-21).map((b, k, a) => (k ? b.time - a[k - 1].time : 0)).filter((g) => g > 0).sort((a, b) => a - b);
  const period = gaps.length ? gaps[Math.floor(gaps.length / 2)] : 86400;
  let j = 0;
  for (let i = 0; i < bars.length; i++) {
    const end = i + 1 < bars.length ? bars[i + 1].time : bars[i].time + period;
    while (j + 1 < epoch.length && epoch[j + 1] < end) j++;
    if (epoch.length && epoch[j] >= bars[i].time && epoch[j] < end) out[i] = values[j];
  }
  return out;
}

function smooth(v: Series, n: number): Series {
  if (n <= 1) return v;
  return v.map((x, i) => {
    if (x == null) return null;
    let s = 0, c = 0;
    for (let k = Math.max(0, i - n + 1); k <= i; k++) if (v[k] != null) { s += v[k]!; c++; }
    return c ? s / c : null;
  });
}

const constant = (bars: Bar[], v: number): Series => bars.map(() => v);
const nearest = (xs: number[], v: number) => xs.reduce((a, b) => (Math.abs(b - v) < Math.abs(a - v) ? b : a), xs[0]);

const GREY = "#787b86";

/** The indicator definitions, in the shape the charting library expects. */
const DEFS = {
  [PCT_MA]: {
    type: PCT_MA, name: "% of stocks above MA", short: "% > MA", pane: "separate", hasSource: false,
    description: "Share of the tracked universe trading above its SMA/EMA. Market breadth, so it reads the same on any chart.",
    params: [
      { key: "kind", label: "MA type (0 = SMA, 1 = EMA)", default: 0, min: 0, max: 1, step: 1 },
      { key: "length", label: "MA length (snaps to 5/10/20/30/50/100/150/200)", default: 50, min: 5, max: 200, step: 1 },
      { key: "universe", label: "Universe (0 All, 1 Large, 2 Mid, 3 Small, 4 Micro, 5 Nano)", default: 0, min: 0, max: 5, step: 1 },
      { key: "upper", label: "Upper level", default: 80, min: 0, max: 100, step: 1 },
      { key: "lower", label: "Lower level", default: 20, min: 0, max: 100, step: 1 },
      { key: "mid", label: "Middle level", default: 50, min: 0, max: 100, step: 1 },
      { key: "smooth", label: "Smoothing (bars, 1 = off)", default: 1, min: 1, max: 50, step: 1 },
    ],
    outputs: [
      { key: "pct", label: "% above MA", color: "#4caf50", kind: "line", width: 2 },
      { key: "upper", label: "Upper", color: GREY, kind: "line", width: 1 },
      { key: "mid", label: "Middle", color: GREY, kind: "line", width: 1 },
      { key: "lower", label: "Lower", color: GREY, kind: "line", width: 1 },
    ],
    compute: (bars: Bar[], p: Record<string, number>) => {
      const none = { pct: constant(bars, NaN).map(() => null) as Series };
      const levels = { upper: constant(bars, p.upper), mid: constant(bars, p.mid), lower: constant(bars, p.lower) };
      if (!ma) return { ...none, ...levels };
      const key = `${p.kind >= 1 ? "ema" : "sma"}${nearest(ma.lengths, p.length)}:${UNIVERSES[Math.min(5, Math.max(0, Math.round(p.universe)))]}`;
      const s = ma.series[key];
      return { pct: s ? smooth(alignToBars(bars, ma.epoch, s), Math.round(p.smooth)) : none.pct, ...levels };
    },
  },
  [STOCK_VR]: {
    type: STOCK_VR, name: "Volume ratio (own volume vs average)", short: "VR", pane: "separate", hasSource: false,
    description: "This chart's volume divided by its average volume over the previous N bars.",
    params: [
      { key: "length", label: "Average over (bars)", default: 20, min: 2, max: 250, step: 1 },
      { key: "today", label: "Include current bar in average (0 = no, 1 = yes)", default: 0, min: 0, max: 1, step: 1 },
      { key: "high", label: "High level", default: 1.5, min: 0, max: 20, step: 0.1 },
      { key: "low", label: "Low level", default: 0.5, min: 0, max: 20, step: 0.1 },
      { key: "smooth", label: "Smoothing (bars, 1 = off)", default: 1, min: 1, max: 50, step: 1 },
    ],
    outputs: [
      { key: "vr", label: "Volume ratio", color: "#ff9800", kind: "line", width: 2 },
      { key: "high", label: "High", color: GREY, kind: "line", width: 1 },
      { key: "low", label: "Low", color: GREY, kind: "line", width: 1 },
    ],
    compute: (bars: Bar[], p: Record<string, number>) => {
      const n = Math.max(2, Math.round(p.length)), incl = p.today >= 1;
      const v: Series = bars.map((b, i) => {
        const from = incl ? i - n + 1 : i - n, to = incl ? i : i - 1;
        if (from < 0) return null;
        let s = 0;
        for (let k = from; k <= to; k++) s += bars[k].volume;
        return s > 0 ? bars[i].volume / (s / n) : null;
      });
      return { vr: smooth(v, Math.round(p.smooth)), high: constant(bars, p.high), low: constant(bars, p.low) };
    },
  },
  [MARKET_VR]: {
    type: MARKET_VR, name: "Market volume ratio (N high / N low)", short: "Mkt VR", pane: "separate", hasSource: false,
    description: "The dashboard's volume ratio: stocks on high volume divided by stocks on low volume, per universe. Gaps are days with no low-volume stocks.",
    params: [
      { key: "universe", label: "Universe (0 All, 1 Large, 2 Mid, 3 Small, 4 Micro, 5 Nano)", default: 0, min: 0, max: 5, step: 1 },
      { key: "mid", label: "Mid level", default: 0.5, min: 0, max: 20, step: 0.1 },
      { key: "high", label: "High level", default: 1, min: 0, max: 20, step: 0.1 },
      { key: "extreme", label: "Extreme level", default: 2, min: 0, max: 20, step: 0.1 },
      { key: "smooth", label: "Smoothing (bars, 1 = off)", default: 1, min: 1, max: 50, step: 1 },
    ],
    outputs: [
      { key: "vr", label: "Market VR", color: "#2a78d6", kind: "line", width: 2 },
      { key: "mid", label: "Mid", color: GREY, kind: "line", width: 1 },
      { key: "high", label: "High", color: GREY, kind: "line", width: 1 },
      { key: "extreme", label: "Extreme", color: GREY, kind: "line", width: 1 },
    ],
    compute: (bars: Bar[], p: Record<string, number>) => {
      const lv = { mid: constant(bars, p.mid), high: constant(bars, p.high), extreme: constant(bars, p.extreme) };
      const s = vr?.series[UNIVERSES[Math.min(5, Math.max(0, Math.round(p.universe)))]];
      return { vr: vr && s ? smooth(alignToBars(bars, vr.epoch, s), Math.round(p.smooth)) : bars.map(() => null), ...lv };
    },
  },
  [REGIME]: {
    type: REGIME, name: "Market regime strip (breadth state)", short: "Regime", pane: "separate", hasSource: false,
    description: "The breadth classifier's state for a universe, one coloured bar per session (the same states as the dashboard).",
    params: [
      { key: "universe", label: "Universe (0 All, 1 Large, 2 Mid, 3 Small, 4 Micro, 5 Nano)", default: 0, min: 0, max: 5, step: 1 },
      { key: "ema", label: "EMA the state is based on (10, 20 or 50)", default: 20, min: 10, max: 50, step: 10 },
    ],
    outputs: STATE_ORDER.map((c) => ({ key: c, label: STATE_META[c].name, color: STATE_META[c].color, kind: "histogram" })),
    compute: (bars: Bar[], p: Record<string, number>) => {
      const u = UNIVERSES[Math.min(5, Math.max(0, Math.round(p.universe)))];
      const e = nearest([10, 20, 50], p.ema);
      const st = vr ? alignToBars(bars, vr.epoch, vr.states[`${u}:${e}`]) : bars.map(() => null);
      return Object.fromEntries(STATE_ORDER.map((c) => [c, st.map((x) => (x === c ? 1 : null))]));
    },
  },
};

/** Add the custom definitions to the library's registry (idempotent). */
export function registerChartIndicators(): void {
  const reg = INDICATORS as unknown as Record<string, unknown>;
  for (const [k, d] of Object.entries(DEFS)) reg[k] = d;
}

/** Spec for a start-up indicator the library's own types do not know about. */
export const customSpec = (type: string, params?: Record<string, number>): IndicatorSpec => ({ type, params } as unknown as IndicatorSpec);
