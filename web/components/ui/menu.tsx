"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

/** Small click-to-open panel: closes on outside click, Escape or when `closeOnClick` content is clicked. */
export function Dropdown({ label, trigger, children, align = "right", className, panelClassName, closeOnClick = true, role = "menu" }: {
  label: string; trigger: React.ReactNode; children: React.ReactNode; align?: "left" | "right";
  className?: string; panelClassName?: string; closeOnClick?: boolean;
  /** "dialog" for a panel of information rather than a list of menu items. */ role?: "menu" | "dialog";
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left?: number; right?: number }>({ top: 0 });
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); root.current?.querySelector("button")?.focus(); } };
    const close = () => setOpen(false);
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    window.addEventListener("scroll", close, true);   // a fixed panel would drift away from its trigger
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc);
      window.removeEventListener("scroll", close, true); window.removeEventListener("resize", close);
    };
  }, [open]);

  return (
    <div ref={root} className={cn("relative", className)}>
      <button type="button" aria-haspopup={role} aria-expanded={open} aria-label={label} onClick={(e) => {
          // fixed positioning so scroll containers (tables) can't clip the panel
          const r = e.currentTarget.getBoundingClientRect();
          setPos(align === "right" ? { top: r.bottom + 4, right: window.innerWidth - r.right } : { top: r.bottom + 4, left: r.left });
          setOpen((o) => !o);
        }}
        className="inline-flex h-8 items-center gap-1 rounded-md px-2 text-sm hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
        {trigger}
      </button>
      {open ? (
        <div role={role} aria-label={role === "dialog" ? label : undefined} onClick={closeOnClick ? () => setOpen(false) : undefined} style={pos}
          className={cn("fixed z-50 min-w-[12rem] rounded-lg border border-line bg-surface p-1 shadow-xl", panelClassName)}>
          {children}
        </div>
      ) : null}
    </div>
  );
}

export const menuItem = "flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left text-sm hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent";
