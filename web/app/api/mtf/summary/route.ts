import { dataPath, readText } from "@/lib/server";

export const dynamic = "force-dynamic";

/** NSE-wide margin trading book by session (`python -m mbi mtf`). */
export async function GET() {
  const text = await readText(dataPath("mtf", "mtf_summary.json"));
  if (text == null) return Response.json({ error: "No MTF data yet. Run `python -m mbi mtf --from 2025-01-01`." }, { status: 404 });
  return new Response(text, { headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
}
