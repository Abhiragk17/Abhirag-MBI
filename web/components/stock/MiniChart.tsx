"use client";

import { memo } from "react";
import type { MiniBars } from "@/lib/bars";
import { EXT_COLORS, extensionMarks, useExtension } from "@/lib/extension";
import { EMA_COLORS } from "./emaColors";

const W = 600;

/** Dependency-free SVG candles + EMAs + volume: cheap enough to render dozens at once. */
export const MiniChart = memo(function MiniChart({ bars, n = 120, height = 150, emas = [20, 50] }: {
  bars: MiniBars; n?: number; height?: number; emas?: (10 | 20 | 50 | 200)[];
}) {
  const ext = useExtension();
  const len = bars.c.length;
  const from = Math.max(0, len - n), cnt = len - from;
  const volH = height * 0.18, pH = height - volH - 4, pad = 7;

  let lo = Infinity, hi = -Infinity, vmax = 0;
  for (let i = from; i < len; i++) {
    lo = Math.min(lo, bars.l[i]); hi = Math.max(hi, bars.h[i]); vmax = Math.max(vmax, bars.v[i]);
  }
  for (const e of emas) {
    const s = bars[`ema${e}` as const];
    for (let i = from; i < len; i++) { if (s[i] < lo) lo = s[i]; if (s[i] > hi) hi = s[i]; }
  }
  const span = hi - lo || 1;
  const y = (p: number) => pad + (1 - (p - lo) / span) * (pH - pad * 2);
  const step = W / cnt, bw = Math.max(1, step * 0.62);
  const x = (i: number) => (i - from + 0.5) * step;
  const marks = extensionMarks(bars.c.map((close, i) => ({ high: bars.h[i], low: bars.l[i], close })), ext,
    (bars as unknown as Record<string, number[] | undefined>)[`ema${ext.length}`]).filter((m) => m.index >= from);

  return (
    <svg viewBox={`0 0 ${W} ${height}`} preserveAspectRatio="none" width="100%" height={height} role="img"
      aria-label={`Price chart, last ${cnt} sessions, close ${bars.c[len - 1]}`} className="block">
      {Array.from({ length: cnt }, (_, k) => {
        const i = from + k, up = bars.c[i] >= bars.o[i], col = up ? "var(--good)" : "var(--critical)";
        const top = y(Math.max(bars.o[i], bars.c[i])), bot = y(Math.min(bars.o[i], bars.c[i]));
        return (
          <g key={i} stroke={col} fill={col}>
            <line x1={x(i)} x2={x(i)} y1={y(bars.h[i])} y2={y(bars.l[i])} strokeWidth={1} vectorEffect="non-scaling-stroke" />
            <rect x={x(i) - bw / 2} width={bw} y={top} height={Math.max(1, bot - top)} stroke="none" />
            {vmax ? <rect x={x(i) - bw / 2} width={bw} y={height - (bars.v[i] / vmax) * volH} height={(bars.v[i] / vmax) * volH} stroke="none" opacity={0.35} /> : null}
          </g>
        );
      })}
      {marks.map((m) => {
        // zero-length round-capped line: stays a circle although the viewBox is stretched
        const cy = m.side === 1 ? y(bars.h[m.index]) - 4 : y(bars.l[m.index]) + 4;
        return <line key={`x${m.index}`} x1={x(m.index)} x2={x(m.index)} y1={cy} y2={cy} stroke={EXT_COLORS[m.side]} strokeWidth={5} strokeLinecap="round" vectorEffect="non-scaling-stroke" />;
      })}
      {emas.map((e) => {
        const s = bars[`ema${e}` as const];
        const d = Array.from({ length: cnt }, (_, k) => `${k ? "L" : "M"}${x(from + k).toFixed(1)} ${y(s[from + k]).toFixed(1)}`).join("");
        return <path key={e} d={d} fill="none" stroke={EMA_COLORS[e]} strokeWidth={1.4} vectorEffect="non-scaling-stroke" />;
      })}
    </svg>
  );
});
