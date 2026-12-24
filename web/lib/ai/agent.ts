import "server-only";
import { query } from "@anthropic-ai/claude-agent-sdk";
import { DATA_DIR } from "@/lib/server";
import { WEB_ON } from "./prompts";
import { ALL_TOOLS, MBI_SERVER, mbiServer } from "./tools";

export type AiEvent =
  | { type: "text"; delta: string }
  | { type: "tool"; name: string }
  | { type: "done"; cached?: boolean; generatedAt?: string; costUsd?: number }
  | { type: "error"; message: string };

export const AI_MODEL = process.env.MBI_AI_MODEL || "sonnet";

interface RunOpts { system: string; prompt: string; maxTurns?: number; signal?: AbortSignal; schema?: Record<string, unknown>; web?: boolean }

/** One Agent SDK run, locked down: no files or shell, no project/user settings (so this repo's CLAUDE.md and model routing
 * do not leak in), nothing persisted to disk. Only the read-only mbi tools and, unless MBI_AI_WEB=0, WebSearch (search
 * snippets only: no page fetching) are available. */
function start({ system, prompt, maxTurns, signal, schema, web }: RunOpts) {
  const search = WEB_ON && !!web;
  maxTurns ??= search ? 12 : 8;
  const abort = new AbortController();
  signal?.addEventListener("abort", () => abort.abort());
  return query({
    prompt,
    options: {
      systemPrompt: system,
      model: AI_MODEL,
      cwd: DATA_DIR,
      tools: search ? ["WebSearch"] : [],
      allowedTools: search ? [...ALL_TOOLS, "WebSearch"] : ALL_TOOLS,
      mcpServers: { [MBI_SERVER]: mbiServer },
      strictMcpConfig: true,                       // the account's own connected apps (Gmail, Drive, …) must not leak in
      settingSources: [],
      persistSession: false,
      permissionMode: "dontAsk",
      includePartialMessages: true,
      maxTurns,
      abortController: abort,
      ...(schema ? { outputFormat: { type: "json_schema" as const, schema } } : {}),
    },
  });
}

/** Stream the agent's answer as events. Text streamed before a `tool` event is narration ("let me check…"), so
 * consumers discard what they have when a `tool` event arrives. */
export async function* streamAgent(opts: RunOpts): AsyncGenerator<AiEvent> {
  let sawText = false;
  try {
    for await (const m of start(opts)) {
      if (m.type === "stream_event") {
        const e = m.event as { type: string; delta?: { type: string; text?: string } };
        if (e.type === "content_block_delta" && e.delta?.type === "text_delta" && e.delta.text) {
          sawText = true;
          yield { type: "text", delta: e.delta.text };
        }
      } else if (m.type === "assistant") {
        for (const b of m.message.content as { type: string; name?: string }[]) {
          if (b.type === "tool_use" && b.name) yield { type: "tool", name: b.name.replace(/^mcp__mbi__/, "") };
        }
      } else if (m.type === "result") {
        if (m.subtype !== "success" || m.is_error) {
          yield { type: "error", message: friendly(m.subtype === "success" ? m.result : m.subtype) };
          return;
        }
        if (!sawText && m.result) yield { type: "text", delta: m.result };
        yield { type: "done", costUsd: m.total_cost_usd };
        return;
      }
    }
  } catch (e) {
    yield { type: "error", message: friendly(e instanceof Error ? e.message : String(e)) };
  }
}

/** Run to completion and return the schema-validated object the model produced. */
export async function runStructured<T>(opts: RunOpts & { schema: Record<string, unknown> }): Promise<{ ok: true; value: T } | { ok: false; message: string }> {
  try {
    for await (const m of start(opts)) {
      if (m.type !== "result") continue;
      if (m.subtype !== "success" || m.is_error) return { ok: false, message: friendly(m.subtype === "success" ? m.result : m.subtype) };
      const so = (m as unknown as { structured_output?: T }).structured_output;
      if (so) return { ok: true, value: so };
      try { return { ok: true, value: JSON.parse(m.result) as T }; } catch { return { ok: false, message: "The model did not return a usable scan. Try rephrasing." }; }
    }
    return { ok: false, message: "No answer was produced." };
  } catch (e) {
    return { ok: false, message: friendly(e instanceof Error ? e.message : String(e)) };
  }
}

function friendly(msg: string): string {
  if (/api key|auth|login|401|credential/i.test(msg)) return "Claude isn't signed in for this server. Run `claude` once in a terminal to log in, or set ANTHROPIC_API_KEY before `npm start`.";
  if (/max_turns/.test(msg)) return "The analysis needed too many steps. Try again or ask a narrower question.";
  if (/ENOENT|spawn/.test(msg)) return "Could not start the Claude Agent SDK process on this machine.";
  return msg.length > 300 ? `${msg.slice(0, 300)}…` : msg;
}

/** NDJSON response body from an event generator; aborts the agent when the client disconnects. */
export function ndjson(gen: (signal: AbortSignal) => AsyncGenerator<AiEvent>, onDone?: (text: string) => Promise<void>): Response {
  const abort = new AbortController();
  const enc = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(ctl) {
      let text = "";
      let failed = false;
      try {
        for await (const ev of gen(abort.signal)) {
          if (ev.type === "text") text += ev.delta;
          if (ev.type === "error") failed = true;
          if (ev.type === "tool") text = "";           // anything said before a tool call is narration, not the answer
          ctl.enqueue(enc.encode(JSON.stringify(ev) + "\n"));
        }
        if (!failed && text.trim() && onDone) await onDone(text.trim());
      } catch (e) {
        ctl.enqueue(enc.encode(JSON.stringify({ type: "error", message: String(e) }) + "\n"));
      } finally {
        ctl.close();
      }
    },
    cancel() { abort.abort(); },
  });
  return new Response(stream, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store" } });
}
