import { promises as fs } from "node:fs";
import { NextResponse } from "next/server";
import { dataPath, runPython } from "@/lib/server";

export const dynamic = "force-dynamic";

const MAX_SYMBOLS = 40;
const N_BARS = 250;
const TTL_MS = 10 * 60_000;

interface Entry { at: number; version: string; bars: unknown }
const g = globalThis as unknown as { __mbiBars?: { cache: Map<string, Entry>; inflight: Map<string, Promise<void>> } };
g.__mbiBars ??= { cache: new Map(), inflight: new Map() };
const { cache, inflight } = g.__mbiBars;

/** Changes whenever a job rewrites the status file, which drops every cached bar set. */
async function dataVersion(): Promise<string> {
  try { return String((await fs.stat(dataPath("meta", "data_status.json"))).mtimeMs); } catch { return "none"; }
}

/**
 * Compact split-adjusted bars + EMAs for several symbols in one Python run (~1 s total, not per symbol).
 * Misses are fetched together; symbols with no archived data come back as null.
 */
export async function GET(req: Request) {
  const raw = new URL(req.url).searchParams.get("symbols") ?? "";
  const symbols = Array.from(new Set(raw.split(",").map((s) => s.trim().toUpperCase()).filter(Boolean)));
  if (!symbols.length || symbols.length > MAX_SYMBOLS || symbols.some((s) => !/^[A-Z0-9&\-_.]{1,30}$/.test(s))) {
    return NextResponse.json({ error: `give 1-${MAX_SYMBOLS} valid symbols` }, { status: 400 });
  }
  const version = await dataVersion();
  const fresh = (s: string) => {
    const e = cache.get(s);
    return e && e.version === version && Date.now() - e.at < TTL_MS ? e : null;
  };

  const missing = symbols.filter((s) => !fresh(s));
  const waiting = missing.map((s) => inflight.get(s)).filter((p): p is Promise<void> => !!p);
  const toFetch = missing.filter((s) => !inflight.has(s));
  if (toFetch.length) {
    const job = (async () => {
      const py = await runPython(["export-bars", ...toFetch, "--n", String(N_BARS)], 120_000);
      if (py.code !== 0) return;
      let parsed: Record<string, unknown> = {};
      try { parsed = JSON.parse(py.stdout); } catch { return; }
      const at = Date.now();
      if (cache.size > 3000) cache.forEach((e, k) => { if (e.version !== version || at - e.at > TTL_MS) cache.delete(k); });
      for (const s of toFetch) cache.set(s, { at, version, bars: parsed[s] ?? null });
    })().finally(() => toFetch.forEach((s) => inflight.delete(s)));
    toFetch.forEach((s) => inflight.set(s, job));
    waiting.push(job);
  }
  await Promise.all(waiting);
  // a failed Python run is an error, not "no data": the client must not cache it
  if (symbols.some((s) => !cache.has(s))) return NextResponse.json({ error: "bars unavailable" }, { status: 502 });

  const bars: Record<string, unknown> = {};
  for (const s of symbols) bars[s] = cache.get(s)?.bars ?? null;
  return NextResponse.json({ bars }, { headers: { "Cache-Control": "no-store" } });
}
