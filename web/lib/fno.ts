"use client";

import { useEffect, useState } from "react";

export type Buildup = "LB" | "SB" | "SC" | "LU";
export const BUILDUPS: Buildup[] = ["LB", "SB", "SC", "LU"];
export const BUILDUP_LABEL: Record<Buildup, string> = { LB: "Long build-up", SB: "Short build-up", SC: "Short covering", LU: "Long unwinding" };
export const BUILDUP_HINT: Record<Buildup, string> = {
  LB: "Price up, open interest up: new longs are being added.",
  SB: "Price down, open interest up: new shorts are being added.",
  SC: "Price up, open interest down: shorts are closing.",
  LU: "Price down, open interest down: longs are closing.",
};
/** CSS colour per build-up (labels and arrows always accompany colour). */
export const BUILDUP_COLOR: Record<Buildup, string> = { LB: "var(--good-text)", SB: "var(--critical)", SC: "var(--accent)", LU: "var(--serious)" };
export const BUILDUP_HEX = (b: Buildup, dark: boolean): string =>
  ({ LB: "#0ca30c", SB: "#d03b3b", SC: dark ? "#3987e5" : "#2a78d6", LU: "#ec835a" }[b]);
export const BUILDUP_ARROW: Record<Buildup, string> = { LB: "▲ OI▲", SB: "▼ OI▲", SC: "▲ OI▼", LU: "▼ OI▼" };

export interface FnoRow {
  symbol: string; lot: number | null; spot: number | null; fut_close: number | null; fut_ret_pct: number | null;
  fut_oi: number | null; fut_oi_chg: number | null; fut_oi_chg_pct: number | null; fut_oi_val_cr: number | null; fut_vol: number | null;
  near_expiry: string | null; next_expiry: string | null; dte: number | null; rollover_pct: number | null; basis_pct: number | null;
  carry_ann_pct: number | null; buildup: Buildup | "" | null;
  opt_expiry: string | null; opt_dte: number | null; call_oi: number | null; put_oi: number | null; call_oi_chg: number | null; put_oi_chg: number | null;
  pcr_oi: number | null; pcr_vol: number | null; pcr_oi_all: number | null; max_pain: number | null; call_wall: number | null; put_wall: number | null;
  call_wall_oi: number | null; put_wall_oi: number | null; call_add_strike: number | null; put_add_strike: number | null;
  atm_strike: number | null; atm_iv: number | null; iv_skew: number | null;
  oi_chg_5d_pct: number | null; ret_5d_pct: number | null; iv_pctile: number | null; iv_avg_20d: number | null;
  mwpl_usage_pct?: number | null; banned?: boolean | null; mwpl_limit?: string | null;
}
export interface IndexSpark { dates: string[]; spot: (number | null)[]; pcr_oi: (number | null)[]; atm_iv: (number | null)[]; fut_oi_val_cr: (number | null)[] }
export interface FnoLatest {
  generated_at: string; date: string | null; n_sessions: number; archive_start: string;
  expiries: { stock_near: string | null; index: Record<string, { near: string | null; opt: string | null; dte: number | null }> };
  buildup_counts: Record<Buildup, number>;
  indices: (FnoRow & { spark: IndexSpark | null })[]; stocks: FnoRow[];
  mwpl: { symbol: string; mwpl: number | null; oi: number | null; fut_eq_oi: number | null; limit: string; usage_pct: number | null; banned: boolean }[];
  mwpl_date: string | null; ban_history: { date: string; banned: string[] }[]; near_ban_pct: number; error?: string;
}
export interface FnoHistory {
  market: { dates: string[]; buildup: Record<Buildup, number[]>; stock_fut_oi_val_cr: (number | null)[]; median_atm_iv: (number | null)[]; median_pcr: (number | null)[]; median_carry_ann_pct: (number | null)[]; n: number[] };
  indices: Record<string, { dates: string[] } & Record<"spot" | "fut_oi" | "fut_oi_val_cr" | "pcr_oi" | "atm_iv" | "basis_pct" | "max_pain" | "call_wall" | "put_wall" | "iv_skew", (number | null)[]>>;
}
export type PartKey = "idx_fut_net" | "idx_fut_long_pct" | "stk_fut_net" | "idx_call_net" | "idx_put_net" | "stk_call_net" | "stk_put_net";
export interface FnoParticipants { dates: string[]; series: Record<string, Record<PartKey, (number | null)[]>>; latest: Record<string, Record<string, number | null>> }

export interface ChainStrike { strike: number; ce_oi: number; ce_chg: number; ce_vol: number; ce_px: number | null; pe_oi: number; pe_chg: number; pe_vol: number; pe_px: number | null }
export interface FnoSymbol {
  history: {
    symbol: string; kind: "index" | "stock"; lot: number | null; dates: string[];
    spot: (number | null)[]; fut_close: (number | null)[]; fut_oi: (number | null)[]; fut_oi_val_cr: (number | null)[]; fut_oi_chg_pct: (number | null)[];
    fut_ret_pct: (number | null)[]; buildup: (Buildup | null)[]; pcr_oi: (number | null)[]; pcr_vol: (number | null)[]; atm_iv: (number | null)[]; iv_skew: (number | null)[];
    basis_pct: (number | null)[]; carry_ann_pct: (number | null)[]; rollover_pct: (number | null)[]; max_pain: (number | null)[]; call_wall: (number | null)[]; put_wall: (number | null)[];
    iv_pctile: number | null; mwpl: { date: string; usage_pct: number | null; banned: boolean }[];
  };
  chain: {
    symbol: string; date?: string; spot?: number | null; lot?: number | null; expiries: string[]; expiry?: string; dte?: number; pcr_oi?: number | null;
    call_oi?: number; put_oi?: number; max_pain?: number | null; atm_strike?: number | null; strikes: ChainStrike[];
    term?: { expiry: string; dte: number; close: number | null; oi: number; oi_chg: number; volume: number; basis_pct: number | null }[];
  };
}

const cache = new Map<string, { v: number; p: Promise<unknown> }>();
function load<T>(kind: string, version: number): Promise<T | null> {
  const hit = cache.get(kind);
  if (hit?.v === version) return hit.p as Promise<T | null>;
  const p = fetch(`/api/fno/${kind}`, { cache: "no-store" }).then((r) => (r.ok ? (r.json() as Promise<T>) : null)).catch(() => null);
  cache.set(kind, { v: version, p });
  void p.then((x) => { if (!x && cache.get(kind)?.p === p) cache.delete(kind); });
  return p;
}

export function useFnoFile<T>(kind: "latest" | "history" | "participants", version = 0): { data: T | null; loaded: boolean } {
  const [s, setS] = useState<{ data: T | null; loaded: boolean }>({ data: null, loaded: false });
  useEffect(() => {
    let live = true;
    void load<T>(kind, version).then((d) => live && setS({ data: d, loaded: true }));
    return () => { live = false; };
  }, [kind, version]);
  return s;
}

export const lakhCr = (v: number | null | undefined) => (v == null ? "–" : v >= 1e5 ? `${(v / 1e5).toFixed(2)} L cr` : `${Math.round(v).toLocaleString("en-IN")} cr`);
export const signed = (v: number | null | undefined, d = 2, suffix = "") => (v == null ? "–" : `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(d)}${suffix}`);
export const compact = (v: number | null | undefined) => {
  if (v == null) return "–";
  const a = Math.abs(v), s = v < 0 ? "−" : "";
  return a >= 1e7 ? `${s}${(a / 1e7).toFixed(2)} cr` : a >= 1e5 ? `${s}${(a / 1e5).toFixed(2)} L` : a >= 1e3 ? `${s}${(a / 1e3).toFixed(1)} k` : `${s}${Math.round(a)}`;
};
