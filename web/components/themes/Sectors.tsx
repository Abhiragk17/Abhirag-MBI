"use client";

import { Fragment, useMemo, useState } from "react";
import Link from "next/link";
import { useApp } from "@/components/AppShell";
import type { ChartTokens } from "@/components/charts/EChart";
import { Segmented } from "@/components/ui/button";
import { Card, CardBody, CardHeader, EmptyState } from "@/components/ui/card";
import type { GroupRow, SectorRow, SectorsFile } from "@/lib/themes";
import { PERIODS } from "@/lib/themes";
import { RotationGraph } from "./RotationGraph";
import { Delta, groupHref, heatColor, QuadBadge, Ret, ScoreBar, Th } from "./shared";

type SortKey = "score" | "ret_1M" | "rel_3M" | "pct_ema20" | "accum";
const accumNet = (g: GroupRow) => (g.pct_accum == null || g.pct_distrib == null ? null : g.pct_accum - g.pct_distrib);
const SORTS: { value: SortKey; label: string }[] = [
  { value: "score", label: "Score" }, { value: "ret_1M", label: "1M return" }, { value: "rel_3M", label: "3M vs benchmark" },
  { value: "pct_ema20", label: "Breadth" }, { value: "accum", label: "Net accumulation" },
];

/** Sector leaderboard that rolls up the groups: click a sector to drill down into its groups. */
export function SectorBoard({ data, groups, t }: { data: SectorsFile | null; groups: GroupRow[]; t: ChartTokens }) {
  const { ema } = useApp();
  const [sort, setSort] = useState<SortKey>("score");
  const [open, setOpen] = useState<string | null>(null);
  const rows = useMemo(() => {
    if (!data) return [];
    const val = (s: SectorRow) => (sort === "accum" ? accumNet(s) : (s[sort] as number | null | undefined)) ?? -Infinity;
    return [...data.sectors].filter((s) => s.n_eligible > 0).sort((a, b) => val(b) - val(a));
  }, [data, sort]);
  const byName = useMemo(() => new Map(groups.map((g) => [g.name, g])), [groups]);
  if (!data) return <EmptyState title="No sector data yet" reason="Run `python -m mbi themes` (needs Indian_Theme_Sectors.json)." />;
  const cell = (v: number | null | undefined) => (v == null ? undefined : { background: heatColor(v, 15, t.dark).bg, color: heatColor(v, 15, t.dark).fg });
  const bname = data.bench.label ?? "benchmark";
  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader title="Sectors" info="th_sectors"
          subtitle={`${rows.length} sectors rolling up ${groups.length} groups, measured against: ${bname}. Click a sector to see its groups.`}
          actions={<Segmented<SortKey> label="Sort by" value={sort} onChange={setSort} options={SORTS} />} />
        <CardBody>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[980px] text-xs">
              <thead className="border-b border-line text-left text-ink-2">
                <tr>
                  <Th>#</Th><Th>Sector</Th><Th info="th_score">Score</Th><Th info="th_quadrant">Rotation</Th>
                  {PERIODS.map((p) => <Th key={p} right>{p}</Th>)}
                  <Th right info="th_rel_3m">3M vs bench</Th><Th right info="th_pct_ema">%&gt;EMA20</Th>
                  <Th right info="th_deliv">Deliv %</Th><Th right info="th_accum_net">Accum − dist</Th><Th right info="th_sector_groups">Groups</Th><Th right info="th_n">n</Th>
                </tr>
              </thead>
              <tbody>
                {rows.map((s, i) => {
                  const isOpen = open === s.name;
                  const kids = s.groups.map((g) => byName.get(g.name)).filter((g): g is GroupRow => !!g).sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
                  const an = accumNet(s);
                  return (
                    <Fragment key={s.name}>
                      <tr className="cursor-pointer border-b border-line/60 hover:bg-surface-2" onClick={() => setOpen(isOpen ? null : s.name)}>
                        <td className="py-1.5 pr-3 tabular text-ink-2">{i + 1} <Delta v={s.rank != null && s.rank_5d != null ? s.rank_5d - s.rank : null} /></td>
                        <td className="py-1.5 pr-3 font-medium">
                          <button type="button" aria-expanded={isOpen} className="inline-flex items-center gap-1.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" onClick={(e) => { e.stopPropagation(); setOpen(isOpen ? null : s.name); }}>
                            <span aria-hidden className="text-muted">{isOpen ? "▾" : "▸"}</span>{s.name}
                          </button>
                        </td>
                        <td className="py-1.5 pr-3"><ScoreBar v={s.score} /></td>
                        <td className="py-1.5 pr-3"><QuadBadge q={s.quadrant} /></td>
                        {PERIODS.map((p) => { const v = s[`ret_${p}` as const]; return <td key={p} className="px-1 py-1.5 text-right tabular" style={cell(v)}>{v == null ? "–" : `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(1)}%`}</td>; })}
                        <td className="py-1.5 pr-3 text-right"><Ret v={s.rel_3M} /></td>
                        <td className="py-1.5 pr-3 text-right tabular">{s.pct_ema20 == null ? "–" : `${s.pct_ema20.toFixed(0)}%`}</td>
                        <td className="py-1.5 pr-3 text-right tabular">{s.deliv_pct == null ? "–" : `${s.deliv_pct.toFixed(0)}%`} <Delta v={s.deliv_chg ?? null} /></td>
                        <td className="py-1.5 pr-3 text-right tabular">{an == null ? "–" : <span style={{ color: an > 0 ? "var(--good-text)" : an < 0 ? "var(--critical)" : undefined }}>{an > 0 ? "+" : an < 0 ? "−" : ""}{Math.abs(an).toFixed(0)}</span>}</td>
                        <td className="py-1.5 pr-3 text-right tabular text-ink-2">{s.n_groups}</td>
                        <td className="py-1.5 pr-3 text-right tabular text-ink-2">{s.n_eligible}/{s.n_total}</td>
                      </tr>
                      {isOpen ? (
                        <tr className="border-b border-line/60 bg-surface-2/50">
                          <td />
                          <td colSpan={14} className="py-2 pr-3">
                            <div className="mb-1 text-[11px] font-medium text-ink-2">Groups in {s.name}, strongest first</div>
                            <table className="w-full text-xs">
                              <thead className="text-left text-muted"><tr><th className="py-0.5 font-medium">Group</th><th className="py-0.5 font-medium">Score</th><th className="py-0.5 font-medium">Rotation</th><th className="py-0.5 text-right font-medium">1M</th><th className="py-0.5 text-right font-medium">3M vs bench</th><th className="py-0.5 text-right font-medium">%&gt;EMA20</th><th className="py-0.5 text-right font-medium">n</th></tr></thead>
                              <tbody>
                                {kids.map((g) => (
                                  <tr key={g.slug} className="border-t border-line/40">
                                    <td className="py-1 pr-3"><Link className="hover:underline" href={`${groupHref(g.slug)}?ema=${ema}`} target="_blank" rel="noopener">{g.name}</Link>{g.low_n ? <span className="ml-1 text-[10px] text-muted">low n</span> : null}</td>
                                    <td className="py-1 pr-3"><ScoreBar v={g.score} /></td>
                                    <td className="py-1 pr-3"><QuadBadge q={g.quadrant} /></td>
                                    <td className="py-1 text-right"><Ret v={g.ret_1M} /></td>
                                    <td className="py-1 text-right"><Ret v={g.rel_3M} /></td>
                                    <td className="py-1 text-right tabular">{g.pct_ema20 == null ? "–" : `${g.pct_ema20.toFixed(0)}%`}</td>
                                    <td className="py-1 text-right tabular text-ink-2">{g.n_eligible}/{g.n_total}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </td>
                        </tr>
                      ) : null}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-[11px] text-muted">Return cells are shaded by size (full colour at ±15%). Each sector is one equal-weight index of every counted stock in its groups.</p>
        </CardBody>
      </Card>
      <Card>
        <CardHeader title="Sector rotation (RRG)" info="th_quadrant" subtitle="Same rotation graph as for groups, one line per sector. Sectors have no page of their own: open a group from the table above." />
        <CardBody><RotationGraph rrg={data.rrg} t={t} href={() => null} /></CardBody>
      </Card>
    </div>
  );
}
