"use client";

import { Sparkles } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useApp } from "@/components/AppShell";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { useAiStream } from "@/lib/ai/client";
import { fmtDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Markdown } from "./Markdown";

/** A context-aware AI read for the current view. Looks for a cached insight on mount (free); generating a new one
 * is an explicit click, so browsing never spends tokens. `params` must be stable (memoised or primitives in `deps`). */
export function AiInsight({ title, subtitle, kind, params, deps, cta = "Generate", className, source = "AI, from this app's data and recent web news" }: {
  title: string; subtitle?: string; kind: "market" | "themes" | "group" | "stock" | "scan" | "statemap" | "fno" | "fnosym"; params: Record<string, unknown>; deps: unknown[]; cta?: string; className?: string; source?: string;
}) {
  const { dataVersion } = useApp();
  const { state, run, reset } = useAiStream("/api/ai/insight");
  const [asked, setAsked] = useState(false);   // false while only the mount-time cache lookup has run
  const cardRef = useRef<HTMLDivElement>(null);
  // the compact row's button unmounts when a run starts: keep keyboard focus on the card that replaces it
  useEffect(() => { if (asked) cardRef.current?.focus({ preventScroll: true }); }, [asked]);
  const paramsRef = useRef(params);
  paramsRef.current = params;

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { setAsked(false); reset(); void run({ kind, ...paramsRef.current, peek: true }); }, [kind, dataVersion, ...deps]);

  const busy = state.status === "loading" || state.status === "streaming";
  const has = state.text.length > 0;
  // nothing saved yet: a single row, so an unused AI card doesn't push the page's data down
  if (!has && (!busy || !asked) && state.status !== "error") {
    return (
      <Card className={cn("flex items-center gap-3 px-4 py-2", className)}>
        <Sparkles aria-hidden className="h-4 w-4 shrink-0 text-accent" />
        <div className="min-w-0 flex-1 text-xs text-muted">
          <h2 className="mr-2 inline text-sm font-semibold text-ink">{title}</h2>
          <span className="hidden sm:inline">{subtitle ?? source} · {busy ? "checking for a saved read…" : "nothing saved for this session yet, takes about 20–40 seconds"}</span>
        </div>
        <Button size="sm" variant="outline" onClick={() => { setAsked(true); void run({ kind, ...params, refresh: false }); }}>{cta}</Button>
      </Card>
    );
  }
  return (
    <div ref={cardRef} tabIndex={-1} className="outline-none">
    <Card className={className}>
      <CardHeader
        title={<span className="flex items-center gap-1.5"><Sparkles aria-hidden className="h-4 w-4 text-accent" />{title}</span>}
        subtitle={subtitle ?? (state.status === "done" && state.generatedAt ? `${state.cached ? "Saved" : "Generated"} ${fmtDateTime(state.generatedAt)} · ${source}` : source)}
        actions={
          <Button size="sm" variant={has ? "ghost" : "outline"} disabled={busy} onClick={() => { setAsked(true); void run({ kind, ...params, refresh: has }); }}>
            {busy ? "Working…" : has ? "Regenerate" : cta}
          </Button>
        }
      />
      <CardBody>
        {state.status === "error" ? (
          <p role="alert" className="rounded-md bg-[color-mix(in_srgb,var(--critical)_10%,transparent)] px-3 py-2 text-xs">{state.error}</p>
        ) : has ? (
          <div aria-live="polite"><Markdown text={state.text} /></div>
        ) : (
          <p role="status" className="flex items-center gap-2 text-xs text-ink-2"><span className="inline-block h-2 w-2 animate-pulse rounded-full bg-accent" />{state.step ?? "Thinking"}…</p>
        )}
        {busy && has ? <p className="mt-1 text-[11px] text-muted">Writing…</p> : null}
        {has && !busy ? <p className="mt-2 text-[11px] text-muted">Descriptive analysis of EOD data, not investment advice.</p> : null}
      </CardBody>
    </Card>
    </div>
  );
}
