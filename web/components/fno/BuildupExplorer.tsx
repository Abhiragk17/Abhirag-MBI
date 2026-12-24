"use client";

import type { EChartsOption } from "echarts";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { axisStyle, baseOption, chartTokens, EChart } from "@/components/charts/EChart";
import { Segmented } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { InfoTip } from "@/components/ui/info";
import type { GlossaryKey } from "@/lib/glossary";
import { heatColor } from "@/components/themes/shared";
import { fmtNum } from "@/lib/format";
import { BUILDUPS, BUILDUP_HEX, BUILDUP_HINT, BUILDUP_LABEL, lakhCr, signed, type Buildup, type FnoLatest, type FnoRow } from "@/lib/fno";
import type { Lookup } from "@/lib/lookup";
import { cn } from "@/lib/utils";
import { BuildupChip, FnoLink, fnoHref } from "./shared";

const BUILDUP_INFO: Record<Buildup, GlossaryKey> = { LB: "long_buildup", SB: "short_buildup", SC: "short_covering", LU: "long_unwinding" };

const cellOf = (l: Lookup | null, sym: string, key: string) => {
  if (!l) return null;
  const r = l.rowOf.get(sym);
  const c = l.ix.col[key];
  return r == null || c == null ? null : l.data.rows[r][c];
};

/** Delivery says the same thing as the futures (long build-up + accumulation, short build-up + distribution)? */
export function deliveryTag(l: Lookup | null, row: FnoRow): { text: string; good: boolean } | null {
  const acc = cellOf(l, row.symbol, "accum_flag") === 1 || cellOf(l, row.symbol, "silent_accum") === 1;
  const dis = cellOf(l, row.symbol, "distrib_flag") === 1;
  const bull = row.buildup === "LB" || row.buildup === "SC", bear = row.buildup === "SB" || row.buildup === "LU";
  if (acc && bull) return { text: "delivery confirms", good: true };
  if (dis && bear) return { text: "delivery confirms", good: false };
  if (acc && bear) return { text: "delivery disagrees: accumulating", good: true };
  if (dis && bull) return { text: "delivery disagrees: distributing", good: false };
  return null;
}

export function BuildupExplorer({ data, l, dark }: { data: FnoLatest; l: Lookup | null; dark: boolean }) {
  const router = useRouter();
  const t = chartTokens(dark);
  const [view, setView] = useState<"map" | "tree">("map");
  const [minVal, setMinVal] = useState(50);
  const [shown, setShown] = useState<Buildup[]>([...BUILDUPS]);
  const [colorBy, setColorBy] = useState<"ret" | "oi">("ret");

  const rows = useMemo(() => data.stocks.filter((r) => (r.fut_oi_val_cr ?? 0) >= minVal && r.fut_ret_pct != null && r.fut_oi_chg_pct != null), [data, minVal]);

  const scatter = useMemo<EChartsOption>(() => {
    const base = baseOption(t);
    const ax = axisStyle(t);
    const q = (vals: number[], p: number) => { const s = [...vals].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(p * (s.length - 1)))] ?? 1; };
    const xl = Math.max(2, Math.ceil(q(rows.map((r) => Math.abs(r.fut_ret_pct!)), 0.97))), yl = Math.max(5, Math.ceil(q(rows.map((r) => Math.abs(r.fut_oi_chg_pct!)), 0.97)));
    const xp = xl * 1.08, yp = yl * 1.08;                      // axis padding so clamped bubbles are not cut at the edge
    const clamp = (v: number, l_: number) => Math.max(-l_, Math.min(l_, v));
    const maxV = Math.max(1, ...rows.map((r) => r.fut_oi_val_cr ?? 0));
    const series = BUILDUPS.filter((b) => shown.includes(b)).map((b) => {
      const pts = rows.filter((r) => r.buildup === b);
      return {
        name: BUILDUP_LABEL[b], type: "scatter" as const, clip: false,
        data: pts.map((r) => ({ value: [clamp(r.fut_ret_pct!, xl), clamp(r.fut_oi_chg_pct!, yl)], sym: r, name: r.symbol })),
        symbolSize: (v: unknown, p: unknown) => { const r = (p as { data: { sym: FnoRow } }).data.sym; return 6 + 26 * Math.sqrt((r.fut_oi_val_cr ?? 0) / maxV); },
        itemStyle: { color: BUILDUP_HEX(b, dark), opacity: 0.72, borderColor: t.surface, borderWidth: 1 },
        label: { show: true, position: "right" as const, color: t.ink2, fontSize: 10, formatter: (p: unknown) => ((p as { data: { sym: FnoRow } }).data.sym.fut_oi_val_cr ?? 0) >= maxV * 0.12 ? (p as { name: string }).name : "" },
        emphasis: { label: { show: true, fontWeight: 700, color: t.ink }, itemStyle: { borderColor: t.ink, borderWidth: 2 } },
      };
    });
    const quad = (text: string, b: Buildup, x0: number, x1: number, y0: number, y1: number, pos: string) =>
      [{ name: text, coord: [x0, y0], itemStyle: { color: BUILDUP_HEX(b, dark), opacity: 0.06 }, label: { show: true, position: pos, color: t.muted, fontSize: 11, fontWeight: 600, formatter: text } }, { coord: [x1, y1] }];
    (series[0] as { markLine?: unknown; markArea?: unknown }).markLine = { silent: true, symbol: "none", label: { show: false }, lineStyle: { color: t.axis, type: "dashed" }, data: [{ xAxis: 0 }, { yAxis: 0 }] };
    (series[0] as { markArea?: unknown }).markArea = { silent: true, data: [
      quad("LONG BUILD-UP", "LB", 0, xl, 0, yl, "insideTopRight"), quad("SHORT BUILD-UP", "SB", -xl, 0, 0, yl, "insideTopLeft"),
      quad("SHORT COVERING", "SC", 0, xl, -yl, 0, "insideBottomRight"), quad("LONG UNWINDING", "LU", -xl, 0, -yl, 0, "insideBottomLeft")] };
    return {
      ...base, grid: { left: 54, right: 24, top: 16, bottom: 44 },
      tooltip: {
        ...(base.tooltip as object), trigger: "item",
        formatter: (p: unknown) => {
          const r = (p as { data: { sym: FnoRow } }).data.sym;
          return `<b>${r.symbol}</b> · ${BUILDUP_LABEL[r.buildup as Buildup] ?? ""}<br/>Futures price ${signed(r.fut_ret_pct, 2, "%")} · OI ${signed(r.fut_oi_chg_pct, 1, "%")}<br/>OI value ${lakhCr(r.fut_oi_val_cr)} · PCR ${fmtNum(r.pcr_oi, 2)} · IV ${fmtNum(r.atm_iv, 1)}%<br/><span style="color:${t.muted}">click to open</span>`;
        },
      },
      xAxis: { type: "value", min: -xp, max: xp, name: "Futures price change today (%)", nameLocation: "middle", nameGap: 28, nameTextStyle: { color: t.muted, fontSize: 11 }, ...ax, axisLabel: { ...ax.axisLabel, formatter: "{value}%" } },
      yAxis: { type: "value", min: -yp, max: yp, name: "Open interest change (%)", nameLocation: "middle", nameGap: 40, nameTextStyle: { color: t.muted, fontSize: 11 }, ...ax, axisLabel: { ...ax.axisLabel, formatter: "{value}%" } },
      series,
    } as EChartsOption;
  }, [rows, shown, t, dark]);

  const tree = useMemo<EChartsOption>(() => {
    const base = baseOption(t);
    const val = (r: FnoRow) => (colorBy === "ret" ? r.fut_ret_pct : r.fut_oi_chg_pct) ?? 0;
    const lim = colorBy === "ret" ? 3 : 10;
    const bySector = new Map<string, FnoRow[]>();
    for (const r of rows) {
      const sec = (cellOf(l, r.symbol, "sector") as string | null) || "Other";
      bySector.set(sec, [...(bySector.get(sec) ?? []), r]);
    }
    const data_ = Array.from(bySector.entries()).map(([sec, rs]) => ({
      name: sec, value: rs.reduce((a, r) => a + (r.fut_oi_val_cr ?? 0), 0),
      children: rs.map((r) => { const c = heatColor(val(r), lim, dark); return { name: r.symbol, value: r.fut_oi_val_cr ?? 0, r, itemStyle: { color: c.bg }, label: { color: c.fg } }; }),
    }));
    return {
      ...base,
      tooltip: { ...(base.tooltip as object), formatter: (p: unknown) => { const d = (p as { data: { r?: FnoRow; name: string } }).data; return d.r ? `<b>${d.name}</b> · ${d.r.buildup ? BUILDUP_LABEL[d.r.buildup as Buildup] : "no build-up"}<br/>Price ${signed(d.r.fut_ret_pct, 2, "%")} · OI ${signed(d.r.fut_oi_chg_pct, 1, "%")}<br/>OI value ${lakhCr(d.r.fut_oi_val_cr)}` : `<b>${d.name}</b>`; } },
      series: [{
        type: "treemap", data: data_ as never, roam: false, nodeClick: false, breadcrumb: { show: false }, top: 0, bottom: 0, left: 0, right: 0, squareRatio: 1.2,
        upperLabel: { show: true, height: 18, color: t.ink2, fontSize: 11, fontWeight: 600 },
        label: { show: true, formatter: (p: { name: string; data: { r?: FnoRow } }) => (p.data.r ? `${p.name}\n${signed(val(p.data.r), colorBy === "ret" ? 1 : 0, "%")}` : p.name), fontSize: 11, overflow: "truncate" },
        itemStyle: { borderColor: t.surface, borderWidth: 1, gapWidth: 1 }, levels: [{ itemStyle: { borderColor: t.surface, borderWidth: 3, gapWidth: 2 } }, { colorSaturation: [0.3, 0.6] }],
      }],
    } as EChartsOption;
  }, [rows, l, dark, t, colorBy]);

  const tables = useMemo(() => BUILDUPS.map((b) => ({
    b, rows: rows.filter((r) => r.buildup === b).sort((a, c) => Math.abs(c.fut_oi_chg_pct ?? 0) - Math.abs(a.fut_oi_chg_pct ?? 0)).slice(0, 8),
    n: rows.filter((r) => r.buildup === b).length,
  })), [rows]);

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader title="Stock futures: build-up map" info="fno_map"
          subtitle={`${rows.length} F&O stocks with at least ₹${minVal} cr of futures open interest, as of ${data.date}. Price and open interest together tell new positions from closing ones.`}
          actions={<>
            <Segmented label="View" value={view} onChange={setView} options={[{ value: "map", label: "Scatter" }, { value: "tree", label: "Sector treemap" }]} />
            {view === "tree" ? <Segmented label="Colour by" value={colorBy} onChange={setColorBy} options={[{ value: "ret", label: "Price %" }, { value: "oi", label: "OI %" }]} /> : null}
            <label className="flex items-center gap-1.5 text-xs text-ink-2">Min OI ₹ cr
              <select value={minVal} onChange={(e) => setMinVal(Number(e.target.value))} className="h-8 rounded-md border border-line bg-surface px-1.5 text-xs">
                {[0, 25, 50, 100, 250, 500, 1000].map((v) => <option key={v} value={v}>{v}</option>)}
              </select>
            </label>
          </>} />
        <CardBody>
          {view === "map" ? (
            <div className="mb-2 flex flex-wrap items-center gap-1.5">
              {BUILDUPS.map((b) => {
                const on = shown.includes(b);
                return (
                  <button key={b} type="button" aria-pressed={on} title={BUILDUP_HINT[b]} onClick={() => setShown(on ? shown.filter((x) => x !== b) : [...shown, b])}
                    className={cn("inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent", on ? "border-ink/40 bg-surface-2" : "border-line text-muted")}>
                    <span aria-hidden className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: BUILDUP_HEX(b, dark), opacity: on ? 1 : 0.35 }} />{BUILDUP_LABEL[b]} <span className="tabular text-muted">{tables.find((x) => x.b === b)?.n}</span><InfoTip k={BUILDUP_INFO[b]} focusable={false} />
                  </button>
                );
              })}
              <span className="ml-auto text-[11px] text-muted">Bubble size = futures OI value · click a bubble to open it</span>
            </div>
          ) : <p className="mb-2 text-[11px] text-muted">Tile size = futures OI value, grouped by NSE sector. Click a tile to open it.</p>}
          {rows.length === 0 ? <p className="py-10 text-center text-xs text-muted">No stocks pass the filter.</p> : (
            <EChart option={view === "map" ? scatter : tree} height={view === "map" ? 480 : 520} replace ariaLabel={view === "map" ? "Scatter of futures price change against open interest change" : "Treemap of F&O stocks by sector"}
              onEvents={{ click: ((p: { data?: { sym?: FnoRow; r?: FnoRow } }) => { const s = p.data?.sym ?? p.data?.r; if (s) router.push(fnoHref(s.symbol)); }) as never }} />
          )}
        </CardBody>
      </Card>

      <div className="grid gap-4 md:grid-cols-2">
        {tables.map(({ b, rows: rs, n }) => (
          <Card key={b}>
            <CardHeader info={BUILDUP_INFO[b]} title={<span className="flex items-center gap-2"><BuildupChip b={b} /><span className="text-xs font-normal text-ink-2">{n} stocks · largest OI change</span></span>} subtitle={BUILDUP_HINT[b]} />
            <CardBody>
              {rs.length === 0 ? <p className="py-4 text-center text-xs text-muted">None at this filter.</p> : (
                <table className="w-full text-xs">
                  <thead className="text-left text-ink-2"><tr><th className="py-1 font-medium">Stock</th><th className="py-1 text-right font-medium">Price</th><th className="py-1 text-right font-medium">OI</th><th className="py-1 text-right font-medium">OI value</th><th className="py-1 pl-3 font-medium">Delivery</th></tr></thead>
                  <tbody>
                    {rs.map((r) => {
                      const tag = deliveryTag(l, r);
                      return (
                        <tr key={r.symbol} className="border-t border-line/60 hover:bg-surface-2">
                          <td className="py-1"><FnoLink symbol={r.symbol} /></td>
                          <td className="tabular text-right" style={{ color: (r.fut_ret_pct ?? 0) >= 0 ? "var(--good-text)" : "var(--critical)" }}>{signed(r.fut_ret_pct, 2, "%")}</td>
                          <td className="tabular text-right">{signed(r.fut_oi_chg_pct, 1, "%")}</td>
                          <td className="tabular text-right text-ink-2">{lakhCr(r.fut_oi_val_cr)}</td>
                          <td className="pl-3 text-[11px]">{tag ? <span style={{ color: tag.good ? "var(--good-text)" : "var(--critical)" }}>{tag.good ? "✓ " : "⚠ "}{tag.text}</span> : <span className="text-muted">–</span>}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </CardBody>
          </Card>
        ))}
      </div>
    </div>
  );
}
