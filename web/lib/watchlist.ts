"use client";

import { useCallback, useSyncExternalStore } from "react";

// Watchlists live in this browser (like saved scans). The storage event keeps tabs in sync, which
// matters because charts and themes open in new tabs.
const KEY = "mbi.watchlists.v1";
export const DEFAULT_LIST = "Watchlist";

/** Flag colours, mapped to theme tokens so they work in light and dark. Flags are per symbol, across lists. */
export const FLAGS = [
  { id: "red", label: "Red", color: "var(--critical)" },
  { id: "orange", label: "Orange", color: "var(--serious)" },
  { id: "yellow", label: "Yellow", color: "var(--warning)" },
  { id: "green", label: "Green", color: "var(--good)" },
  { id: "blue", label: "Blue", color: "var(--accent)" },
] as const;
export type FlagId = (typeof FLAGS)[number]["id"];
export const flagColor = (id: string | undefined) => FLAGS.find((f) => f.id === id)?.color;

export interface WatchState {
  lists: Record<string, string[]>;
  active: string;
  flags: Record<string, string>;                      // symbol -> flag id
  groups: Record<string, Record<string, string>>;     // list -> symbol -> sub-group name
}
const EMPTY: WatchState = { lists: { [DEFAULT_LIST]: [] }, active: DEFAULT_LIST, flags: {}, groups: {} };

let cacheRaw: string | null | undefined;
let cacheVal: WatchState = EMPTY;
const listeners = new Set<() => void>();

const isFlag = (v: unknown): v is string => typeof v === "string" && FLAGS.some((f) => f.id === v);

function read(): WatchState {
  let raw: string | null = null;
  try { raw = localStorage.getItem(KEY); } catch { /* storage unavailable */ }
  if (raw === cacheRaw) return cacheVal;
  cacheRaw = raw;
  try {
    const p = raw ? JSON.parse(raw) : null;
    const lists: Record<string, string[]> = {};
    for (const [k, v] of Object.entries(p?.lists ?? {})) if (k !== "__proto__" && Array.isArray(v)) lists[k] = v.filter((x): x is string => typeof x === "string");
    if (!Object.keys(lists).length) lists[DEFAULT_LIST] = [];
    const flags: Record<string, string> = {};
    for (const [k, v] of Object.entries(p?.flags ?? {})) if (isFlag(v)) flags[k] = v;
    const groups: Record<string, Record<string, string>> = {};
    for (const [l, m] of Object.entries(p?.groups ?? {})) {
      if (!Object.hasOwn(lists, l) || !m || typeof m !== "object") continue;
      groups[l] = {};
      for (const [sym, g] of Object.entries(m as Record<string, unknown>)) if (typeof g === "string" && g.trim()) groups[l][sym] = g;
    }
    cacheVal = { lists, active: Object.hasOwn(lists, p?.active) ? p.active : Object.keys(lists)[0], flags, groups };
  } catch {
    cacheVal = EMPTY;
  }
  return cacheVal;
}

function write(next: WatchState) {
  const raw = JSON.stringify(next);
  try { localStorage.setItem(KEY, raw); } catch { /* storage unavailable: the edit lasts until the next read */ }
  cacheRaw = raw;
  cacheVal = next;
  listeners.forEach((l) => l());
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  const onStorage = (e: StorageEvent) => { if (e.key === KEY || e.key === null) cb(); };
  window.addEventListener("storage", onStorage);
  return () => { listeners.delete(cb); window.removeEventListener("storage", onStorage); };
}

const norm = (s: string) => s.trim().toUpperCase().replace(/^NSE:/, "");

/** Parse pasted text (one per line, comma or space separated, optional NSE: prefix) into unique symbols. */
export function parseSymbols(text: string): string[] {
  return Array.from(new Set(text.split(/[\s,;]+/).map(norm).filter((s) => /^[A-Z0-9&\-_.]{1,30}$/.test(s))));
}

export function useWatchlists() {
  const state = useSyncExternalStore(subscribe, read, () => EMPTY);
  const list = state.lists[state.active] ?? [];
  const groupMap = state.groups[state.active] ?? {};

  const add = useCallback((syms: string[], to?: string) => {
    const s = read(), name = to ?? s.active;
    const have = new Set(s.lists[name] ?? []);
    const fresh = syms.map(norm).filter((x) => x && !have.has(x));
    if (!fresh.length) return 0;
    write({ ...s, lists: { ...s.lists, [name]: [...(s.lists[name] ?? []), ...Array.from(new Set(fresh))] } });
    return fresh.length;
  }, []);
  const remove = useCallback((sym: string, from?: string) => {
    const s = read(), name = from ?? s.active;
    const g = { ...(s.groups[name] ?? {}) };
    delete g[sym];
    write({ ...s, lists: { ...s.lists, [name]: (s.lists[name] ?? []).filter((x) => x !== sym) }, groups: { ...s.groups, [name]: g } });
  }, []);
  const toggle = useCallback((sym: string) => {
    const s = read();
    if ((s.lists[s.active] ?? []).includes(sym)) remove(sym); else add([sym]);
  }, [add, remove]);
  const setActive = useCallback((name: string) => { const s = read(); if (Object.hasOwn(s.lists, name)) write({ ...s, active: name }); }, []);
  const create = useCallback((name: string) => {
    const n = name.trim();
    if (!n || n === "__proto__") return;
    const s = read();
    write({ ...s, lists: Object.hasOwn(s.lists, n) ? s.lists : { ...s.lists, [n]: [] }, active: n });
  }, []);
  const rename = useCallback((from: string, to: string) => {
    const n = to.trim(), s = read();
    if (!n || n === from || n === "__proto__" || Object.hasOwn(s.lists, n) || !Object.hasOwn(s.lists, from)) return;
    const re = <T,>(o: Record<string, T>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k === from ? n : k, v]));
    write({ ...s, lists: re(s.lists), groups: re(s.groups), active: s.active === from ? n : s.active });
  }, []);
  const drop = useCallback((name: string) => {
    const s = read();
    const lists = Object.fromEntries(Object.entries(s.lists).filter(([k]) => k !== name));
    const groups = Object.fromEntries(Object.entries(s.groups).filter(([k]) => k !== name));
    if (!Object.keys(lists).length) lists[DEFAULT_LIST] = [];
    write({ ...s, lists, groups, active: s.active === name ? Object.keys(lists)[0] : s.active });
  }, []);

  const setFlag = useCallback((sym: string, id: FlagId | null) => {
    const s = read(), flags = { ...s.flags };
    if (id) flags[sym] = id; else delete flags[sym];
    write({ ...s, flags });
  }, []);
  /** Put `sym` in a named sub-group of the active list (null = ungrouped). */
  const setGroup = useCallback((sym: string, group: string | null) => {
    const s = read(), g = { ...(s.groups[s.active] ?? {}) };
    const name = group?.trim();
    if (name) g[sym] = name; else delete g[sym];
    write({ ...s, groups: { ...s.groups, [s.active]: g } });
  }, []);

  return {
    lists: state.lists, active: state.active, list, flags: state.flags, groupMap,
    has: (sym: string) => list.includes(sym),
    add, remove, toggle, setActive, create, rename, drop, setFlag, setGroup,
  };
}
