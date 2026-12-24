"use client";

import { useState } from "react";
import { useApp } from "@/components/AppShell";
import { Card, CardBody, EmptyState, Skeleton } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { SubBar, SubTab } from "@/components/ui/subbar";
import { InfoTip, WithInfo } from "@/components/ui/info";
import { chartTokens } from "@/components/charts/EChart";
import { AiInsight } from "@/components/ai/AiInsight";
import { useAiContext } from "@/components/ai/AiProvider";
import { Alerts } from "@/components/themes/Alerts";
import { Leaderboard } from "@/components/themes/Leaderboard";
import { SectorBoard } from "@/components/themes/Sectors";
import { Movers } from "@/components/themes/Movers";
import { CorrelationPanel, RegimePanel } from "@/components/themes/RegimeCorr";
import { RotationGraph } from "@/components/themes/RotationGraph";
import { Ret, useThemeData } from "@/components/themes/shared";
import type { CorrData, RegimeData, RrgData, SectorsFile, StockRow, ThemesLatest } from "@/lib/themes";
import { BENCHMARKS, PERIODS } from "@/lib/themes";

type Tab = "sectors" | "leaderboard" | "rotation" | "movers" | "alerts" | "regime";

export default function ThemesPage() {
  const { dataVersion, dark, runJob, status } = useApp();
  const t = chartTokens(dark);
  const [tab, setTab] = useState<Tab>("sectors");
  const latest = useThemeData<ThemesLatest>("latest", dataVersion);
  const rrg = useThemeData<RrgData>("rrg", dataVersion);
  const stocks = useThemeData<{ stocks: StockRow[] }>("stocks", dataVersion);
  const regime = useThemeData<RegimeData>("regime", dataVersion);
  const corr = useThemeData<CorrData>("corr", dataVersion);
  const sectors = useThemeData<SectorsFile>("sectors", dataVersion);
  const [benchBusy, setBenchBusy] = useState(false);
  const running = !!status?.job?.running;
  useAiContext(`Themes page, "${tab}" tab.`);

  if (latest.loading && !latest.data) return <Skeleton className="h-64" label="Loading themes" />;
  if (!latest.data || !latest.data.groups.length) {
    return (
      <EmptyState title="No theme data yet" reason={latest.error ?? latest.data?.note ?? "Run python -m mbi themes, or press the button."}
        className="mx-auto mt-10 max-w-lg" />
    );
  }
  const d = latest.data;
  const cov = d.coverage;
  const benchKey = d.bench.key ?? "themes";
  const changeBenchmark = async (value: string) => {
    if (value === benchKey || running || benchBusy) return;
    setBenchBusy(true);
    try {
      const r = await fetch("/api/themes/config", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ patch: { benchmark: value } }) });
      if (r.ok) await runJob("themes");
    } finally { setBenchBusy(false); }
  };
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-1.5 text-lg font-bold tracking-tight">Themes &amp; sector rotation <InfoTip k="th_page" /></h1>
          <p className="text-xs text-ink-2">
            {cov.groups} groups · {cov.stocks} stocks ({cov.eligible_today} counted today, {cov.new} newly listed) · as of <b className="text-ink">{d.date}</b>
            {cov.unmapped.length ? <> · {cov.unmapped.length} symbol(s) not in the archive</> : null}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <label className="flex items-center gap-1.5">
            <WithInfo k="th_benchmark"><span className="text-ink-2">Benchmark:</span></WithInfo>
            <select value={benchKey} disabled={running || benchBusy} onChange={(e) => void changeBenchmark(e.target.value)} aria-label="Benchmark for relative strength"
              title={BENCHMARKS.find((b) => b.value === benchKey)?.hint} className="h-8 rounded-md border border-line bg-surface px-2 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
              {BENCHMARKS.map((b) => <option key={b.value} value={b.value}>{b.label}</option>)}
            </select>
          </label>
          <WithInfo k="th_market_bar"><span className="text-ink-2">{d.bench.label ? `${d.bench.label.replace(" (equal-weight)", "")}:` : "Market (equal weight):"}</span></WithInfo>
          {PERIODS.map((p) => <span key={p}>{p} <Ret v={d.bench[`ret_${p}`] ?? null} /></span>)}
          <WithInfo k="th_recompute"><Button size="sm" variant="outline" disabled={running} onClick={() => runJob("themes")}>{running ? "Running…" : "Recompute themes"}</Button></WithInfo>
        </div>
      </div>

      <AiInsight title="AI rotation brief" kind="themes" params={{}} deps={[]} cta="Generate brief" />

      <SubBar>
        <div role="tablist" aria-label="Section" className="flex">
          {([["sectors", "Sectors"], ["leaderboard", "Leaderboard"], ["rotation", "Rotation (RRG)"], ["movers", "Movers"], ["alerts", `Alerts & digest (${d.emerging.length + d.deteriorating.length + d.thrusts.length})`], ["regime", "Regime & correlation"]] as [Tab, string][])
            .map(([v, label]) => <SubTab key={v} active={tab === v} onClick={() => setTab(v)}>{label}</SubTab>)}
        </div>
      </SubBar>

      {tab === "sectors" ? <SectorBoard data={sectors.data} groups={d.groups} t={t} /> : null}
      {tab === "leaderboard" ? <Leaderboard groups={d.groups} t={t} /> : null}
      {tab === "rotation" ? (rrg.data ? <RotationGraph rrg={rrg.data} t={t} /> : <EmptyState title="Loading rotation data" reason={rrg.error ?? undefined} />) : null}
      {tab === "movers" ? <Movers latest={d} stocks={stocks.data?.stocks ?? null} /> : null}
      {tab === "alerts" ? <Alerts latest={d} /> : null}
      {tab === "regime" ? (
        <div className="space-y-4">
          <RegimePanel regime={regime.data} dark={dark} />
          <CorrelationPanel corr={corr.data && "order" in corr.data ? corr.data : null} t={t} />
        </div>
      ) : null}
      <Card><CardBody className="text-[11px] text-ink-2">
        Groups are equal-weight indices of stocks with a 20-day median traded value of at least ₹{(d.config.min_traded_value / 1e5).toFixed(0)} lakh and 20+ sessions of history.
        Daily returns are clipped at ±20% and suspected unadjusted splits are dropped. Groups with fewer than {d.config.min_group_size} counted stocks are hidden from rankings.
        Thresholds, score weights and the group list are editable on the <a className="underline" href="/config#themes">Config page</a>.
      </CardBody></Card>
    </div>
  );
}
