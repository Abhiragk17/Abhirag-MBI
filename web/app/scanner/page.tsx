"use client";

import { useEffect, useMemo, useState } from "react";
import { useApp } from "@/components/AppShell";
import { Card, CardBody, CardHeader, EmptyState, Skeleton } from "@/components/ui/card";
import { Button, Segmented } from "@/components/ui/button";
import { AiInsight } from "@/components/ai/AiInsight";
import { useAiContext } from "@/components/ai/AiProvider";
import { AskScan, type AiScanResult } from "@/components/ai/AskScan";
import { FieldPicker } from "@/components/scanner/FieldPicker";
import { ConditionRow } from "@/components/scanner/ConditionRow";
import { ResultsTable } from "@/components/scanner/ResultsTable";
import { SubBar, SubTab } from "@/components/ui/subbar";
import { ChartGrid, GRID_COLS, GRID_RANGES, type GridItem } from "@/components/stock/ChartGrid";
import { downloadCsv } from "@/lib/format";
import { useWatchlists } from "@/lib/watchlist";
import {
  BUCKET_ORDER, COLUMN_VIEWS, DEFAULT_COLUMNS, LS_SCAN, PRESETS, blankCondition, breakoutPct, conditionColumns, defaultDir, describeCondition, emptyScan, fmtCell, indexData, isActive, loadSaved, runScan, sortHits, storeSaved,
  type Condition, type Saved, type Scan, type ScreenerData, type Sort,
} from "@/lib/screener";
import { BUCKET_LABEL } from "@/lib/states";
import type { Bucket } from "@/lib/types";
import { cn } from "@/lib/utils";

const LS_COLS = "mbi.scan.columns", LS_VIEW = "mbi.scan.view";
const sel = "h-8 rounded-md border border-line bg-surface px-2 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent";

export default function ScannerPage() {
  const { dataVersion, runJob, status } = useApp();
  const wl = useWatchlists();
  const [tab, setTab] = useState<string>("mine");
  const [filtersOpen, setFiltersOpen] = useState<boolean | null>(null); // null = open only while there are no conditions
  const [gridCols, setGridCols] = useState(3);
  const [gridN, setGridN] = useState(120);
  const [added, setAdded] = useState<string | null>(null);
  const [data, setData] = useState<ScreenerData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [scan, setScan] = useState<Scan>(emptyScan);
  const [columns, setColumns] = useState<string[]>(DEFAULT_COLUMNS);
  const [sort, setSort] = useState<Sort>({ key: "rs_rating", dir: -1 });
  const [saved, setSaved] = useState<Saved[]>([]);
  const [name, setName] = useState("");
  const [presetNote, setPresetNote] = useState<string | null>(null);
  const [hydrated, setHydrated] = useState(false);

  // per-viewer conveniences: last scan, chosen columns, saved scans
  useEffect(() => {
    try {
      const s = JSON.parse(localStorage.getItem(LS_SCAN) ?? "null");
      if (s?.conditions && s?.universe) setScan(s);
      const c = JSON.parse(localStorage.getItem(LS_COLS) ?? "null");
      if (Array.isArray(c) && c.length) setColumns(c);
      const v = JSON.parse(localStorage.getItem(LS_VIEW) ?? "null");
      if (v?.tab === "mine" || v?.tab === "charts" || COLUMN_VIEWS.some((c) => c.id === v?.tab)) setTab(v.tab);
      else if (v?.view === "charts") setTab("charts");
      if (GRID_COLS.includes(v?.cols)) setGridCols(v.cols);
      if (GRID_RANGES.some((r) => r.value === v?.n)) setGridN(v.n);
    } catch { /* storage unavailable */ }
    setSaved(loadSaved());
    setHydrated(true);
  }, []);
  useEffect(() => {
    if (!hydrated) return;
    try { localStorage.setItem(LS_SCAN, JSON.stringify(scan)); localStorage.setItem(LS_COLS, JSON.stringify(columns)); localStorage.setItem(LS_VIEW, JSON.stringify({ tab, cols: gridCols, n: gridN })); } catch { /* storage unavailable */ }
  }, [scan, columns, tab, gridCols, gridN, hydrated]);

  useEffect(() => {
    let live = true;
    setError(null);
    fetch("/api/screener", { cache: "no-store" })
      .then(async (r) => {
        const b = await r.json();
        if (!live) return;
        if (!r.ok) { setData(null); setError(b.error ?? `HTTP ${r.status}`); } else setData(b);
      })
      .catch((e) => live && setError(String(e)));
    return () => { live = false; };
  }, [dataVersion]);

  const ix = useMemo(() => (data ? indexData(data) : null), [data]);
  const hits = useMemo(() => (data && ix ? runScan(data, ix, scan) : []), [data, ix, scan]);
  const shownCols = useMemo(() => {
    if (!ix) return columns;
    const extra = scan.conditions.flatMap((c) => conditionColumns(c, ix)).filter((k) => k && ix.field[k] && !columns.includes(k));
    return [...columns, ...Array.from(new Set(extra))];
  }, [columns, scan.conditions, ix]);

  const tableCols = useMemo(() => {
    const v = COLUMN_VIEWS.find((c) => c.id === tab);
    if (!ix || !v) return shownCols;
    const base = v.keys.filter((k) => ix.field[k]);
    const extra = scan.conditions.flatMap((c) => conditionColumns(c, ix)).filter((k) => k && ix.field[k] && !base.includes(k));
    return [...base, ...Array.from(new Set(extra))];
  }, [tab, ix, shownCols, scan.conditions]);
  const sortedHits = useMemo(() => (data && ix ? sortHits(data, ix, hits, sort) : []), [data, ix, hits, sort]);
  const gridItems = useMemo<GridItem[]>(() => {
    if (!data || !ix || tab !== "charts") return [];
    const f = ix.field[sort.key];
    return sortedHits.map((i) => {
      const r = data.rows[i], v = r[ix.col[sort.key]];
      return { symbol: r[ix.col.symbol] as string, sub: r[ix.col.group] as string | null, change: r[ix.col.ret_1d] as number | null,
        badge: f && sort.key !== "symbol" && sort.key !== "ret_1d" && v != null ? `${f.label} ${fmtCell(f, v)}` : null };
    });
  }, [data, ix, sortedHits, sort, tab]);

  useAiContext(`Scanner page with ${scan.conditions.length} condition(s) (match ${scan.match}) and ${hits.length} matching stocks.`);

  // compact description of the current scan and its best matches, for the "explain these results" insight
  const explainSummary = useMemo(() => {
    if (!data || !ix || !hits.length || hits.length > 400) return "";
    const conds = scan.conditions.filter((c) => isActive(c, ix)).map((c) => breakoutPct(c, ix) != null ? describeCondition(c, ix) : `${ix.field[c.field]?.label ?? c.field} ${c.op} ${c.vsField ? `${c.mult}× ${ix.field[c.vsField]?.label ?? c.vsField}` : c.value}${c.op === "between" ? `..${c.value2}` : ""}`);
    const rs = ix.col.rs_rating, sym = ix.col.symbol, grp = ix.col.group;
    const top = [...hits].sort((a, b) => ((data.rows[b][rs] as number) ?? 0) - ((data.rows[a][rs] as number) ?? 0)).slice(0, 30)
      .map((i) => `${data.rows[i][sym]} (${data.rows[i][grp]}, RS ${data.rows[i][rs] ?? "–"})`);
    const byGroup: Record<string, number> = {};
    hits.forEach((i) => { const g = String(data.rows[i][grp]); byGroup[g] = (byGroup[g] ?? 0) + 1; });
    const groups = Object.entries(byGroup).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([g, n]) => `${g}: ${n}`);
    return `Scan on ${data.date} (match ${scan.match}): ${conds.join("; ") || "no conditions"}. Buckets: ${scan.universe.buckets.join(",") || "all"}. ${hits.length} matches.\nTop groups by count: ${groups.join(", ")}.\nTop 30 by RS: ${top.join(", ")}.`;
  }, [data, ix, hits, scan]);

  if (error) {
    return (
      <div className="mx-auto mt-10 flex max-w-lg flex-col items-center gap-3">
        <EmptyState title="Screener data not built yet" reason={error} className="w-full" />
        <Button variant="outline" onClick={() => runJob("screener")} disabled={!!status?.job?.running}>Build screener data</Button>
      </div>
    );
  }
  if (!data || !ix) return <Skeleton className="h-64" label="Loading screener" />;

  const patch = (id: string, p: Partial<Condition>) => setScan((s) => ({ ...s, conditions: s.conditions.map((c) => (c.id === id ? { ...c, ...p } : c)) }));
  const activeN = scan.conditions.filter((c) => isActive(c, ix)).length;
  const open = filtersOpen ?? activeN === 0;
  const u = scan.universe;
  const setU = (p: Partial<Scan["universe"]>) => setScan((s) => ({ ...s, universe: { ...s.universe, ...p } }));
  const rowObjects = hits.map((i) => {
    const r = data.rows[i];
    const o: Record<string, unknown> = { symbol: r[ix.col.symbol], bucket: r[ix.col.bucket], group: r[ix.col.group] };
    tableCols.forEach((k) => { o[ix.field[k]?.label ?? k] = r[ix.col[k]]; });
    return o;
  });

  const save = () => {
    const n = name.trim();
    if (!n) return;
    const next = [...saved.filter((s) => s.name !== n), { name: n, scan, columns }];
    setSaved(next); storeSaved(next); setName("");
  };

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader
          page
          title="Scanner"
          subtitle={`${data.n_stocks} stocks · technical data as of ${data.date} · ${data.fields.length} fields · ${data.n_sessions} sessions of history (since ${data.archive_start})`}
          actions={
            <>
              <Button size="sm" variant={open ? "default" : "outline"} aria-expanded={open} onClick={() => setFiltersOpen(!open)}>{open ? "Show results" : "Edit filters"}</Button>
              <Button size="sm" variant="outline" onClick={() => runJob("screener")} disabled={!!status?.job?.running} title="Runs python -m mbi screener">Rebuild data</Button>
            </>
          }
        />
        <CardBody>
          {open ? (
            <>
          <AskScan onApply={(r: AiScanResult) => {
            setScan(r.scan);
            setColumns((c) => [...c, ...r.columns.filter((k) => !c.includes(k))]);
            setFiltersOpen(false);
            setPresetNote(`AI: ${r.summary}${r.problems.length ? ` (ignored: ${r.problems.join("; ")})` : ""}`);
          }} />
          <div className="mb-3">
            <p className="mb-1.5 text-xs font-medium text-ink-2">Ready-made scans</p>
            <div className="flex flex-wrap gap-1.5">
              {PRESETS.map((p) => (
                <button key={p.id} type="button" title={p.desc}
                  onClick={() => { setScan((s) => ({ ...s, match: p.match ?? "all", conditions: p.build() })); setFiltersOpen(false); setPresetNote(`${p.label}: ${p.desc}`); }}
                  className="rounded-full border border-line bg-surface px-2.5 py-1 text-xs hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
                  {p.label}
                </button>
              ))}
            </div>
            {presetNote ? <p className="mt-1.5 text-xs text-ink-2">{presetNote}</p> : null}
          </div>

          <div className="mb-3 flex flex-wrap items-center gap-2 rounded-md bg-surface-2 px-2.5 py-2 text-xs">
            <span className="font-medium text-ink-2">Universe</span>
            <span role="group" aria-label="Buckets" className="flex flex-wrap gap-1">
              {BUCKET_ORDER.map((b) => {
                const on = u.buckets.includes(b);
                return (
                  <button key={b} type="button" aria-pressed={on}
                    onClick={() => setU({ buckets: on ? u.buckets.filter((x) => x !== b) : [...u.buckets, b] })}
                    className={cn("rounded border px-2 py-0.5", on ? "border-ink bg-ink text-page" : "border-line bg-surface hover:bg-surface-2")}>
                    {BUCKET_LABEL[b as Bucket] ?? b}
                  </button>
                );
              })}
            </span>
            <select aria-label="Theme group" value={u.group} onChange={(e) => setU({ group: e.target.value })} className={cn(sel, "max-w-[14rem]")}>
              <option value="">All groups</option>
              {ix.groups.map((g) => <option key={g} value={g}>{g}</option>)}
            </select>
            <label className="inline-flex items-center gap-1.5">Min traded value (₹ Cr/day)
              <input inputMode="decimal" aria-label="Minimum traded value" value={u.minTv} onChange={(e) => setU({ minTv: e.target.value })} className={cn(sel, "w-16 text-right tabular")} />
            </label>
            <label className="inline-flex items-center gap-1.5"><input type="checkbox" className="accent-accent" checked={u.tradedOnly} onChange={(e) => setU({ tradedOnly: e.target.checked })} />Traded on latest session</label>
            <label className="inline-flex items-center gap-1.5" title="Hides stocks whose price jumped more than -40% / +60% in one day within the last year: almost always an unadjusted split or bonus that would distort returns and RS.">
              <input type="checkbox" className="accent-accent" checked={u.cleanOnly !== false} onChange={(e) => setU({ cleanOnly: e.target.checked })} />Exclude unadjusted price jumps (1Y)
            </label>
            <label className="inline-flex items-center gap-1.5"><input type="checkbox" className="accent-accent" checked={u.breadthOnly} onChange={(e) => setU({ breadthOnly: e.target.checked })} />Valid for breadth only</label>
          </div>

          <div className="mb-2 flex flex-wrap items-center gap-2">
            <p className="text-xs font-medium text-ink-2">Conditions</p>
            <Segmented<"all" | "any"> label="Match" value={scan.match} onChange={(m) => setScan((s) => ({ ...s, match: m }))}
              options={[{ value: "all", label: "Match all" }, { value: "any", label: "Match any" }]} />
            <Button size="sm" variant="outline" onClick={() => setScan((s) => ({ ...s, conditions: [...s.conditions, blankCondition()] }))}>+ Add condition</Button>
            {scan.conditions.length ? <Button size="sm" variant="ghost" onClick={() => { setScan((s) => ({ ...s, conditions: [] })); setPresetNote(null); }}>Clear</Button> : null}
          </div>
          <div className="flex flex-col gap-1.5">
            {scan.conditions.length === 0 ? (
              <p className="rounded-md border border-dashed border-line px-3 py-4 text-center text-xs text-muted">
                No conditions yet: every stock in the universe is listed. Pick a ready-made scan above or add a condition.
              </p>
            ) : scan.conditions.map((c) => (
              <ConditionRow key={c.id} c={c} fields={data.fields} ix={ix} onChange={(p) => patch(c.id, p)}
                onRemove={() => setScan((s) => ({ ...s, conditions: s.conditions.filter((x) => x.id !== c.id) }))} />
            ))}
          </div>
          {scan.conditions.length > activeN ? <p className="mt-1.5 text-xs text-muted">{scan.conditions.length - activeN} condition(s) have no value yet and are ignored.</p> : null}

          <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3 text-xs">
            <span className="font-medium text-ink-2">Saved scans</span>
            <select aria-label="Load a saved scan" value="" className={sel}
              onChange={(e) => { const s = saved.find((x) => x.name === e.target.value); if (s) { setScan(s.scan); setColumns(s.columns); setFiltersOpen(false); setPresetNote(null); } }}>
              <option value="">{saved.length ? "Load…" : "None yet"}</option>
              {saved.map((s) => <option key={s.name} value={s.name}>{s.name}</option>)}
            </select>
            <input aria-label="Name for this scan" placeholder="Name this scan" value={name} onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") save(); }} className={cn(sel, "w-40")} />
            <Button size="sm" variant="outline" onClick={save} disabled={!name.trim()}>Save</Button>
            {saved.length ? (
              <select aria-label="Delete a saved scan" value="" className={sel}
                onChange={(e) => { const next = saved.filter((x) => x.name !== e.target.value); setSaved(next); storeSaved(next); }}>
                <option value="">Delete…</option>
                {saved.map((s) => <option key={s.name} value={s.name}>{s.name}</option>)}
              </select>
            ) : null}
            <span className="text-muted">Saved in this browser.</span>
          </div>
            </>
          ) : (
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <span className="rounded-full border border-line bg-surface-2 px-2.5 py-1" title="Universe">
                {u.buckets.length ? u.buckets.map((b) => BUCKET_LABEL[b as Bucket] ?? b).join(", ") : "All buckets"}
                {u.group ? ` · ${u.group}` : ""}{u.minTv ? ` · traded ≥ ₹${u.minTv} Cr` : ""}
              </span>
              {activeN === 0 ? <span className="text-muted">No conditions: every stock in the universe is listed.</span> : (
                <>
                  <span className="text-muted">{scan.match === "all" ? "all of" : "any of"}</span>
                  {scan.conditions.filter((c) => isActive(c, ix)).map((c) => (
                    <span key={c.id} className="inline-flex items-center gap-1 rounded-full border border-line bg-surface px-2.5 py-1">
                      {describeCondition(c, ix)}
                      <button type="button" aria-label={`Remove filter ${describeCondition(c, ix)}`} className="text-muted hover:text-ink"
                        onClick={() => setScan((x) => ({ ...x, conditions: x.conditions.filter((y) => y.id !== c.id) }))}>×</button>
                    </span>
                  ))}
                </>
              )}
              {presetNote ? <span className="basis-full text-ink-2">{presetNote}</span> : null}
            </div>
          )}
        </CardBody>
      </Card>

      {explainSummary ? <AiInsight title="AI read of these matches" kind="scan" params={{ summary: explainSummary }} deps={[explainSummary]} cta="Explain matches" /> : null}

      <SubBar
        actions={
          <>
            <span className="tabular text-xs text-ink-2">{hits.length} stock{hits.length === 1 ? "" : "s"} match</span>
            <Button size="sm" variant="outline" disabled={!hits.length} title={`Add every match to the watchlist “${wl.active}”`}
              onClick={() => { const n = wl.add(sortedHits.map((i) => data.rows[i][ix.col.symbol] as string)); setAdded(`${n} added to “${wl.active}”`); setTimeout(() => setAdded(null), 3000); }}>
              ★ Add all
            </Button>
            {added ? <span role="status" className="text-xs text-ink-2">{added}</span> : null}
            <Button size="sm" variant="ghost" onClick={() => downloadCsv(`scan_${data.date}.csv`, rowObjects)}>CSV</Button>
          </>
        }>
        <div role="tablist" aria-label="Results view" className="flex">
          <SubTab active={tab === "mine"} onClick={() => setTab("mine")}>My columns</SubTab>
          {COLUMN_VIEWS.map((v) => <SubTab key={v.id} active={tab === v.id} onClick={() => setTab(v.id)}>{v.label}</SubTab>)}
          <SubTab active={tab === "charts"} onClick={() => setTab("charts")}>Charts</SubTab>
        </div>
      </SubBar>

      <Card>
        <CardBody>
          <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
            {tab === "mine" ? (
              <>
                {columns.map((k) => (
                  <span key={k} className="inline-flex items-center gap-1 rounded bg-surface-2 px-1.5 py-0.5 text-[11px]">
                    {ix.field[k]?.label ?? k}
                    <button type="button" aria-label={`Remove column ${ix.field[k]?.label ?? k}`} className="text-muted hover:text-ink" onClick={() => setColumns((c) => c.filter((x) => x !== k))}>×</button>
                  </span>
                ))}
                <FieldPicker className="w-44" fields={data.fields} value={null} label="Add a column" placeholder="+ Add column"
                  onChange={(k) => setColumns((c) => (c.includes(k) ? c : [...c, k]))} />
                <Button size="sm" variant="ghost" onClick={() => setColumns(DEFAULT_COLUMNS)}>Reset columns</Button>
              </>
            ) : tab === "charts" ? (
              <>
                <Segmented<number> label="Columns" value={gridCols} onChange={setGridCols} options={GRID_COLS.map((c) => ({ value: c, label: `${c} col` }))} />
                <Segmented<number> label="Range" value={gridN} onChange={setGridN} options={GRID_RANGES} />
                <select aria-label="Sort charts by" className={sel} value={sort.key} onChange={(e) => setSort({ key: e.target.value, dir: defaultDir(e.target.value) })}>
                  <option value="symbol">Symbol</option>
                  {tableCols.map((k) => <option key={k} value={k}>{ix.field[k]?.label ?? k}</option>)}
                </select>
                <Button size="sm" variant="ghost" aria-label="Reverse sort" onClick={() => setSort({ ...sort, dir: (-sort.dir) as 1 | -1 })}>{sort.dir === 1 ? "↑" : "↓"}</Button>
              </>
            ) : (
              <span className="text-ink-2">Preset columns for this view. Pick “My columns” to choose your own.</span>
            )}
            <span className="ml-auto text-muted">click a symbol to preview · ⌘/Ctrl-click opens its chart</span>
          </div>
          {tab !== "charts"
            ? <ResultsTable data={data} ix={ix} hits={hits} columns={tableCols} sort={sort} setSort={setSort} />
            : hits.length ? <ChartGrid items={gridItems} cols={gridCols} n={gridN} /> : <p className="py-6 text-center text-sm text-muted">No stocks match. Loosen a condition or widen the universe.</p>}
          <p className="mt-3 text-[11px] text-muted">
            Benchmarks are equal-weight proxies built from this archive (no index data): Market = {data.bench.mkt?.members} stocks, Largecap = {data.bench.lc?.members} stocks.
            1M market return {fmtCell(undefined, data.bench.mkt?.returns["1m"] ?? null)}%.
            3Y/5Y fields stay empty until the archive is long enough; &quot;all-time&quot; means since {data.archive_start}.
          </p>
        </CardBody>
      </Card>
    </div>
  );
}
