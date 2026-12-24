import { NextResponse } from "next/server";
import { ndjson, streamAgent, type AiEvent } from "@/lib/ai/agent";
import { readCached, writeCached } from "@/lib/ai/cache";
import { dataDate, stateMapWindow } from "@/lib/ai/data";
import { insightPrompt, WEB_ON, type InsightKind } from "@/lib/ai/prompts";

export const dynamic = "force-dynamic";
export const maxDuration = 180;

const KINDS: InsightKind[] = ["market", "themes", "group", "stock", "scan", "statemap", "fno", "fnosym"];
const BUCKETS = ["ALL", "LARGECAP", "MIDCAP", "SMALLCAP", "MICROCAP", "NANOCAP"];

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
  if (kind === "fnosym") {
    if (!/^[A-Za-z0-9&_.-]{1,24}$/.test(String(body.symbol))) return NextResponse.json({ error: "bad symbol" }, { status: 400 });
    p.symbol = String(body.symbol).toUpperCase();
  }
  if (kind === "stock") {
    if (!/^[A-Za-z0-9&_.-]{1,24}$/.test(String(body.symbol))) return NextResponse.json({ error: "bad symbol" }, { status: 400 });
    p.symbol = String(body.symbol).toUpperCase();
  }
  if (kind === "scan") p.summary = String(body.summary ?? "").slice(0, 4000);
  let extra: string | undefined;
  let mapArgs: { buckets: string[]; emas: (10 | 20 | 50)[]; days: number; end: string } | null = null;
  if (kind === "statemap") {
    const buckets = BUCKETS.filter((b) => String(body.buckets ?? "").split(",").includes(b));
    const emas = ([10, 20, 50] as const).filter((e) => String(body.emas ?? "").split(",").includes(String(e)));
    const days = Number(body.days), end = String(body.end ?? "");
    if (!buckets.length || !emas.length || !Number.isInteger(days) || days < 3 || days > 30 || !/^\d{4}-\d{2}-\d{2}$/.test(end)) return NextResponse.json({ error: "bad state map selection" }, { status: 400 });
    p.buckets = buckets.join(","); p.emas = emas.join(","); p.days = String(days); p.end = end;
    mapArgs = { buckets, emas: [...emas], days, end };
  }

  const date = await dataDate();
  const web = WEB_ON && kind !== "scan" && kind !== "statemap";   // the state map read is about the data shown, not the news
  const key = { ...p, v: web ? "news1" : "base" };   // insights written before web search existed are not reused
  if (!body.refresh) {
    const hit = await readCached(kind, key, date);
    if (hit) {
      const events: AiEvent[] = [{ type: "text", delta: hit.text }, { type: "done", cached: true, generatedAt: hit.generatedAt }];
      return new Response(events.map((e) => JSON.stringify(e)).join("\n") + "\n", { headers: { "Content-Type": "application/x-ndjson; charset=utf-8" } });
    }
  }
  if (body.peek) return NextResponse.json({ miss: true });   // cache-only lookup: never spends tokens
  if (mapArgs) extra = `State map selection and data (JSON):\n${JSON.stringify(await stateMapWindow(mapArgs.buckets, mapArgs.emas, mapArgs.days, mapArgs.end))}`;
  const { system, prompt } = insightPrompt(kind, p, date, extra);
  return ndjson((signal) => streamAgent({ system, prompt, signal, web }), (text) => writeCached(kind, key, date, text));
}
