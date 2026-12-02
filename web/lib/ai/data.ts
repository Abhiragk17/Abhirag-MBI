import "server-only";
import { dataPath, loadHistory, readJson } from "@/lib/server";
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
interface ThemesLatestFile { date: string; groups: GroupSummary[]; top_stocks?: unknown; digest: Record<string, unknown>; emerging?: unknown; deteriorating?: unknown; thrusts?: unknown }

const GROUP_KEYS = ["name", "slug", "score", "quadrant", "rank", "rank_5d", "n_eligible", "pct_ema20", "pct_ema50", "pct_near_high", "ret_1W", "ret_1M", "ret_3M", "rel_1W", "rel_1M", "rel_3M", "vol_exp"];
const pick = (o: Record<string, unknown>, keys: string[]) => Object.fromEntries(keys.filter((k) => k in o).map((k) => [k, typeof o[k] === "number" ? r2(o[k] as number) : o[k]]));

export async function themeOverview(top: number) {
  const t = await readJson<ThemesLatestFile>(dataPath("themes", "themes_latest.json"));
  if (!t) return { error: "no theme data yet" };
  const quads: Record<string, number> = {};
  for (const g of t.groups) quads[String(g.quadrant)] = (quads[String(g.quadrant)] ?? 0) + 1;
  const strip = (v: unknown): unknown => (Array.isArray(v) ? v.slice(0, top) : v);
  return {
    date: t.date, n_groups: t.groups.length, quadrant_counts: quads,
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
  const SK = ["symbol", "role", "close", "ret_1d", "ret_5d", "ret_21d", "ret_63d", "rs", "rel_group_21d", "rel_vol", "from_high", "above_ema20", "above_ema50", "tv_cr", "liquid"];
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
  "vol_dryup", "pullback_ema20", "alpha_mkt_3m", "ext_atr", "gc_50_200d", "dc_50_200d",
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
