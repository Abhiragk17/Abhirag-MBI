"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import type { Scan } from "@/lib/screener";

export interface AiScanResult { scan: Scan; columns: string[]; summary: string; notes: string; problems: string[]; matches: number }

const EXAMPLES = [
  "Strong stocks near their 52-week high with volume picking up",
  "Pullbacks to the 20 EMA in smallcaps with RS above 70",
  "Tight, quiet bases above the 200-day average",
];

/** Plain-English scan builder: describe the setup, the model maps it to real scanner fields and the UI applies it. */
export function AskScan({ onApply }: { onApply: (r: AiScanResult) => void }) {
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const go = async (query: string) => {
    if (!query.trim() || busy) return;
    setBusy(true);
    setMsg(null);
    try {
      const r = await fetch("/api/ai/scan", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ query }) });
      const b = await r.json();
      if (!r.ok) setMsg({ kind: "err", text: b.error ?? `HTTP ${r.status}` });
      else {
        onApply(b);
        setMsg({ kind: "ok", text: `${b.summary} ${b.notes ?? ""}`.trim() });
      }
    } catch (e) {
      setMsg({ kind: "err", text: String(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mb-3 rounded-md border border-line bg-surface-2 p-2.5">
      <form className="flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); void go(q); }}>
        <label htmlFor="ai-scan" className="text-xs font-medium text-ink-2"><span aria-hidden className="text-accent">✦</span> Describe a scan</label>
        <input id="ai-scan" value={q} onChange={(e) => setQ(e.target.value)} maxLength={600} placeholder="e.g. leaders pulling back to the 20 EMA on low volume"
          className="h-8 min-w-[16rem] flex-1 rounded-md border border-line bg-surface px-2 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" />
        <Button size="sm" type="submit" disabled={busy || !q.trim()}>{busy ? "Building…" : "Build scan"}</Button>
      </form>
      <div className="mt-1.5 flex flex-wrap gap-1.5">
        {EXAMPLES.map((e) => (
          <button key={e} type="button" disabled={busy} onClick={() => { setQ(e); void go(e); }} className="rounded-full border border-line bg-surface px-2 py-0.5 text-[11px] text-ink-2 hover:bg-surface-2 disabled:opacity-50">{e}</button>
        ))}
      </div>
      {busy ? <p role="status" className="mt-1.5 text-xs text-ink-2">Looking up fields and testing the scan (20–60 seconds)…</p> : null}
      {msg ? <p role={msg.kind === "err" ? "alert" : "status"} className={`mt-1.5 text-xs ${msg.kind === "err" ? "text-critical" : "text-ink-2"}`}>{msg.text}</p> : null}
    </div>
  );
}
