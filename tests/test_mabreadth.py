from datetime import date

import numpy as np

from mbi import mabreadth, paths, store
from mbi.metrics import compute_range
from tests.test_metrics import _setup


def test_sma_last_uses_last_n_valid_closes():
    w = np.array([[1.0, np.nan], [2.0, 10.0], [np.nan, 20.0], [4.0, 30.0], [6.0, 40.0]])
    got = mabreadth.sma_last(w, 3)
    assert got[0] == (2 + 4 + 6) / 3 and got[1] == (20 + 30 + 40) / 3
    assert np.isnan(mabreadth.sma_last(w, 5)[0])  # only 4 valid closes


def test_ema_breadth_matches_stored_pct_for_shared_lengths(data_env):
    sessions, _ = _setup(n_sessions=120)
    res = compute_range(sessions[-1], sessions[-1])
    grid = mabreadth.compute_range(sessions[-1], sessions[-1])[sessions[-1]]
    for b in ["ALL", *store.BUCKETS]:
        row = res.rows.set_index("bucket").loc[b]
        for span in (10, 20, 50):
            assert grid[mabreadth.series_key("ema", span, b)] == round(row[f"pct_ema{span}"], 2)


def test_range_is_independent_of_chunking_and_merges(data_env):
    sessions, _ = _setup(n_sessions=120)
    mabreadth.run(sessions[-3], sessions[-1])
    first = mabreadth._read()
    mabreadth.run(sessions[-1], sessions[-1])      # a later run touches only its own session
    assert mabreadth._read() == first
    assert sorted(first) == [d.isoformat() for d in sessions[-3:]]
    full = mabreadth.compute_range(sessions[0], sessions[-1])
    assert full[sessions[-1]] == mabreadth.compute_range(sessions[-1], sessions[-1])[sessions[-1]]


def test_long_ma_needs_that_much_history(data_env):
    sessions, _ = _setup(n_sessions=80)
    grid = mabreadth.compute_range(sessions[-1], sessions[-1])[sessions[-1]]
    assert grid["sma200:ALL"] is None and grid["sma50:ALL"] is not None


def test_short_sessions_are_skipped(data_env):
    from mbi import paths
    sessions, _ = _setup(n_sessions=100)
    short = sessions[-2]
    store.atomic_write_json(paths.calendar_config(), {"extra_sessions": [], "short_sessions": [short.isoformat()]})
    res = mabreadth.compute_range(sessions[-5], sessions[-1])
    assert short not in res and sessions[-1] in res and sessions[-3] in res
