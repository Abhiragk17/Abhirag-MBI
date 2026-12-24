"use client";

import { useRouter } from "next/navigation";
import { useMemo } from "react";
import { useApp } from "@/components/AppShell";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { useLookup } from "@/lib/lookup";
import { scanCatalog, stageScan } from "@/lib/screener";

/** Which ready-made and saved scans currently include this stock; click one to open it in the Scanner. */
export function ScanMatches({ symbol }: { symbol: string }) {
  const { dataVersion, ema } = useApp();
  const router = useRouter();
  const l = useLookup(dataVersion);
  const matches = useMemo(() => {
    const row = l?.rowOf.get(symbol);
    return l && row != null ? scanCatalog(l.data, l.ix).filter((s) => s.hits.includes(row)) : null;
  }, [l, symbol]);
  if (!l) return null;
  return (
    <Card>
      <CardHeader title={`Scan matches${matches ? ` · ${matches.length}` : ""}`}
        subtitle={`Scans whose results include ${symbol}, as of ${l.data.date}. Click one to run it in the Scanner.`} />
      <CardBody>
        {matches == null ? <p className="text-xs text-muted">{symbol} is not in the screener table (outside the current universe).</p>
          : matches.length === 0 ? <p className="text-xs text-muted">No ready-made or saved scan matches {symbol} right now.</p> : (
            <div className="flex flex-wrap gap-1.5">
              {matches.map((s) => (
                <button key={s.id} type="button" title={s.desc} onClick={() => { stageScan(s.scan); router.push(`/scanner?ema=${ema}`); }}
                  className="rounded-full border border-line bg-surface px-2.5 py-1 text-xs hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">{s.label}</button>
              ))}
            </div>
          )}
      </CardBody>
    </Card>
  );
}
