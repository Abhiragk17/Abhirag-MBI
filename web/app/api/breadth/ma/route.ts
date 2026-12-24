import { NextResponse } from "next/server";
import { dataPath, readJson } from "@/lib/server";

export const dynamic = "force-dynamic";

/** % of stocks above each SMA/EMA length, per universe and session (written by the Python `recompute`/`daily` jobs). */
export async function GET() {
  const body = await readJson<unknown>(dataPath("breadth", "ma_breadth.json"));
  if (!body) return NextResponse.json({ dates: [], series: {} });
  return NextResponse.json(body, { headers: { "Cache-Control": "no-store" } });
}
