"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useApp } from "@/components/AppShell";
import { PCT_MA, UNIVERSES, customSpec, loadChartExtras, registerChartIndicators } from "@/lib/chartIndicators";
import { TradingChart, COMPACT_FEATURES } from "trading-chart-react";
import type { Bar, EventInput, IndicatorSpec, TradingChartHandle } from "trading-chart-react";
import { createSeriesMarkers } from "lightweight-charts";
import type { ISeriesApi, ISeriesMarkersPluginApi, Time } from "lightweight-charts";
import { EXT_COLORS, extensionMarks, useExtension } from "@/lib/extension";
import { ExtensionControl } from "./ExtensionControl";
import "trading-chart-react/styles.css";
import { ATR_LENGTH, atrOfBars, fmtAtr } from "@/lib/atr";
import { EMA_COLORS, EMA_LENGTHS } from "./emaColors";

export interface StockChartProps {
  symbol: string;
  bars: Bar[];
  events: EventInput[];
  dark: boolean;
  /** Market-cap bucket of the symbol (an index maps to its own bucket): picks the default breadth universe. */
  bucket?: string | null;
  isIndex?: boolean;
  height?: number;
  onThemeChange?: (dark: boolean) => void;
}

// module-level so the props keep the same identity between renders
registerChartIndicators();
const INDICATORS: IndicatorSpec[] = EMA_LENGTHS.map((length) => ({ type: "ema", params: { length }, colors: { ema: EMA_COLORS[length] } }));

/** Every Heikin Ashi open is the midpoint of the previous bar's open and close; real bars never keep that up. */
const isHeikinAshi = (b: Bar[]) => b.length > 5 && [1, 2, 3, 4, 5].every((i) => Math.abs(b[i].open - (b[i - 1].open + b[i - 1].close) / 2) < 1e-6 * b[i].open);

/** "ATR(14) 49.63 (4.93%)" on the legend's OHLC line, for the bar under the crosshair. */
function atrExtra(raw: Bar[], { bars: shown, index }: { bars: Bar[]; index: number }) {
  // the library hands over what it draws: on Heikin Ashi those are synthetic prices, which would give a false ATR
  const daily = raw[1]?.time === shown[1]?.time;
  if (!daily && isHeikinAshi(shown)) return null;
  const bars = daily ? raw : shown;
  const atr = fmtAtr(atrOfBars(bars)[index], bars[index]?.close);
  if (!atr) return null;
  return (
    <span className="font-semibold text-ink" title={`Average true range, ${ATR_LENGTH} bars (Wilder), and as % of the close`}>
      <span className="font-normal text-ink-2">ATR({ATR_LENGTH})</span> {atr}
    </span>
  );
}
const FEATURES = { ...COMPACT_FEATURES, topToolbar: true, drawingToolbar: true, legend: true, navigation: true, indicators: true, bottomBar: true };
const SETTINGS = { precision: 2 } as const;

/** Wraps the in-house charting terminal. Loaded client-only (lightweight-charts needs `window`). */
export default function StockChartInner({ symbol, bars, events, dark, bucket, isIndex, height = 640, onThemeChange }: StockChartProps) {
  const { dataVersion } = useApp();
  const storageKey = useMemo(() => `mbi.chart.v2.${symbol}`, [symbol]);
  // the breadth indicators read series loaded here, so hold the chart until they are in (a failed load still renders)
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let live = true;
    setReady(false);  // new data version: remount once the breadth series are fresh so the indicators recompute
    void loadChartExtras(dataVersion).then(() => live && setReady(true));
    return () => { live = false; };
  }, [dataVersion]);
  // an index starts with the % above SMA50 of its own bucket; a stock's picker still offers it
  const indicators = useMemo<IndicatorSpec[]>(() => {
    const u = bucket ? UNIVERSES.indexOf(bucket as (typeof UNIVERSES)[number]) : -1;
    return isIndex ? [...INDICATORS, customSpec(PCT_MA, { universe: Math.max(0, u) })] : INDICATORS;
  }, [bucket, isIndex]);
  const legendExtra = useCallback((x: { bars: Bar[]; index: number }) => atrExtra(bars, x), [bars]);
  // Extension marks: the library has no per-candle marker, so attach them to its price series. Changing the chart
  // type replaces that series and changing the timeframe replaces the bars; both report through onLayoutChange.
  const ext = useExtension();
  const chart = useRef<TradingChartHandle>(null);
  const marker = useRef<{ series: ISeriesApi<"Candlestick">; api: ISeriesMarkersPluginApi<Time> } | null>(null);
  const applyMarks = useCallback(() => {
    const c = chart.current?.controller;
    const series = c?.chart.panes()[0]?.getSeries().find((s) => ["Candlestick", "Bar"].includes(s.seriesType())) as ISeriesApi<"Candlestick"> | undefined;
    if (!c || !series) { marker.current = null; return; }  // line-style chart types have no candles to mark
    if (marker.current?.series !== series) marker.current = { series, api: createSeriesMarkers(series, []) };
    const real = c.getBars();  // real prices, also on Heikin Ashi
    marker.current.api.setMarkers(extensionMarks(real, ext).map((m) => ({
      time: real[m.index].time as Time, position: m.side === 1 ? "aboveBar" : "belowBar", shape: "circle", color: EXT_COLORS[m.side], size: 0.8,
    })));
  }, [ext]);
  useEffect(() => { if (ready) applyMarks(); }, [applyMarks, ready]);
  if (!ready) return <div className="animate-pulse rounded-lg bg-surface-2" style={{ height }} role="status" aria-busy="true" aria-label="Loading chart" />;
  return (
    <div className="flex flex-col gap-2">
    <ExtensionControl />
    <TradingChart
      ref={chart}
      onLayoutChange={applyMarks}
      data={bars}
      symbol={symbol}
      events={events}
      theme={dark ? "dark" : "light"}
      onThemeChange={(t) => onThemeChange?.(t === "dark")}
      accentColor="#2a78d6"
      height={height}
      timeframe="1D"
      chartType="candles"
      indicators={indicators}
      legendExtra={legendExtra}
      storageKey={storageKey}
      features={FEATURES}
      settings={SETTINGS}
    />
    </div>
  );
}
