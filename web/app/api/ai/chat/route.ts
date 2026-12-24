import { NextResponse } from "next/server";
import { ndjson, streamAgent } from "@/lib/ai/agent";
import { dataDate } from "@/lib/ai/data";
import { CHAT_SYSTEM } from "@/lib/ai/prompts";

export const dynamic = "force-dynamic";
export const maxDuration = 180;

interface Msg { role: "user" | "assistant"; content: string }

/** Context-aware copilot. The client sends the running conversation plus a plain-text description of the current view. */
export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const msgs: Msg[] = Array.isArray(body?.messages) ? body.messages.filter((m: Msg) => (m?.role === "user" || m?.role === "assistant") && typeof m.content === "string").slice(-12) : [];
  if (!msgs.length || msgs.at(-1)!.role !== "user") return NextResponse.json({ error: "no question" }, { status: 400 });
  const context = String(body?.context ?? "").slice(0, 2000);
  const transcript = msgs.slice(0, -1).map((m) => `${m.role === "user" ? "User" : "Assistant"}: ${m.content.slice(0, 3000)}`).join("\n\n");
  const prompt = `${transcript ? `Conversation so far:\n${transcript}\n\n` : ""}User: ${msgs.at(-1)!.content.slice(0, 3000)}`;
  const system = CHAT_SYSTEM(context, await dataDate());
  return ndjson((signal) => streamAgent({ system, prompt, signal, maxTurns: 14, web: true }));
}
