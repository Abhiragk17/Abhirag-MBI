// Browser side of the AI routes: read an NDJSON event stream and keep React state in step with it.
import { useCallback, useEffect, useRef, useState } from "react";

export type AiEvent =
  | { type: "text"; delta: string }
  | { type: "tool"; name: string }
  | { type: "done"; cached?: boolean; generatedAt?: string; costUsd?: number }
  | { type: "error"; message: string };

export const TOOL_LABEL: Record<string, string> = {
  get_market_snapshot: "Reading today's breadth", get_breadth_history: "Reading breadth history", find_similar_days: "Finding similar past sessions",
  get_theme_overview: "Scanning sector rotation", get_theme_group: "Reading the theme group", get_stock: "Reading the stock", search_fields: "Looking up scanner fields", run_scan: "Testing the scan", WebSearch: "Searching the news",
};

export interface AiState { text: string; status: "idle" | "loading" | "streaming" | "done" | "error"; step: string | null; error: string | null; cached: boolean; generatedAt: string | null }
const IDLE: AiState = { text: "", status: "idle", step: null, error: null, cached: false, generatedAt: null };

/** POST to an AI route and fold its events into state. `run` cancels any run still in flight. */
export function useAiStream(url: string) {
  const [state, setState] = useState<AiState>(IDLE);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => () => abort.current?.abort(), []);

  const run = useCallback(async (body: unknown): Promise<string> => {
    abort.current?.abort();
    const ctl = new AbortController();
    abort.current = ctl;
    let text = "";
    setState({ ...IDLE, status: "loading" });
    try {
      const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: ctl.signal });
      if (r.headers.get("content-type")?.includes("application/json") && r.ok) {   // peek found nothing cached
        setState(IDLE);
        return "";
      }
      if (!r.ok || !r.body) {
        const b = await r.json().catch(() => ({}));
        setState({ ...IDLE, status: "error", error: b.error ?? `HTTP ${r.status}` });
        return "";
      }
      const reader = r.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let nl: number;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line) continue;
          const ev = JSON.parse(line) as AiEvent;
          if (ev.type === "text") { text += ev.delta; setState((s) => ({ ...s, text, status: "streaming", step: null })); }
          else if (ev.type === "tool") { text = ""; setState((s) => ({ ...s, text: "", status: "loading", step: TOOL_LABEL[ev.name] ?? "Working" })); }
          else if (ev.type === "error") setState((s) => ({ ...s, status: "error", error: ev.message }));
          else if (ev.type === "done") setState((s) => ({ ...s, status: s.status === "error" ? "error" : "done", step: null, cached: !!ev.cached, generatedAt: ev.generatedAt ?? new Date().toISOString() }));
        }
      }
    } catch (e) {
      if ((e as Error).name !== "AbortError") setState({ ...IDLE, status: "error", error: String(e) });
    }
    return text;
  }, [url]);

  const reset = useCallback(() => { abort.current?.abort(); setState(IDLE); }, []);
  return { state, run, reset };
}
