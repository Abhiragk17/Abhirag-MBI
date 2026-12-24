"use client";

import Link from "next/link";
import { Card, CardBody } from "@/components/ui/card";
import { InfoTip } from "@/components/ui/info";
import { Spark } from "@/components/themes/shared";
import { fmtNum } from "@/lib/format";
import { lakhCr, signed, type FnoLatest } from "@/lib/fno";
import { BuildupChip, fnoHref, Gauge, pcrRead, RangeRuler, Stat } from "./shared";

const MAIN = ["NIFTY", "BANKNIFTY", "FINNIFTY", "MIDCPNIFTY", "NIFTYNXT50"];
const NAME: Record<string, string> = { NIFTY: "Nifty 50", BANKNIFTY: "Bank Nifty", FINNIFTY: "Fin Nifty", MIDCPNIFTY: "Midcap Select", NIFTYNXT50: "Nifty Next 50" };

/** One card per index: where option writers are concentrated, how crowded the options are and what the futures say. */
export function IndexCards({ data }: { data: FnoLatest }) {
  const rows = MAIN.map((s) => data.indices.find((r) => r.symbol === s)).filter((r): r is NonNullable<typeof r> => !!r);
  return (
    <div>
      <div className="mb-2 flex flex-wrap items-baseline gap-x-3">
        <h2 className="flex items-center gap-1.5 text-sm font-semibold">Index derivatives <InfoTip k="range_ruler" /></h2>
        <span className="text-xs text-ink-2">Nearest option expiry with a trading day left. Ruler: put wall (most put OI below spot), spot ●, max pain ◆, call wall (most call OI above spot).</span>
      </div>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {rows.map((r) => {
          const pcr = pcrRead(r.pcr_oi);
          const up = (r.fut_ret_pct ?? 0) >= 0;
          return (
            <Card key={r.symbol}>
              <CardBody className="flex flex-col gap-3 pt-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <Link href={fnoHref(r.symbol)} className="text-sm font-semibold hover:underline">{NAME[r.symbol] ?? r.symbol}</Link>
                    <div className="flex flex-wrap items-baseline gap-x-2">
                      <span className="tabular text-lg font-semibold">{fmtNum(r.spot, 2)}</span>
                      <span className="tabular text-xs" style={{ color: up ? "var(--good-text)" : "var(--critical)" }}>{up ? "▲" : "▼"} {Math.abs(r.fut_ret_pct ?? 0).toFixed(2)}%</span>
                    </div>
                  </div>
                  <div className="flex flex-col items-end gap-1">
                    <BuildupChip b={r.buildup} />
                    <Spark values={r.spark?.spot ?? []} w={90} h={22} />
                  </div>
                </div>
                <RangeRuler spot={r.spot} putWall={r.put_wall} callWall={r.call_wall} maxPain={r.max_pain} />
                <div className="grid grid-cols-3 gap-x-3 gap-y-2">
                  <Stat label="PCR (OI)" info="pcr" value={<span>{fmtNum(r.pcr_oi, 2)} <span className="text-[11px] font-normal" style={{ color: pcr.color }}>{pcr.text}</span></span>}
                    title="Put OI over call OI on the nearest expiry. High = more puts written/held (often read as support); low = call-heavy." />
                  <Stat label="ATM IV" info="atm_iv" value={r.atm_iv == null ? "–" : `${r.atm_iv.toFixed(1)}%`} sub={r.iv_pctile == null ? undefined : `pctile ${r.iv_pctile.toFixed(0)} of 100 (1Y)`} title="Implied volatility of the at-the-money call and put." />
                  <Stat label="Skew" info="iv_skew" value={r.iv_skew == null ? "–" : signed(r.iv_skew, 1, " pt")} sub="95% put − 105% call" title="Positive = downside protection is priced richer than upside." />
                  <Stat label="Futures OI" info="fut_oi" value={lakhCr(r.fut_oi_val_cr)} sub={`${signed(r.fut_oi_chg_pct, 1, "%")} today`} />
                  <Stat label="Basis" info="basis_carry" value={signed(r.basis_pct, 2, "%")} sub={r.carry_ann_pct == null ? undefined : `${signed(r.carry_ann_pct, 1, "%")} annualised`} title="Near-month future over spot, and the same annualised to the expiry." />
                  <Stat label="Expiry" info="fno_expiry" value={r.opt_expiry?.slice(5) ?? "–"} sub={r.opt_dte == null ? undefined : `${r.opt_dte} days`} />
                </div>
                <div className="space-y-1">
                  <div className="flex justify-between text-[10px] text-muted"><span className="flex items-center gap-1">IV percentile (1Y) <InfoTip k="iv_pctile" /></span><span>{r.iv_pctile == null ? "building" : `${r.iv_pctile.toFixed(0)}`}</span></div>
                  <Gauge value={r.iv_pctile} min={0} max={100} mid={50} label={`IV percentile ${r.iv_pctile ?? "unknown"}`} zones={[{ from: 0, to: 20, color: "var(--accent)" }, { from: 80, to: 100, color: "var(--critical)" }]} />
                </div>
              </CardBody>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
