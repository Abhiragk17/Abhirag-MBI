"""NSE Margin Trading Facility (MTF) book: how much of each stock is bought on broker funding.

Source: ``mrg_trading_DDMMYY.zip`` (one CSV a session: market totals, then amount and quantity funded per security,
amounts in Rs lakh). NSE only; BSE's book is not included. Each day is archived as one parquet and never overwritten.
The file for a session is published the following evening, so the newest figures trail the price data by a session.
``qty`` is archived but unused: amount / quantity does not track the share price, so only amounts are measured.

Display only: nothing here feeds breadth or the classifier. All inputs end at the as-of session (no look-ahead);
a session without a file stays empty, never filled.
"""
from __future__ import annotations

import csv
import io
import logging
import re
import zipfile
from datetime import date, datetime
from typing import Any

import numpy as np
import pandas as pd

from . import paths, store
from .nse_client import NSEClient, NSEError, NSENotFound

log = logging.getLogger(__name__)

MTF_URL = "https://nsearchives.nseindia.com/content/equities/mrg_trading_{dmy}.zip"
RETRY_LOOKBACK_DAYS = 10
TOTALS = {"1": "open_cr", "2": "new_cr", "3": "closed_cr", "4": "book_cr"}
COLUMNS = ["date", "symbol", "qty", "amt_cr", *TOTALS.values()]

REVISION_LOOKBACK = 3  # newest archived sessions re-checked for NSE's late-submission revisions
BREAK_PCT = 2.0        # a day whose book disagrees with both neighbours by more than this is treated as missing
MAX_AGE = 3            # sessions the newest file may trail the price data before the fields go blank
MIN_BASE_CR = 1.0      # smallest starting book for a % change (tiny books give meaningless percentages)
RISE_PCT = 15.0        # "MTF rising, price flat": book up this much over 20 sessions ...
FLAT_PCT = 5.0         # ... while the price moved no more than this ...
MIN_BOOK_CR = 5.0      # ... on a book at least this large

# key, label, unit, description, kind, decimals. The screener registers these under "Margin funding (MTF)".
FIELD_SPECS: list[tuple[str, str, str, str, str, int]] = [
    ("mtf_age", "MTF data age", "days", "Sessions by which the MTF figures trail the price data (0 = same session).", "num", 0),
    ("mtf_amt_cr", "MTF book", "₹ cr", "Amount funded by brokers under the margin trading facility, NSE only. Trails price data by about a session.", "num", 2),
    ("mtf_chg_1d_pct", "MTF book change 1D", "%", "Change in the funded amount over 1 session. Blank if the starting book was under Rs 1 crore.", "num", 1),
    ("mtf_chg_5d_pct", "MTF book change 5D", "%", "Change in the funded amount over 5 sessions. Blank if the starting book was under Rs 1 crore.", "num", 1),
    ("mtf_chg_20d_pct", "MTF book change 20D", "%", "Change in the funded amount over 20 sessions. Blank if the starting book was under Rs 1 crore.", "num", 1),
    ("mtf_chg_20d_cr", "MTF book change 20D (value)", "₹ cr", "Rupee change in the funded amount over 20 sessions.", "num", 2),
    ("mtf_days", "MTF book / daily traded value", "days", "Funded amount over the average daily NSE traded value of the last 20 sessions. High = slow to unwind.", "num", 2),
    ("mtf_pct_mcap", "MTF book % of market cap", "%", "Funded amount as a share of market capitalisation.", "num", 2),
    ("mtf_up_price_flat", "MTF rising, price flat", "flag", "1 if the book (Rs 5 crore or more) rose 15%+ over 20 sessions while the price moved 5% or less.", "flag", 0),
]
FIELD_KEYS = [f[0] for f in FIELD_SPECS]


# --------------------------------------------------------------------------- parsing

def parse_mtf(content: bytes, d: date) -> pd.DataFrame:
    """One session's zip. Raises ValueError on a wrong date or rows that do not add up to the file's own total."""
    with zipfile.ZipFile(io.BytesIO(content)) as z:
        name = next(n for n in z.namelist() if n.lower().endswith(".csv"))   # inner names vary ("..._final_...")
        rows = list(csv.reader(io.StringIO(z.read(name).decode("latin-1"))))
    # A file revised for late member submissions has two tables side by side: as first reported (left) and
    # corrected (right). Always read the right-most one.
    stamped = None
    for r in rows:
        if any("REPORT AS ON" in cell for cell in r):
            found = re.search(r"\d{1,2}-[A-Za-z]{3}-\d{4}", ",".join(r))
            stamped = found.group(0) if found else None
            break
    if stamped is None or datetime.strptime(stamped, "%d-%b-%Y").date() != d:
        raise ValueError(f"MTF file for {d} is dated {stamped}")
    totals: dict[str, float] = {}
    head, off = next((i, max(j for j, x in enumerate(r) if x.strip() == "Symbol"))
                     for i, r in enumerate(rows) if any(x.strip() == "Symbol" for x in r))
    for r in rows[:head]:
        at = [j for j, x in enumerate(r[:-2]) if x.strip() in TOTALS]
        if at:
            totals[TOTALS[r[at[-1]].strip()]] = float(r[at[-1] + 2]) / 100.0
    out = []
    for r in rows[head + 1:]:
        r = r[off:off + 4]
        if not any(x.strip() for x in r) or r[0].strip().startswith("*"):
            continue
        if len(r) < 4 or not r[0].strip():
            raise ValueError(f"MTF file for {d} has a broken row: {r}")
        out.append((r[0].strip().upper(), float(r[2]), float(r[3]) / 100.0))   # Rs lakh -> Rs crore
    df = pd.DataFrame(out, columns=["symbol", "qty", "amt_cr"]).drop_duplicates("symbol")
    if (len(totals) != 4 or not len(df) or df["amt_cr"].isna().any()
            or abs(df["amt_cr"].sum() - totals["book_cr"]) > 0.0005 * totals["book_cr"]):
        raise ValueError(f"MTF file for {d} does not add up to its own total")
    df["date"] = d
    for k, v in totals.items():
        df[k] = v
    return df[COLUMNS].reset_index(drop=True)


def fetch_mtf(client: NSEClient, d: date) -> pd.DataFrame | None:
    """The parsed day, or None when NSE has no file (holiday / not published yet)."""
    try:
        content = client.get(MTF_URL.format(dmy=d.strftime("%d%m%y")), kind="bytes")
    except NSENotFound:
        return None
    return parse_mtf(content, d)


# --------------------------------------------------------------------------- archive

def archived_dates() -> list[date]:
    root = paths.mtf_dir() / "daily"
    out = []
    for p in root.glob("*/*.parquet"):
        try:
            out.append(date.fromisoformat(p.stem))
        except ValueError:
            continue
    return sorted(out)


def write_day(d: date, df: pd.DataFrame) -> None:
    """Raw days are never overwritten: a second write for the same session is ignored."""
    p = paths.mtf_daily_file(d)
    if not p.exists():
        store.atomic_write_parquet(p, df)


def day_file(d: date):
    """The revised copy if NSE later changed the day, else the first download (which is never overwritten)."""
    revised = paths.mtf_revised_file(d)
    return revised if revised.exists() else paths.mtf_daily_file(d)


def suspect_dates() -> set[date]:
    """Days whose file contradicts both neighbours: its opening book does not follow the previous close and the next
    opening does not follow its close. NSE has published such files; they are treated as missing."""
    days = archived_dates()
    t = [pd.read_parquet(day_file(d), columns=["open_cr", "book_cr"]).iloc[0] for d in days]
    breaks = lambda a, b: abs(b["open_cr"] - a["book_cr"]) > BREAK_PCT / 100 * a["book_cr"]  # noqa: E731
    return {days[i] for i in range(1, len(days) - 1) if breaks(t[i - 1], t[i]) and breaks(t[i], t[i + 1])}


def usable_dates() -> list[date]:
    bad = suspect_dates()
    return [d for d in archived_dates() if d not in bad]


def price_sessions() -> list[date]:
    """Archived price sessions without the short (Muhurat) ones, like the screener."""
    from . import ingest
    short = {date.fromisoformat(x) for x in ingest.load_calendar_config().get("short_sessions", [])}
    return [d for d in store.archived_dates() if d not in short]


def load_mtf(dates: list[date], symbols: set[str] | None = None) -> pd.DataFrame:
    frames = []
    for d in dates:
        p = day_file(d)
        if not p.exists():
            continue
        df = pd.read_parquet(p)
        frames.append(df if symbols is None else df[df["symbol"].isin(symbols)])
    if not frames:
        return pd.DataFrame(columns=COLUMNS)
    out = pd.concat(frames, ignore_index=True)
    out["date"] = pd.to_datetime(out["date"]).dt.date
    return out


def sync(client: NSEClient, *, start: date | None = None, end: date | None = None) -> dict[str, int]:
    """Fetch the MTF file for each archived price session that has none yet (same retry rules as ``delivery.sync``)."""
    sessions = [d for d in store.archived_dates() if (start is None or d >= start) and (end is None or d <= end)]
    have = set(archived_dates())
    if start is None:
        sessions = [d for d in sessions if d > min(have)] if have else sessions[-RETRY_LOOKBACK_DAYS:]
    todo = [d for d in sessions if d not in have]
    counts = {"fetched": 0, "missing": 0, "failed": 0}
    for k, d in enumerate(todo, 1):
        try:
            df = fetch_mtf(client, d)
        except NSEError as e:
            log.warning("MTF file %s failed: %s", d, e)
            counts["failed"] += 1
            if e.network_down:
                break
            continue
        except Exception as e:  # noqa: BLE001 - unreadable file: skip this day, keep the rest
            log.warning("MTF file %s unreadable: %s: %s", d, type(e).__name__, e)
            counts["failed"] += 1
            continue
        if df is None:
            counts["missing"] += 1
            continue
        write_day(d, df)
        counts["fetched"] += 1
        if k % 50 == 0:
            log.info("mtf %d/%d (%s)", k, len(todo), d)
    if start is None:
        counts["revised"] = check_revisions(client, sorted(have)[-REVISION_LOOKBACK:])
    try:
        write_summary()
    except Exception:  # noqa: BLE001 - a display extra; the archive above is what matters
        log.exception("MTF summary failed (the archive is unaffected)")
    return counts


def check_revisions(client: NSEClient, days: list[date]) -> int:
    """Fetch already archived days again; keep a changed file beside the original."""
    changed = 0
    for d in days:
        try:
            new = fetch_mtf(client, d)
        except Exception as e:  # noqa: BLE001 - the archived copy stays in use
            log.warning("MTF revision check %s failed: %s", d, e)
            continue
        if new is None:
            continue
        old = load_mtf([d])
        if not new.set_index("symbol")["amt_cr"].sort_index().equals(old.set_index("symbol")["amt_cr"].sort_index()):
            store.atomic_write_parquet(paths.mtf_revised_file(d), new)
            changed += 1
    return changed


# --------------------------------------------------------------------------- metrics

def metrics(amt: pd.DataFrame, c: pd.DataFrame, v: pd.DataFrame, mcap: pd.Series | None = None) -> dict[str, pd.Series]:
    """MTF fields as of the last session that has a file. ``amt/c/v`` are sessions x symbols on the same index;
    a session without a file is an all-NaN row in ``amt``. ``c/v`` are split-adjusted."""
    cols = c.columns
    empty = {k: pd.Series(np.nan, index=cols) for k in FIELD_KEYS}
    have = np.flatnonzero(amt.notna().any(axis=1).to_numpy())
    if not len(have) or len(amt) - 1 - have[-1] > MAX_AGE:
        return empty
    t = int(have[-1])
    now = amt.iloc[t]
    out = dict(empty)
    out["mtf_age"] = pd.Series(float(len(amt) - 1 - t), index=cols).where(now.notna())
    out["mtf_amt_cr"] = now
    for n in (1, 5, 20):
        if t - n < 0:
            continue
        base = amt.iloc[t - n]
        out[f"mtf_chg_{n}d_pct"] = (now / base.where(base >= MIN_BASE_CR) - 1) * 100
        if n == 20:
            out["mtf_chg_20d_cr"] = now - base
    adv = (c * v).iloc[max(0, t - 19):t + 1].mean() / 1e7
    out["mtf_days"] = now / adv.where(adv > 0)
    if mcap is not None:
        out["mtf_pct_mcap"] = now / mcap.reindex(cols).where(lambda s: s > 0) * 100
    if t >= 20:
        ret = (c.iloc[t] / c.iloc[t - 20] - 1) * 100
        chg = out["mtf_chg_20d_pct"]
        flag = (chg >= RISE_PCT) & (ret.abs() <= FLAT_PCT) & (now >= MIN_BOOK_CR)
        out["mtf_up_price_flat"] = flag.astype(float).where(chg.notna() & ret.notna() & now.notna())
    return out


def screener_fields(symbols: list[str], sessions: list[date], c: pd.DataFrame, v: pd.DataFrame,
                    mcap: pd.Series | None) -> dict[str, pd.Series]:
    bad = suspect_dates()
    df = load_mtf([d for d in sessions if d not in bad], set(symbols))
    if not len(df):
        return {k: pd.Series(np.nan, index=symbols) for k in FIELD_KEYS}
    amt = df.pivot(index="date", columns="symbol", values="amt_cr").reindex(index=sessions, columns=symbols).astype("float64")
    amt.index = c.index
    return metrics(amt, c, v, mcap)


# --------------------------------------------------------------------------- output for the web app

def _nn(x: Any, nd: int = 2) -> float | None:
    return None if x is None or pd.isna(x) or not np.isfinite(float(x)) else round(float(x), nd)


def write_summary(n_sessions: int = 500) -> dict[str, Any]:
    """NSE-wide book, new funding and closed funding by session, for the dashboard card."""
    have = set(usable_dates())
    sessions = [d for d in price_sessions() if have and min(have) <= d <= max(have)][-n_sessions:]
    keys = ("book_cr", "new_cr", "closed_cr")
    series: dict[str, list[float | None]] = {k: [] for k in keys}
    for d in sessions:       # a session without a usable file stays empty, so "5 sessions ago" means what it says
        r = pd.read_parquet(day_file(d), columns=list(keys)).iloc[0] if d in have else None
        for k in keys:
            series[k].append(None if r is None else _nn(r[k]))
    out = {"date": sessions[-1].isoformat() if sessions else None, "dates": [d.isoformat() for d in sessions], **series}
    store.atomic_write_json(paths.mtf_summary_json(), out)
    return out


def stock_history(symbol: str, n: int = 250) -> dict[str, Any]:
    """Funded amount per session for one stock with the split-adjusted close, for the stock page chart."""
    from . import adjust
    sym = symbol.upper()
    have = set(usable_dates())
    sessions = price_sessions()
    if not have:
        return {"symbol": sym, "dates": []}
    sessions = [d for d in sessions if d >= min(have) and d <= max(have)][-n:]
    px = store.load_prices(dates=sessions)
    px = px[px["symbol"] == sym]
    if not len(px):
        return {"symbol": sym, "dates": []}
    adj = adjust.adjust_ohlcv(px.drop_duplicates("date", keep="last"), adjust.load_splits(write_report=False))
    dl = load_mtf([d for d in sessions if d in have], {sym})[["date", "amt_cr"]]
    m = adj.merge(dl, on="date", how="left").sort_values("date")
    if m["amt_cr"].isna().all():
        return {"symbol": sym, "dates": []}
    return {"symbol": sym, "dates": [d.isoformat() for d in m["date"]], "close": [_nn(x) for x in m["adj_close"]],
            "amt_cr": [_nn(x) for x in m["amt_cr"]]}
