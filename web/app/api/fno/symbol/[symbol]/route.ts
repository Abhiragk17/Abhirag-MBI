import { promises as fs } from "node:fs";
import { NextResponse } from "next/server";
import { dataPath, runPython } from "@/lib/server";

export const dynamic = "force-dynamic";

const TTL_MS = 10 * 60_000;
const g = globalThis as unknown as { __mbiFno?: Map<string, { at: number; version: string; body: unknown }> };
g.__mbiFno ??= new Map();
const cache = g.__mbiFno;

async function dataVersion(): Promise<string> {
  try { return String((await fs.stat(dataPath("fno", "fno_latest.json"))).mtimeMs); } catch { return "none"; }
}

/** History + option chain for one underlying (and optionally one expiry), from the Python archive reader. */
export async function GET(req: Request, { params }: { params: { symbol: string } }) {
  const symbol = decodeURIComponent(params.symbol).toUpperCase();
  const expiry = new URL(req.url).searchParams.get("expiry") ?? "";
  if (!/^[A-Z0-9][A-Z0-9&\-_.]{0,29}$/.test(symbol) || (expiry && !/^\d{4}-\d{2}-\d{2}$/.test(expiry))) return NextResponse.json({ error: "invalid request" }, { status: 400 });
  const version = await dataVersion();
  const key = `${symbol}|${expiry}`;
  const hit = cache.get(key);
  if (hit && hit.version === version && Date.now() - hit.at < TTL_MS) return NextResponse.json(hit.body, { headers: { "Cache-Control": "no-store" } });
  const py = await runPython(["export-fno", symbol, ...(expiry ? ["--expiry", expiry] : [])], 60_000);
  if (py.code !== 0) return NextResponse.json({ error: "F&O data unavailable" }, { status: 502 });
  let body: { history?: { dates?: string[] } };
  try { body = JSON.parse(py.stdout); } catch { return NextResponse.json({ error: "F&O data unreadable" }, { status: 502 }); }
  if (!body.history?.dates?.length) return NextResponse.json({ error: `${symbol} is not in the F&O segment` }, { status: 404 });
  if (cache.size > 500) cache.clear();
  cache.set(key, { at: Date.now(), version, body });
  return NextResponse.json(body, { headers: { "Cache-Control": "no-store" } });
}
