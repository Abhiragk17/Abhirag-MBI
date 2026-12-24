"""Security master (market cap, free float, NSE sector) and daily surveillance (price band, ASM / GSM, trade-for-trade).

Two sources, both from NSE:

* ``GetQuoteApi`` (per symbol): issued shares, market cap, free-float market cap, face value, impact cost, margin and
  NSE's own four-level classification (macro, sector, industry, basic industry). Slow-moving, so it is kept as one
  snapshot table (``securities.parquet``) and refreshed a slice at a time. Free-float *factor* (ffmc / mcap) is what we
  keep: market cap is then recomputed each day from the latest close.
* ``sec_list_DDMMYYYY.csv`` (one file a session, history back to 2023): price band, series (BE / BZ = trade-for-trade)
  and the GSM stage in its remarks. ASM stages come from ``/api/reportASM``, which only ever shows *today*, so ASM is
  archived from the day the job first runs and is NaN (unknown, not "none") for backfilled sessions.

Display only: nothing here feeds breadth or the classifier.
"""
from __future__ import annotations

import io
import logging
import re
import zlib
from datetime import date, datetime
from typing import Any

import numpy as np
import pandas as pd

from . import paths, store
from .nse_client import NSEClient, NSEError, NSENotFound

log = logging.getLogger(__name__)

QUOTE_URL = f"{NSEClient.BASE_URL}/api/NextApi/apiClient/GetQuoteApi"
SEC_LIST_URL = "https://nsearchives.nseindia.com/content/equities/sec_list_{dmy}.csv"
ASM_URL = f"{NSEClient.BASE_URL}/api/reportASM"
GSM_URL = f"{NSEClient.BASE_URL}/api/reportGSM"
RETRY_LOOKBACK_DAYS = 10
SNAPSHOT_TTL_DAYS = 14
T2T_SERIES = {"BE", "BZ"}
TICK = 0.05

SNAPSHOT_COLUMNS = ["symbol", "isin", "issued_size", "ff_factor", "mcap_cr", "ffmc_cr", "face_value", "impact_cost",
                    "margin_pct", "macro", "sector", "industry", "basic_industry", "listing_date", "indices", "fetched_at"]
SURV_COLUMNS = ["date", "symbol", "series", "band_pct", "gsm_stage", "asm_lt", "asm_st", "asm_known"]

# key, label, unit, description, kind, decimals. The screener registers these under "Size, band & surveillance".
FIELD_SPECS: list[tuple[str, str, str, str, str, int]] = [
    ("mcap_cr", "Market cap", "₹ cr", "Issued shares x latest close.", "num", 0),
    ("ffmc_cr", "Free-float market cap", "₹ cr", "Market cap of shares actually available to trade (excludes promoter and locked-in holdings).", "num", 0),
    ("ff_pct", "Free float", "%", "Free-float market cap as a share of market cap. Low = thin float, the price moves on small volume.", "num", 1),
    ("impact_cost", "Impact cost", "%", "NSE's estimated cost of a large market order as a % of price. Lower = more liquid; high = wide spreads and thin books.", "num", 2),
    ("margin_pct", "Margin", "%", "NSE's applicable margin (VaR + extreme loss + ad hoc). High = the exchange sees the stock as risky.", "num", 1),
    ("band_pct", "Circuit band", "%", "Daily price band. 0 means no band (F&O and index stocks).", "num", 0),
    ("band_changed", "Band changed (20D)", "flag", "1 if the circuit band moved in the last 20 sessions (a cut often follows a runaway move).", "flag", 0),
    ("circuit_hits_20d", "Circuit hits 20D", "days", "Sessions in the last 20 that closed at the upper or lower circuit.", "num", 0),
    ("upper_circuit", "At upper circuit", "flag", "1 if the stock closed at its upper price band today.", "flag", 0),
    ("lower_circuit", "At lower circuit", "flag", "1 if the stock closed at its lower price band today.", "flag", 0),
    ("t2t", "Trade-for-trade", "flag", "1 if the stock trades in the BE / BZ series: no intraday, delivery only.", "flag", 0),
    ("asm_lt_stage", "ASM long-term stage", "0-4", "Long-term Additional Surveillance Measure stage (0 = not on the list). Higher = tighter margins and restrictions.", "num", 0),
    ("asm_st_stage", "ASM short-term stage", "0-2", "Short-term Additional Surveillance Measure stage (0 = not on the list).", "num", 0),
    ("gsm_flag", "On GSM list", "flag", "1 if NSE lists the stock under the Graded Surveillance Measure (any stage).", "flag", 0),
    ("surveilled", "Under any surveillance", "flag", "1 if ASM, GSM or trade-for-trade applies.", "flag", 0),
]
FIELD_KEYS = [f[0] for f in FIELD_SPECS]


# --------------------------------------------------------------------------- security master

def _f(x: Any) -> float | None:
    try:
        v = float(x)
    except (TypeError, ValueError):
        return None
    return v if np.isfinite(v) else None


def parse_quote(js: dict[str, Any], symbol: str) -> dict[str, Any] | None:
    """One ``GetQuoteApi`` response -> a snapshot row, or None when NSE returned no equity block."""
    try:
        eq = js["equityResponse"][0]
    except (KeyError, IndexError, TypeError):
        return None
    meta, trade, sec = eq.get("metaData") or {}, eq.get("tradeInfo") or {}, eq.get("secInfo") or {}
    mcap, ffmc = _f(trade.get("totalMarketCap")), _f(trade.get("ffmc"))
    issued = _f(trade.get("issuedSize"))
    if not issued:
        return None
    ff = ffmc / mcap if mcap and ffmc is not None and mcap > 0 else None
    margin = _f(trade.get("applicableMargin"))
    listing = None
    try:
        listing = datetime.strptime(str(sec.get("listingDate"))[:11], "%d-%b-%Y").date().isoformat()
    except ValueError:
        pass
    return {
        "symbol": symbol.upper(), "isin": str(meta.get("isinCode") or ""), "issued_size": issued,
        "ff_factor": None if ff is None else min(max(ff, 0.0), 1.0),
        "mcap_cr": None if mcap is None else mcap / 1e7, "ffmc_cr": None if ffmc is None else ffmc / 1e7,
        "face_value": _f(trade.get("faceValue")), "impact_cost": _f(trade.get("impactCost")), "margin_pct": margin,
        "macro": (sec.get("macro") or "").strip(), "sector": (sec.get("sector") or "").strip(),
        "industry": (sec.get("industryInfo") or "").strip(), "basic_industry": (sec.get("basicIndustry") or "").strip(),
        "listing_date": listing,
        "indices": ";".join(i.strip() for i in (sec.get("indexList") or []) if i and i.strip()),
        "fetched_at": datetime.now().isoformat(timespec="seconds"),
    }


def fetch_quote(client: NSEClient, symbol: str, series: str = "EQ") -> dict[str, Any] | None:
    js = client.get(QUOTE_URL, params={"functionName": "getSymbolData", "marketType": "N", "series": series, "symbol": symbol})
    return parse_quote(js, symbol)


def load_snapshot() -> pd.DataFrame:
    p = paths.securities_file()
    if not p.exists():
        return pd.DataFrame(columns=SNAPSHOT_COLUMNS)
    return pd.read_parquet(p)


def _save_snapshot(snap: pd.DataFrame) -> None:
    store.atomic_write_parquet(paths.securities_file(), snap.reindex(columns=SNAPSHOT_COLUMNS).sort_values("symbol").reset_index(drop=True))


def refresh_snapshot(client: NSEClient, targets: list[tuple[str, str]], *, ttl_days: int = SNAPSHOT_TTL_DAYS,
                     max_calls: int | None = None, now: datetime | None = None) -> dict[str, int]:
    """Fetch the security master for ``(symbol, series)`` targets that are missing or older than ``ttl_days``.

    Oldest first, at most ``max_calls`` per run so the daily job stays short; the snapshot is saved every 100 rows so an
    interrupted run keeps its progress. A symbol NSE has no quote for is counted ``missing`` and tried again next run.
    """
    now = now or datetime.now()
    snap = load_snapshot()
    age = {r.symbol: r.fetched_at for r in snap.itertuples()}

    def due(sym: str) -> tuple[int, str]:
        t = age.get(sym)
        if not t:
            return (0, "")
        jitter = zlib.crc32(sym.encode()) % 4 if ttl_days else 0     # spread the refresh over days instead of one cliff
        return (1, t) if (now - datetime.fromisoformat(t)).days >= ttl_days + jitter else (2, t)

    todo = sorted([t for t in targets if due(t[0])[0] < 2], key=lambda t: due(t[0]))
    if max_calls is not None:
        todo = todo[:max_calls]
    counts = {"fetched": 0, "missing": 0, "failed": 0}
    rows: list[dict[str, Any]] = []

    def flush() -> None:
        nonlocal snap, rows
        if rows:
            new = pd.DataFrame(rows)
            snap = pd.concat([snap[~snap["symbol"].isin(new["symbol"])], new], ignore_index=True)
            _save_snapshot(snap)
            rows = []

    for k, (sym, series) in enumerate(todo, 1):
        try:
            row = fetch_quote(client, sym, "EQ" if series not in ("BE", "BZ") else series)
        except NSEError as e:
            counts["failed"] += 1
            log.warning("quote %s failed: %s", sym, e)
            if e.network_down:
                break
            continue
        except Exception as e:  # noqa: BLE001 - unreadable body: skip this symbol
            counts["failed"] += 1
            log.warning("quote %s unreadable: %s: %s", sym, type(e).__name__, e)
            continue
        if row is None:
            counts["missing"] += 1
            # a stub row ages like any other, so a symbol NSE never answers cannot eat the call budget on every run
            rows.append({"symbol": sym.upper(), "fetched_at": now.isoformat(timespec="seconds")})
            continue
        rows.append(row)
        counts["fetched"] += 1
        if k % 100 == 0:
            flush()
            log.info("securities %d/%d", k, len(todo))
    flush()
    return counts


# --------------------------------------------------------------------------- surveillance archive

def parse_sec_list(content: bytes, d: date) -> pd.DataFrame:
    """Price band, series and GSM stage for every listed security on one session."""
    raw = pd.read_csv(io.BytesIO(content), dtype=str)
    raw.columns = [c.strip() for c in raw.columns]
    band = pd.to_numeric(raw["Band"].astype(str).str.strip(), errors="coerce")  # "No Band" -> NaN
    gsm = raw["Remarks"].astype(str).str.extract(r"GSM\s*STAGE\s*-\s*([0-9A-Za-z]+)", flags=re.I)[0].str.upper()
    df = pd.DataFrame({
        "symbol": raw["Symbol"].astype(str).str.strip().str.upper(),
        "series": raw["Series"].astype(str).str.strip().str.upper(),
        "band_pct": band, "gsm_stage": gsm,
    })
    df = df.assign(_o=(df["series"] != "EQ").astype(int)).sort_values(["symbol", "_o"]).drop_duplicates("symbol").drop(columns="_o")
    df["asm_lt"], df["asm_st"] = np.nan, np.nan
    df["asm_known"] = False
    df["date"] = d
    return df[SURV_COLUMNS].reset_index(drop=True)


_STAGE = {"I": 1, "II": 2, "III": 3, "IV": 4}


def parse_asm(js: dict[str, Any], d: date) -> dict[str, dict[str, int]] | None:
    """ASM lists keyed by symbol -> {"lt": stage, "st": stage}. None if the list is not stamped with ``d`` (stale)."""
    out: dict[str, dict[str, int]] = {}
    stamps: set[str] = set()
    for key, short in (("longterm", "lt"), ("shortterm", "st")):
        for r in (js.get(key) or {}).get("data", []):
            sym = str(r.get("symbol") or "").strip().upper()
            stage = _STAGE.get(str(r.get("asmSurvIndicator") or "").replace("Stage", "").strip().upper())
            if not sym or not stage:
                continue
            stamps.add(str(r.get("asmTime") or ""))
            slot = out.setdefault(sym, {})
            slot[short] = max(stage, slot.get(short, 0))
    if not out or not stamps or not any(s.startswith(d.strftime("%d-%b-%Y")) for s in stamps):
        return None     # empty / renamed-key response or a list stamped for another day: unknown, never "not on the list"
    return out


def parse_gsm(js: list[dict[str, Any]], d: date) -> dict[str, str] | None:
    """GSM list keyed by symbol; None when it is empty or stamped for another day."""
    rows = [r for r in js if r.get("symbol")]
    stamps = [str(r.get("gsmTime") or "") for r in rows]
    if not rows or not any(t.startswith(d.strftime("%d-%b-%Y")) for t in stamps):
        return None
    return {str(r["symbol"]).strip().upper(): str(r.get("gsmStage") or "").strip().upper() for r in rows}


def archived_dates() -> list[date]:
    root = paths.securities_dir() / "surveillance"
    if not root.exists():
        return []
    out = []
    for p in root.glob("*/*.parquet"):
        try:
            out.append(date.fromisoformat(p.stem))
        except ValueError:
            continue
    return sorted(out)


def write_surveillance_day(d: date, df: pd.DataFrame) -> None:
    """Raw days are never overwritten: a second write for the same session is ignored."""
    p = paths.surveillance_daily_file(d)
    if not p.exists():
        store.atomic_write_parquet(p, df)


def load_surveillance(dates: list[date] | None = None) -> pd.DataFrame:
    frames = [pd.read_parquet(paths.surveillance_daily_file(d)) for d in (dates if dates is not None else archived_dates())
              if paths.surveillance_daily_file(d).exists()]
    if not frames:
        return pd.DataFrame(columns=SURV_COLUMNS)
    out = pd.concat(frames, ignore_index=True)
    out["date"] = pd.to_datetime(out["date"]).dt.date
    return out


def fetch_surveillance(client: NSEClient, d: date, *, live: bool) -> pd.DataFrame | None:
    """The day's band / series / GSM table; with ``live`` (the latest session) the ASM lists are merged in too."""
    try:
        df = parse_sec_list(client.get(SEC_LIST_URL.format(dmy=d.strftime("%d%m%Y")), kind="bytes"), d)
    except NSENotFound:
        return None
    if live:
        try:
            asm = parse_asm(client.get(ASM_URL), d)
            if asm is not None:
                df["asm_lt"] = df["symbol"].map(lambda s: asm.get(s, {}).get("lt", 0)).astype(float)
                df["asm_st"] = df["symbol"].map(lambda s: asm.get(s, {}).get("st", 0)).astype(float)
                df["asm_known"] = True
            gsm = parse_gsm(client.get(GSM_URL), d)
            if gsm is not None:
                df["gsm_stage"] = df["gsm_stage"].fillna(df["symbol"].map(gsm))
        except (NSEError, ValueError, TypeError, AttributeError) as e:
            log.warning("ASM/GSM lists unavailable for %s: %s", d, e)
    return df


def sync_surveillance(client: NSEClient, *, start: date | None = None, end: date | None = None) -> dict[str, int]:
    """Archive the band / series table for each stock session that has none. Same retry rules as ``delivery.sync``."""
    sessions = [d for d in store.archived_dates() if (start is None or d >= start) and (end is None or d <= end)]
    have = set(archived_dates())
    if start is None:
        sessions = [d for d in sessions if d > min(have)] if have else sessions[-RETRY_LOOKBACK_DAYS:]
    latest = store.archived_dates()[-1] if store.archived_dates() else None
    todo = [d for d in sessions if d not in have]
    counts = {"fetched": 0, "missing": 0, "failed": 0}
    for k, d in enumerate(todo, 1):
        try:
            df = fetch_surveillance(client, d, live=(d == latest))
        except NSEError as e:
            log.warning("surveillance %s failed: %s", d, e)
            counts["failed"] += 1
            if e.network_down:
                break
            continue
        except Exception as e:  # noqa: BLE001
            log.warning("surveillance %s unreadable: %s: %s", d, type(e).__name__, e)
            counts["failed"] += 1
            continue
        if df is None or not len(df):
            counts["missing"] += 1
            continue
        write_surveillance_day(d, df)
        counts["fetched"] += 1
        if k % 50 == 0:
            log.info("surveillance %d/%d (%s)", k, len(todo), d)
    return counts


def refresh_asm_today(client: NSEClient) -> bool:
    """Fill the ASM columns of the newest archived day when it was archived before the lists were reachable."""
    dates = archived_dates()
    if not dates:
        return False
    d = dates[-1]
    p = paths.surveillance_daily_file(d)
    df = pd.read_parquet(p)
    if bool(df["asm_known"].any()) or d != store.archived_dates()[-1]:
        return False
    try:
        asm = parse_asm(client.get(ASM_URL), d)
    except (NSEError, ValueError, TypeError, AttributeError):
        return False
    if asm is None:
        return False
    df["asm_lt"] = df["symbol"].map(lambda s: asm.get(s, {}).get("lt", 0)).astype(float)
    df["asm_st"] = df["symbol"].map(lambda s: asm.get(s, {}).get("st", 0)).astype(float)
    df["asm_known"] = True
    store.atomic_write_parquet(p, df)  # the one allowed rewrite: the same session, once, with the live lists
    return True


# --------------------------------------------------------------------------- derived fields

def _tick_floor(x: pd.Series) -> pd.Series:
    return np.floor(x / TICK + 1e-9) * TICK


def circuit_hits(close: pd.DataFrame, prev: pd.DataFrame, band: pd.DataFrame) -> tuple[pd.DataFrame, pd.DataFrame]:
    """Sessions x symbols booleans: closed at the upper / lower limit (prev close +/- band, to the 5 paise tick)."""
    b = band / 100.0
    up = _tick_floor(prev * (1 + b))
    lo = -np.floor(-(prev * (1 - b)) / TICK - 1e-9) * TICK
    valid = band.notna() & (band > 0) & prev.notna() & close.notna()
    return (valid & (close >= up - 1e-6) & (close > prev)), (valid & (close <= lo + 1e-6) & (close < prev))


def screener_fields(symbols: list[str], sessions: list[date], close_raw: pd.DataFrame, prev_raw: pd.DataFrame) -> dict[str, pd.Series]:
    """Every field in FIELD_SPECS for ``symbols`` as of the last session. ``close_raw`` / ``prev_raw`` are *unadjusted*
    (sessions x symbols): the band is measured on the exchange's own prices.

    ``sec_list_D`` carries the band that applies to the *next* session, so a close is tested against the band from the
    previous session's file. Surveillance fields are empty (unknown) unless the archive has the screener's own last session."""
    idx = pd.Index(symbols)
    out: dict[str, pd.Series] = {k: pd.Series(np.nan, index=idx) for k in FIELD_KEYS}
    snap = load_snapshot().drop_duplicates("symbol").set_index("symbol").reindex(idx)
    last_close = close_raw.iloc[-1].reindex(idx) if len(close_raw) else pd.Series(np.nan, index=idx)
    mcap = snap["issued_size"] * last_close / 1e7
    # A snapshot older than a split / bonus has the old share count: its implied price at fetch time no longer matches.
    implied = snap["mcap_cr"] * 1e7 / snap["issued_size"].where(snap["issued_size"] > 0)
    stale = ((last_close / implied) > 1.6) | ((last_close / implied) < 0.625)
    out["mcap_cr"] = mcap.where((mcap > 0) & ~stale)
    out["ffmc_cr"] = out["mcap_cr"] * snap["ff_factor"]
    out["ff_pct"] = snap["ff_factor"] * 100
    out["impact_cost"], out["margin_pct"] = snap["impact_cost"], snap["margin_pct"]

    ordered = sorted(sessions)
    sv = load_surveillance([d for d in archived_dates() if d in set(ordered)][-25:])
    if not len(sv) or (ordered and sv["date"].max() != ordered[-1]):
        return out
    last_day = sv["date"].max()
    cur = sv[sv["date"] == last_day].set_index("symbol").reindex(idx)
    have = cur["series"].notna()
    # a missing day's file means "unchanged", so carry the band forward on the session calendar
    band_w = sv.pivot(index="date", columns="symbol", values="band_pct").reindex(columns=idx).reindex(ordered[-26:]).ffill()
    out["band_pct"] = cur["band_pct"].fillna(0.0).where(have)
    win = band_w.tail(21)
    out["band_changed"] = ((win.iloc[-1].fillna(0.0) != win.iloc[0].fillna(0.0)) & (len(win) >= 2)).astype(float).where(have)
    out["t2t"] = cur["series"].isin(T2T_SERIES).astype(float).where(have)
    known = cur["asm_known"].fillna(False).astype(bool)
    out["asm_lt_stage"] = cur["asm_lt"].where(known)
    out["asm_st_stage"] = cur["asm_st"].where(known)
    out["gsm_flag"] = cur["gsm_stage"].notna().astype(float).where(have)
    positive = (out["gsm_flag"] > 0) | (out["t2t"] > 0) | (out["asm_lt_stage"].fillna(0) > 0) | (out["asm_st_stage"].fillna(0) > 0)
    out["surveilled"] = positive.astype(float).where(have & (positive | known))      # no ASM data and nothing else flagged: unknown, not 0

    days = ordered[-20:]
    ts = [pd.Timestamp(d) for d in days]
    cr, pr = close_raw.reindex(index=ts, columns=idx), prev_raw.reindex(index=ts, columns=idx)
    bw = band_w.shift(1).reindex(days)
    bw.index = cr.index
    up, lo = circuit_hits(cr, pr, bw)
    out["upper_circuit"] = up.iloc[-1].astype(float).where(have)
    out["lower_circuit"] = lo.iloc[-1].astype(float).where(have)
    out["circuit_hits_20d"] = (up | lo).sum().astype(float).where(have)
    return out


def classification(symbols: list[str]) -> pd.DataFrame:
    """NSE's sector / industry for each symbol (empty strings where the snapshot has none)."""
    snap = load_snapshot().drop_duplicates("symbol").set_index("symbol").reindex(symbols)
    return snap[["macro", "sector", "industry", "basic_industry"]].fillna("")


# --------------------------------------------------------------------------- targets

def targets(extra_symbols: set[str] | None = None) -> list[tuple[str, str]]:
    """``(symbol, series)`` for the breadth universe on the latest archived session plus ``extra_symbols`` (the theme list)."""
    dates = store.archived_dates()
    if not dates:
        return []
    last = store.read_daily_prices(dates[-1])
    if last is None:
        return []
    last = last.drop_duplicates("symbol")
    want = last[last["bucket"].notna() | last["symbol"].isin(extra_symbols or set())]
    return sorted(zip(want["symbol"], want["series"].fillna("EQ")))
