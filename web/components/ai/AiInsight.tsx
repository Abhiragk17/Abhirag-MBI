"use client";

import { useEffect, useRef } from "react";
import { useApp } from "@/components/AppShell";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { useAiStream } from "@/lib/ai/client";
import { fmtDateTime } from "@/lib/format";
import { Markdown } from "./Markdown";

/** A context-aware AI read for the current view. Looks for a cached insight on mount (free); generating a new one
 * is an explicit click, so browsing never spends tokens. `params` must be stable (memoised or primitives in `deps`). */
export function AiInsight({ title, subtitle, kind, params, deps, cta = "Generate", className }: {
  title: string; subtitle?: string; kind: "market" | "themes" | "group" | "stock" | "scan"; params: Record<string, unknown>; deps: unknown[]; cta?: string; className?: string;
}) {
  const { dataVersion } = useApp();
  const { state, run, reset } = useAiStream("/api/ai/insight");
  const paramsRef = useRef(params);
  paramsRef.current = params;

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { reset(); void run({ kind, ...paramsRef.current, peek: true }); }, [kind, dataVersion, ...deps]);

  const busy = state.status === "loading" || state.status === "streaming";
  const has = state.text.length > 0;
  return (
    <Card className={className}>
      <CardHeader
        title={<span className="flex items-center gap-1.5"><span aria-hidden className="text-accent">✦</span>{title}</span>}
        subtitle={subtitle ?? (state.status === "done" && state.generatedAt ? `${state.cached ? "Saved" : "Generated"} ${fmtDateTime(state.generatedAt)} · AI, from this app's data only` : "AI, from this app's data only")}
        actions={
          <Button size="sm" variant={has ? "ghost" : "outline"} disabled={busy} onClick={() => void run({ kind, ...params, refresh: has })}>
            {busy ? "Working…" : has ? "Regenerate" : cta}
          </Button>
        }
      />
      <CardBody>
        {state.status === "error" ? (
          <p role="alert" className="rounded-md bg-[color-mix(in_srgb,var(--critical)_10%,transparent)] px-3 py-2 text-xs">{state.error}</p>
        ) : has ? (
          <div aria-live="polite"><Markdown text={state.text} /></div>
        ) : busy ? (
          <p role="status" className="flex items-center gap-2 text-xs text-ink-2"><span className="inline-block h-2 w-2 animate-pulse rounded-full bg-accent" />{state.step ?? "Thinking"}…</p>
        ) : (
          <p className="text-xs text-muted">Nothing saved for {`this session's data`} yet. Generating reads the app&apos;s computed data and takes about 20–40 seconds.</p>
        )}
        {busy && has ? <p className="mt-1 text-[11px] text-muted">Writing…</p> : null}
        {has && !busy ? <p className="mt-2 text-[11px] text-muted">Descriptive analysis of EOD data, not investment advice.</p> : null}
      </CardBody>
    </Card>
  );
}
