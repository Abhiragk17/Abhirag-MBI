"""% of stocks above a moving average, for a grid of MA kinds, lengths and universes.

Feeds the customisable "% above MA" chart indicator. Display only: nothing here feeds the classifier or
``breadth_history``. Each session is computed independently from a fixed ``EMA_WINDOW`` of closes, so
``daily`` (new sessions only) and ``recompute`` (everything) give identical values, as for the EMA breadth.

* A stock counts in a session when it passes the same validity rules as the EMA breadth (traded, >= 50
  sessions of history, no suspected unadjusted event, has a volume average) and, for lengths above 50, also has
  at least that many sessions of history, so a long MA is never judged on a short history.
* SMA(L) is the mean of the stock's last L traded closes; EMA(L) is seeded from the first close in the window.
  EMAs of 100+ sessions keep a small seed residual (about 4% at 200) because the window is fixed.
"""
from __future__ import annotations

import logging
from datetime import date
from typing import Any

import numpy as np
import pandas as pd

from . import adjust, ingest, paths, store, universe
from .metrics import (AVG_WINDOW, EMA_WINDOW, JUMP_HIGH, JUMP_LOW, LOAD_EXTRA, MIN_HISTORY, _per_symbol,
                      _rolling_prev_mean, _ratio_prev, app_config, ema_last)

log = logging.getLogger(__name__)

LENGTHS = (5, 10, 20, 30, 50, 100, 150, 200)
KINDS = ("sma", "ema")
UNIVERSES = ("ALL",) + tuple(store.BUCKETS)


def series_key(kind: str, length: int, universe_name: str) -> str:
    return f"{kind}{length}:{universe_name}"


def sma_last(window: np.ndarray, length: int) -> np.ndarray:
    """Mean of each column's last ``length`` non-NaN values; NaN when it has fewer."""
    valid = ~np.isnan(window)
    rank = np.cumsum(valid[::-1], axis=0)[::-1]  # 1 = the column's newest valid row
    take = valid & (rank <= length)
    out = (np.where(take, window, 0.0)).sum(axis=0) / length
    out[take.sum(axis=0) < length] = np.nan
    return out


def compute_range(start: date, end: date, *, splits: list[dict] | None = None) -> dict[date, dict[str, float | None]]:
    """{session: {series_key: pct above}} for each archived session in [start, end]."""
    short = {date.fromisoformat(x) for x in ingest.load_calendar_config().get("short_sessions", [])}
    sessions = [d for d in store.archived_dates() if d not in short]
    targets = [d for d in sessions if start <= d <= end]
    if not targets:
        return {}
    first_idx = sessions.index(targets[0])
    load_dates = sessions[max(0, first_idx - LOAD_EXTRA): sessions.index(targets[-1]) + 1]

    versions = universe.list_versions()
    ver_for = {d: universe.version_for(d, versions) for d in targets}
    uni_by_ver = {v: universe.load_version(v) for v in set(ver_for.values()) if v is not None}
    symbols = sorted(set().union(*[set(u["symbol"]) for u in uni_by_ver.values()])) if uni_by_ver else []
    include_today = bool(app_config()["include_today_in_avg"])

    prices = store.load_prices(dates=load_dates)
    prices = prices[prices["symbol"].isin(symbols)]
    if splits is None:  # same split list the EMA breadth uses (run_compute loads it for the archive's symbols)
        last = store.read_daily_prices(sessions[-1])
        splits = adjust.load_splits(set(last["symbol"]) if last is not None else set(), write_report=False)
    adj = adjust.adjust_ohlcv(prices, splits)
    date_index, col_index = pd.Index(load_dates, name="date"), pd.Index(symbols, name="symbol")

    def wide(col: str) -> np.ndarray:
        if not len(adj):
            return np.full((len(date_index), len(col_index)), np.nan)
        return adj.pivot(index="date", columns="symbol", values=col).reindex(
            index=date_index, columns=col_index).to_numpy(dtype="float64")

    close, vol, raw_vol = wide("adj_close"), wide("adj_volume"), wide("volume")
    avgvol = _per_symbol(vol, _rolling_prev_mean(AVG_WINDOW, include_today))
    jump = _per_symbol(close, _ratio_prev)
    hist_count = pd.DataFrame((~np.isnan(close)).astype("float64")).rolling(EMA_WINDOW, min_periods=1).sum().to_numpy()
    col_pos = {s: i for i, s in enumerate(symbols)}
    row_pos = {d: i for i, d in enumerate(load_dates)}

    out: dict[date, dict[str, float | None]] = {}
    for d in targets:
        v = ver_for[d]
        u = uni_by_ver.get(v) if v is not None else None
        if u is None or not len(u):
            out[d] = {series_key(k, L, g): None for k in KINDS for L in LENGTHS for g in UNIVERSES}
            continue
        i = row_pos[d]
        cols = np.array([col_pos[s] for s in u["symbol"]], dtype=int)
        buckets = u["bucket"].to_numpy()
        win = close[max(0, i - EMA_WINDOW + 1):i + 1][:, cols]
        c_t, hc_t, j_t = close[i, cols], hist_count[i, cols], jump[i, cols]
        traded = ~np.isnan(c_t) & (np.nan_to_num(raw_vol[i, cols]) > 0)
        jump_flag = ~np.isnan(j_t) & ((j_t < JUMP_LOW) | (j_t > JUMP_HIGH))
        avg_ok = ~np.isnan(avgvol[i, cols]) & (avgvol[i, cols] > 0)
        valid = traded & (hc_t >= MIN_HISTORY) & ~jump_flag & avg_ok

        row: dict[str, float | None] = {}
        for kind in KINDS:
            for L in LENGTHS:
                ma = sma_last(win, L) if kind == "sma" else ema_last(win, L)
                elig = valid & (hc_t >= L) & ~np.isnan(ma)
                above = elig & (c_t > ma)
                for g in UNIVERSES:
                    m = np.ones(len(cols), dtype=bool) if g == "ALL" else (buckets == g)
                    n = int((elig & m).sum())
                    row[series_key(kind, L, g)] = round(100.0 * int((above & m).sum()) / n, 2) if n else None
        out[d] = row
    return out


def _read() -> dict[str, dict[str, float | None]]:
    """Stored file as {iso date: {series_key: pct}}."""
    cur = store.read_json(paths.ma_breadth_json(), None)
    if not cur or "dates" not in cur:
        return {}
    return {d: {k: s[n] for k, s in cur["series"].items()} for n, d in enumerate(cur["dates"])}


def write(by_date: dict[str, dict[str, float | None]]) -> None:
    dates = sorted(by_date)
    keys = [series_key(k, L, g) for k in KINDS for L in LENGTHS for g in UNIVERSES]
    store.atomic_write_json(paths.ma_breadth_json(), {
        "dates": dates, "kinds": list(KINDS), "lengths": list(LENGTHS), "universes": list(UNIVERSES),
        "series": {k: [by_date[d].get(k) for d in dates] for k in keys},
    })


def run(start: date | None = None, end: date | None = None) -> int:
    """Compute [start, end] (default: every archived session) and merge into the stored file."""
    dates = store.archived_dates()
    if not dates:
        return 0
    res = compute_range(start or dates[0], end or dates[-1])
    by_date = _read()
    by_date.update({d.isoformat(): r for d, r in res.items()})
    write(by_date)
    return len(res)
