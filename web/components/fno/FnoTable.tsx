"use client";

import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { InfoTip } from "@/components/ui/info";
import type { GlossaryKey } from "@/lib/glossary";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { downloadCsv, fmtNum } from "@/lib/format";
import { BUILDUPS, BUILDUP_LABEL, lakhCr, signed, type Buildup, type FnoLatest, type FnoRow } from "@/lib/fno";
import type { Lookup } from "@/lib/lookup";
import { chartHref } from "@/lib/lookup";
import Link from "next/link";
import { BuildupChip, FnoLink } from "./shared";

type Col = { info?: GlossaryKey; key: string; label: string; title: string; get: (r: FnoRow, l: Lookup | null) => number | string | null; fmt: (v: number | string | null, r: FnoRow) => React.ReactNode; text?: boolean };
const n = (v: unknown) => (typeof v === "number" ? v : null);
const secOf = (l: Lookup | null, s: string) => { const i = l?.rowOf.get(s); return l && i != null && "sector" in l.ix.col ? ((l.data.rows[i][l.ix.col.sector] as string | null) ?? "") : ""; };

const COLS: Col[] = [
  { info: "nse_sector", key: "sector", label: "Sector", title: "NSE sector", text: true, get: (r, l) => secOf(l, r.symbol), fmt: (v) => <span className="text-ink-2">{v || "–"}</span> },
  { key: "spot", label: "Spot", title: "Underlying close", get: (r) => r.spot, fmt: (v) => (v == null ? "–" : fmtNum(Number(v), 2)) },
  { key: "fut_ret_pct", label: "Price %", title: "Near-month futures change today", get: (r) => r.fut_ret_pct, fmt: (v) => <span style={{ color: Number(v) >= 0 ? "var(--good-text)" : "var(--critical)" }}>{signed(n(v), 2)}</span> },
  { info: "fut_oi", key: "fut_oi_val_cr", label: "Fut OI ₹ cr", title: "Value of futures open interest, all expiries", get: (r) => r.fut_oi_val_cr, fmt: (v) => lakhCr(n(v)) },
  { key: "fut_oi_chg_pct", label: "OI %", title: "Futures OI change today", get: (r) => r.fut_oi_chg_pct, fmt: (v) => signed(n(v), 1) },
  { key: "oi_chg_5d_pct", label: "OI 5D %", title: "Futures OI change over 5 sessions", get: (r) => r.oi_chg_5d_pct, fmt: (v) => signed(n(v), 1) },
  { info: "fut_oi", key: "buildup", label: "Build-up", title: "Price and OI direction together", text: true, get: (r) => r.buildup || "", fmt: (_v, r) => <BuildupChip b={r.buildup} /> },
  { info: "pcr", key: "pcr_oi", label: "PCR", title: "Put OI / call OI, nearest expiry", get: (r) => r.pcr_oi, fmt: (v) => fmtNum(n(v), 2) },
  { info: "atm_iv", key: "atm_iv", label: "ATM IV %", title: "At-the-money implied volatility", get: (r) => r.atm_iv, fmt: (v) => fmtNum(n(v), 1) },
  { info: "iv_pctile", key: "iv_pctile", label: "IV pctile", title: "Rank of today's IV within the last year", get: (r) => r.iv_pctile, fmt: (v) => (v == null ? "–" : fmtNum(Number(v), 0)) },
  { info: "basis_carry", key: "carry_ann_pct", label: "Carry % p.a.", title: "Futures basis annualised to expiry", get: (r) => r.carry_ann_pct, fmt: (v) => fmtNum(n(v), 1) },
  { info: "rollover", key: "rollover_pct", label: "Rollover %", title: "Share of futures OI already in later expiries", get: (r) => r.rollover_pct, fmt: (v) => fmtNum(n(v), 0) },
  { info: "mwpl", key: "mwpl_usage_pct", label: "MWPL %", title: "Market-wide position limit used (95% = ban)", get: (r) => r.mwpl_usage_pct ?? null, fmt: (v, r) => <span style={{ color: r.banned ? "var(--critical)" : undefined, fontWeight: r.banned ? 600 : undefined }}>{fmtNum(n(v), 0)}{r.banned ? " BAN" : ""}</span> },
  { info: "max_pain", key: "max_pain", label: "Max pain", title: "Strike with the lowest total option payout", get: (r) => r.max_pain, fmt: (v) => fmtNum(n(v), 2) },
  { info: "put_wall", key: "put_wall", label: "Put wall", title: "Strike below spot with the most put OI", get: (r) => r.put_wall, fmt: (v) => fmtNum(n(v), 2) },
  { info: "call_wall", key: "call_wall", label: "Call wall", title: "Strike above spot with the most call OI", get: (r) => r.call_wall, fmt: (v) => fmtNum(n(v), 2) },
];

export function FnoTable({ data, l }: { data: FnoLatest; l: Lookup | null }) {
  const [q, setQ] = useState("");
  const [bu, setBu] = useState<"" | Buildup>("");
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 }>({ key: "fut_oi_val_cr", dir: -1 });
  const rows = useMemo(() => {
    const ql = q.trim().toUpperCase();
    const col = COLS.find((c) => c.key === sort.key);
    const base = data.stocks.filter((r) => (!ql || r.symbol.includes(ql)) && (!bu || r.buildup === bu));
    if (!col) return base;
    return [...base].sort((a, b) => {
      const va = col.get(a, l), vb = col.get(b, l);
      if (va == null || va === "") return vb == null || vb === "" ? 0 : 1;
      if (vb == null || vb === "") return -1;
      return (col.text ? String(va).localeCompare(String(vb)) : (va as number) - (vb as number)) * sort.dir;
    });
  }, [data, q, bu, sort, l]);
  const exportRows = rows.map((r) => ({ symbol: r.symbol, ...Object.fromEntries(COLS.map((c) => [c.key, c.get(r, l)])) }));
  return (
    <Card>
      <CardHeader title={`All F&O stocks · ${rows.length}`} info="fno_table" subtitle="Click a column to sort. A symbol opens its derivatives page; ↗ opens the price chart."
        actions={<>
          <select value={bu} onChange={(e) => setBu(e.target.value as "" | Buildup)} aria-label="Build-up filter" className="h-8 rounded-md border border-line bg-surface px-2 text-xs">
            <option value="">All build-ups</option>{BUILDUPS.map((b) => <option key={b} value={b}>{BUILDUP_LABEL[b]}</option>)}
          </select>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Symbol…" aria-label="Filter symbol" className="h-8 w-28 rounded-md border border-line bg-surface px-2 text-xs" />
          <Button size="sm" variant="outline" onClick={() => downloadCsv("fno_stocks.csv", exportRows)}>CSV</Button>
        </>} />
      <CardBody>
        <div className="max-h-[640px] overflow-auto">
          <table className="w-full min-w-[1280px] text-xs">
            <thead className="sticky top-0 z-10 bg-surface text-left text-ink-2">
              <tr>
                <th className="py-1.5 pr-3 font-medium">Symbol</th>
                {COLS.map((c) => (
                  <th key={c.key} title={c.title} aria-sort={sort.key === c.key ? (sort.dir === 1 ? "ascending" : "descending") : "none"} className={`py-1.5 pr-3 font-medium ${c.text ? "" : "text-right"}`}>
                    <button type="button" onClick={() => setSort((s) => ({ key: c.key, dir: s.key === c.key ? ((-s.dir) as 1 | -1) : c.text ? 1 : -1 }))} className="hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
                      {c.label}{sort.key === c.key ? (sort.dir === 1 ? " ▲" : " ▼") : ""}
                    </button>{c.info ? <> <InfoTip k={c.info} focusable={false} /></> : null}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.symbol} className="border-t border-line/60 hover:bg-surface-2">
                  <td className="whitespace-nowrap py-1.5 pr-3"><FnoLink symbol={r.symbol} /> <Link href={chartHref(r.symbol)} target="_blank" rel="noopener" aria-label={`${r.symbol} price chart`} className="text-muted hover:text-ink">↗</Link></td>
                  {COLS.map((c) => <td key={c.key} className={`tabular whitespace-nowrap py-1.5 pr-3 ${c.text ? "" : "text-right"}`}>{c.fmt(c.get(r, l), r)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </CardBody>
    </Card>
  );
}
