"use client";

import Link from "next/link";
import { chipText } from "@/components/themes/shared";
import { InfoTip } from "@/components/ui/info";
import type { GlossaryKey } from "@/lib/glossary";
import { BUILDUP_COLOR, BUILDUP_HINT, BUILDUP_LABEL, type Buildup } from "@/lib/fno";
import { cn } from "@/lib/utils";

export function BuildupChip({ b, className }: { b: Buildup | "" | null | undefined; className?: string }) {
  if (!b) return <span className="text-muted">–</span>;
  return (
    <span title={BUILDUP_HINT[b]} className={cn("inline-flex items-center gap-1 whitespace-nowrap rounded px-1.5 py-0.5 text-[11px] font-medium", className)}
      style={{ color: chipText(BUILDUP_COLOR[b]), background: `color-mix(in srgb, ${BUILDUP_COLOR[b]} 14%, transparent)` }}>
      {BUILDUP_LABEL[b]}
    </span>
  );
}

export const fnoHref = (symbol: string) => `/fno/${encodeURIComponent(symbol)}`;

export function FnoLink({ symbol, className }: { symbol: string; className?: string }) {
  return <Link href={fnoHref(symbol)} className={cn("font-medium hover:underline", className)}>{symbol}</Link>;
}

/** Horizontal marker bar: where `value` sits between `min` and `max`, with an optional neutral mark. */
export function Gauge({ value, min, max, mid, zones, label }: { value: number | null; min: number; max: number; mid?: number; zones?: { from: number; to: number; color: string }[]; label: string }) {
  const pos = (v: number) => `${Math.min(100, Math.max(0, ((v - min) / (max - min)) * 100))}%`;
  return (
    <div role="img" aria-label={label} className="relative h-2 w-full rounded-full bg-surface-2">
      {zones?.map((z, i) => <span key={i} aria-hidden className="absolute top-0 h-full" style={{ left: pos(z.from), width: `calc(${pos(z.to)} - ${pos(z.from)})`, background: `color-mix(in srgb, ${z.color} 28%, transparent)` }} />)}
      {mid != null ? <span aria-hidden className="absolute top-[-2px] h-3 w-px bg-muted" style={{ left: pos(mid) }} /> : null}
      {value != null ? <span aria-hidden className="absolute top-[-3px] h-3.5 w-1.5 rounded-sm bg-ink" style={{ left: `calc(${pos(value)} - 3px)` }} /> : null}
    </div>
  );
}

/**
 * The option writers' range on one line: put wall (support) on the left, call wall (resistance) on the right,
 * spot as a dot and max pain as a diamond. Distances from spot are printed as percentages.
 */
export function RangeRuler({ spot, putWall, callWall, maxPain }: { spot: number | null; putWall: number | null; callWall: number | null; maxPain: number | null }) {
  if (spot == null || putWall == null || callWall == null || callWall <= putWall) return <div className="h-12 text-xs text-muted">No option range</div>;
  const lo = Math.min(putWall, spot, maxPain ?? spot), hi = Math.max(callWall, spot, maxPain ?? spot);
  const pad = (hi - lo) * 0.08;
  const x = (v: number) => ((v - (lo - pad)) / (hi - lo + 2 * pad)) * 100;
  // wall labels centre on their mark, but stay inside the card near an edge
  const at = (v: number) => (x(v) > 80 ? { right: 0 } : x(v) < 20 ? { left: 0 } : { left: `${x(v)}%`, transform: "translateX(-50%)" });
  const pc = (v: number) => `${v >= spot ? "+" : "−"}${Math.abs((v / spot - 1) * 100).toFixed(1)}%`;
  return (
    <div className="relative h-12 w-full" role="img" aria-label={`Spot ${spot}; put wall ${putWall} (${pc(putWall)}); call wall ${callWall} (${pc(callWall)})${maxPain != null ? `; max pain ${maxPain}` : ""}`}>
      <div className="absolute left-0 right-0 top-5 h-1.5 rounded-full bg-surface-2" />
      <div className="absolute top-5 h-1.5 rounded-full" style={{ left: `${x(putWall)}%`, width: `${x(callWall) - x(putWall)}%`, background: "color-mix(in srgb, var(--accent) 30%, transparent)" }} />
      <div className="absolute top-3.5 h-4 w-0.5" style={{ left: `${x(putWall)}%`, background: "var(--good-text)" }} />
      <div className="absolute top-3.5 h-4 w-0.5" style={{ left: `${x(callWall)}%`, background: "var(--critical)" }} />
      {maxPain != null ? <div className="absolute top-[18px] h-2.5 w-2.5 rotate-45 border border-surface bg-warning" style={{ left: `calc(${x(maxPain)}% - 5px)` }} title={`Max pain ${maxPain}`} /> : null}
      <div className="absolute top-[17px] h-3 w-3 rounded-full border-2 border-surface bg-ink" style={{ left: `calc(${x(spot)}% - 6px)` }} title={`Spot ${spot}`} />
      <div className="tabular absolute top-0 whitespace-nowrap text-[10px]" style={{ ...at(putWall), color: "var(--good-text)" }}>{putWall} <span className="text-muted">{pc(putWall)}</span></div>
      <div className="tabular absolute top-0 whitespace-nowrap text-[10px]" style={{ ...at(callWall), color: "var(--critical)" }}>{callWall} <span className="text-muted">{pc(callWall)}</span></div>
      <div className="absolute bottom-0 left-0 text-[10px] text-muted">put wall · support</div>
      <div className="absolute bottom-0 right-0 text-[10px] text-muted">call wall · resistance</div>
    </div>
  );
}

export function Stat({ label, value, sub, title, className, info }: { label: string; value: React.ReactNode; sub?: React.ReactNode; title?: string; className?: string; info?: GlossaryKey }) {
  return (
    <div title={title} className={cn("min-w-0", className)}>
      <div className="flex items-center gap-1 text-[11px] text-ink-2">{label}{info ? <InfoTip k={info} /> : null}</div>
      <div className="tabular truncate text-sm font-semibold text-ink">{value}</div>
      {sub ? <div className="tabular truncate text-[11px] text-muted">{sub}</div> : null}
    </div>
  );
}

export const pcrRead = (v: number | null | undefined): { text: string; color: string } =>
  v == null ? { text: "–", color: "var(--muted)" } : v >= 1.3 ? { text: "put-heavy", color: "var(--good-text)" } : v <= 0.7 ? { text: "call-heavy", color: "var(--critical)" } : { text: "balanced", color: "var(--ink-2)" };
