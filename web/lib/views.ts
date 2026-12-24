"use client";

import { useEffect, useState } from "react";

// "Most viewed": which symbols this browser previews or opens, from localStorage only (nothing leaves the machine).
const KEY = "mbi.views.v1";
const MAX = 500;
const EVT = "mbi:views";
const DAY = 86_400_000;

interface View { s: string; t: number }

function load(): View[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((x) => x && typeof x.s === "string" && typeof x.t === "number") : [];
  } catch { return []; }
}

/** Log one view. Repeats of the same symbol within a minute count once (preview then open chart). */
export function recordView(symbol: string) {
  const all = load(), now = Date.now();
  const last = all.findLast((v) => v.s === symbol);
  if (last && now - last.t < 60_000) return;
  all.push({ s: symbol, t: now });
  try { localStorage.setItem(KEY, JSON.stringify(all.slice(-MAX))); } catch { /* storage unavailable */ }
  window.dispatchEvent(new Event(EVT));
}

/** Symbols ranked by views in the last `days` days, ties broken by recency. */
export function useMostViewed(days: number, limit = 5): { symbol: string; n: number }[] {
  const [rows, setRows] = useState<{ symbol: string; n: number }[]>([]);
  useEffect(() => {
    const calc = () => {
      const since = Date.now() - days * DAY, by = new Map<string, { n: number; t: number }>();
      for (const v of load()) if (v.t >= since) { const e = by.get(v.s) ?? { n: 0, t: 0 }; by.set(v.s, { n: e.n + 1, t: Math.max(e.t, v.t) }); }
      setRows(Array.from(by.entries()).sort((a, b) => b[1].n - a[1].n || b[1].t - a[1].t).slice(0, limit).map(([symbol, e]) => ({ symbol, n: e.n })));
    };
    calc();
    window.addEventListener(EVT, calc);
    window.addEventListener("storage", calc);
    return () => { window.removeEventListener(EVT, calc); window.removeEventListener("storage", calc); };
  }, [days, limit]);
  return rows;
}
