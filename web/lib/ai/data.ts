import "server-only";
import { dataPath, loadHistory, readJson, runPython } from "@/lib/server";
import { indexData, runScan, type Cell, type Condition, type Indexed, type Scan, type ScreenerData } from "@/lib/screener";
import type { HistoryRow } from "@/lib/types";

// Read-only accessors over data/ that the AI tools and routes share. Everything returned is compact JSON
// (rounded numbers, no sparklines) so a tool result costs the model a few hundred tokens, not thousands.

const r1 = (v: number | null | undefined) => (typeof v === "number" ? Math.round(v * 10) / 10 : null);
const r2 = (v: number | null | undefined) => (typeof v === "number" ? Math.round(v * 100) / 100 : null);

// ----------------------------------------------------------------------------- breadth

interface BreadthLatest { date: string; prev_date: string | null; rows: Record<string, HistoryRow>; prev_rows?: Record<string, HistoryRow>; states: Record<string, { name: string; meaning: string; focus: string }> }

export async function dataDate(): Promise<string | null> {
  const b = await readJson<BreadthLatest>(dataPath("breadth", "breadth_latest.json"));
  return b?.date ?? null;
}

const compactRow = (r: HistoryRow) => ({
  bucket: r.bucket, n: r.n_valid, pct_ema10: r1(r.pct_ema10), pct_ema20: r1(r.pct_ema20), pct_ema50: r1(r.pct_ema50),
  vol_ratio: r2(r.vol_ratio), vol_regime: r.vol_regime, new_highs: r.n_high, new_lows: r.n_low,
  state_ema10: r.state_ema10, state_ema20: r.state_ema20, state_ema50: r.state_ema50,
  days_in_state_ema20: r.days_in_state_ema20, dp_ema20: r1(r.dp_ema20),
});

export async function marketSnapshot() {
  const b = await readJson<BreadthLatest>(dataPath("breadth", "breadth_latest.json"));
  if (!b) return { error: "no breadth data yet" };
  return {
    date: b.date, prev_date: b.prev_date,
    today: Object.values(b.rows).map(compactRow),
    previous_session: Object.values(b.prev_rows ?? {}).map(compactRow),
    state_glossary: b.states,
    note: "pct_emaN = % of stocks closing above their EMA N. dp_ema20 = change in that % vs the prior session (percentage points). States: BD bullish, LD lack of demand, EU euphoria, BR bearish, LS lack of supply, PA panic.",
  };
}

export async function breadthHistory(bucket: string, days: number, every: number) {
  const { rows } = await loadHistory();
  const sel = rows.filter((r) => r.bucket === bucket).sort((a, b) => a.date.localeCompare(b.date));
  const tail = sel.slice(-Math.min(Math.max(days, 1), 250));
  const out = tail.filter((_, i) => (tail.length - 1 - i) % Math.max(every, 1) === 0);
  return out.map((r) => ({ date: r.date, p10: r1(r.pct_ema10), p20: r1(r.pct_ema20), p50: r1(r.pct_ema50), vr: r2(r.vol_ratio), hi: r.n_high, lo: r.n_low, st20: r.state_ema20 }));
}

/** The slice of history the State map is showing: for each chosen cap, the last `days` sessions up to `end`
 * (volume ratio plus % above each chosen EMA and its state), and the cap's own volume baseline from the 60 sessions
 * before the window, because volume ratios differ structurally between large and small caps. */
export async function stateMapWindow(buckets: string[], emas: (10 | 20 | 50)[], days: number, end: string) {
  const { rows } = await loadHistory();
  // median, not mean: a one-day volume-ratio spike (a few light-volume stocks make the ratio explode) should not set the baseline
  const med = (xs: number[]) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b), m = s.length >> 1; return r2(s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2); };
  const num = (v: number | null | undefined): v is number => typeof v === "number";
  const caps = buckets.map((b) => {
    const all = rows.filter((r) => r.bucket === b && r.date <= end).sort((x, y) => x.date.localeCompare(y.date));
    const win = all.slice(-days);
    if (win.length < 2) return { bucket: b, error: "not enough sessions" };
    const prior = all.slice(Math.max(0, all.length - days - 60), all.length - days);
    const vr = win.map((r) => r.vol_ratio).filter(num);
    const priorVr = med(prior.map((r) => r.vol_ratio).filter(num));
    const first = win[0], last = win[win.length - 1];
    return {
      bucket: b,
      volume_ratio: { window_median: med(vr), prior_60_session_median: priorVr, window_min: r2(Math.min(...vr)), window_max: r2(Math.max(...vr)), last: r2(last.vol_ratio) },
      per_ema: emas.map((e) => {
        const p = win.map((r) => r[`pct_ema${e}` as keyof HistoryRow] as number | null).filter(num);
        const st = win.map((r) => r[`state_ema${e}` as keyof HistoryRow] as string | null);
        return {
          ema: e, p_start: r1(first[`pct_ema${e}` as keyof HistoryRow] as number | null), p_end: r1(last[`pct_ema${e}` as keyof HistoryRow] as number | null),
          p_min: r1(Math.min(...p)), p_max: r1(Math.max(...p)), state_start: st[0], state_end: st[st.length - 1],
          sessions_in_end_state: last[`days_in_state_ema${e}` as keyof HistoryRow] as number | null, state_changes: st.filter((s, i) => i > 0 && s !== st[i - 1]).length,
        };
      }),
      sessions: win.map((r) => ({
        d: r.date, vr: r2(r.vol_ratio), hi: r.n_high, lo: r.n_low,
        ...Object.fromEntries(emas.flatMap((e) => [[`p${e}`, r1(r[`pct_ema${e}` as keyof HistoryRow] as number | null)], [`s${e}`, r[`state_ema${e}` as keyof HistoryRow]]])),
      })),
    };
  });
  return { window_end: end, sessions_requested: days, emas, caps, note: "p<N> = % of stocks above EMA N, s<N> = confirmed state on that EMA, vr = volume ratio (heavy-volume stocks / light-volume stocks), hi/lo = stocks at new 52-week highs/lows." };
}

/** Nearest historical sessions by breadth profile, with what the market did afterwards. Only sessions with a full
 * forward window are candidates, so every analog's outcome is known (no look-ahead into the unfinished present). */
export async function similarDays(bucket: string, ema: 10 | 20 | 50, k: number) {
  const { rows } = await loadHistory();
  const sel = rows.filter((r) => r.bucket === bucket && r.pct_ema20 != null).sort((a, b) => a.date.localeCompare(b.date));
  if (sel.length < 40) return { error: "not enough history for analogs" };
  const H = [5, 10, 20];
  const maxH = H[H.length - 1];
  const vec = (r: HistoryRow) => [r.pct_ema10 ?? 50, r.pct_ema20 ?? 50, r.pct_ema50 ?? 50, ((r.n_high - r.n_low) / Math.max(r.n_valid, 1)) * 100 * 2, Math.min(r.vol_ratio ?? 1, 2) * 20];
  const now = sel[sel.length - 1];
  const nv = vec(now);
  const key = `pct_ema${ema}` as "pct_ema20";
  const stKey = `state_ema${ema}` as "state_ema20";
  const cands = sel.slice(0, sel.length - 1 - maxH).map((r, idx) => ({ r, idx, d: Math.hypot(...vec(r).map((x, i) => x - nv[i])) })).sort((a, b) => a.d - b.d);
  const picked: typeof cands = [];
  for (const c of cands) {
    if (picked.every((p) => Math.abs(p.idx - c.idx) >= 7)) picked.push(c);   // one analog per episode, not seven neighbouring days
    if (picked.length >= k) break;
  }
  return {
    as_of: now.date, bucket, ema,
    today: { ...compactRow(now) },
    analogs: picked.map(({ r, idx, d }) => ({
      date: r.date, distance: r1(d), state: r[stKey], pct: r1(r[key]),
      after: Object.fromEntries(H.map((h) => {
        const f = sel[idx + h];
        return [`+${h}d`, { state: f[stKey], pct: r1(f[key]), change_pp: r1((f[key] ?? 0) - (r[key] ?? 0)) }];
      })),
    })),
    caveat: `Archive is only ${sel.length} sessions long; analogs describe breadth, not index returns. Treat as context, not a forecast.`,
  };
}

// ----------------------------------------------------------------------------- themes

interface GroupSummary { name: string; slug: string; [k: string]: unknown }
interface ThemesLatestFile { date: string; bench?: Record<string, unknown>; groups: GroupSummary[]; top_stocks?: unknown; digest: Record<string, unknown>; emerging?: unknown; deteriorating?: unknown; thrusts?: unknown }

const GROUP_KEYS = ["name", "slug", "sector", "score", "quadrant", "rank", "rank_5d", "n_eligible", "pct_ema20", "pct_ema50", "pct_near_high", "ret_1W", "ret_1M", "ret_3M", "rel_1W", "rel_1M", "rel_3M", "vol_exp", "deliv_pct", "deliv_chg", "pct_accum", "pct_distrib", "accum_score"];
const pick = (o: Record<string, unknown>, keys: string[]) => Object.fromEntries(keys.filter((k) => k in o).map((k) => [k, typeof o[k] === "number" ? r2(o[k] as number) : o[k]]));

export async function themeOverview(top: number) {
  const t = await readJson<ThemesLatestFile>(dataPath("themes", "themes_latest.json"));
  if (!t) return { error: "no theme data yet" };
  const quads: Record<string, number> = {};
  for (const g of t.groups) quads[String(g.quadrant)] = (quads[String(g.quadrant)] ?? 0) + 1;
  const strip = (v: unknown): unknown => (Array.isArray(v) ? v.slice(0, top) : v);
  const sf = await readJson<{ sectors: GroupSummary[] }>(dataPath("themes", "themes_sectors.json"));
  const SEC = ["name", "score", "quadrant", "rank", "n_groups", "n_eligible", "ret_1M", "ret_3M", "rel_3M", "pct_ema20", "deliv_pct", "pct_accum", "pct_distrib"];
  const secs = (sf?.sectors ?? []).filter((s) => typeof s.score === "number").sort((a, b) => (b.score as number) - (a.score as number));
  return {
    date: t.date, benchmark: t.bench?.label ?? "All theme stocks (equal-weight)", n_groups: t.groups.length, quadrant_counts: quads,
    sectors: sf ? { strongest: secs.slice(0, 5).map((s) => pick(s, SEC)), weakest: secs.slice(-4).reverse().map((s) => pick(s, SEC)), note: "A sector is an equal-weight index of all stocks in its groups, scored like a group." } : null,
    market_state: t.digest?.market_state, leaders: strip(t.digest?.leaders), worst_groups: strip(t.digest?.worst_groups),
    emerging: strip(t.digest?.emerging ?? t.emerging), deteriorating: strip(t.digest?.deteriorating ?? t.deteriorating),
    breadth_thrusts: strip(t.digest?.thrusts ?? t.thrusts), top_stocks: strip(t.digest?.top_stocks),
  };
}

export async function findGroup(q: string): Promise<GroupSummary | null> {
  const t = await readJson<ThemesLatestFile>(dataPath("themes", "themes_latest.json"));
  if (!t) return null;
  const s = q.trim().toLowerCase();
  return t.groups.find((g) => g.slug === s) ?? t.groups.find((g) => g.name.toLowerCase() === s) ?? t.groups.find((g) => g.name.toLowerCase().includes(s) || g.slug.includes(s.replace(/\s+/g, "-"))) ?? null;
}

export async function themeGroup(q: string, stocks: number) {
  const g = await findGroup(q);
  if (!g) return { error: `no theme group matches "${q}"` };
  const d = await readJson<{ summary: Record<string, unknown>; stocks: Record<string, unknown>[]; dates: string[]; ratio: (number | null)[]; momentum: (number | null)[]; score: (number | null)[]; pct_ema20: (number | null)[] }>(dataPath("themes", "groups", `${g.slug}.json`));
  if (!d) return { error: "group detail missing" };
  const tail = <T,>(a: T[], n: number) => a.slice(-n);
  const rows = [...d.stocks].sort((a, b) => ((b.rs as number) ?? 0) - ((a.rs as number) ?? 0));
  const SK = ["symbol", "role", "close", "ret_1d", "ret_5d", "ret_21d", "ret_63d", "rs", "rel_group_21d", "rel_vol", "from_high", "above_ema20", "above_ema50", "tv_cr", "liquid", "deliv_pct", "accum_score", "accum", "distrib"];
  return {
    group: pick(d.summary, GROUP_KEYS), leaders_in_group: d.summary.leaders,
    stocks: rows.slice(0, stocks).map((s) => pick(s, SK)), n_stocks: rows.length,
    recent: { dates: tail(d.dates, 10), score: tail(d.score, 10).map(r1), pct_ema20: tail(d.pct_ema20, 10).map(r1), rs_ratio: tail(d.ratio, 10).map(r2), rs_momentum: tail(d.momentum, 10).map(r2) },
  };
}

// ----------------------------------------------------------------------------- screener

let cache: { stamp: string; data: ScreenerData; ix: Indexed } | null = null;

export async function screener(): Promise<{ data: ScreenerData; ix: Indexed } | null> {
  const data = await readJson<ScreenerData>(dataPath("screener", "screener_latest.json"));
  if (!data) return null;
  if (cache?.stamp === data.generated_at) return cache;
  cache = { stamp: data.generated_at, data, ix: indexData(data) };
  return cache;
}

const STOCK_FIELDS = [
  "bucket", "group", "close", "ret_1d", "ret_1w", "ret_1m", "ret_3m", "ret_6m", "ret_12m", "tv_20d_cr", "atr_pct_14d", "rel_vol", "rs_rating", "trend_template_score",
  "high_52w_dist", "high_52w_days", "low_52w_dist", "rsi_14d", "adx_14d", "macd_bull_chg", "above_sma200", "minervini_pass", "breakout_window", "bb_squeeze", "vcp_tight",
  "vol_dryup", "pullback_ema20", "alpha_mkt_3m", "alpha_n500_3m", "alpha_n500_1y", "alpha_ind_3m", "ext_atr", "gc_50_200d", "dc_50_200d",
  "gap_last_pct", "gap_last_days", "gap_up_unfilled", "gap_up_filled", "base_depth_pct", "base_len_weeks", "base_constructive", "updown_days_50d",
  // margin trading (MTF) book, NSE only
  "mtf_age", "mtf_amt_cr", "mtf_chg_1d_pct", "mtf_chg_5d_pct", "mtf_chg_20d_pct", "mtf_days", "mtf_pct_mcap", "mtf_up_price_flat",
  // delivery and accumulation, size, circuit / surveillance, F&O positioning
  "sector", "industry", "deliv_pct", "deliv_pct_avg50", "deliv_pct_chg", "deliv_trend", "deliv_qty_rel", "deliv_updown_20d", "deliv_flow_20d", "accum_days_20d", "dist_days_20d",
  "accum_score", "accum_flag", "silent_accum", "distrib_flag", "deliv_spike_up", "deliv_spike_down",
  "mcap_cr", "ffmc_cr", "ff_pct", "impact_cost", "margin_pct", "band_pct", "upper_circuit", "lower_circuit", "circuit_hits_20d", "t2t", "asm_lt_stage", "asm_st_stage", "gsm_flag", "surveilled",
  "in_fno", "fno_oi_val_cr", "fno_oi_chg_pct", "fno_oi_chg_5d_pct", "fno_long_buildup", "fno_short_buildup", "fno_short_covering", "fno_long_unwinding", "fno_pcr", "fno_atm_iv", "fno_iv_pctile", "fno_carry_pct", "fno_mwpl_pct", "fno_banned",
];

export async function stockSnapshot(symbol: string, peers: number) {
  const s = await screener();
  if (!s) return { error: "no screener data yet" };
  const sym = symbol.trim().toUpperCase();
  const row = s.data.rows.find((r) => r[s.ix.col.symbol] === sym);
  if (!row) return { error: `${sym} is not in the screener universe` };
  const val = (r: Cell[], k: string) => (k in s.ix.col ? r[s.ix.col[k]] : undefined);
  const one = (r: Cell[], keys: string[]) => Object.fromEntries(keys.filter((k) => k in s.ix.col).map((k) => [k, typeof r[s.ix.col[k]] === "number" ? r2(r[s.ix.col[k]] as number) : r[s.ix.col[k]]]));
  const group = val(row, "group");
  const mates = s.data.rows
    .filter((r) => val(r, "group") === group && r !== row && val(r, "traded_today") === 1)
    .sort((a, b) => ((val(b, "rs_rating") as number) ?? 0) - ((val(a, "rs_rating") as number) ?? 0))
    .slice(0, peers)
    .map((r) => one(r, ["symbol", "close", "ret_1m", "ret_3m", "rs_rating", "high_52w_dist", "rel_vol"]));
  return { date: s.data.date, symbol: sym, ...one(row, ["symbol", ...STOCK_FIELDS]), peers_in_group: mates, bench: Object.fromEntries(Object.entries(s.data.bench).map(([k, b]) => [k, { label: b.label, returns: b.returns }])) };
}

export async function searchFields(q: string, limit = 20) {
  const s = await screener();
  if (!s) return { error: "no screener data yet" };
  const terms = q.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const scored = s.data.fields.map((f) => {
    const hay = `${f.key} ${f.label} ${f.group} ${f.desc}`.toLowerCase();
    return { f, score: terms.reduce((n, t) => n + (hay.includes(t) ? 1 : 0) + (f.key.includes(t) || f.label.toLowerCase().includes(t) ? 1 : 0), 0) };
  }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score).slice(0, limit);
  return scored.map(({ f }) => ({ key: f.key, label: f.label, unit: f.unit, kind: f.kind, desc: f.desc }));
}

export interface ScanSpec {
  match: "all" | "any";
  conditions: { field: string; op: Condition["op"]; value?: number | null; value2?: number | null; vsField?: string | null; mult?: number | null }[];
  buckets?: string[]; group?: string | null; minTv?: number | null;
}

/** Validate a model-written scan against the real field list; returns the UI Scan plus a list of problems. */
export function buildScan(spec: ScanSpec, ix: Indexed, data: ScreenerData): { scan: Scan; problems: string[] } {
  const problems: string[] = [];
  const conditions: Condition[] = [];
  spec.conditions.forEach((c, i) => {
    if (!(c.field in ix.field)) { problems.push(`unknown field "${c.field}"`); return; }
    if (c.vsField && !(c.vsField in ix.field)) { problems.push(`unknown comparison field "${c.vsField}"`); return; }
    if (!c.vsField && c.value == null) { problems.push(`condition on ${c.field} has no value`); return; }
    conditions.push({
      id: `ai${Date.now().toString(36)}${i}`, field: c.field, op: c.op,
      value: c.value == null ? "" : String(c.value), value2: c.value2 == null ? "" : String(c.value2),
      vsField: c.vsField ?? null, mult: String(c.mult ?? 1),
    });
  });
  const group = spec.group && ix.groups.includes(spec.group) ? spec.group : "";
  if (spec.group && !group) problems.push(`unknown theme group "${spec.group}"`);
  const buckets = (spec.buckets ?? []).filter((b) => ["LARGECAP", "MIDCAP", "SMALLCAP", "MICROCAP", "NANOCAP"].includes(b));
  void data;
  return { scan: { match: spec.match, conditions, universe: { buckets, group, minTv: String(spec.minTv ?? 1), tradedOnly: true, breadthOnly: false, cleanOnly: true } }, problems };
}

export async function runSpec(spec: ScanSpec, limit: number) {
  const s = await screener();
  if (!s) return { error: "no screener data yet" };
  const { scan, problems } = buildScan(spec, s.ix, s.data);
  const hits = runScan(s.data, s.ix, scan);
  const rs = s.ix.col.rs_rating, sym = s.ix.col.symbol, grp = s.ix.col.group, cl = s.ix.col.close;
  const top = hits.map((i) => s.data.rows[i]).sort((a, b) => ((b[rs] as number) ?? 0) - ((a[rs] as number) ?? 0)).slice(0, limit);
  return { matches: hits.length, problems, top_by_rs: top.map((r) => ({ symbol: r[sym], group: r[grp], close: r[cl], rs_rating: r[rs] })), scan };
}


// ----------------------------------------------------------------------------- futures & options

interface FnoRow { symbol: string; [k: string]: unknown }
interface FnoLatestFile {
  date: string | null; buildup_counts: Record<string, number>; expiries: unknown; indices: FnoRow[]; stocks: FnoRow[];
  mwpl: { symbol: string; usage_pct: number | null; banned: boolean; limit: string }[]; mwpl_date: string | null; ban_history: { date: string; banned: string[] }[];
}
interface FnoPartFile { dates: string[]; series: Record<string, Record<string, (number | null)[]>> }
interface FnoHistFile { market: { dates: string[]; buildup: Record<string, number[]>; median_atm_iv: (number | null)[]; median_pcr: (number | null)[]; stock_fut_oi_val_cr: (number | null)[] } }

const FNO_KEYS = ["symbol", "spot", "fut_ret_pct", "buildup", "fut_oi_val_cr", "fut_oi_chg_pct", "oi_chg_5d_pct", "pcr_oi", "atm_iv", "iv_pctile", "iv_skew", "basis_pct", "carry_ann_pct",
  "rollover_pct", "max_pain", "call_wall", "put_wall", "call_add_strike", "put_add_strike", "opt_expiry", "opt_dte", "mwpl_usage_pct", "banned"];
const fnoPick = (r: FnoRow) => pick(r, FNO_KEYS);

export async function fnoOverview(top: number) {
  const d = await readJson<FnoLatestFile>(dataPath("fno", "fno_latest.json"));
  if (!d?.date) return { error: "no F&O data yet" };
  const [part, hist, scr] = await Promise.all([readJson<FnoPartFile>(dataPath("fno", "fno_participants.json")), readJson<FnoHistFile>(dataPath("fno", "fno_history.json")), screener()]);
  const col = scr?.ix.col;
  const rowOf = new Map<string, Cell[]>();
  if (scr && col) scr.data.rows.forEach((r) => rowOf.set(r[col.symbol] as string, r));
  const cell = (sym: string, k: string) => { const r = rowOf.get(sym); return r && col && k in col ? r[col[k]] : null; };
  const valued = d.stocks.filter((r) => typeof r.fut_oi_val_cr === "number" && (r.fut_oi_val_cr as number) >= 100 && r.buildup);
  const by = (b: string) => valued.filter((r) => r.buildup === b).sort((a, c) => Math.abs((c.fut_oi_chg_pct as number) ?? 0) - Math.abs((a.fut_oi_chg_pct as number) ?? 0)).slice(0, top)
    .map((r) => ({ ...fnoPick(r), sector: cell(r.symbol, "sector"), accum_score: cell(r.symbol, "accum_score"), accum_flag: cell(r.symbol, "accum_flag"), distrib_flag: cell(r.symbol, "distrib_flag") }));
  const flow = new Map<string, number>();
  for (const r of d.stocks) {
    if (!r.buildup || typeof r.fut_oi_val_cr !== "number" || typeof r.fut_oi_chg_pct !== "number") continue;
    const g = r.fut_oi_chg_pct / 100, delta = Math.abs(r.fut_oi_val_cr * g / (1 + g));
    const sec = (cell(r.symbol, "sector") as string | null) || "Other";
    flow.set(sec, (flow.get(sec) ?? 0) + (r.buildup === "LB" || r.buildup === "SC" ? 1 : -1) * delta);
  }
  const sectors = Array.from(flow.entries()).map(([sector, v]) => ({ sector, net_oi_flow_cr: Math.round(v) })).sort((a, b) => b.net_oi_flow_cr - a.net_oi_flow_cr);
  const last = (a: (number | null)[] | undefined, n = 1) => (a ? a[a.length - n] ?? null : null);
  const participants = part ? Object.fromEntries(Object.entries(part.series).map(([who, s]) => [who, {
    idx_fut_long_pct_now: last(s.idx_fut_long_pct), idx_fut_long_pct_5d_ago: last(s.idx_fut_long_pct, 6), idx_fut_net_now: last(s.idx_fut_net), idx_fut_net_5d_ago: last(s.idx_fut_net, 6),
    stk_fut_net_now: last(s.stk_fut_net), idx_call_net: last(s.idx_call_net), idx_put_net: last(s.idx_put_net),
  }])) : null;
  const m = hist?.market, k = m ? m.dates.length : 0;
  return {
    date: d.date, buildup_counts_today: d.buildup_counts, expiries: d.expiries,
    indices: d.indices.filter((r) => ["NIFTY", "BANKNIFTY", "FINNIFTY", "MIDCPNIFTY", "NIFTYNXT50"].includes(r.symbol)).map(fnoPick),
    top_by_buildup: { long_buildup: by("LB"), short_buildup: by("SB"), short_covering: by("SC"), long_unwinding: by("LU") },
    sector_flow_cr: { strongest: sectors.slice(0, 4), weakest: sectors.slice(-4).reverse() },
    participants_oi: participants,
    market_pulse_last_10: m ? { dates: m.dates.slice(-10), buildup: Object.fromEntries(Object.entries(m.buildup).map(([b, a]) => [b, a.slice(-10)])), median_atm_iv: m.median_atm_iv.slice(-10).map(r1), median_pcr: m.median_pcr.slice(-10).map(r2), sessions: k } : null,
    ban: { date: d.mwpl_date, in_ban: d.mwpl.filter((r) => r.banned).map((r) => r.symbol), near_limit: d.mwpl.filter((r) => !r.banned && (r.usage_pct ?? 0) >= 80).map((r) => ({ symbol: r.symbol, usage_pct: r.usage_pct })) },
    notes: "OI is end-of-day. Build-up compares near-month futures price change with total futures OI change. PCR/walls/IV use the nearest expiry with a trading day left; index values jump when the weekly expiry rolls.",
  };
}

export async function fnoUnderlying(symbol: string) {
  const sym = symbol.trim().toUpperCase();
  const d = await readJson<FnoLatestFile>(dataPath("fno", "fno_latest.json"));
  if (!d?.date) return { error: "no F&O data yet" };
  const row = d.stocks.find((r) => r.symbol === sym) ?? d.indices.find((r) => r.symbol === sym);
  if (!row) return { error: `${sym} is not in the F&O segment` };
  const py = await runPython(["export-fno", sym, "--n", "30"], 60_000);
  let hist: Record<string, unknown> = {}, chain: Record<string, unknown> = {};
  if (py.code === 0) { try { const j = JSON.parse(py.stdout); hist = j.history ?? {}; chain = j.chain ?? {}; } catch { /* leave empty */ } }
  const tail = (k: string, n = 10) => (Array.isArray(hist[k]) ? (hist[k] as unknown[]).slice(-n).map((v) => (typeof v === "number" ? r2(v) : v)) : null);
  const strikes = (Array.isArray(chain.strikes) ? chain.strikes : []) as { strike: number; ce_oi: number; ce_chg: number; pe_oi: number; pe_chg: number }[];
  const top = (k: "ce_oi" | "pe_oi" | "ce_chg" | "pe_chg") => [...strikes].sort((a, b) => b[k] - a[k]).slice(0, 3).map((s) => ({ strike: s.strike, [k]: s[k] }));
  const stock = await stockSnapshot(sym, 0);
  return {
    date: d.date, symbol: sym, today: fnoPick(row),
    last_10_sessions: { dates: tail("dates"), spot: tail("spot"), fut_oi_val_cr: tail("fut_oi_val_cr"), fut_oi_chg_pct: tail("fut_oi_chg_pct"), buildup: tail("buildup"), pcr_oi: tail("pcr_oi"), atm_iv: tail("atm_iv"), basis_pct: tail("basis_pct"), rollover_pct: tail("rollover_pct") },
    iv_percentile_1y: hist.iv_pctile ?? null, lot_size: chain.lot ?? hist.lot ?? null,
    chain: { expiry: chain.expiry, dte: chain.dte, pcr_oi: chain.pcr_oi, max_pain: chain.max_pain, largest_call_oi: top("ce_oi"), largest_put_oi: top("pe_oi"), fresh_call_writing: top("ce_chg"), fresh_put_writing: top("pe_chg") },
    futures_term: chain.term ?? null,
    mwpl_last_5: Array.isArray(hist.mwpl) ? (hist.mwpl as unknown[]).slice(-5) : null,
    cash_market: "error" in stock ? null : stock,
  };
}
