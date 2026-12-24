"""NSE delivery archive: delivered quantity, delivery % and VWAP for every stock, plus accumulation metrics.

Source: ``sec_bhavdata_full_DDMMYYYY.csv`` (one file a session, history back to 2023 or earlier). Each file is archived
as one parquet per session and never overwritten. ``delivery_per`` is the share of the day's traded quantity that was
taken for delivery (not squared off intraday), so it is split-proof; delivered quantity is rebuilt from the
split-adjusted volume (``volume x per / 100``) so it stays comparable across a split.

Display only: nothing here feeds breadth or the classifier. The screener, themes and stock page read from it.

Accumulation read (all inputs end at the latest session, no look-ahead)
* Delivered up/down ratio: delivered quantity on up days over delivered quantity on down days, 20 sessions.
* Delivery-weighted money flow: the close's position in the day's range (+1 at the high, -1 at the low),
  weighted by delivered quantity, 20 sessions. Buying that sticks closes high on delivery.
* Accumulation / distribution days: an up (down) close on delivered quantity of at least 1.25x its prior 20-day average.
* Delivery trend: the last 10 sessions' delivery % minus the 50 sessions before them.
* Price context: a stock already up 30% in a month has less left to accumulate than one that has gone nowhere.
"""
from __future__ import annotations

import io
import logging
from datetime import date, datetime
from typing import Any

import numpy as np
import pandas as pd

from . import paths, store
from .nse_client import NSEClient, NSEError, NSENotFound

log = logging.getLogger(__name__)

DELIVERY_URL = "https://nsearchives.nseindia.com/products/content/sec_bhavdata_full_{dmy}.csv"
KEEP_SERIES = {"EQ", "BE", "BZ", "RR", "IV"}
RETRY_LOOKBACK_DAYS = 10
COLUMNS = ["date", "symbol", "series", "deliv_qty", "deliv_per", "vwap"]

SPIKE_REL = 2.0          # delivered quantity vs its prior 20-day average that counts as a spike
BIG_DAY_REL = 1.25       # ... and as an accumulation / distribution day
MIN_DAYS_20 = 12         # delivery sessions needed in the last 20 for the composite score
SCORE_ACCUM = 65         # accumulation flag
SCORE_SILENT = 55        # silent accumulation: score at least this while price went nowhere
SCORE_DISTRIB = 20       # distribution flag (with at least MIN_DIST_DAYS distribution days); ~10% of stocks, like accumulation
MIN_DIST_DAYS = 3

# key, label, unit, description, kind, decimals. The screener registers these under "Delivery & accumulation".
FIELD_SPECS: list[tuple[str, str, str, str, str, int]] = [
    ("deliv_pct", "Delivery %", "%", "Share of today's traded quantity taken for delivery. High delivery = holders, not intraday churn.", "num", 1),
    ("deliv_pct_avg20", "Delivery % avg 20D", "%", "Average delivery % over the last 20 sessions.", "num", 1),
    ("deliv_pct_avg50", "Delivery % avg 50D", "%", "Average delivery % over the last 50 sessions.", "num", 1),
    ("deliv_pct_chg", "Delivery % vs 50D avg", "pp", "Today's delivery % minus the average of the previous 50 sessions. Positive = more holding than usual.", "num", 1),
    ("deliv_trend", "Delivery trend (10D vs prior 50D)", "pp", "Average delivery % of the last 10 sessions minus the 50 sessions before. Rising = growing conviction.", "num", 1),
    ("deliv_qty_rel", "Delivered qty vs 20D avg", "x", "Today's delivered quantity over its average for the previous 20 sessions. 2+ = a delivery spike.", "num", 2),
    ("deliv_val_cr", "Delivered value", "₹ cr", "Value of shares taken for delivery today.", "num", 2),
    ("deliv_val_20d_cr", "Delivered value avg 20D", "₹ cr", "Average daily delivered value over 20 sessions.", "num", 2),
    ("deliv_updown_20d", "Delivered up/down ratio 20D", "x", "Delivered quantity on up days over delivered quantity on down days (20 sessions). > 1.5 = accumulation, < 0.7 = distribution.", "num", 2),
    ("deliv_flow_20d", "Delivery money flow 20D", "-100..100", "Close-in-range position weighted by delivered quantity. Positive = delivered shares changed hands near the day's high.", "num", 1),
    ("accum_days_20d", "Accumulation days 20D", "days", "Up closes on delivered quantity of 1.25x or more its 20-day average, in the last 20 sessions.", "num", 0),
    ("dist_days_20d", "Distribution days 20D", "days", "Down closes on delivered quantity of 1.25x or more its 20-day average, in the last 20 sessions.", "num", 0),
    ("deliv_spike_up", "Delivery spike on up day", "flag", "1 if delivered quantity is 2x its 20-day average on an up close with delivery % at or above its 50-day average.", "flag", 0),
    ("deliv_spike_down", "Delivery spike on down day", "flag", "1 if delivered quantity is 2x its 20-day average on a down close with delivery % at or above its 50-day average: heavy selling by holders.", "flag", 0),
    ("accum_score", "Accumulation score (0-100)", "0-100", "Blend of delivered up/down ratio (30), delivery money flow (25), net accumulation days (20), delivery trend (15) and not-yet-extended price (10).", "num", 0),
    ("accum_flag", "Accumulation", "flag", "1 if the accumulation score is 65 or more.", "flag", 0),
    ("silent_accum", "Silent accumulation", "flag", "1 if the accumulation score is 55+ and delivery is trending up while price moved less than 8% in a month: absorption before a move.", "flag", 0),
    ("distrib_flag", "Distribution", "flag", "1 if the accumulation score is 20 or less with at least 3 distribution days in the last 20 sessions.", "flag", 0),
]
FIELD_KEYS = [f[0] for f in FIELD_SPECS]


# --------------------------------------------------------------------------- parsing

def parse_delivery(content: bytes, d: date) -> pd.DataFrame:
    """One session's file. '-' (no delivery data for the series) becomes NaN; EQ wins when a symbol has two series."""
    raw = pd.read_csv(io.BytesIO(content), skipinitialspace=True)
    raw.columns = [str(c).strip().upper() for c in raw.columns]
    if "DATE1" in raw.columns:  # a stale or mis-dated file must not be archived under d for good
        stamped = pd.to_datetime(raw["DATE1"].astype(str).str.strip(), format="%d-%b-%Y", errors="coerce").dt.date.dropna()
        if len(stamped) and (stamped != d).any():
            raise ValueError(f"delivery file for {d} is dated {sorted(set(stamped))[0]}")
    num = lambda c: pd.to_numeric(raw[c].astype(str).str.strip().replace("-", np.nan), errors="coerce")  # noqa: E731
    df = pd.DataFrame({
        "symbol": raw["SYMBOL"].astype(str).str.strip().str.upper(),
        "series": raw["SERIES"].astype(str).str.strip().str.upper(),
        "deliv_qty": num("DELIV_QTY"), "deliv_per": num("DELIV_PER"), "vwap": num("AVG_PRICE"),
    })
    df = df[df["series"].isin(KEEP_SERIES)]
    df = df.assign(_o=(df["series"] != "EQ").astype(int)).sort_values(["symbol", "_o"]).drop_duplicates("symbol").drop(columns="_o")
    df["deliv_per"] = df["deliv_per"].clip(0, 100)
    df["date"] = d
    return df[COLUMNS].reset_index(drop=True)


def fetch_delivery(client: NSEClient, d: date) -> pd.DataFrame | None:
    """The parsed day, or None when NSE has no file (holiday / not published yet)."""
    try:
        content = client.get(DELIVERY_URL.format(dmy=d.strftime("%d%m%Y")), kind="bytes")
    except NSENotFound:
        return None
    return parse_delivery(content, d)


# --------------------------------------------------------------------------- archive

def archived_dates() -> list[date]:
    root = paths.delivery_dir() / "daily"
    if not root.exists():
        return []
    out = []
    for p in root.glob("*/*.parquet"):
        try:
            out.append(date.fromisoformat(p.stem))
        except ValueError:
            continue
    return sorted(out)


def write_day(d: date, df: pd.DataFrame) -> None:
    """Raw days are never overwritten: a second write for the same session is ignored."""
    p = paths.delivery_daily_file(d)
    if p.exists():
        return
    store.atomic_write_parquet(p, df)


def load_delivery(dates: list[date] | None = None, symbols: set[str] | None = None) -> pd.DataFrame:
    frames = []
    for d in (dates if dates is not None else archived_dates()):
        p = paths.delivery_daily_file(d)
        if not p.exists():
            continue
        df = pd.read_parquet(p)
        if symbols is not None:
            df = df[df["symbol"].isin(symbols)]
        frames.append(df)
    if not frames:
        return pd.DataFrame(columns=COLUMNS)
    out = pd.concat(frames, ignore_index=True)
    out["date"] = pd.to_datetime(out["date"]).dt.date
    return out


def sync(client: NSEClient, *, start: date | None = None, end: date | None = None) -> dict[str, int]:
    """Fetch the delivery file for each archived stock session that has none yet.

    With ``start`` every missing session in range is tried. Otherwise every missing session after the first archived
    delivery day is retried (a failed day is never forgotten) and an empty archive only tries the last
    ``RETRY_LOOKBACK_DAYS`` sessions so the daily job stays quick: use ``delivery --from`` for history.
    A bad file counts as failed and is skipped; nothing is raised.
    """
    sessions = [d for d in store.archived_dates() if (start is None or d >= start) and (end is None or d <= end)]
    have = set(archived_dates())
    if start is None:
        sessions = [d for d in sessions if d > min(have)] if have else sessions[-RETRY_LOOKBACK_DAYS:]
    todo = [d for d in sessions if d not in have]
    counts = {"fetched": 0, "missing": 0, "failed": 0}
    for k, d in enumerate(todo, 1):
        try:
            df = fetch_delivery(client, d)
        except NSEError as e:
            log.warning("delivery file %s failed: %s", d, e)
            counts["failed"] += 1
            if e.network_down:
                break
            continue
        except Exception as e:  # noqa: BLE001 - unreadable body: skip this day, keep the rest
            log.warning("delivery file %s unreadable: %s: %s", d, type(e).__name__, e)
            counts["failed"] += 1
            continue
        if df is None or not len(df):
            counts["missing"] += 1
            continue
        write_day(d, df)
        counts["fetched"] += 1
        if k % 50 == 0:
            log.info("delivery %d/%d (%s)", k, len(todo), d)
    try:
        write_summary()
    except Exception:  # noqa: BLE001 - the summary is a display extra; the archive above is what matters
        log.exception("delivery summary failed (the archive is unaffected)")
    return counts


# --------------------------------------------------------------------------- metrics (wide frames: sessions x symbols)

def _flag(s: pd.Series) -> pd.Series:
    return s.fillna(False).astype(float)


def _clip01(x: pd.Series) -> pd.Series:
    return x.clip(0, 1)


def metrics(c: pd.DataFrame, h: pd.DataFrame, l: pd.DataFrame, v: pd.DataFrame, per: pd.DataFrame) -> dict[str, pd.Series]:
    """Delivery fields for every column as of the last row. ``c/h/l/v`` are split-adjusted; ``per`` is delivery %."""
    T = c.shape[0]
    last = lambda df: df.iloc[-1]  # noqa: E731
    per = per.where(v > 0)
    dq = v * per / 100.0                       # delivered shares, split-adjusted
    d = c.diff()
    out: dict[str, pd.Series] = {}

    n20, n50 = per.tail(20).count(), per.tail(50).count()
    out["deliv_pct"] = last(per)
    out["deliv_pct_avg20"] = per.tail(20).mean().where(n20 >= 10)
    out["deliv_pct_avg50"] = per.tail(50).mean().where(n50 >= 25)
    prior50 = per.iloc[-51:-1]
    out["deliv_pct_chg"] = last(per) - prior50.mean().where(prior50.count() >= 25)
    old50 = per.iloc[-60:-10]
    out["deliv_trend"] = per.tail(10).mean().where(per.tail(10).count() >= 5) - old50.mean().where(old50.count() >= 25)

    prior20 = dq.shift(1).rolling(20, min_periods=10).mean()
    rel = dq / prior20.where(prior20 > 0)
    out["deliv_qty_rel"] = last(rel)
    out["deliv_val_cr"] = last(dq * c) / 1e7
    out["deliv_val_20d_cr"] = (dq * c).tail(20).mean().where(n20 >= 10) / 1e7

    dq20, d20, rel20 = dq.tail(20), d.tail(20), rel.tail(20)
    upq, dnq = dq20.where(d20 > 0).sum(), dq20.where(d20 < 0).sum()
    ratio = (upq / dnq.where(dnq > 0)).clip(upper=5.0)
    ratio = ratio.where(~((dnq <= 0) & (upq > 0)), 5.0)
    out["deliv_updown_20d"] = ratio.where(n20 >= MIN_DAYS_20)
    rng = (h - l).where(h > l)
    clv = ((c - l) - (h - c)) / rng
    tot = dq20.where(clv.tail(20).notna()).sum()          # days with no range (high == low) are out of the numerator and the denominator
    flow = (clv.tail(20) * dq20).sum() / tot.where(tot > 0) * 100
    out["deliv_flow_20d"] = flow.where(n20 >= MIN_DAYS_20)
    big = rel20 >= BIG_DAY_REL
    acc = ((d20 > 0) & big).sum().astype(float)
    dst = ((d20 < 0) & big).sum().astype(float)
    out["accum_days_20d"], out["dist_days_20d"] = acc.where(n20 >= MIN_DAYS_20), dst.where(n20 >= MIN_DAYS_20)

    a50 = out["deliv_pct_avg50"]
    spike = last(rel) >= SPIKE_REL
    known = last(rel).notna() & last(per).notna() & a50.notna()
    out["deliv_spike_up"] = _flag(spike & (last(d) > 0) & (last(per) >= a50)).where(known)
    out["deliv_spike_down"] = _flag(spike & (last(d) < 0) & (last(per) >= a50)).where(known)

    ret_1m = (c.iloc[-1] / c.iloc[-22] - 1) * 100 if T > 21 else c.iloc[-1] * np.nan
    s1 = _clip01((out["deliv_updown_20d"] - 0.8) / 1.4) * 30
    s2 = _clip01((out["deliv_flow_20d"] + 20) / 60) * 25
    s3 = _clip01((acc - dst + 3) / 9) * 20
    s4 = _clip01((out["deliv_trend"] + 2) / 10) * 15
    s5 = (1 - _clip01((ret_1m - 12) / 18)) * _clip01((ret_1m + 20) / 10) * 10   # full 10 for -10%..+12%, fading out above and below
    score = (s1 + s2 + s3 + s4 + s5).where(s1.notna() & s2.notna() & s4.notna() & (T >= 60))
    out["accum_score"] = score.round()
    out["accum_flag"] = _flag(score >= SCORE_ACCUM).where(score.notna())
    out["silent_accum"] = _flag((score >= SCORE_SILENT) & (ret_1m.abs() <= 8) & (out["deliv_trend"] > 0)).where(score.notna())
    out["distrib_flag"] = _flag((score <= SCORE_DISTRIB) & (dst >= MIN_DIST_DAYS)).where(score.notna())
    # As-of guard: if today's delivery file is missing, no field may blend 19 old delivery days with today's price,
    # or `daily` and a later `recompute` would disagree. Unknown stays empty.
    fresh = last(per).notna()
    return {k: v.where(fresh) for k, v in out.items()}


def wide_per(df: pd.DataFrame, sessions: list[date], symbols: list[str]) -> pd.DataFrame:
    w = df.pivot(index="date", columns="symbol", values="deliv_per").reindex(index=sessions, columns=symbols).astype("float64")
    w.index = pd.DatetimeIndex(pd.to_datetime(w.index))
    return w


# --------------------------------------------------------------------------- summary for the web app

def _nn(x: Any, nd: int = 2) -> float | None:
    return None if x is None or pd.isna(x) or not np.isfinite(float(x)) else round(float(x), nd)


def write_summary(n_sessions: int = 260) -> dict[str, Any]:
    """Market and size-bucket delivery % by session (traded-value weighted), for the dashboard card."""
    dates = archived_dates()[-n_sessions:]
    if not dates:
        out: dict[str, Any] = {"date": None, "dates": [], "series": {}}
        store.atomic_write_json(paths.delivery_summary_json(), out)
        return out
    prices = store.load_prices(dates=dates)
    prices = prices[prices["series"].isin(["EQ"]) & prices["bucket"].notna()]
    dl = load_delivery(dates)[["date", "symbol", "deliv_per"]]
    m = prices.merge(dl, on=["date", "symbol"], how="inner")
    m = m[m["deliv_per"].notna() & (pd.to_numeric(m["traded_value"], errors="coerce") > 0)]
    m["dv"] = m["traded_value"] * m["deliv_per"] / 100.0
    series: dict[str, list[float | None]] = {}
    days = sorted(m["date"].unique())
    for name, g in [("ALL", m)] + [(b, m[m["bucket"] == b]) for b in store.BUCKETS]:
        agg = g.groupby("date").agg(dv=("dv", "sum"), tv=("traded_value", "sum"))
        ratio = (agg["dv"] / agg["tv"] * 100).reindex(days)
        series[name] = [_nn(x, 2) for x in ratio]
    out = {"date": days[-1].isoformat() if days else None, "dates": [x.isoformat() for x in days], "series": series}
    store.atomic_write_json(paths.delivery_summary_json(), out)
    return out


def stock_history(symbol: str, n: int = 250) -> dict[str, Any]:
    """Per-session delivery for one stock, with the split-adjusted close, for the stock page chart."""
    from . import adjust
    sym = symbol.upper()
    dates = [d for d in store.archived_dates()]
    px = store.load_prices(dates=dates[-(n + 60):])
    px = px[px["symbol"] == sym]
    if not len(px):
        return {"symbol": sym, "dates": []}
    adj = adjust.adjust_ohlcv(px.drop_duplicates("date", keep="last"), adjust.load_splits(write_report=False))
    dl = load_delivery([d for d in archived_dates() if d >= px["date"].min()], {sym})
    m = adj.merge(dl[["date", "deliv_per", "vwap"]], on="date", how="left").sort_values("date").tail(n)
    m["dq"] = m["adj_volume"] * m["deliv_per"] / 100.0
    m["vwap"] = m["vwap"] * m["adj_close"] / m["close"]       # same split factor as the close
    per = m["deliv_per"]
    return {
        "symbol": sym,
        "dates": [d.isoformat() for d in m["date"]],
        "close": [_nn(x) for x in m["adj_close"]],
        "up": [bool(x) if pd.notna(x) else None for x in (m["adj_close"].diff() > 0)],
        "volume": [_nn(x, 0) for x in m["adj_volume"]],
        "deliv_qty": [_nn(x, 0) for x in m["dq"]],
        "deliv_per": [_nn(x, 1) for x in per],
        "deliv_per_avg20": [_nn(x, 1) for x in per.rolling(20, min_periods=10).mean()],
        "vwap": [_nn(x) for x in m["vwap"]],
    }
