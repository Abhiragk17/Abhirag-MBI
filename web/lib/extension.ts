"use client";

import { useSyncExternalStore } from "react";
import { atrOfBars } from "./atr";

/**
 * Extension marks on the candle charts: the "ATR% multiple from a moving average", i.e. the % distance of the
 * close from the EMA divided by ATR(14) as a % of the close. One setting per browser, shared by every chart.
 */
export interface ExtensionSettings { on: boolean; length: number; above: number; below: number }
export const EXT_DEFAULTS: ExtensionSettings = { on: true, length: 20, above: 3, below: 3 };

const KEY = "mbi.ext.v1";
const listeners = new Set<() => void>();
let current: ExtensionSettings | null = null;

/** Out-of-range numbers go to the nearest limit; anything that is not a number gets the default. */
const within = (v: unknown, lo: number, hi: number, d: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);

function clean(v: Partial<ExtensionSettings> | null): ExtensionSettings {
  return {
    on: typeof v?.on === "boolean" ? v.on : EXT_DEFAULTS.on,
    length: Math.round(within(v?.length, 2, 200, EXT_DEFAULTS.length)),
    above: within(v?.above, 0.1, 50, EXT_DEFAULTS.above),
    below: within(v?.below, 0.1, 50, EXT_DEFAULTS.below),
  };
}

function read(): ExtensionSettings {
  if (!current) {
    try { current = clean(JSON.parse(localStorage.getItem(KEY) ?? "null")); } catch { current = EXT_DEFAULTS; }
  }
  return current;
}

export function setExtension(patch: Partial<ExtensionSettings>) {
  current = clean({ ...read(), ...patch });
  try { localStorage.setItem(KEY, JSON.stringify(current)); } catch { /* storage unavailable */ }
  listeners.forEach((l) => l());
}

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
export const useExtension = () => useSyncExternalStore(subscribe, read, () => EXT_DEFAULTS);

export interface ExtensionMark { index: number; side: 1 | -1; multiple: number }
type Ohlc = { high: number; low: number; close: number };

/**
 * Bars stretched at least `above` / `below` multiples from the EMA. `full` is that EMA computed over the whole
 * history (the small charts only hold a window); without it the EMA is seeded with the SMA of the first `length` closes.
 */
export function extensionMarks(bars: Ohlc[], s: ExtensionSettings, full?: number[]): ExtensionMark[] {
  if (!s.on || (!full && bars.length < s.length)) return [];
  const atr = atrOfBars(bars);
  const k = 2 / (s.length + 1);
  const out: ExtensionMark[] = [];
  let ema = 0;
  for (let i = 0; i < bars.length; i++) {
    const c = bars[i].close;
    if (full) ema = full[i];
    else if (i < s.length) {
      ema += c / s.length;
      if (i < s.length - 1) continue;
    } else ema += k * (c - ema);
    const multiple = ((c - ema) / ema) / (atr[i] / c);
    if (!Number.isFinite(multiple)) continue;
    if (multiple >= s.above) out.push({ index: i, side: 1, multiple });
    else if (multiple <= -s.below) out.push({ index: i, side: -1, multiple });
  }
  return out;
}

export const EXT_COLORS = { 1: "#e040fb", [-1]: "#00bcd4" } as Record<number, string>;
