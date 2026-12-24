"use client";

import Link from "next/link";
import { useMemo } from "react";
import { useApp } from "@/components/AppShell";
import { QuadBadge, Delta } from "@/components/themes/shared";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { InfoTip } from "@/components/ui/info";
import { fmtNum } from "@/lib/format";
import type { GlossaryKey } from "@/lib/glossary";
import { chartHref, useLookup } from "@/lib/lookup";

const sgn = (v: number | null, d = 1) => (v == null ? "–" : `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(d)}`);
const col = (v: number | null) => (v == null || v === 0 ? undefined : { color: v > 0 ? "var(--good-text)" : "var(--critical)" });
const ord = (n: number) => `${n}${["th", "st", "nd", "rd"][(n % 100 > 10 && n % 100 < 14) || n % 10 > 3 ? 0 : n % 10]}`;

function Tile({ label, value, sub, info, style }: { label: string; value: string; sub?: string; info?: GlossaryKey; style?: React.CSSProperties }) {
  return (
    <div className="min-w-[104px] rounded-md bg-surface-2 px-2.5 py-1.5">
      <div className="flex items-center gap-1 text-[11px] text-ink-2">{label}{info ? <InfoTip k={info} /> : null}</div>
      <div className="tabular text-sm font-semibold" style={style}>{value}</div>
      {sub ? <div className="tabular text-[11px] text-muted">{sub}</div> : null}
    </div>
  );
}

/** Where a stock stands among its peers (its theme group, or its NSE industry when it has none) and how that group is rotating. */
export function StockPeers({ symbol }: { symbol: string }) {
  const { dataVersion, ema } = useApp();
  const l = useLookup(dataVersion);
  const view = useMemo(() => {
    if (!l) return null;
    const ri = l.rowOf.get(symbol);
    if (ri == null) return null;
    const c = l.ix.col, rows = l.data.rows;
    const num = (r: (string | number | null)[], k: string) => (k in c && typeof r[c[k]] === "number" ? (r[c[k]] as number) : null);
    const str = (r: (string | number | null)[], k: string) => (k in c && typeof r[c[k]] === "string" ? (r[c[k]] as string) : null);
    const me = rows[ri];
    const group = str(me, "group"), industry = str(me, "industry");
    const basis = group ? { kind: "group" as const, name: group } : industry ? { kind: "industry" as const, name: industry } : null;
    if (!basis) return null;
    const key = basis.kind === "group" ? "group" : "industry";
    const peers = rows.filter((r) => str(r, key) === basis.name && num(r, "traded_today") === 1).map((r) => ({
      symbol: str(r, "symbol")!, ret_1d: num(r, "ret_1d"), ret_1m: num(r, "ret_1m"), ret_3m: num(r, "ret_3m"), rs: num(r, "rs_rating"),
      high: num(r, "high_52w_dist"), acc: num(r, "accum_score"), me: str(r, "symbol") === symbol,
    }));
    if (peers.length < 2) return { basis, peers: [], mine: null };
    const ranked = [...peers].filter((p) => p.rs != null).sort((a, b) => (b.rs ?? 0) - (a.rs ?? 0));
    const pos = ranked.findIndex((p) => p.me);
    const mine = peers.find((p) => p.me)!;
    const beat = (k: "ret_1m" | "ret_3m") => { const o = peers.filter((p) => !p.me && p[k] != null); return mine[k] == null || !o.length ? null : Math.round((o.filter((p) => (mine[k] as number) > (p[k] as number)).length / o.length) * 100); };
    const avg = (k: "ret_1m" | "ret_3m") => { const o = peers.filter((p) => !p.me && p[k] != null); return o.length ? o.reduce((a, p) => a + (p[k] as number), 0) / o.length : null; };
    return {
      basis, peers: ranked, n: ranked.length, pos, mine,
      vs1: mine.ret_1m != null && avg("ret_1m") != null ? mine.ret_1m - avg("ret_1m")! : null,
      vs3: mine.ret_3m != null && avg("ret_3m") != null ? mine.ret_3m - avg("ret_3m")! : null,
      alpha6: num(me, "alpha_ind_6m"), beat1: beat("ret_1m"), beat3: beat("ret_3m"),
      grp: basis.kind === "group" ? l.groupRows.get(basis.name) ?? null : null, slug: basis.kind === "group" ? l.slugOf.get(basis.name) ?? null : null,
    };
  }, [l, symbol]);

  if (!view || !view.peers.length || view.pos == null || view.pos < 0) return null;
  const { basis, grp, slug } = view;
  const shown = view.peers.slice(0, Math.max(8, view.pos + 1)).slice(0, 12);
  const third = view.n! / 3;
  const standing = view.pos < third ? "Leader of its peers" : view.pos >= view.n! - third ? "Laggard among its peers" : "Mid-pack";
  return (
    <Card>
      <CardHeader title="Peers and group standing" info="peers_card"
        subtitle={basis.kind === "group" ? `Compared with the ${view.n} traded stocks in its theme group.` : `No theme group: compared with the ${view.n} traded stocks in the same NSE industry (${basis.name}).`}
        actions={slug ? <Link href={`/themes/${slug}?ema=${ema}`} className="text-xs underline">Open group page →</Link> : null} />
      <CardBody className="flex flex-col gap-3">
        <div className="flex flex-wrap items-stretch gap-2">
          <Tile label="Rank by RS rating" info="peer_rank" value={`${ord(view.pos + 1)} of ${view.n}`} sub={standing} />
          <Tile label="1M vs peers" info="rel_group" value={`${sgn(view.vs1)} pp`} sub={view.beat1 == null ? undefined : `beats ${view.beat1}% of peers`} style={col(view.vs1 ?? null)} />
          <Tile label="3M vs peers" info="rel_group" value={`${sgn(view.vs3)} pp`} sub={view.beat3 == null ? undefined : `beats ${view.beat3}% of peers`} style={col(view.vs3 ?? null)} />
          {view.alpha6 != null ? <Tile label="6M vs group" info="rel_group" value={`${sgn(view.alpha6)} pp`} style={col(view.alpha6)} /> : null}
          {grp ? (
            <div className="min-w-[200px] rounded-md border border-line px-3 py-1.5">
              <div className="flex items-center gap-1 text-[11px] text-ink-2">{basis.name}<InfoTip k="group_standing" /></div>
              <div className="mt-0.5 flex flex-wrap items-center gap-2"><QuadBadge q={grp.quadrant} /><span className="tabular text-xs">rank <b>{grp.rank ?? "–"}</b> · score <b>{grp.score == null ? "–" : Math.round(grp.score)}</b></span><Delta v={grp.rank != null && grp.rank_5d != null ? grp.rank_5d - grp.rank : null} /></div>
              <div className="tabular mt-0.5 text-[11px] text-muted">group 1M {sgn(grp.ret_1M ?? null)}% · 3M vs market {sgn(grp.rel_3M ?? null)}% · {grp.pct_ema20 == null ? "–" : grp.pct_ema20.toFixed(0)}% above EMA20</div>
            </div>
          ) : null}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-xs">
            <thead className="text-left text-ink-2"><tr>
              <th className="py-1 font-medium">#</th><th className="py-1 font-medium">Stock</th><th className="py-1 text-right font-medium">1D %</th><th className="py-1 text-right font-medium">1M %</th>
              <th className="py-1 text-right font-medium">3M %</th><th className="py-1 text-right font-medium">RS</th><th className="py-1 text-right font-medium">From 52W high</th><th className="py-1 text-right font-medium">Accum.</th>
            </tr></thead>
            <tbody>
              {shown.map((p) => (
                <tr key={p.symbol} className={`border-t border-line/60 ${p.me ? "bg-surface-2 font-semibold" : "hover:bg-surface-2"}`}>
                  <td className="tabular py-1 text-ink-2">{view.peers.indexOf(p) + 1}</td>
                  <td className="py-1">{p.me ? <span>{p.symbol} <span className="font-normal text-muted">(this stock)</span></span> : <Link href={chartHref(p.symbol, ema)} className="hover:underline">{p.symbol}</Link>}</td>
                  <td className="tabular text-right" style={col(p.ret_1d)}>{sgn(p.ret_1d, 2)}</td>
                  <td className="tabular text-right" style={col(p.ret_1m)}>{sgn(p.ret_1m)}</td>
                  <td className="tabular text-right" style={col(p.ret_3m)}>{sgn(p.ret_3m)}</td>
                  <td className="tabular text-right">{fmtNum(p.rs, 0)}</td>
                  <td className="tabular text-right">{p.high == null ? "–" : `−${p.high.toFixed(1)}%`}</td>
                  <td className="tabular text-right">{fmtNum(p.acc, 0)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {view.peers.length > shown.length ? <p className="mt-1 text-[11px] text-muted">Showing the strongest {shown.length} of {view.peers.length}{basis.kind === "group" && slug ? "; the group page lists all of them." : "."}</p> : null}
        </div>
        <p className="text-[11px] text-muted">Peers are ranked by RS rating (1-99). Descriptive, not a recommendation.</p>
      </CardBody>
    </Card>
  );
}
