import json
from datetime import date

import numpy as np
import pandas as pd

from mbi import bars
from tests.conftest import weekdays


def frame(sym="AAA", n=300, px=100.0):
    days = weekdays(date(2025, 1, 1), n)
    close = px + np.arange(len(days)) * 0.1
    return pd.DataFrame({
        "date": days, "symbol": sym, "bucket": "LARGE",
        "open": close - 0.5, "high": close + 1, "low": close - 1, "close": close, "volume": 1000.0,
    })


def test_returns_last_n_bars_with_warm_emas():
    out = bars.build_bars(frame(), ["aaa"], n=50, splits=[])
    r = out["AAA"]
    assert len(r["t"]) == len(r["c"]) == len(r["ema200"]) == 50
    # EMA200 over 300 sessions of a steady uptrend sits below price but is not seeded at the first shown close
    assert r["ema200"][0] < r["c"][0] and r["ema200"][0] != r["c"][0]
    assert r["bucket"] == "LARGE"
    json.dumps(out)


def test_missing_bucket_serialises_as_strict_json():
    f = frame()
    f["bucket"] = None
    out = bars.build_bars(f, ["AAA"], n=10, splits=[])
    assert out["AAA"]["bucket"] is None
    json.loads(json.dumps(out, allow_nan=False))


def test_unknown_symbol_omitted_and_split_adjusted():
    f = frame()
    ex = f["date"].iloc[200]
    out = bars.build_bars(f, ["AAA", "ZZZ"], n=300, splits=[{"symbol": "AAA", "ex_date": str(ex), "factor": 2.0}])
    assert list(out) == ["AAA"]
    c = out["AAA"]["c"]
    assert abs(c[199] * 2 - f["close"].iloc[199]) < 0.02 and abs(c[200] - f["close"].iloc[200]) < 0.02
