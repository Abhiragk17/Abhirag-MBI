import * as React from "react";
import { cn } from "@/lib/utils";
import type { GlossaryKey } from "@/lib/glossary";
import { InfoTip } from "./info";

export function Card({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("rounded-xl border border-line bg-surface shadow-card", className)} {...props} />;
}

export function CardHeader({
  title, subtitle, actions, info, className, page = false,
}: { title: React.ReactNode; subtitle?: React.ReactNode; actions?: React.ReactNode; info?: GlossaryKey; className?: string; /** This header names the page: render it as the h1. */ page?: boolean }) {
  const H = page ? "h1" : "h2";
  return (
    <div className={cn("flex flex-wrap items-start justify-between gap-2 px-4 pt-3", className)}>
      <div className="min-w-0">
        <H className={cn("flex items-center gap-1.5 font-semibold text-ink", page ? "text-lg tracking-tight" : "text-sm")}>{title}{info ? <InfoTip k={info} /> : null}</H>
        {subtitle ? <p className="mt-0.5 text-xs text-ink-2">{subtitle}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

export function CardBody({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("px-4 pb-4 pt-2", className)} {...props} />;
}

export function EmptyState({ title, reason, className }: { title: string; reason?: React.ReactNode; className?: string }) {
  return (
    <div className={cn("flex min-h-[120px] flex-col items-center justify-center rounded-md border border-dashed border-line px-4 py-6 text-center", className)}>
      <p className="text-sm font-medium text-ink-2">{title}</p>
      {reason ? <p className="mt-1 max-w-md text-xs text-muted">{reason}</p> : null}
    </div>
  );
}

export function Skeleton({ className, label = "Loading" }: { className?: string; label?: string }) {
  return <div role="status" aria-busy="true" aria-label={label} className={cn("animate-pulse rounded-lg bg-surface-2", className)} />;
}
