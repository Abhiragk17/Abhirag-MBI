import { NextResponse } from "next/server";
import { runStructured } from "@/lib/ai/agent";
import { buildScan, screener, type ScanSpec } from "@/lib/ai/data";
import { SCAN_SCHEMA, SCAN_SYSTEM } from "@/lib/ai/prompts";
import { runScan } from "@/lib/screener";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/** Plain English → Scanner conditions. The model's output is re-validated against the real field list before it reaches the UI. */
export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const q = String(body?.query ?? "").trim().slice(0, 600);
  if (!q) return NextResponse.json({ error: "describe the scan you want" }, { status: 400 });
  const s = await screener();
  if (!s) return NextResponse.json({ error: "Screener data not built yet." }, { status: 404 });

  const res = await runStructured<ScanSpec & { summary: string; notes: string; columns: string[] }>({
    system: SCAN_SYSTEM, prompt: q, maxTurns: 14, schema: SCAN_SCHEMA as unknown as Record<string, unknown>,
  });
  if (!res.ok) return NextResponse.json({ error: res.message }, { status: 502 });

  const { scan, problems } = buildScan(res.value, s.ix, s.data);
  if (!scan.conditions.length) return NextResponse.json({ error: `Could not turn that into valid conditions${problems.length ? `: ${problems.join("; ")}` : ""}. Try rephrasing.` }, { status: 422 });
  const columns = (res.value.columns ?? []).filter((c) => c in s.ix.field).slice(0, 4);
  return NextResponse.json({ scan, columns, summary: res.value.summary, notes: res.value.notes, problems, matches: runScan(s.data, s.ix, scan).length });
}
