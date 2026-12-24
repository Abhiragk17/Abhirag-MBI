"""NSE index end-of-day archive: price, volume, turnover and valuation for the tracked indices.

Source: ``ind_close_all_DDMMYYYY.csv`` (every NSE index, one file a day). The raw file is archived whole, one
parquet per session, and never overwritten; the tracked list in ``index_config.json`` only filters at read time,
so adding an index later needs no re-download. NANOCAP has no NSE index and is deliberately not derived here.
Display only: nothing here feeds breadth or the classifier.
"""
from __future__ import annotations

import io
import logging
from datetime import date, timedelta
from typing import Any

import pandas as pd

from . import paths, store
from .nse_client import NSEClient, NSEError, NSENotFound

log = logging.getLogger(__name__)

INDEX_URL = "https://nsearchives.nseindia.com/content/indices/ind_close_all_{dmy}.csv"
KEY_PREFIX = "IDX_"
RETRY_LOOKBACK_DAYS = 10  # sessions tried when the index archive is still empty

COLUMNS = ["date", "name", "name_key", "open", "high", "low", "close", "change_pct",
           "volume", "turnover_cr", "pe", "pb", "div_yield"]

# nse_name is matched case-insensitively (the file writes "NIFTY Midcap 100" next to "Nifty Midcap 150").
# bucket links an index to the matching market-cap bucket of the breadth universe; None = reference only.
DEFAULT_CONFIG: dict[str, Any] = {
    "_comment": "Tracked NSE indices. key is the chart symbol (IDX_ prefix); nse_name is matched case-insensitively.",
    "divergence": {
        "_comment": ("Price vs breadth: bearish = index within near_high_pct of its lookback high while its bucket's % above "
                     "the MA fell by breadth_change points over breadth_window sessions; bullish is the mirror at the low."),
        "ma": "sma50", "lookback": 250, "near_high_pct": 2.0, "near_low_pct": 2.0,
        "breadth_window": 10, "breadth_change": 10.0,
    },
    "indices": [
        {"key": "IDX_NIFTY50", "label": "Nifty 50", "nse_name": "Nifty 50", "bucket": None},
        {"key": "IDX_NIFTY100", "label": "Nifty 100", "nse_name": "Nifty 100", "bucket": "LARGECAP"},
        {"key": "IDX_NIFTYMID150", "label": "Nifty Midcap 150", "nse_name": "Nifty Midcap 150", "bucket": "MIDCAP"},
        {"key": "IDX_NIFTYSML250", "label": "Nifty Smallcap 250", "nse_name": "Nifty Smallcap 250", "bucket": "SMALLCAP"},
        {"key": "IDX_NIFTYMICRO250", "label": "Nifty Microcap 250", "nse_name": "Nifty Microcap 250", "bucket": "MICROCAP"},
        {"key": "IDX_NIFTY500", "label": "Nifty 500", "nse_name": "Nifty 500", "bucket": None},
    ],
}


def name_key(name: str) -> str:
    return " ".join(str(name).upper().split())


def load_config() -> dict[str, Any]:
    cfg = store.read_json(paths.index_config(), None)
    if not isinstance(cfg, dict) or not cfg.get("indices"):
        return DEFAULT_CONFIG
    keys: set[str] = set()
    names: set[str] = set()
    kept = []
    for i in cfg["indices"]:  # a repeated key or NSE name would make two series share one chart symbol
        k, n = str(i.get("key", "")).upper(), name_key(i.get("nse_name", ""))
        if not k.startswith(KEY_PREFIX) or not n or k in keys or n in names:
            log.warning("index_config.json: ignoring entry %s (needs a unique IDX_ key and nse_name)", i)
            continue
        keys.add(k)
        names.add(n)
        kept.append({**i, "key": k})
    return {**cfg, "indices": kept} if kept else DEFAULT_CONFIG


def is_index_key(symbol: str) -> bool:
    return symbol.upper().startswith(KEY_PREFIX)


# --------------------------------------------------------------------------- parsing

def parse_index_close(content: bytes, d: date) -> pd.DataFrame:
    """Every index row of one day's file. '-' (no volume, e.g. futures/TR variants) becomes NaN."""
    raw = pd.read_csv(io.BytesIO(content))
    raw.columns = [c.strip() for c in raw.columns]
    num = lambda c: pd.to_numeric(raw[c], errors="coerce")  # noqa: E731
    df = pd.DataFrame({
        "name": raw["Index Name"].astype(str).str.strip(),
        "open": num("Open Index Value"), "high": num("High Index Value"), "low": num("Low Index Value"),
        "close": num("Closing Index Value"), "change_pct": num("Change(%)"),
        "volume": num("Volume"), "turnover_cr": num("Turnover (Rs. Cr.)"),
        "pe": num("P/E"), "pb": num("P/B"), "div_yield": num("Div Yield"),
    })
    df["name_key"] = df["name"].map(name_key)
    df = df.drop_duplicates("name_key")
    if "Index Date" in raw.columns:  # a stale or mis-dated file must not be archived under d for good
        stamped = pd.to_datetime(raw["Index Date"], format="%d-%m-%Y", errors="coerce").dt.date.dropna()
        if len(stamped) and (stamped != d).any():
            raise ValueError(f"index file for {d} is dated {sorted(set(stamped))[0]}")
    df["date"] = d
    return df[COLUMNS].reset_index(drop=True)


def fetch_index_close(client: NSEClient, d: date) -> pd.DataFrame | None:
    """The parsed day, or None when NSE has no file (holiday / not published yet)."""
    try:
        content = client.get(INDEX_URL.format(dmy=d.strftime("%d%m%Y")), kind="bytes")
    except NSENotFound:
        return None
    return parse_index_close(content, d)


# --------------------------------------------------------------------------- archive

def archived_dates() -> list[date]:
    root = paths.indices_dir() / "daily"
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
    p = paths.indices_daily_file(d)
    if p.exists():
        return
    store.atomic_write_parquet(p, df)


def load_indices(keys: list[str] | None = None) -> pd.DataFrame:
    """Tracked indices only, oldest first, with their config key and label attached."""
    cfg = {name_key(i["nse_name"]): i for i in load_config()["indices"]}
    if keys:
        wanted = {k.upper() for k in keys}
        cfg = {n: i for n, i in cfg.items() if i["key"] in wanted}
    frames = []
    for d in archived_dates():
        df = pd.read_parquet(paths.indices_daily_file(d))
        df = df[df["name_key"].isin(cfg)]
        if len(df):
            frames.append(df)
    if not frames:
        return pd.DataFrame(columns=COLUMNS + ["key", "label", "bucket"])
    out = pd.concat(frames, ignore_index=True)
    out["date"] = pd.to_datetime(out["date"]).dt.date
    out["key"] = out["name_key"].map(lambda n: cfg[n]["key"])
    out["label"] = out["name_key"].map(lambda n: cfg[n]["label"])
    out["bucket"] = out["name_key"].map(lambda n: cfg[n].get("bucket"))
    return out.sort_values(["key", "date"]).reset_index(drop=True)


# --------------------------------------------------------------------------- sync

def sync(client: NSEClient, *, start: date | None = None, end: date | None = None) -> dict[str, int]:
    """Fetch the index file for each archived stock session that has none yet.

    With ``start`` every missing session in range is tried. Otherwise every missing session after the first
    archived index day is retried (a failed day is never forgotten), and an empty archive only tries the last
    ``RETRY_LOOKBACK_DAYS`` sessions so the daily job stays quick: use ``indices --from`` for history.
    A bad file (HTML error page, empty body, wrong date) counts as failed and is skipped; nothing is raised.
    """
    sessions = [d for d in store.archived_dates() if (start is None or d >= start) and (end is None or d <= end)]
    have = set(archived_dates())
    if start is None:
        sessions = [d for d in sessions if d > min(have)] if have else sessions[-RETRY_LOOKBACK_DAYS:]
    todo = [d for d in sessions if d not in have]
    counts = {"fetched": 0, "missing": 0, "failed": 0}
    for d in todo:
        try:
            df = fetch_index_close(client, d)
        except NSEError as e:
            log.warning("index file %s failed: %s", d, e)
            counts["failed"] += 1
            if e.network_down:
                break
            continue
        except Exception as e:  # noqa: BLE001 - unreadable body: skip this day, keep the rest
            log.warning("index file %s unreadable: %s: %s", d, type(e).__name__, e)
            counts["failed"] += 1
            continue
        if df is None or not len(df):
            counts["missing"] += 1
            continue
        write_day(d, df)
        counts["fetched"] += 1
    write_latest()
    return counts


def divergence(close: pd.Series, pct: pd.Series, cfg: dict[str, Any]) -> dict[str, Any]:
    """Price-vs-breadth read for one index. ``close`` and ``pct`` are aligned by session, oldest first.

    Returns the distances/changes it used and ``divergence``: "bearish", "bullish" or None.
    """
    out: dict[str, Any] = {"dist_high": None, "dist_low": None, "pct_above": None, "pct_above_chg": None, "divergence": None}
    close = close.dropna()
    if not len(close):
        return out
    win = close.tail(int(cfg["lookback"]))
    out["dist_high"] = round(float((close.iloc[-1] / win.max() - 1) * 100), 2)
    out["dist_low"] = round(float((close.iloc[-1] / win.min() - 1) * 100), 2)
    pct = pct.reindex(close.index)
    if pd.isna(pct.iloc[-1]):  # no breadth for the index's last session: say nothing rather than use an older value
        return out
    pct = pct.dropna()
    n = int(cfg["breadth_window"])
    if len(pct) <= n:
        return out
    out["pct_above"] = round(float(pct.iloc[-1]), 2)
    chg = float(pct.iloc[-1] - pct.iloc[-1 - n])
    out["pct_above_chg"] = round(chg, 2)
    if out["dist_high"] >= -float(cfg["near_high_pct"]) and chg <= -float(cfg["breadth_change"]):
        out["divergence"] = "bearish"
    elif out["dist_low"] <= float(cfg["near_low_pct"]) and chg >= float(cfg["breadth_change"]):
        out["divergence"] = "bullish"
    return out


def _breadth_pct(bucket: str | None, cfg: dict[str, Any]) -> pd.Series:
    """% of the bucket's stocks above the configured MA, by session (empty if the grid has not been built)."""
    from . import mabreadth
    by_date = mabreadth._read()
    key = f"{cfg['ma']}:{bucket or 'ALL'}"
    return pd.Series({date.fromisoformat(d): r.get(key) for d, r in by_date.items()}, dtype="float64")


def write_latest() -> None:
    """Summary files the web app reads directly: one row per tracked index (last session) and the close/volume history."""
    hist = load_indices()
    cfg = {**DEFAULT_CONFIG["divergence"], **load_config().get("divergence", {})}
    rows = []
    for key, g in hist.groupby("key", sort=False):
        g = g.sort_values("date")
        last = g.iloc[-1]
        bucket = None if pd.isna(last["bucket"]) else last["bucket"]
        div = divergence(g.set_index("date")["close"], _breadth_pct(bucket, cfg), cfg)
        rows.append({
            "key": key, "label": last["label"], "bucket": None if pd.isna(last["bucket"]) else last["bucket"],
            "date": last["date"].isoformat(),
            **{c: (None if pd.isna(last[c]) else float(last[c]))
               for c in ("close", "change_pct", "volume", "turnover_cr", "pe", "pb", "div_yield")},
            **div,
        })
    order = {i["key"]: n for n, i in enumerate(load_config()["indices"])}
    rows.sort(key=lambda r: order.get(r["key"], 99))
    store.atomic_write_json(paths.indices_latest_json(),
                            {"date": max((r["date"] for r in rows), default=None), "divergence_rule": cfg, "indices": rows})
    dates = sorted(hist["date"].unique()) if len(hist) else []
    wide = {c: hist.pivot(index="date", columns="key", values=c).reindex(dates) for c in ("close", "volume")}
    nn = lambda s: [None if pd.isna(x) else round(float(x), 2) for x in s]  # noqa: E731
    store.atomic_write_json(paths.indices_history_json(), {
        "dates": [d.isoformat() for d in dates],
        "series": {k: {c: nn(wide[c][k]) for c in wide} for k in wide["close"].columns},
    })


# --------------------------------------------------------------------------- chart bars

def build_index_bars(keys: list[str], n: int = 250) -> dict[str, dict[str, Any]]:
    """Same shape as ``bars.build_bars`` so charts treat an index like a stock. Volume is NSE's own
    constituent traded quantity; it is 0 where NSE gives none."""
    from .bars import EMA_LENGTHS
    hist = load_indices(keys)
    out: dict[str, dict[str, Any]] = {}
    for key, g in hist.groupby("key", sort=False):
        g = g.dropna(subset=["open", "high", "low", "close"]).sort_values("date")
        if not len(g):
            continue
        emas = {L: g["close"].ewm(span=L, adjust=False).mean() for L in EMA_LENGTHS}
        g = g.tail(n)
        t = pd.to_datetime(g["date"]).dt.as_unit("s").astype("int64")
        rec: dict[str, Any] = {
            "bucket": "INDEX",
            "t": t.tolist(),
            "o": g["open"].round(2).tolist(), "h": g["high"].round(2).tolist(),
            "l": g["low"].round(2).tolist(), "c": g["close"].round(2).tolist(),
            "v": g["volume"].fillna(0).round().astype("int64").tolist(),
        }
        for L in EMA_LENGTHS:
            rec[f"ema{L}"] = emas[L].loc[g.index].round(2).tolist()
        out[str(key)] = rec
    return out
