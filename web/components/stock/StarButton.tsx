"use client";

import { useWatchlists } from "@/lib/watchlist";
import { cn } from "@/lib/utils";

/** Adds/removes a symbol in the active watchlist. */
export function StarButton({ symbol, className }: { symbol: string; className?: string }) {
  const { has, toggle, active } = useWatchlists();
  const on = has(symbol);
  return (
    <button type="button" aria-pressed={on} onClick={(e) => { e.preventDefault(); e.stopPropagation(); toggle(symbol); }}
      title={on ? `Remove ${symbol} from “${active}”` : `Add ${symbol} to “${active}”`}
      aria-label={on ? `Remove ${symbol} from watchlist ${active}` : `Add ${symbol} to watchlist ${active}`}
      className={cn("rounded px-1 text-base leading-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent", on ? "text-warning" : "text-muted hover:text-ink", className)}
      style={on ? { color: "var(--warning)" } : undefined}>
      {on ? "★" : "☆"}
    </button>
  );
}
