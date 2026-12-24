"use client";

import { cn } from "@/lib/utils";

/** Page-level bar pinned directly under the app header (the header publishes --header-h). */
export function SubBar({ children, actions, className }: { children: React.ReactNode; actions?: React.ReactNode; className?: string }) {
  return (
    <div style={{ top: "var(--header-h, 52px)" }}
      className={cn("sticky z-30 -mx-4 mb-3 flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-line bg-page/95 px-4 backdrop-blur", className)}>
      <div className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto">{children}</div>
      {actions ? <div className="flex flex-wrap items-center gap-2 py-1.5">{actions}</div> : null}
    </div>
  );
}

/** A tab in a SubBar: underline marks the current one. */
export function SubTab({ active, onClick, children, count }: { active: boolean; onClick: () => void; children: React.ReactNode; count?: number | string }) {
  return (
    <button type="button" role="tab" aria-selected={active} onClick={onClick}
      className={cn("-mb-px whitespace-nowrap border-b-2 px-3 py-2.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent",
        active ? "border-accent font-semibold text-ink" : "border-transparent text-ink-2 hover:text-ink")}>
      {children}{count != null ? <span className="tabular ml-1.5 text-xs text-muted">{count}</span> : null}
    </button>
  );
}
