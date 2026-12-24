"use client";

import type { Ema } from "@/lib/types";
import { Segmented } from "./ui/button";

export function EmaSelector({ value, onChange }: { value: Ema; onChange: (e: Ema) => void }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-ink-2">
    <span aria-hidden>EMA</span>
    <Segmented<Ema>
      label="EMA length"
      value={value}
      onChange={onChange}
      options={[
        { value: 10, label: "10" },
        { value: 20, label: "20" },
        { value: 50, label: "50" },
      ]}
    />
    </span>
  );
}
