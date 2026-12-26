// Types, filter engine, presets and saved scans for the Scanner page. Filtering runs in the browser
// over the columnar table written by `python -m mbi screener`.

export interface ScreenField {
  key: string; label: string; group: string; unit: string; desc: string; kind: "num" | "flag"; dec: number;
}
export type Cell = string | number | null;
export interface ScreenerData {
  generated_at: string; date: string | null; archive_start: string; n_sessions: number; n_stocks: number;
  bench: Record<string, { label: string; members: number | null; returns: Record<string, number | null> }>;
  fields: ScreenField[]; columns: string[]; rows: Cell[][]; error?: string;
}

export type Op = ">" | ">=" | "<" | "<=" | "=" | "between";
export const OPS: { value: Op; label: string }[] = [
  { value: ">=", label: "≥" }, { value: ">", label: ">" }, { value: "<=", label: "≤" },
  { value: "<", label: "<" }, { value: "=", label: "=" }, { value: "between", label: "between" },
];

export interface Condition {
  id: string; field: string; op: Op;
  value: string; value2: string;          // text so half-typed numbers survive re-renders
  vsField: string | null; mult: string;   // compare against another field × multiplier instead of a number
  pct?: string;                           // breakout window only: "% within the 52W high" (absent/blank = 3)
}
export interface Universe {
  buckets: string[]; group: string; minTv: string; tradedOnly: boolean; breadthOnly: boolean; cleanOnly: boolean;
}
export interface Scan { match: "all" | "any"; conditions: Condition[]; universe: Universe }

export const BUCKET_ORDER = ["LARGECAP", "MIDCAP", "SMALLCAP", "MICROCAP", "NANOCAP"];
export const DEFAULT_UNIVERSE: Universe = { buckets: [], group: "", minTv: "1", tradedOnly: true, breadthOnly: false, cleanOnly: true };

let seq = 0;
export const newId = () => `c${Date.now().toString(36)}${(seq++).toString(36)}`;
export const blankCondition = (field = "rsi_14d"): Condition => ({ id: newId(), field, op: ">=", value: "", value2: "", vsField: null, mult: "1" });
export const emptyScan = (): Scan => ({ match: "all", conditions: [], universe: { ...DEFAULT_UNIVERSE } });

// ----------------------------------------------------------------------------- engine

export interface Indexed { col: Record<string, number>; field: Record<string, ScreenField>; groups: string[] }

export function indexData(d: ScreenerData): Indexed {
  const col: Record<string, number> = {};
  d.columns.forEach((c, i) => { col[c] = i; });
  const field: Record<string, ScreenField> = {};
  d.fields.forEach((f) => { field[f.key] = f; });
  const gi = col.group;
  const groups = Array.from(new Set(d.rows.map((r) => r[gi]).filter((g): g is string => typeof g === "string"))).sort();
  return { col, field, groups };
}

const num = (s: string): number | null => (s.trim() === "" || Number.isNaN(Number(s)) ? null : Number(s));

/** A condition with nothing to compare against is ignored (not "match nothing"). */
export function isActive(c: Condition, ix: Indexed): boolean {
  if (!(c.field in ix.col)) return false;
  if (c.vsField) return c.vsField in ix.col && num(c.mult) != null;
  return c.op === "between" ? num(c.value) != null && num(c.value2) != null : num(c.value) != null;
}

export const BREAKOUT_PCT = 3;

/** "8", "8%" or "2,5" as a number; null when blank or unusable (negative, not a number). */
export function parsePct(s: string | undefined): number | null {
  const p = num((s ?? "").replace("%", "").replace(",", "."));
  return p != null && p >= 0 ? p : null;
}

/** The breakout window's own "% within the 52W high"; null means the built-in 3%. */
export function breakoutPct(c: Condition, ix: Indexed): number | null {
  if (c.field !== "breakout_window" || !("breakout_momentum" in ix.col)) return null;
  return parsePct(c.pct);
}

/** Fields a condition adds to the results table. With a custom % the stored 3% flag would contradict the rows. */
export const conditionColumns = (c: Condition, ix: Indexed) => (breakoutPct(c, ix) != null ? ["high_52w_dist"] : [c.field, c.vsField ?? ""]);

function test(c: Condition, row: Cell[], ix: Indexed): boolean {
  const pct = breakoutPct(c, ix);
  if (pct != null) {
    const dist = row[ix.col.high_52w_dist];
    const hit = row[ix.col.breakout_momentum] === 1 && typeof dist === "number" && dist <= pct;
    return Number(hit) === num(c.value);
  }
  const l = row[ix.col[c.field]];
  if (typeof l !== "number") return false;
  if (c.op === "between") {
    const a = num(c.value)!, b = num(c.value2)!;
    return l >= Math.min(a, b) && l <= Math.max(a, b);
  }
  let r: number;
  if (c.vsField) {
    const o = row[ix.col[c.vsField]];
    if (typeof o !== "number") return false;
    r = o * num(c.mult)!;
  } else r = num(c.value)!;
  switch (c.op) {
    case ">": return l > r;
    case ">=": return l >= r;
    case "<": return l < r;
    case "<=": return l <= r;
    default: return Math.abs(l - r) < 1e-9;
  }
}

/** Row indices that pass the universe filters and the conditions. */
export function runScan(d: ScreenerData, ix: Indexed, scan: Scan): number[] {
  const u = scan.universe;
  const active = scan.conditions.filter((c) => isActive(c, ix));
  const bi = ix.col.bucket, gi = ix.col.group, ti = ix.col.tv_20d_cr, tdi = ix.col.traded_today, bri = ix.col.in_breadth, ji = ix.col.jump_1y;
  const minTv = num(u.minTv) ?? 0;
  const out: number[] = [];
  d.rows.forEach((row, i) => {
    if (u.buckets.length && !u.buckets.includes(row[bi] as string)) return;
    if (u.group && row[gi] !== u.group) return;
    if (minTv > 0 && !(typeof row[ti] === "number" && (row[ti] as number) >= minTv)) return;
    if (u.tradedOnly && row[tdi] !== 1) return;
    if (u.breadthOnly && row[bri] !== 1) return;
    if (u.cleanOnly !== false && row[ji] === 1) return;      // saved scans from before this option default to clean
    if (active.length) {
      const ok = scan.match === "all" ? active.every((c) => test(c, row, ix)) : active.some((c) => test(c, row, ix));
      if (!ok) return;
    }
    out.push(i);
  });
  return out;
}

// ----------------------------------------------------------------------------- formatting

export function fmtCell(f: ScreenField | undefined, v: Cell): string {
  if (v == null) return "–";
  if (typeof v === "string") return v;
  if (!f) return String(v);
  if (f.kind === "flag") return v ? "✓" : "–";
  if (f.key === "volume" || f.unit === "#") return Math.round(v).toLocaleString("en-IN");
  if (f.dec === 0) return String(Math.round(v));
  const s = v.toLocaleString("en-IN", { minimumFractionDigits: f.dec, maximumFractionDigits: f.dec });
  return f.unit === "%" || f.unit === "pp" ? `${v > 0 && /^(ret_|alpha_|crs_|gap_open)/.test(f.key) ? "+" : ""}${s}` : s;
}

/** Colour a value green/red when its sign means something (returns, alpha, CRS, distance from an average). */
export function signColor(f: ScreenField | undefined, v: Cell): string | undefined {
  if (!f || typeof v !== "number" || v === 0) return undefined;
  if (!/^(ret_|alpha_|crs_|gap_open|macd_hist|.*(sma|ema)_.*_dist$)/.test(f.key)) return undefined;
  return v > 0 ? "var(--good-text)" : "var(--critical)";
}

export const DEFAULT_COLUMNS = ["close", "ret_1d", "ret_1m", "rel_vol", "rsi_14d", "high_52w_dist", "rs_rating"];

// ----------------------------------------------------------------------------- presets

const C = (field: string, op: Op, value: string, extra: Partial<Condition> = {}): Condition =>
  ({ id: newId(), field, op, value, value2: "", vsField: null, mult: "1", ...extra });
const VS = (field: string, op: Op, vsField: string, mult = "1"): Condition => C(field, op, "", { vsField, mult });

export interface Preset { id: string; label: string; desc: string; match?: "all" | "any"; build: () => Condition[] }
export const PRESETS: Preset[] = [
  { id: "breakout", label: "52W high breakout zone", desc: "Within 3% of the 52-week high with momentum aligned (the Breakout Window flag), on above-average volume.",
    build: () => [C("breakout_window", "=", "1"), C("rel_vol", ">=", "1")] },
  { id: "fresh-high", label: "Fresh 52W high", desc: "Made a new 52-week high in the last 5 sessions.", build: () => [C("high_52w_days", "<=", "5"), C("rs_rating", ">=", "60")] },
  { id: "minervini", label: "Trend template + RS 70", desc: "All eight Minervini-style trend checks pass and the RS rating is 70+.", build: () => [C("minervini_pass", "=", "1")] },
  { id: "leaders", label: "Market leaders", desc: "RS rating 80+, beating the market over 3 months, above SMA 50D.", build: () => [C("rs_rating", ">=", "80"), C("alpha_mkt_3m", ">", "0"), VS("close", ">", "sma_50d")] },
  { id: "momentum", label: "Strong momentum", desc: "RSI 60+, ADX 25+ (a real trend) and above the 200-day SMA.", build: () => [C("rsi_14d", ">=", "60"), C("adx_14d", ">=", "25"), C("above_sma200", "=", "1")] },
  { id: "golden", label: "Fresh golden cross", desc: "50D SMA crossed above the 200D SMA within the last 5 sessions.", build: () => [C("gc_50_200d", "<=", "5")] },
  { id: "death", label: "Fresh death cross", desc: "50D SMA crossed below the 200D SMA within the last 5 sessions.", build: () => [C("dc_50_200d", "<=", "5")] },
  { id: "macd", label: "Fresh MACD bullish cross", desc: "The MACD line crossed above its signal line within the last 3 sessions.", build: () => [C("macd_bull_chg", "<=", "3")] },
  { id: "vstop-up", label: "Daily VSTOP flipped up", desc: "The daily volatility stop (14D, 2x) flipped to an uptrend in the last 3 sessions.", build: () => [C("vstop_d14_2p0_up", "=", "1"), C("vstop_d14_2p0_chg", "<=", "3")] },
  { id: "pullback", label: "Pullback to EMA20 in an uptrend", desc: "Close > SMA50 > SMA200 and today's range touched EMA20.", build: () => [C("pullback_ema20", "=", "1")] },
  { id: "vol-up", label: "Volume surge on an up day", desc: "Relative volume 2x+ with a higher close: accumulation.", build: () => [C("vol_surge_up", "=", "1")] },
  { id: "squeeze", label: "Bollinger squeeze", desc: "Volatility compressed to the lowest 20% of its recent range, and above the 200D SMA.", build: () => [C("bb_squeeze", "=", "1"), C("above_sma200", "=", "1")] },
  { id: "vcp", label: "Tight & quiet base (VCP-like)", desc: "Range contracting, volume dried up, within 15% of the 52W high and above the 200D SMA.",
    build: () => [C("vcp_tight", "<=", "0.6"), C("vol_dryup", "=", "1"), C("high_52w_dist", "<=", "15"), C("above_sma200", "=", "1")] },
  { id: "gap", label: "Gap-up with volume", desc: "Opened 2%+ above the previous close on 1.5x relative volume.", build: () => [C("gap_up", "=", "1"), C("rel_vol", ">=", "1.5")] },
  { id: "oversold", label: "Oversold bounce", desc: "RSI 35 or lower, but today closed higher.", build: () => [C("rsi_14d", "<=", "35"), C("streak", ">=", "1")] },
  { id: "accum", label: "Accumulation (delivery-backed)", desc: "Accumulation score 65+ (delivered volume on up days that close near the high) with the close above SMA 50D.",
    build: () => [C("accum_flag", "=", "1"), VS("close", ">", "sma_50d")] },
  { id: "silent-accum", label: "Silent accumulation", desc: "Delivery trending up while price went nowhere (under 8% in a month), within 25% of the 52W high.",
    build: () => [C("silent_accum", "=", "1"), C("high_52w_dist", "<=", "25")] },
  { id: "deliv-spike", label: "Delivery spike on an up day", desc: "Delivered quantity 2x its 20-day average on an up close, delivery % at or above its 50-day norm.",
    build: () => [C("deliv_spike_up", "=", "1")] },
  { id: "breakout-deliv", label: "Breakout backed by delivery", desc: "In the 52W-high breakout zone with delivery % at least 5 points above its 50-day norm.",
    build: () => [C("breakout_window", "=", "1"), C("deliv_pct_chg", ">=", "5")] },
  { id: "distrib", label: "Distribution (delivery-backed)", desc: "Accumulation score 20 or less with 3+ distribution days: holders selling on heavy delivery.",
    build: () => [C("distrib_flag", "=", "1")] },
  { id: "surveilled", label: "Under surveillance", desc: "ASM, GSM or trade-for-trade applies: wider margins and restrictions, often thin and volatile.",
    build: () => [C("surveilled", "=", "1")] },
  { id: "circuit-up", label: "Closed at upper circuit", desc: "Closed at the upper price band today.", build: () => [C("upper_circuit", "=", "1")] },
  { id: "fno-long-accum", label: "F&O long build-up + delivery accumulation", desc: "Futures show a long build-up today and delivery agrees (accumulation score 65+).",
    build: () => [C("fno_long_buildup", "=", "1"), C("accum_flag", "=", "1")] },
  { id: "fno-cover", label: "F&O short covering on volume", desc: "Futures price up while open interest fell (shorts closing), on 1.5x relative volume.",
    build: () => [C("fno_short_covering", "=", "1"), C("rel_vol", ">=", "1.5")] },
  { id: "fno-cheap-squeeze", label: "Cheap options + Bollinger squeeze", desc: "Implied volatility in the lowest 20% of its year while price volatility is compressed: options are cheap before a possible move.",
    build: () => [C("fno_iv_pctile", "<=", "20"), C("bb_squeeze", "=", "1")] },
  { id: "fno-near-ban", label: "Near the F&O ban", desc: "80%+ of the market-wide position limit in use. At 95% fresh positions are blocked.", build: () => [C("fno_mwpl_pct", ">=", "80")] },
  { id: "gap-hold", label: "Gap-up still holding", desc: "Gapped up 2%+ within the last 15 sessions and has not traded back to the pre-gap close, with RS rating 60+.",
    build: () => [C("gap_up_unfilled", "=", "1"), C("gap_last_days", "<=", "15"), C("rs_rating", ">=", "60")] },
  { id: "base-near-high", label: "Constructive base near the high", desc: "A 5+ week base no deeper than 35% with the close within 15% of the 52-week high, and RS rating 70+.",
    build: () => [C("base_constructive", "=", "1"), C("rs_rating", ">=", "70")] },
  { id: "beat-nifty500", label: "Beating the Nifty 500 (3M, 6M, 1Y)", desc: "Outperforming NSE's real Nifty 500 over all three periods: consistent relative leadership.",
    build: () => [C("alpha_n500_3m", ">", "0"), C("alpha_n500_6m", ">", "0"), C("alpha_n500_1y", ">", "0")] },
  { id: "steady-buying", label: "Persistent buying (up/down days)", desc: "At least 1.5 up closes for every down close over 50 sessions, above the 50D SMA.",
    build: () => [C("updown_days_50d", ">=", "1.5"), VS("close", ">", "sma_50d")] },
  { id: "mtf-flat", label: "MTF rising, price flat", desc: "The margin trading book (Rs 5 crore+) rose 15%+ in 20 sessions while the price moved 5% or less.",
    build: () => [C("mtf_up_price_flat", "=", "1")] },
  { id: "extended", label: "Extended (pullback risk)", desc: "More than 8 ATRs above the 50D SMA.", build: () => [C("ext_atr_50", ">=", "8")] },
];

// ----------------------------------------------------------------------------- saved scans (per browser)

const KEY = "mbi.scans.v1";
export interface Saved { name: string; scan: Scan; columns: string[] }
export function loadSaved(): Saved[] {
  try { const v = JSON.parse(localStorage.getItem(KEY) ?? "[]"); return Array.isArray(v) ? v : []; } catch { return []; }
}
export function storeSaved(list: Saved[]) {
  try { localStorage.setItem(KEY, JSON.stringify(list)); } catch { /* storage unavailable */ }
}

// ----------------------------------------------------------------------------- sorting and shared loading

export type Sort = { key: string; dir: 1 | -1 };
const TEXT_KEYS = new Set(["symbol", "bucket", "group", "sector", "industry"]);

/** Hit row indexes ordered by `sort`; empty values always last. Shared by the table and the chart grid. */
export function sortHits(data: ScreenerData, ix: Indexed, hits: number[], sort: Sort): number[] {
  const ci = ix.col[sort.key];
  if (ci == null) return hits;
  const text = typeof data.rows[0]?.[ci] === "string" || TEXT_KEYS.has(sort.key);
  return [...hits].sort((a, b) => {
    const va = data.rows[a][ci], vb = data.rows[b][ci];
    if (va == null && vb == null) return 0;
    if (va == null) return 1;
    if (vb == null) return -1;
    const d = text ? String(va).localeCompare(String(vb)) : (va as number) - (vb as number);
    return d * sort.dir;
  });
}
export const defaultDir = (key: string): 1 | -1 => (TEXT_KEYS.has(key) ? 1 : -1);

let screenerP: { v: number; p: Promise<ScreenerData | null> } | null = null;
/** One shared fetch of the screener table for components outside the Scanner page (preview, palette, watchlist). */
export function loadScreener(version = 0): Promise<ScreenerData | null> {
  if (!screenerP || screenerP.v !== version) {
    const p = fetch("/api/screener", { cache: "no-store" })
      .then((r) => (r.ok ? (r.json() as Promise<ScreenerData>) : null))
      .catch(() => null);
    screenerP = { v: version, p };
    void p.then((d) => { if (!d && screenerP?.p === p) screenerP = null; }); // don't cache a miss
  }
  return screenerP.p;
}

// ----------------------------------------------------------------------------- column views (results tabs)

/** Curated column sets for the Scanner's result tabs. Keys missing from the data are skipped. */
export const COLUMN_VIEWS: { id: string; label: string; keys: string[] }[] = [
  { id: "performance", label: "Performance", keys: ["close", "ret_1d", "ret_1w", "ret_1m", "ret_3m", "ret_6m", "ret_12m", "atr_pct_14d", "tv_20d_cr"] },
  { id: "highs", label: "Highs & lows", keys: ["close", "high_13w_dist", "high_26w_dist", "high_52w_dist", "high_52w_days", "low_52w_dist", "range_pos_52w", "high_ath_dist", "new_high_20d"] },
  { id: "momentum", label: "Momentum", keys: ["close", "rsi_14d", "rsi_14w", "macd_hist", "adx_14d", "plus_di_14d", "minus_di_14d", "stoch_k_14d"] },
  { id: "rs", label: "Relative strength", keys: ["rs_rating", "crs_mkt_50d", "crs_mkt_52w", "alpha_mkt_1m", "alpha_mkt_3m", "alpha_mkt_1y", "crs_lc_50d", "crs_lc_52w"] },
  { id: "ma", label: "Moving averages", keys: ["close", "sma_20d_dist", "sma_50d_dist", "sma_100d_dist", "sma_200d_dist", "ema_20d_dist", "ema_50d_dist", "pullback_ema20"] },
  { id: "volume", label: "Volume", keys: ["volume", "rel_vol", "vol_vs_sma20", "vol_vs_sma50", "vol_surge_up", "vol_dryup", "updown_vol_50d", "tv_20d_cr"] },
  { id: "mtf", label: "Margin funding", keys: ["close", "ret_1m", "mtf_amt_cr", "mtf_chg_1d_pct", "mtf_chg_5d_pct", "mtf_chg_20d_pct", "mtf_chg_20d_cr", "mtf_days", "mtf_pct_mcap"] },
  { id: "patterns", label: "Patterns", keys: ["minervini_score", "minervini_pass", "bb_width", "bb_squeeze", "nr7", "inside_bar", "vcp_tight", "ext_atr_50"] },
];

/** Plain-words summary of one condition, e.g. "RSI 14D ≥ 60" or "Close > 1× SMA 50D". */
export function describeCondition(c: Condition, ix: Indexed): string {
  const pct = breakoutPct(c, ix);
  if (pct != null) return `${c.value === "0" ? "not in " : ""}Breakout window (within ${pct}% of 52W high)`;
  const lab = (k: string) => ix.field[k]?.label ?? k;
  const rhs = c.vsField ? `${c.mult === "1" ? "" : `${c.mult}× `}${lab(c.vsField)}` : c.op === "between" ? `${c.value} – ${c.value2}` : c.value;
  const op = c.op === "between" ? "between" : c.op;
  return `${lab(c.field)} ${op} ${rhs}`;
}

// ----------------------------------------------------------------------------- scan catalogue (dashboard, stock page)

export const LS_SCAN = "mbi.scan.current";

export const presetScan = (p: Preset): Scan => ({ ...emptyScan(), match: p.match ?? "all", conditions: p.build() });

/** Make the Scanner page open with this scan applied (it reads the same key on load). */
export function stageScan(scan: Scan) {
  try { localStorage.setItem(LS_SCAN, JSON.stringify(scan)); } catch { /* storage unavailable */ }
}

export interface CatalogScan { id: string; label: string; desc: string; scan: Scan; hits: number[] }

/** Every ready-made and saved scan with its current matches (row indexes), using each scan's own universe. */
export function scanCatalog(d: ScreenerData, ix: Indexed): CatalogScan[] {
  const saved = loadSaved().map((s) => ({ id: `saved:${s.name}`, label: s.name, desc: "Your saved scan", scan: s.scan }));
  const presets = PRESETS.map((p) => ({ id: p.id, label: p.label, desc: p.desc, scan: presetScan(p) }));
  return [...saved, ...presets].map((s) => ({ ...s, hits: runScan(d, ix, s.scan) }));
}
