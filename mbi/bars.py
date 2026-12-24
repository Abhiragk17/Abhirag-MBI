"""Compact split-adjusted bars for many symbols at once (chart previews, scanner chart grid, watchlists).

Display only: nothing here feeds breadth or the classifier. EMAs are computed over each symbol's
full adjusted history and only the last `n` bars are returned, so the lines are warm from bar one.
"""
from __future__ import annotations

from typing import Any, Iterable

import pandas as pd

from . import adjust

EMA_LENGTHS = (10, 20, 50, 200)


def build_bars(prices: pd.DataFrame, symbols: Iterable[str], n: int = 250,
               splits: list[dict[str, Any]] | None = None) -> dict[str, dict[str, Any]]:
    """{symbol: {"bucket", "t": [epoch s], "o","h","l","c","v", "ema10".."ema200"}}, oldest bar first.

    Symbols with no rows are omitted. Prices are rounded to paise to keep the payload small.
    """
    syms = sorted({s.upper() for s in symbols})
    sub = prices[prices["symbol"].isin(syms)]
    if not len(sub):
        return {}
    sub = adjust.adjust_ohlcv(sub.sort_values(["symbol", "date"]), splits)
    out: dict[str, dict[str, Any]] = {}
    for sym, g in sub.groupby("symbol", sort=False):
        g = g.dropna(subset=["adj_open", "adj_high", "adj_low", "adj_close"])
        if not len(g):
            continue
        close = g["adj_close"]
        emas = {L: close.ewm(span=L, adjust=False).mean() for L in EMA_LENGTHS}
        g = g.tail(n)
        t = pd.to_datetime(g["date"]).dt.as_unit("s").astype("int64")  # midnight UTC epoch seconds, like the chart route
        rec: dict[str, Any] = {
            "bucket": None if pd.isna(g["bucket"].iloc[-1]) else str(g["bucket"].iloc[-1]),  # NaN would make the JSON unparseable
            "t": t.tolist(),
            "o": g["adj_open"].round(2).tolist(), "h": g["adj_high"].round(2).tolist(),
            "l": g["adj_low"].round(2).tolist(), "c": g["adj_close"].round(2).tolist(),
            "v": g["adj_volume"].fillna(0).round().astype(int).tolist(),
        }
        for L in EMA_LENGTHS:
            rec[f"ema{L}"] = emas[L].loc[g.index].round(2).tolist()
        out[str(sym)] = rec
    return out
