import { ChevronDown } from "lucide-react";
import Link from "next/link";

const STYLE = {
  ok: { color: "var(--good)", icon: "●" },
  warn: { color: "var(--warning)", icon: "▲" },
  partial: { color: "var(--serious)", icon: "◐" },
  error: { color: "var(--critical)", icon: "■" },
} as const;

/** green = ok, yellow = recovered/fallback, orange = partial, red = failed/stale.
 * Icon + label always accompany the colour. */
export function StatusBadge({ level, label, plain }: { level: keyof typeof STYLE; label: string; plain?: boolean }) {
  const s = STYLE[level];
  if (plain) {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-ink"><span aria-hidden style={{ color: s.color }}>{s.icon}</span><span className="hidden sm:inline">{label}</span><ChevronDown aria-hidden className="h-3.5 w-3.5 text-muted" /></span>
    );
  }
  return (
    <Link
      href="/data"
      className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-2 py-0.5 text-xs font-medium text-ink hover:bg-surface-2"
      title="Data status - open Data & Quality"
    >
      <span aria-hidden style={{ color: s.color }}>{s.icon}</span>
      {label}
    </Link>
  );
}
