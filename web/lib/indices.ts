"use client";

import { useEffect, useState } from "react";

/** One tracked NSE index, as written to data/indices/indices_latest.json. */
export interface IndexRow {
  key: string;            // chart symbol, always IDX_-prefixed
  label: string;
  bucket: string | null;  // matching market-cap bucket of the breadth universe, if any
  date: string;
  close: number | null; change_pct: number | null;
  volume: number | null; turnover_cr: number | null;
  pe: number | null; pb: number | null; div_yield: number | null;
  dist_high: number | null;      // % below the lookback high (0 = at the high)
  dist_low: number | null;       // % above the lookback low
  pct_above: number | null;      // % of the bucket's stocks above the configured MA
  pct_above_chg: number | null;  // change of that over the divergence window, in points
  divergence: "bearish" | "bullish" | null;
}

export const isIndexKey = (s: string) => s.toUpperCase().startsWith("IDX_");

let cached: { v: number; p: Promise<IndexRow[]> } | null = null;

/** Tracked indices, fetched once per data version and shared by the palette and the Indices page. */
export function loadIndices(version = 0): Promise<IndexRow[]> {
  if (cached?.v === version) return cached.p;
  const p: Promise<IndexRow[]> = fetch("/api/indices", { cache: "no-store" })
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
    .then((b: { indices?: IndexRow[] }) => b.indices ?? [])
    .catch(() => []);
  const entry = { v: version, p };
  cached = entry;
  // a failed or empty answer is not kept, so a later mount (or a finished `mbi indices` run) can fill it in
  void p.then((x) => { if (!x.length && cached === entry) cached = null; });
  return p;
}

export function useIndices(version = 0, enabled = true): IndexRow[] | null {
  const [rows, setRows] = useState<IndexRow[] | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    void loadIndices(version).then((x) => live && setRows(x));
    return () => { live = false; };
  }, [version, enabled]);
  return rows;
}
