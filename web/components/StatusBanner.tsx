"use client";

import { AlertTriangle, CircleAlert, CircleDashed, Info, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import type { Banner } from "@/lib/types";

const LEVEL = {
  info: { bar: "var(--muted)", icon: Info, label: "Info" },
  warn: { bar: "var(--warning)", icon: AlertTriangle, label: "Warning" },
  partial: { bar: "var(--serious)", icon: CircleDashed, label: "Partial" },
  error: { bar: "var(--critical)", icon: CircleAlert, label: "Error" },
} as const;

export function StatusBanner({ banners }: { banners: Banner[] }) {
  const [dismissed, setDismissed] = useState<string[]>([]);
  const [expanded, setExpanded] = useState<string | null>(null);
  useEffect(() => {
    try {
      setDismissed(JSON.parse(sessionStorage.getItem("mbi.dismissed") ?? "[]"));
    } catch { /* storage unavailable */ }
  }, []);
  const dismiss = (id: string) => {
    const next = [...dismissed, id];
    setDismissed(next);
    try { sessionStorage.setItem("mbi.dismissed", JSON.stringify(next)); } catch { /* storage unavailable */ }
  };
  const visible = banners.filter((b) => !dismissed.includes(b.id));
  if (!visible.length) return null;
  return (
    <div className="mx-auto mt-3 flex max-w-[1500px] flex-col gap-2 px-4" role="status">
      {visible.map((b) => {
        const l = LEVEL[b.level];
        return (
          <div key={b.id} className="flex items-start gap-2.5 rounded-lg border px-3 py-1.5 text-[13px]"
            style={{ borderColor: `color-mix(in srgb, ${l.bar} 45%, var(--line))`, background: `color-mix(in srgb, ${l.bar} 9%, var(--surface))` }}>
            <l.icon aria-hidden className="mt-0.5 h-4 w-4 shrink-0" style={{ color: `color-mix(in srgb, ${l.bar} 75%, var(--ink))` }} />
            <div className="min-w-0 flex-1">
              <span className="sr-only">{l.label}: </span>
              <span>{b.message}</span>
              {b.details?.length ? (
                <button className="ml-2 text-xs text-ink-2 underline" onClick={() => setExpanded(expanded === b.id ? null : b.id)}>
                  {expanded === b.id ? "hide details" : `details (${b.details.length})`}
                </button>
              ) : null}
              {b.link ? <Link href={b.link} className="ml-2 text-xs text-ink-2 underline">{b.link.includes("log") ? "View log" : "Open data page"}</Link> : null}
              {expanded === b.id && b.details ? (
                <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap rounded bg-surface-2 p-2 font-mono text-xs text-ink-2">{b.details.join("\n")}</pre>
              ) : null}
            </div>
            <button aria-label="Dismiss" className="-mr-1 rounded p-0.5 text-ink-2 hover:bg-surface-2 hover:text-ink" onClick={() => dismiss(b.id)}><X aria-hidden className="h-4 w-4" /></button>
          </div>
        );
      })}
    </div>
  );
}
