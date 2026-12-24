"use client";

import { useEffect, useState } from "react";

/** Compact split-adjusted bars + EMAs from /api/bars (oldest first, parallel arrays). */
export interface MiniBars {
  bucket: string;
  t: number[]; o: number[]; h: number[]; l: number[]; c: number[]; v: number[];
  ema10: number[]; ema20: number[]; ema50: number[]; ema200: number[];
}

const BATCH = 30;     // /api/bars takes up to 40; stay under it
const DELAY_MS = 30;  // gather symbols requested in the same burst of renders into one Python run

const store = new Map<string, MiniBars | null>();
const requested = new Set<string>();
const listeners = new Set<() => void>();
let queue: string[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;
let version = -1;

const notify = () => listeners.forEach((l) => l());

async function fetchBatch(symbols: string[]) {
  const v = version;
  try {
    const r = await fetch(`/api/bars?symbols=${encodeURIComponent(symbols.join(","))}`, { cache: "no-store" });
    if (!r.ok) throw new Error(String(r.status));
    const b = (await r.json()) as { bars: Record<string, MiniBars | null> };
    if (v !== version) return; // data refreshed while in flight: drop the old answer
    for (const s of symbols) store.set(s, b.bars[s] ?? null);
  } catch {
    if (v !== version) return;
    // a failed request is not "no data": show the empty state now, but allow a retry on the next mount
    for (const s of symbols) { store.set(s, null); requested.delete(s); }
  }
  notify();
}

function flush() {
  timer = null;
  const q = queue;
  queue = [];
  for (let i = 0; i < q.length; i += BATCH) void fetchBatch(q.slice(i, i + BATCH));
}

/** Bars per symbol: undefined while loading, null if the archive has none. Refetches when `dataVersion` changes. */
export function useBars(symbols: string[], dataVersion = 0): Record<string, MiniBars | null | undefined> {
  const [, tick] = useState(0);
  useEffect(() => {
    const l = () => tick((n) => n + 1);
    listeners.add(l);
    return () => { listeners.delete(l); };
  }, []);

  if (version !== dataVersion) {
    version = dataVersion;
    store.clear();
    requested.clear();
  }
  const key = symbols.join(",");
  useEffect(() => {
    let added = false;
    for (const s of key ? key.split(",") : []) {
      if (requested.has(s)) continue;
      requested.add(s);
      queue.push(s);
      added = true;
    }
    if (added && !timer) timer = setTimeout(flush, DELAY_MS);
  }, [key, dataVersion]);

  const out: Record<string, MiniBars | null | undefined> = {};
  for (const s of symbols) out[s] = store.get(s);
  return out;
}
