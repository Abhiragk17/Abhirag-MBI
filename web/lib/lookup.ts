"use client";

import { useEffect, useState } from "react";
import { indexData, loadScreener, type Indexed, type ScreenerData } from "./screener";
import type { GroupRow } from "./themes";

export interface Lookup {
  data: ScreenerData; ix: Indexed;
  rowOf: Map<string, number>;           // symbol -> row index
  slugOf: Map<string, string>;          // theme group name -> slug (empty until the themes file loads)
  groups: { name: string; slug: string }[];
  groupRows: Map<string, GroupRow>;    // theme group name -> its latest leaderboard row (rank, score, quadrant, returns)
}

let cached: { v: number; p: Promise<Lookup | null> } | null = null;

/** Screener table + theme slugs, fetched once and shared by the preview drawer, command palette and watchlist. */
export function loadLookup(version = 0): Promise<Lookup | null> {
  if (cached?.v === version) return cached.p;
  const p = (async () => {
    const [data, themes] = await Promise.all([
      loadScreener(version),
      fetch("/api/themes/latest", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).catch(() => null) as Promise<{ groups?: GroupRow[] } | null>,
    ]);
    if (!data) return null;
    const ix = indexData(data);
    const rowOf = new Map<string, number>();
    data.rows.forEach((r, i) => rowOf.set(r[ix.col.symbol] as string, i));
    const groups = themes?.groups ?? [];
    return { data, ix, rowOf, slugOf: new Map(groups.map((g) => [g.name, g.slug])), groups, groupRows: new Map(groups.map((g) => [g.name, g])) };
  })();
  cached = { v: version, p };
  void p.then((l) => { if (!l && cached?.p === p) cached = null; });
  return p;
}

export function useLookup(version = 0, enabled = true): Lookup | null {
  const [l, setL] = useState<Lookup | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    void loadLookup(version).then((x) => live && setL(x));
    return () => { live = false; };
  }, [version, enabled]);
  return l;
}

export const chartHref = (symbol: string, ema?: number) => `/stocks/${encodeURIComponent(symbol)}${ema ? `?ema=${ema}` : ""}`;
