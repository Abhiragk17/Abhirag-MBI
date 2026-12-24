import { dataPath, readText } from "@/lib/server";

export const dynamic = "force-dynamic";

/** Market and size-bucket delivery % by session (`python -m mbi delivery`). */
export async function GET() {
  const text = await readText(dataPath("delivery", "delivery_summary.json"));
  if (text == null) return Response.json({ error: "No delivery data yet. Run `python -m mbi delivery --from 2025-01-01`." }, { status: 404 });
  return new Response(text, { headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
}
