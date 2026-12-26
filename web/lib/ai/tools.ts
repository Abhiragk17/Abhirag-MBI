import "server-only";
import { createSdkMcpServer, tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { breadthHistory, fnoOverview, fnoUnderlying, marketSnapshot, runSpec, searchFields, similarDays, stockSnapshot, themeGroup, themeOverview } from "./data";

// In-process, read-only tools. The agent has no filesystem, shell or network access: it can only ask these questions
// of the data the pipeline already computed, so every number in an insight traces back to a tool result.

const ok = (v: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(v) }] });
const bucket = z.enum(["ALL", "LARGECAP", "MIDCAP", "SMALLCAP", "MICROCAP", "NANOCAP"]);

const condition = z.object({
  field: z.string().describe("screener field key, from search_fields"),
  op: z.enum([">", ">=", "<", "<=", "=", "between"]),
  value: z.number().nullish().describe("number to compare against (omit when using vsField)"),
  value2: z.number().nullish().describe("upper bound when op is between"),
  vsField: z.string().nullish().describe("compare against another field instead of a number"),
  mult: z.number().nullish().describe("multiplier on vsField, default 1"),
});

export const scanShape = {
  match: z.enum(["all", "any"]),
  conditions: z.array(condition),
  buckets: z.array(z.enum(["LARGECAP", "MIDCAP", "SMALLCAP", "MICROCAP", "NANOCAP"])).nullish(),
  group: z.string().nullish().describe("exact theme group name to restrict to"),
  minTv: z.number().nullish().describe("minimum 20-day traded value in ₹ crore per day; default 1"),
};

export const MBI_SERVER = "mbi";
export const toolName = (n: string) => `mcp__${MBI_SERVER}__${n}`;

export const mbiServer = createSdkMcpServer({
  name: MBI_SERVER,
  version: "1.0.0",
  tools: [
    tool("get_market_snapshot", "Latest session breadth for every market-cap bucket (percent of stocks above EMA10/20/50, volume ratio, new highs/lows, regime state and days in state), plus the previous session and the glossary of states.", {}, async () => ok(await marketSnapshot())),
    tool("get_breadth_history", "Recent breadth time series for one bucket. Use `every` to thin it out (e.g. days=120, every=5).", { bucket, days: z.number().int().min(5).max(250).default(60), every: z.number().int().min(1).max(20).default(1) }, async (a) => ok(await breadthHistory(a.bucket, a.days, a.every))),
    tool("find_similar_days", "Historical sessions whose breadth profile most resembles today's, with the breadth state and %-above-EMA that followed after 5, 10 and 20 sessions. Use for 'has this happened before / what usually comes next'.", { bucket: bucket.default("ALL"), ema: z.union([z.literal(10), z.literal(20), z.literal(50)]).default(20), k: z.number().int().min(1).max(8).default(5) }, async (a) => ok(await similarDays(a.bucket, a.ema, a.k))),
    tool("get_theme_overview", "Sector/theme rotation summary: the benchmark in use, the strongest and weakest sectors (the roll-up of the groups), leading groups, worst groups, emerging and fading themes, breadth thrusts, top stocks and quadrant counts.", { top: z.number().int().min(3).max(15).default(8) }, async (a) => ok(await themeOverview(a.top))),
    tool("get_theme_group", "One theme group: score, RRG quadrant, breadth, returns vs market, its stocks ranked by RS, and the last 10 sessions of score/RS trajectory. Accepts a name or slug (fuzzy).", { group: z.string(), stocks: z.number().int().min(3).max(25).default(12) }, async (a) => ok(await themeGroup(a.group, a.stocks))),
    tool("get_stock", "Snapshot for one NSE symbol: returns, RS rating, trend template, distance from highs, RSI/ADX, volume, pattern flags, delivery % and the accumulation score, the NSE margin trading (MTF) book, market cap / free float / NSE sector, circuit band and surveillance status, and F&O positioning when it has derivatives, plus its best peers in the same theme group.", { symbol: z.string(), peers: z.number().int().min(0).max(10).default(5) }, async (a) => ok(await stockSnapshot(a.symbol, a.peers))),
    tool("get_fno_overview", "Futures & options picture for the latest session: build-up counts, the five index derivative cards (spot, PCR, ATM IV and its percentile, max pain, put/call walls, basis), the largest stock build-ups in each of the four states with delivery cross-checks, sector OI flow, FII/DII/Pro/Client positioning, market-pulse history and the F&O ban / near-ban list.", { top: z.number().int().min(3).max(10).default(6) }, async (a) => ok(await fnoOverview(a.top))),
    tool("get_fno_underlying", "Derivatives detail for one F&O underlying (a stock or an index such as NIFTY): today's build-up, OI, PCR, IV and percentile, walls and max pain, the last 10 sessions of OI / PCR / IV, option-chain concentration, futures term structure, MWPL usage and the cash-market snapshot with delivery.", { symbol: z.string() }, async (a) => ok(await fnoUnderlying(a.symbol))),
    tool("search_fields", "Find screener fields (of ~300, including delivery, size, surveillance and F&O fields) by keyword, returning exact keys, units and descriptions. Always call this before writing a scan condition.", { query: z.string() }, async (a) => ok(await searchFields(a.query))),
    tool("run_scan", "Run a scan over the screener universe and return the match count plus the top matches by RS rating. Use to sanity-check a scan (0 matches or thousands means it needs adjusting).", scanShape, async (a) => ok(await runSpec({ match: a.match, conditions: a.conditions, buckets: a.buckets ?? [], group: a.group ?? null, minTv: a.minTv ?? null }, 15))),
  ],
});

export const ALL_TOOLS = ["get_market_snapshot", "get_breadth_history", "find_similar_days", "get_theme_overview", "get_theme_group", "get_stock", "get_fno_overview", "get_fno_underlying", "search_fields", "run_scan"].map(toolName);
