import { dataPath, readText } from "@/lib/server";

export const dynamic = "force-dynamic";

const FILES: Record<string, string> = { latest: "fno_latest.json", history: "fno_history.json", participants: "fno_participants.json" };

/** F&O summary files written by `python -m mbi fno`: latest rows, short histories, participant positioning. */
export async function GET(_req: Request, { params }: { params: { kind: string } }) {
  const file = FILES[params.kind];
  if (!file) return Response.json({ error: "unknown F&O file" }, { status: 404 });
  const text = await readText(dataPath("fno", file));
  if (text == null) return Response.json({ error: "No F&O data yet. Run `python -m mbi fno --from 2025-01-01`." }, { status: 404 });
  return new Response(text, { headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
}
