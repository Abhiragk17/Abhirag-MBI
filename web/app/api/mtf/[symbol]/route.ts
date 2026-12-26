import { promises as fs } from "node:fs";
import { NextResponse } from "next/server";
import { dataPath, runPython } from "@/lib/server";

export const dynamic = "force-dynamic";

const TTL_MS = 10 * 60_000;
const g = globalThis as unknown as { __mbiMtf?: Map<string, { at: number; version: string; body: unknown }> };
g.__mbiMtf ??= new Map();
const cache = g.__mbiMtf;

/** Changes whenever the MTF summary is rewritten (every sync), which drops the cached histories. */
async function dataVersion(): Promise<string> {
  try { return String((await fs.stat(dataPath("mtf", "mtf_summary.json"))).mtimeMs); } catch { return "none"; }
}

/** MTF book per session for one stock (250 sessions), from the Python archive reader. */
export async function GET(_req: Request, { params }: { params: { symbol: string } }) {
  const symbol = decodeURIComponent(params.symbol).toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9&\-_.]{0,29}$/.test(symbol)) return NextResponse.json({ error: "invalid symbol" }, { status: 400 });
  const version = await dataVersion();
  const hit = cache.get(symbol);
  if (hit && hit.version === version && Date.now() - hit.at < TTL_MS) return NextResponse.json(hit.body, { headers: { "Cache-Control": "no-store" } });
  const py = await runPython(["export-mtf", symbol, "--n", "250"], 60_000);
  if (py.code !== 0) return NextResponse.json({ error: "MTF history unavailable" }, { status: 502 });
  let body: unknown;
  try { body = JSON.parse(py.stdout); } catch { return NextResponse.json({ error: "MTF history unreadable" }, { status: 502 }); }
  if (cache.size > 500) cache.clear();
  cache.set(symbol, { at: Date.now(), version, body });
  return NextResponse.json(body, { headers: { "Cache-Control": "no-store" } });
}
