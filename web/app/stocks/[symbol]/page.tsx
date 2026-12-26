"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useApp } from "@/components/AppShell";
import { Card, CardBody, CardHeader, EmptyState, Skeleton } from "@/components/ui/card";
import { AiInsight } from "@/components/ai/AiInsight";
import { useAiContext } from "@/components/ai/AiProvider";
import { ScanMatches } from "@/components/stock/ScanMatches";
import { StockProfile } from "@/components/stock/StockProfile";
import { StockMtf } from "@/components/stock/StockMtf";
import { StockPeers } from "@/components/stock/StockPeers";
import { StarButton } from "@/components/stock/StarButton";
import { recordView } from "@/lib/views";
import { isIndexKey, useIndices } from "@/lib/indices";
import { StockChart } from "@/components/stock/StockChart";
import { EMA_COLORS } from "@/components/stock/emaColors";
import { InfoTip } from "@/components/ui/info";
import { ATR_LENGTH, atrOfBars, fmtAtr } from "@/lib/atr";
import { fmtInt } from "@/lib/format";
import type { GlossaryKey } from "@/lib/glossary";
import { BUCKET_LABEL } from "@/lib/states";
import type { Bucket } from "@/lib/types";

interface StockBars {
  symbol: string;
  bucket: Bucket | null;
  bars: { time: number; open: number; high: number; low: number; close: number; volume: number }[];
  events: { time: number; type: "split"; label: string }[];
  snapshot: { date: string; ema10: number | null; ema20: number | null; ema50: number | null; above: Record<10 | 20 | 50, boolean>; relVol: number | null; valid: boolean; reason: string } | null;
  group: { name: string; slug: string } | null;
}

export default function StockPage({ params }: { params: { symbol: string } }) {
  const { dark, setDark, dataVersion, ema } = useApp();
  const symbol = decodeURIComponent(params.symbol).toUpperCase();
  const isIndex = isIndexKey(symbol);
  const indexRows = useIndices(dataVersion, isIndex);  // an index chart starts on its own bucket's breadth, so wait for the list
  const [data, setData] = useState<StockBars | null>(null);
  const [error, setError] = useState<string | null>(null);
  useAiContext(`Stock chart page for symbol ${symbol}.`);

  useEffect(() => {
    let live = true;
    setData(null);
    setError(null);
    fetch(`/api/stock/${encodeURIComponent(symbol)}`, { cache: "no-store" })
      .then(async (r) => {
        const b = await r.json();
        if (!live) return;
        if (!r.ok) setError(b.error ?? `HTTP ${r.status}`); else setData(b);
      })
      .catch((e) => live && setError(String(e)));
    return () => { live = false; };
  }, [symbol, dataVersion]);

  // the chart wants a pixel height; fill the viewport below the page header
  const [chartH, setChartH] = useState(640);
  useEffect(() => {
    const fit = () => setChartH(Math.max(520, window.innerHeight - 250));
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);

  const last = data?.bars.at(-1);
  const prev = data?.bars.at(-2);
  const chg = last && prev ? ((last.close / prev.close - 1) * 100) : null;

  const quote = useMemo<{ label: string; value: string; info?: GlossaryKey }[] | null>(() => {
    const bars = data?.bars;
    const b = bars?.at(-1);
    if (!bars || !b) return null;
    const year = bars.slice(-252);
    return [
      { label: `ATR (${ATR_LENGTH})`, value: fmtAtr(atrOfBars(bars).at(-1), b.close) ?? "–", info: "atr" },
      { label: "Open", value: b.open.toFixed(2) },
      { label: "Day range", value: `${b.low.toFixed(2)} – ${b.high.toFixed(2)}` },
      { label: year.length < 252 ? "Range (all data)" : "52W range", value: `${Math.min(...year.map((x) => x.low)).toFixed(2)} – ${Math.max(...year.map((x) => x.high)).toFixed(2)}`, info: "range_52w" },
      { label: "Volume", value: fmtInt(b.volume) },
      ...(data.snapshot?.relVol != null ? [{ label: "Rel. volume", value: `${data.snapshot.relVol.toFixed(2)}×`, info: "rel_vol" as const }] : []),
    ];
  }, [data]);

  useEffect(() => { recordView(symbol); }, [symbol]);
  // no live feed: the tab title carries the last close and its 1-day change so a pinned tab stays informative
  useEffect(() => {
    if (!last) return;
    document.title = `${symbol} ${chg != null ? `${chg >= 0 ? "▲" : "▼"}${Math.abs(chg).toFixed(2)}% ` : ""}${last.close.toFixed(2)} · close`;
    return () => { document.title = "Market Breadth · India"; };
  }, [symbol, last, chg]);

  return (
    <div className="flex flex-col gap-3">
      <Link href={isIndex ? `/indices?ema=${ema}` : `/stocks?ema=${ema}`} className="w-fit text-xs text-ink-2 underline">← {isIndex ? "All indices" : "All stocks"}</Link>
      {error ? (
        <EmptyState title={`No chart for ${symbol}`} reason={error} className="mx-auto mt-6 max-w-lg" />
      ) : !data ? (
        <Skeleton className="h-[calc(100vh-200px)] min-h-[520px]" label={`Loading ${symbol}`} />
      ) : (
        <Card>
          <CardHeader
            page
            title={
              <span className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <span>{isIndex ? indexRows?.find((r) => r.key === symbol)?.label ?? data.symbol : data.symbol}</span>
                {isIndex ? null : <StarButton symbol={data.symbol} />}
                {last ? <span className="tabular text-2xl">{last.close.toFixed(2)}</span> : null}
                {chg != null ? <span className="tabular text-sm" style={{ color: chg >= 0 ? "var(--good-text)" : "var(--critical)" }}>{chg >= 0 ? "▲" : "▼"} {Math.abs(chg).toFixed(2)}%</span> : null}
                {data.bucket ? <span className="rounded bg-surface-2 px-1.5 py-0.5 text-xs font-normal text-ink-2">{BUCKET_LABEL[data.bucket] ?? data.bucket}</span> : null}
              </span>
            }
            subtitle={`Daily${isIndex ? ", NSE index (volume = constituent traded quantity)" : ", split-adjusted"} · ${data.bars.length} sessions to ${new Date(last!.time * 1000).toISOString().slice(0, 10)} · EMA 10 / 20 / 50 / 200 overlaid`}
            actions={<a className="text-xs underline" href={`/api/download/stock/${encodeURIComponent(symbol)}?adjusted=1`}>CSV</a>}
          />
          <CardBody>
            {quote ? (
              <dl className="mb-3 grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-line bg-line sm:grid-cols-3 lg:grid-flow-col lg:auto-cols-fr lg:grid-cols-none">
                {quote.map((x) => (
                  <div key={x.label} className="bg-surface px-3 py-2">
                    <dt className="flex items-center gap-1 text-[11px] text-ink-2">{x.label}{x.info ? <InfoTip k={x.info} /> : null}</dt>
                    <dd className="tabular truncate text-sm font-semibold">{x.value}</dd>
                  </div>
                ))}
              </dl>
            ) : null}
            {data.snapshot ? (
              <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-ink-2">
                <span className="tabular">Breadth inputs · {data.snapshot.date}</span>
                {([10, 20, 50] as const).map((e) => {
                  const up = data.snapshot!.above[e];
                  const v = data.snapshot![`ema${e}` as "ema10" | "ema20" | "ema50"];
                  return (
                    <span key={e} className={`tabular inline-flex items-center gap-1 rounded px-1.5 py-0.5 ${e === ema ? "font-semibold text-ink" : ""}`}
                      style={{ background: `color-mix(in srgb, ${up ? "var(--accent)" : "var(--critical)"} 15%, transparent)` }}
                      title={`Close ${up ? "above" : "below"} EMA${e}${v != null ? ` (${v.toFixed(2)})` : ""}`}>
                      <span aria-hidden className="inline-block h-2 w-2 rounded-full" style={{ background: EMA_COLORS[e] }} />
                      {up ? "▲ above" : "▼ below"} EMA{e}
                    </span>
                  );
                })}
                {!data.snapshot.valid ? <span className="rounded bg-surface-2 px-1.5 py-0.5">excluded from counts: {data.snapshot.reason || "data"}</span> : null}
                {data.group ? <Link className="underline" href={`/themes/${data.group.slug}?ema=${ema}`}>Group: {data.group.name} →</Link> : null}
              </div>
            ) : data.group ? (
              <div className="mb-2 text-xs text-ink-2"><Link className="underline" href={`/themes/${data.group.slug}?ema=${ema}`}>Group: {data.group.name} →</Link></div>
            ) : null}
            {isIndex && !indexRows ? <Skeleton className="h-[520px]" label="Loading chart" /> : <StockChart symbol={data.symbol} bars={data.bars} events={data.events} dark={dark} isIndex={isIndex} bucket={isIndex ? indexRows?.find((r) => r.key === symbol)?.bucket : data.bucket} onThemeChange={setDark} height={chartH} />}
          </CardBody>
        </Card>
      )}
      {data && !isIndex ? <AiInsight title="AI stock read" kind="stock" params={{ symbol }} deps={[symbol]} cta="Generate read" /> : null}
      {data && !isIndex ? <StockPeers symbol={symbol} /> : null}
      {data && !isIndex ? <StockProfile symbol={symbol} /> : null}
      {data && !isIndex ? <StockMtf symbol={symbol} /> : null}
      {data && !isIndex ? <ScanMatches symbol={symbol} /> : null}
    </div>
  );
}
