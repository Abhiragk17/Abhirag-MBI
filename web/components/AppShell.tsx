"use client";

import { ChevronDown, Moon, RefreshCw, Search, Sun } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { Ema, StatusResponse } from "@/lib/types";
import { EMAS } from "@/lib/types";
import { fmtDateTime } from "@/lib/format";
import { Button } from "./ui/button";
import { EmaSelector } from "./EmaSelector";
import { StatusBadge } from "./StatusBadge";
import { StatusBanner } from "./StatusBanner";
import { cn } from "@/lib/utils";
import { WithInfo } from "./ui/info";
import { Dropdown, menuItem } from "./ui/menu";
import { AskAi } from "./ai/AskAi";
import { PreviewProvider } from "./stock/StockPreview";
import { CommandPalette } from "./CommandPalette";

export interface JobInfo {
  id: string; name: string; running: boolean; exitCode: number | null; error: string | null;
  startedAt: string; finishedAt: string | null; lines: string[];
}
type FullStatus = StatusResponse & { job: JobInfo | null };

interface Ctx {
  ema: Ema;
  setEma: (e: Ema) => void;
  status: FullStatus | null;
  reloadStatus: () => Promise<void>;
  dataVersion: number;
  runJob: (job: string) => Promise<void>;
  dark: boolean;
  setDark: (dark: boolean) => void;
}
const AppCtx = createContext<Ctx | null>(null);
export const useApp = () => {
  const c = useContext(AppCtx);
  if (!c) throw new Error("useApp outside AppShell");
  return c;
};

const NAV = [
  { href: "/", label: "Dashboard" },
  { href: "/themes", label: "Themes" },
  { href: "/scanner", label: "Scanner" },
  { href: "/watchlist", label: "Watchlist" },
  { href: "/stocks", label: "Stocks" },
  { href: "/indices", label: "Indices" },
  { href: "/fno", label: "F&O" },
];
const MORE = [
  { href: "/data", label: "Data & Quality" },
  { href: "/config", label: "Config" },
];

function parseEma(v: string | null): Ema | null {
  const n = Number(v);
  return (EMAS as number[]).includes(n) ? (n as Ema) : null;
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const urlEma = parseEma(params.get("ema"));
  const [ema, setEmaState] = useState<Ema>(urlEma ?? 20);
  const [status, setStatus] = useState<FullStatus | null>(null);
  const [dataVersion, setDataVersion] = useState(0);
  const [dark, setDark] = useState(false);
  const lastJob = useRef<string | null>(null);
  const headerRef = useRef<HTMLElement>(null);
  const navRef = useRef<HTMLElement>(null);

  // where the page tabs scroll sideways (narrow screens), keep the current one in view
  useEffect(() => {
    const nav = navRef.current, tab = nav?.querySelector<HTMLElement>('[aria-current="page"]');
    if (nav && tab) nav.scrollLeft = tab.offsetLeft - nav.offsetLeft - 24;
  }, [pathname]);

  // publish the real header height so sticky sub-bars sit directly beneath it, however the header wraps
  useEffect(() => {
    const el = headerRef.current;
    if (!el) return;
    const set = () => document.documentElement.style.setProperty("--header-h", `${el.offsetHeight}px`);
    set();
    const ro = new ResizeObserver(set);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // EMA: URL wins, then localStorage, then 20
  useEffect(() => {
    if (urlEma) {
      setEmaState(urlEma);
      try { localStorage.setItem("mbi.ema", String(urlEma)); } catch { /* storage unavailable */ }
      return;
    }
    let stored: Ema | null = null;
    try { stored = parseEma(localStorage.getItem("mbi.ema")); } catch { /* storage unavailable */ }
    const e = stored ?? 20;
    setEmaState(e);
    const sp = new URLSearchParams(params.toString());
    sp.set("ema", String(e));
    router.replace(`${pathname}?${sp.toString()}`, { scroll: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlEma, pathname]);

  const setEma = useCallback((e: Ema) => {
    setEmaState(e);
    try { localStorage.setItem("mbi.ema", String(e)); } catch { /* storage unavailable */ }
    const sp = new URLSearchParams(params.toString());
    sp.set("ema", String(e));
    router.replace(`${pathname}?${sp.toString()}`, { scroll: false });
  }, [params, pathname, router]);

  useEffect(() => {
    setDark(document.documentElement.classList.contains("dark"));
  }, []);
  const applyTheme = useCallback((next: boolean) => {
    setDark(next);
    document.documentElement.classList.toggle("dark", next);
    try { localStorage.setItem("mbi.theme", next ? "dark" : "light"); } catch { /* storage unavailable */ }
  }, []);
  const toggleTheme = () => applyTheme(!dark);

  const reloadStatus = useCallback(async () => {
    try {
      const r = await fetch("/api/status", { cache: "no-store" });
      const s = (await r.json()) as FullStatus;
      setStatus(s);
      const j = s.job;
      if (j && !j.running && lastJob.current === j.id) {
        lastJob.current = null;
        setDataVersion((v) => v + 1);
      }
    } catch (e) {
      setStatus({
        status: null, latestDate: null, badge: "error", badgeLabel: "Server unreachable",
        banners: [{ id: "srv", level: "error", message: `Could not reach the app server: ${String(e)}` }],
        warnings: [], generatedAt: new Date().toISOString(), job: null,
      });
    }
  }, []);

  useEffect(() => {
    reloadStatus();
  }, [reloadStatus]);
  const running = !!status?.job?.running;
  useEffect(() => {
    const t = setInterval(reloadStatus, running ? 1500 : 30000);
    return () => clearInterval(t);
  }, [reloadStatus, running]);

  const runJob = useCallback(async (job: string) => {
    try {
      const r = await fetch("/api/refresh", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ job }) });
      const body = await r.json();
      if (body.job) lastJob.current = body.job.id;
    } catch (e) {
      console.error(e);
    }
    await reloadStatus();
  }, [reloadStatus]);

  const ctx = useMemo(() => ({ ema, setEma, status, reloadStatus, dataVersion, runJob, dark, setDark: applyTheme }), [ema, setEma, status, reloadStatus, dataVersion, runJob, dark, applyTheme]);
  const uni = status?.status?.universe;
  const job = status?.job;

  return (
    <AppCtx.Provider value={ctx}>
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-ink focus:px-3 focus:py-1.5 focus:text-sm focus:text-page">Skip to content</a>
      <header ref={headerRef} className="sticky top-0 z-40 border-b border-line bg-surface/95 backdrop-blur">
        {/* xl: one row. Below that: brand, search and actions first, then the scrolling page tabs with the EMA switch. */}
        <div className="mx-auto flex max-w-[1500px] flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-2">
          <Link href={`/?ema=${ema}`} aria-label="MBI India, dashboard" className="order-1 flex shrink-0 items-center gap-2 text-sm font-bold tracking-tight">
            <span aria-hidden className="flex h-7 w-7 items-end justify-center gap-[3px] rounded-lg bg-ink pb-[7px]">
              <span className="h-1.5 w-[3px] rounded-full bg-page" /><span className="h-2.5 w-[3px] rounded-full bg-page" /><span className="h-3.5 w-[3px] rounded-full bg-good" />
            </span>
            <span className="hidden sm:inline">MBI <span className="font-normal text-ink-2">India</span></span>
          </Link>
          <button type="button" onClick={() => window.dispatchEvent(new CustomEvent("mbi:quickfind"))} aria-label="Quick find: stocks, themes, pages"
            className="order-2 flex h-9 min-w-0 flex-1 items-center gap-2 rounded-lg border border-line bg-surface-2 px-2.5 text-left text-xs text-muted transition-colors hover:border-axis hover:text-ink-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent xl:order-3 xl:h-8 xl:max-w-64">
            <Search aria-hidden className="h-3.5 w-3.5 shrink-0" /><span className="flex-1 truncate">Search stocks, themes…</span><kbd className="hidden rounded border border-line bg-surface px-1.5 text-[10px] sm:inline">/</kbd>
          </button>
          <span aria-hidden className="order-4 h-0 basis-full xl:hidden" />
          <nav ref={navRef} aria-label="Primary" className="no-scrollbar order-5 -mx-1 flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto px-1 py-0.5 xl:order-2 xl:flex-none">
            {NAV.map((n) => {
              const here = pathname === n.href || (n.href !== "/" && pathname.startsWith(`${n.href}/`));
              return (
                <Link key={n.href} href={`${n.href}?ema=${ema}`} aria-current={here ? "page" : undefined}
                  className={cn("shrink-0 rounded-md px-2.5 py-1.5 text-sm transition-colors", here ? "bg-surface-2 font-semibold text-ink" : "text-ink-2 hover:bg-surface-2 hover:text-ink")}>
                  {n.label}
                </Link>
              );
            })}
            <Dropdown label="More pages" align="left" className="shrink-0" trigger={<span className={cn("inline-flex items-center gap-1", MORE.some((n) => pathname.startsWith(n.href)) ? "font-semibold" : "text-ink-2")}>More <ChevronDown aria-hidden className="h-3.5 w-3.5 text-muted" /></span>}>
              {MORE.map((n) => <Link key={n.href} role="menuitem" href={`${n.href}?ema=${ema}`} className={menuItem}>{n.label}</Link>)}
            </Dropdown>
          </nav>
          <div className="order-6 shrink-0 xl:order-4 xl:ml-auto"><WithInfo k="ema_selector"><EmaSelector value={ema} onChange={setEma} /></WithInfo></div>
          <div className="order-3 flex shrink-0 items-center gap-1 text-xs text-ink-2 sm:gap-2 xl:order-5">
            <Dropdown label={`Data status: ${status?.badgeLabel ?? "loading"}. Session details`} trigger={<StatusBadge plain level={status?.badge ?? "ok"} label={status?.badgeLabel ?? "Loading"} />} role="dialog" panelClassName="w-72 p-3 text-xs" closeOnClick={false}>
              <p className="mb-2 font-semibold text-ink"><WithInfo k="data_status">{status?.badgeLabel ?? "Loading"}</WithInfo></p>
              <dl className="tabular grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
                <dt className="text-muted"><WithInfo k="session">Session</WithInfo></dt><dd className="text-right font-medium text-ink">{status?.latestDate ?? "–"}</dd>
                <dt className="text-muted"><WithInfo k="universe">Universe</WithInfo></dt><dd className="text-right font-medium text-ink">{uni?.version ?? "–"}</dd>
                <dt className="text-muted"><WithInfo k="refresh">Refreshed</WithInfo></dt><dd className="text-right font-medium text-ink">{fmtDateTime(status?.status?.last_run?.finished_at)}</dd>
              </dl>
              <Link href="/data" className="mt-2 block rounded px-1 py-1 text-ink underline hover:bg-surface-2">Open Data &amp; Quality →</Link>
            </Dropdown>
            <Button size="sm" variant="outline" onClick={() => runJob("daily")} disabled={running} aria-label={running ? "Refreshing data" : "Refresh data"} title="Runs python -m mbi daily">
              <RefreshCw aria-hidden className={cn("h-3.5 w-3.5", running && "animate-spin")} /><span className="hidden sm:inline">{running ? "Refreshing…" : "Refresh"}</span>
            </Button>
            <Button size="sm" variant="ghost" className="w-8 px-0" onClick={toggleTheme} aria-label={dark ? "Switch to light mode" : "Switch to dark mode"} title={dark ? "Light mode" : "Dark mode"}>
              {dark ? <Sun aria-hidden className="h-4 w-4" /> : <Moon aria-hidden className="h-4 w-4" />}
            </Button>
          </div>
        </div>
        {job && (job.running || (job.finishedAt && Date.now() - new Date(job.finishedAt).getTime() < 120_000)) ? (
          <div role="status" aria-live="polite" className={cn("border-t border-line px-4 py-1 text-xs", job.error ? "bg-[color-mix(in_srgb,var(--critical)_10%,transparent)]" : "bg-surface-2")}>
            <div className="mx-auto flex max-w-[1500px] items-center gap-2">
              <span className="font-semibold">{job.running ? `Running ${job.name}…` : job.error ? `${job.name} failed: ${job.error}` : `${job.name} finished`}</span>
              <span className="truncate font-mono text-ink-2">{job.lines.at(-1) ?? ""}</span>
              {!job.running && job.error ? <Link className="ml-auto underline" href="/data#log">View log</Link> : null}
            </div>
          </div>
        ) : null}
      </header>
      <PreviewProvider>
        <StatusBanner banners={status?.banners ?? []} />
        <main id="main" tabIndex={-1} className="mx-auto max-w-[1500px] px-4 pb-20 pt-4 focus:outline-none">{children}</main>
        <CommandPalette />
      </PreviewProvider>
      <AskAi />
    </AppCtx.Provider>
  );
}
