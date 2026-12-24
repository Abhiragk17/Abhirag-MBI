import { NextResponse } from "next/server";
import { dataPath, readJson } from "@/lib/server";

export const dynamic = "force-dynamic";

/** Close and volume per tracked index and session, aligned on one date axis (written by `mbi indices`). */
export async function GET() {
  const body = await readJson<unknown>(dataPath("indices", "indices_history.json"));
  if (!body) return NextResponse.json({ dates: [], series: {} });
  return NextResponse.json(body, { headers: { "Cache-Control": "no-store" } });
}
