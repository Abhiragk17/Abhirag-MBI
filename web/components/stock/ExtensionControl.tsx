"use client";

import { useEffect, useState } from "react";
import { InfoTip } from "@/components/ui/info";
import { EXT_COLORS, setExtension, useExtension } from "@/lib/extension";

const input = "h-7 w-14 rounded-md border border-line bg-surface px-1.5 text-right text-xs tabular focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50";

/** Keeps the typed text while editing; applies it on blur or Enter (out-of-range values fall back). */
function NumberBox({ label, value, disabled, onCommit }: { label: string; value: number; disabled: boolean; onCommit: (v: number) => void }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const commit = () => { const v = Number(text); if (text.trim() && Number.isFinite(v)) onCommit(v); setText(String(value)); };
  return (
    <input aria-label={label} title={label} inputMode="decimal" disabled={disabled} value={text} className={input}
      onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} />
  );
}

export function ExtensionControl() {
  const s = useExtension();
  const dot = (side: 1 | -1) => <span aria-hidden className="inline-block h-2 w-2 rounded-full" style={{ background: EXT_COLORS[side] }} />;
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-ink-2">
      <label className="inline-flex items-center gap-1.5 font-medium">
        <input type="checkbox" checked={s.on} onChange={(e) => setExtension({ on: e.target.checked })} />
        Mark over-extended candles
      </label>
      <InfoTip k="extension" />
      <span className="inline-flex items-center gap-1">EMA <NumberBox label="Extension EMA length (2 to 200)" value={s.length} disabled={!s.on} onCommit={(length) => setExtension({ length })} /></span>
      <span className="inline-flex items-center gap-1">{dot(1)} above <NumberBox label="ATR% multiple above the EMA" value={s.above} disabled={!s.on} onCommit={(above) => setExtension({ above })} />×</span>
      <span className="inline-flex items-center gap-1">{dot(-1)} below <NumberBox label="ATR% multiple below the EMA" value={s.below} disabled={!s.on} onCommit={(below) => setExtension({ below })} />×</span>
    </div>
  );
}
