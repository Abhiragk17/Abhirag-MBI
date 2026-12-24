"use client";

import { useApp } from "@/components/AppShell";
import { BuildupExplorer } from "@/components/fno/BuildupExplorer";
import { FnoTable } from "@/components/fno/FnoTable";
import { IndexCards } from "@/components/fno/IndexCards";
import { BanWatch, MarketPulse, Participants, SectorFlow } from "@/components/fno/Panels";
import { BuildupChip } from "@/components/fno/shared";
import { Card, CardBody, EmptyState, Skeleton } from "@/components/ui/card";
import { InfoTip } from "@/components/ui/info";
import type { GlossaryKey } from "@/lib/glossary";
import { BUILDUPS, useFnoFile, type Buildup, type FnoHistory, type FnoLatest, type FnoParticipants } from "@/lib/fno";
import { useLookup } from "@/lib/lookup";
import { useAiContext } from "@/components/ai/AiProvider";
import { AiInsight } from "@/components/ai/AiInsight";

const BU_INFO: Record<Buildup, GlossaryKey> = { LB: "long_buildup", SB: "short_buildup", SC: "short_covering", LU: "long_unwinding" };

export default function FnoPage() {
  const { dataVersion, dark } = useApp();
  const latest = useFnoFile<FnoLatest>("latest", dataVersion);
  const hist = useFnoFile<FnoHistory>("history", dataVersion);
  const part = useFnoFile<FnoParticipants>("participants", dataVersion);
  const l = useLookup(dataVersion);
  const d = latest.data;
  useAiContext(d?.date ? `F&O dashboard as of ${d.date}: build-up counts ${BUILDUPS.map((b) => `${b} ${d.buildup_counts[b]}`).join(", ")}.` : "F&O dashboard (no data yet).");

  if (!latest.loaded) return <Skeleton className="h-[480px]" label="Loading F&O data" />;
  if (!d || !d.date) {
    return <EmptyState title="No F&O data yet" reason={<>Run <code>python -m mbi fno --from 2025-01-01</code> to download NSE&apos;s futures and options files (about 10 minutes), then refresh.</>} className="mx-auto mt-6 max-w-lg" />;
  }
  const near = d.expiries.stock_near;
  const daysLeft = near ? Math.round((new Date(near).getTime() - new Date(d.date).getTime()) / 86400000) : null;
  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardBody className="flex flex-wrap items-center gap-x-6 gap-y-2 pt-3">
          <div>
            <h1 className="flex items-center gap-1.5 text-base font-semibold">Futures &amp; Options <InfoTip k="fno_page" /></h1>
            <p className="text-xs text-ink-2">NSE end-of-day derivatives · {d.date} · {d.stocks.length} stocks · {d.n_sessions} sessions archived</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {BUILDUPS.map((b) => <span key={b} className="inline-flex items-center gap-1.5"><BuildupChip b={b} /><span className="tabular text-sm font-semibold">{d.buildup_counts[b]}</span><InfoTip k={BU_INFO[b]} /></span>)}
          </div>
          {near ? <div className="ml-auto text-right text-xs text-ink-2"><div>Monthly expiry <b className="text-ink">{near}</b></div><div>{daysLeft} day{daysLeft === 1 ? "" : "s"} left</div></div> : null}
        </CardBody>
      </Card>

      <AiInsight title="AI derivatives brief" kind="fno" params={{}} deps={[]} cta="Generate brief" />

      <IndexCards data={d} />
      <BuildupExplorer data={d} l={l} dark={dark} />
      <div className="grid gap-4 xl:grid-cols-2">
        <MarketPulse hist={hist.data} dark={dark} />
        <SectorFlow data={d} l={l} dark={dark} />
      </div>
      <Participants data={part.data} dark={dark} />
      <BanWatch data={d} />
      <FnoTable data={d} l={l} />
      <p className="text-[11px] text-muted">End-of-day data from NSE archives; descriptive, not a recommendation. Open interest is converted to value using the settlement price. Implied volatility is solved from settlement prices (Black-76, 6.5% rate), so it can differ slightly from NSE&apos;s own figures.</p>
    </div>
  );
}
