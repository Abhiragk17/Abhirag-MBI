import { NextResponse } from "next/server";
import { dataPath, readJson } from "@/lib/server";

export const dynamic = "force-dynamic";

/** Tracked NSE indices with their last session's price, volume and valuation (written by `mbi indices`). */
export async function GET() {
  const body = await readJson<unknown>(dataPath("indices", "indices_latest.json"));
  if (!body) return NextResponse.json({ date: null, indices: [] });
  return NextResponse.json(body, { headers: { "Cache-Control": "no-store" } });
}
