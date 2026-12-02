import { NextResponse } from "next/server";
import { ndjson, streamAgent, type AiEvent } from "@/lib/ai/agent";
import { readCached, writeCached } from "@/lib/ai/cache";
import { dataDate } from "@/lib/ai/data";
import { insightPrompt, type InsightKind } from "@/lib/ai/prompts";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const KINDS: InsightKind[] = ["market", "themes", "group", "stock", "scan"];

/** Context-aware insight for one view. Streams NDJSON events; serves from data/ai/ when this data date already has one. */
export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const kind = body?.kind as InsightKind;
  if (!KINDS.includes(kind)) return NextResponse.json({ error: "unknown insight kind" }, { status: 400 });

  const p: Record<string, string> = {};
  if (kind === "market") p.ema = [10, 20, 50].includes(Number(body.ema)) ? String(Number(body.ema)) : "20";
  if (kind === "group") {
    if (!/^[a-z0-9-]{1,80}$/.test(String(body.slug))) return NextResponse.json({ error: "bad group" }, { status: 400 });
    p.slug = body.slug;
  }
  if (kind === "stock") {
    if (!/^[A-Za-z0-9&_.-]{1,24}$/.test(String(body.symbol))) return NextResponse.json({ error: "bad symbol" }, { status: 400 });
    p.symbol = String(body.symbol).toUpperCase();
  }
  if (kind === "scan") p.summary = String(body.summary ?? "").slice(0, 4000);

  const date = await dataDate();
  if (!body.refresh) {
    const hit = await readCached(kind, p, date);
    if (hit) {
      const events: AiEvent[] = [{ type: "text", delta: hit.text }, { type: "done", cached: true, generatedAt: hit.generatedAt }];
      return new Response(events.map((e) => JSON.stringify(e)).join("\n") + "\n", { headers: { "Content-Type": "application/x-ndjson; charset=utf-8" } });
    }
  }
  if (body.peek) return NextResponse.json({ miss: true });   // cache-only lookup: never spends tokens
  const { system, prompt } = insightPrompt(kind, p);
  return ndjson((signal) => streamAgent({ system, prompt, signal }), (text) => writeCached(kind, p, date, text));
}
