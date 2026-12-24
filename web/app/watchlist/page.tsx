"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import { useApp } from "@/components/AppShell";
import { Card, CardBody, CardHeader, EmptyState } from "@/components/ui/card";
import { Button, Segmented } from "@/components/ui/button";
import { SubBar, SubTab } from "@/components/ui/subbar";
import { ChartGrid, GRID_COLS, GRID_RANGES, type GridItem } from "@/components/stock/ChartGrid";
import { SymbolLink } from "@/components/stock/StockPreview";
import { downloadCsv } from "@/lib/format";
import { useLookup } from "@/lib/lookup";
import { fmtCell, signColor, sortHits, defaultDir, type Sort } from "@/lib/screener";
import { Dropdown, menuItem } from "@/components/ui/menu";
import { FLAGS, flagColor, parseSymbols, useWatchlists, type FlagId } from "@/lib/watchlist";
import { cn } from "@/lib/utils";

const LS = "mbi.watch.view";
const COLS = ["close", "ret_1d", "ret_1w", "ret_1m", "ret_3m", "rs_rating", "rel_vol", "atr_pct_14d", "high_52w_dist"];
const inp = "h-8 rounded-md border border-line bg-surface px-2 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent";

export default function WatchlistPage() {
  const { dataVersion } = useApp();
  const wl = useWatchlists();
  const lookup = useLookup(dataVersion);
  const [view, setView] = useState<"list" | "charts">("list");
  const [cols, setCols] = useState(3);
  const [n, setN] = useState(120);
  const [sort, setSort] = useState<Sort>({ key: "added", dir: 1 });
  const [text, setText] = useState("");
  const [newName, setNewName] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    try {
      const v = JSON.parse(localStorage.getItem(LS) ?? "null");
      if (v?.view === "list" || v?.view === "charts") setView(v.view);
      if (GRID_COLS.includes(v?.cols)) setCols(v.cols);
      if (GRID_RANGES.some((r) => r.value === v?.n)) setN(v.n);
    } catch { /* storage unavailable */ }
    setHydrated(true);
  }, []);
  useEffect(() => { if (!hydrated) return; try { localStorage.setItem(LS, JSON.stringify({ view, cols, n })); } catch { /* storage unavailable */ } }, [view, cols, n, hydrated]);

  // rows in the screener table (symbols outside the universe still list, just without fields)
  const ordered = useMemo(() => {
    if (!lookup || sort.key === "added") return sort.key === "added" && sort.dir === -1 ? [...wl.list].reverse() : wl.list;
    const idx = wl.list.map((s) => lookup.rowOf.get(s)).filter((i): i is number => i != null);
    const missing = wl.list.filter((s) => !lookup.rowOf.has(s));
    return [...sortHits(lookup.data, lookup.ix, idx, sort).map((i) => lookup.data.rows[i][lookup.ix.col.symbol] as string), ...missing];
  }, [wl.list, lookup, sort]);
  const [flagFilter, setFlagFilter] = useState<string | null>(null);
  const visible = useMemo(() => (flagFilter ? ordered.filter((x) => (flagFilter === "none" ? !wl.flags[x] : wl.flags[x] === flagFilter)) : ordered), [ordered, flagFilter, wl.flags]);
  const symbols = visible;
  // manual order shows sub-groups: ungrouped first, then each named group in the order it first appears
  const sections = useMemo(() => {
    if (sort.key !== "added") return [{ name: null as string | null, syms: visible }];
    const by = new Map<string | null, string[]>([[null, []]]);
    for (const x of visible) { const g = wl.groupMap[x] ?? null; by.set(g, [...(by.get(g) ?? []), x]); }
    return Array.from(by.entries()).filter(([, v]) => v.length).map(([name, syms]) => ({ name, syms }));
  }, [visible, sort.key, wl.groupMap]);
  const groupNames = useMemo(() => Array.from(new Set(Object.values(wl.groupMap))), [wl.groupMap]);
  const items = useMemo<GridItem[]>(() => visible.map((s) => {
    const r = lookup?.rowOf.get(s);
    return { symbol: s, sub: r != null ? (lookup!.data.rows[r][lookup!.ix.col.group] as string) : null, change: r != null ? (lookup!.data.rows[r][lookup!.ix.col.ret_1d] as number | null) : null };
  }), [visible, lookup]);

  const say = (m: string) => { setNote(m); setTimeout(() => setNote(null), 3500); };
  const addText = () => {
    const syms = parseSymbols(text);
    if (!syms.length) return;
    const added = wl.add(syms);
    setText("");
    say(`${added} added${syms.length - added ? `, ${syms.length - added} already there` : ""}`);
  };
  const th = (key: string, label: string, right = true) => (
    <th key={key} scope="col" tabIndex={0} aria-sort={sort.key === key ? (sort.dir === 1 ? "ascending" : "descending") : "none"}
      onClick={() => setSort({ key, dir: sort.key === key ? ((-sort.dir) as 1 | -1) : key === "added" ? 1 : defaultDir(key) })}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.currentTarget.click(); } }}
      className={cn("cursor-pointer select-none whitespace-nowrap bg-surface py-1.5 pr-3 font-medium hover:text-ink", right && "text-right")}>
      {label}{sort.key === key ? (sort.dir === 1 ? " ↑" : " ↓") : ""}
    </th>
  );
  const names = Object.keys(wl.lists);

  return (
    <>
    <SubBar>
      <div role="tablist" aria-label="Watchlists" className="flex">
        {names.map((name) => <SubTab key={name} active={name === wl.active} count={wl.lists[name].length} onClick={() => wl.setActive(name)}>{name}</SubTab>)}
      </div>
    </SubBar>
    <Card>
      <CardHeader
        page
        title="Watchlists"
        subtitle="Saved in this browser and shared across its tabs. Star (☆) any stock in the scanner, stocks table, themes or a preview to add it to the active list."
        actions={
          <>
            <Segmented<"list" | "charts"> label="View" value={view} onChange={setView} options={[{ value: "list", label: "List" }, { value: "charts", label: "Charts" }]} />
            {view === "charts" ? (
              <>
                <Segmented<number> label="Columns" value={cols} onChange={setCols} options={GRID_COLS.map((c) => ({ value: c, label: `${c} col` }))} />
                <Segmented<number> label="Range" value={n} onChange={setN} options={GRID_RANGES} />
              </>
            ) : null}
          </>
        }
      />
      <CardBody>
        <div className="mb-3 flex flex-wrap items-center gap-2 text-xs">
          <input aria-label="New list name" placeholder="New list…" value={newName} onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && newName.trim()) { wl.create(newName); setNewName(""); } }} className={cn(inp, "w-32")} />
          <Button size="sm" variant="ghost" disabled={!newName.trim()} onClick={() => { wl.create(newName); setNewName(""); }}>Create</Button>
          <Button size="sm" variant="ghost" onClick={() => { const to = window.prompt(`Rename “${wl.active}” to:`, wl.active); if (to) wl.rename(wl.active, to); }}>Rename</Button>
          <Button size="sm" variant="ghost" onClick={() => { if (window.confirm(`Delete the list “${wl.active}” (${wl.list.length} stocks)?`)) wl.drop(wl.active); }}>Delete list</Button>
        </div>

        <div className="mb-3 flex flex-wrap items-center gap-2 text-xs">
          <input aria-label="Add symbols" placeholder="Add symbols: RELIANCE, TCS, NSE:INFY…" value={text} onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") addText(); }} className={cn(inp, "w-72")} />
          <Button size="sm" variant="outline" disabled={!text.trim()} onClick={addText}>Add</Button>
          <Button size="sm" variant="ghost" disabled={!wl.list.length} onClick={() => navigator.clipboard?.writeText(wl.list.map((s) => `NSE:${s}`).join(",")).then(() => say("Copied as NSE:SYMBOL list (TradingView format)"))}>Copy for TradingView</Button>
          <Button size="sm" variant="ghost" disabled={!wl.list.length} onClick={() => downloadCsv(`watchlist_${wl.active}.csv`, ordered.map((s) => ({ symbol: s })))}>CSV</Button>
          <Button size="sm" variant="ghost" disabled={!wl.list.length} onClick={() => { if (window.confirm(`Remove all ${wl.list.length} stocks from “${wl.active}”?`)) wl.list.forEach((s) => wl.remove(s)); }}>Clear</Button>
          <span className="ml-2 inline-flex items-center gap-1" role="group" aria-label="Filter by flag">
            {FLAGS.map((f) => (
              <button key={f.id} type="button" aria-pressed={flagFilter === f.id} aria-label={`Show only ${f.label} flag`} title={`${f.label} flag`}
                onClick={() => setFlagFilter(flagFilter === f.id ? null : f.id)}
                className={cn("h-4 w-4 rounded-full border-2", flagFilter === f.id ? "border-ink" : "border-transparent opacity-70 hover:opacity-100")} style={{ background: f.color }} />
            ))}
            <button type="button" aria-pressed={flagFilter === "none"} onClick={() => setFlagFilter(flagFilter === "none" ? null : "none")}
              className={cn("rounded border px-1.5 py-0.5", flagFilter === "none" ? "border-ink" : "border-line text-muted hover:text-ink")}>no flag</button>
          </span>
          {note ? <span role="status" className="text-ink-2">{note}</span> : null}
        </div>

        {!wl.list.length ? (
          <EmptyState title={`“${wl.active}” is empty`} reason="Add symbols above, star stocks anywhere in the app, or use “Add all to watchlist” on a scanner result." />
        ) : view === "charts" ? (
          <ChartGrid items={items} cols={cols} n={n} />
        ) : (
          <div className="max-h-[70vh] overflow-auto">
            <table className="w-full text-sm tabular">
              <thead className="sticky top-0 z-10 text-left text-xs text-muted">
                <tr className="border-b border-line">
                  {th("added", "⚑", false)}{th("symbol", "Symbol", false)}{th("group", "Group", false)}
                  {COLS.map((k) => th(k, lookup?.ix.field[k]?.label ?? k))}
                  <th className="bg-surface" />
                </tr>
              </thead>
              <tbody>
                {sections.map((sec) => (
                  <Fragment key={sec.name ?? "__ungrouped"}>
                    {sec.name ? (
                      <tr className="bg-surface-2"><td colSpan={COLS.length + 5} className="px-2 py-1 text-xs font-medium text-ink-2">{sec.name} <span className="tabular text-muted">{sec.syms.length}</span></td></tr>
                    ) : null}
                    {sec.syms.map((s) => {
                      const r = lookup?.rowOf.get(s);
                      const fl = wl.flags[s];
                      return (
                        <tr key={s} className="border-b border-line/60 hover:bg-surface-2">
                          <td className="py-1 pr-1 text-center">
                            <Dropdown label={`Flag for ${s}`} align="left" trigger={<span aria-hidden className="inline-block h-3 w-3 rounded-full border border-line" style={{ background: flagColor(fl) ?? "transparent" }} />} panelClassName="min-w-[9rem]">
                              {FLAGS.map((f) => (
                                <button key={f.id} role="menuitem" type="button" className={menuItem} onClick={() => wl.setFlag(s, f.id as FlagId)}>
                                  <span aria-hidden className="h-3 w-3 rounded-full" style={{ background: f.color }} />{f.label}{fl === f.id ? " ✓" : ""}
                                </button>
                              ))}
                              <button role="menuitem" type="button" className={menuItem} onClick={() => wl.setFlag(s, null)}>No flag</button>
                            </Dropdown>
                          </td>
                          <td className="py-1 pr-3 font-medium"><SymbolLink symbol={s} list={symbols} /></td>
                          <td className="max-w-[14rem] truncate py-1 pr-3 text-xs text-ink-2">{r != null ? String(lookup!.data.rows[r][lookup!.ix.col.group] ?? "–") : "–"}</td>
                          {COLS.map((k) => {
                            const f = lookup?.ix.field[k];
                            const v = r != null ? lookup!.data.rows[r][lookup!.ix.col[k]] : null;
                            return <td key={k} className="py-1 pr-3 text-right" style={{ color: signColor(f, v) }}>{fmtCell(f, v)}</td>;
                          })}
                          <td className="whitespace-nowrap py-1 text-right">
                            <Dropdown label={`Sub-group for ${s}`} trigger={<span aria-hidden>⋯</span>}>
                              {groupNames.map((g) => <button key={g} role="menuitem" type="button" className={menuItem} onClick={() => wl.setGroup(s, g)}>Move to “{g}”{wl.groupMap[s] === g ? " ✓" : ""}</button>)}
                              <button role="menuitem" type="button" className={menuItem} onClick={() => { const g = window.prompt("New sub-group name:"); if (g?.trim()) wl.setGroup(s, g); }}>New sub-group…</button>
                              {wl.groupMap[s] ? <button role="menuitem" type="button" className={menuItem} onClick={() => wl.setGroup(s, null)}>Remove from sub-group</button> : null}
                            </Dropdown>
                            <button type="button" aria-label={`Remove ${s}`} title="Remove" className="px-1 text-muted hover:text-ink" onClick={() => wl.remove(s)}>×</button>
                          </td>
                        </tr>
                      );
                    })}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </CardBody>
    </Card>
    </>
  );
}
