import json
import re
from datetime import date

import pandas as pd

from mbi import indices, paths, store
from mbi.nse_client import NSEError, NSENotFound
from tests.conftest import weekdays

HEADER = ("Index Name,Index Date,Open Index Value,High Index Value,Low Index Value,Closing Index Value,"
          "Points Change,Change(%),Volume,Turnover (Rs. Cr.),P/E,P/B,Div Yield\n")


def csv_bytes(d="05-12-2025", close=100.0):
    rows = [
        f"Nifty 50,{d},{close},{close + 2},{close - 2},{close + 1},1,.5,1000,10.5,22.8,3.5,1.2",
        f"NIFTY Midcap 150,{d},200,202,198,201,1,.5,5000,20.5,33,4.5,.8",   # NSE's own casing differs
        f"Nifty 50 Futures Index,{d},6700,6800,6600,6723.47,1,.1,-,-,-,-,-",  # '-' volume
    ]
    return (HEADER + "\n".join(rows) + "\n").encode()


def body_for(url, **kw):
    """A file stamped with the date in its own URL (ddmmyyyy), like NSE's."""
    m = re.search(r"ind_close_all_(\d{2})(\d{2})(\d{4})", url)
    return csv_bytes(d=f"{m[1]}-{m[2]}-{m[3]}", **kw)


class FakeClient:
    def __init__(self, missing=()):
        self.missing, self.calls = set(missing), []

    def get(self, url, *, kind="json", **kw):
        self.calls.append(url)
        if any(m in url for m in self.missing):
            raise NSENotFound("404")
        return body_for(url)


def test_parse_handles_dash_volume_and_casing():
    df = indices.parse_index_close(csv_bytes(), date(2025, 12, 5))
    fut = df[df["name"] == "Nifty 50 Futures Index"].iloc[0]
    assert pd.isna(fut["volume"]) and pd.isna(fut["pe"])
    assert "NIFTY MIDCAP 150" in set(df["name_key"])
    assert df.loc[df["name_key"] == "NIFTY 50", "volume"].iloc[0] == 1000


def test_sync_archives_tracked_days_and_never_overwrites(data_env):
    days = weekdays(date(2025, 1, 1), 3)
    for d in days:
        store.atomic_write_parquet(paths.prices_daily_file(d), pd.DataFrame({"symbol": ["AAA"]}))
    c = FakeClient(missing=[days[1].strftime("%d%m%Y")])
    res = indices.sync(c, start=days[0])
    assert res == {"fetched": 2, "missing": 1, "failed": 0}
    assert indices.archived_dates() == [days[0], days[2]]
    # a rerun only retries the missing session
    c2 = FakeClient()
    assert indices.sync(c2, start=days[0])["fetched"] == 1 and len(c2.calls) == 1
    first = pd.read_parquet(paths.indices_daily_file(days[0]))
    indices.write_day(days[0], first.assign(close=-1.0))
    assert (pd.read_parquet(paths.indices_daily_file(days[0]))["close"] != -1.0).all()


def test_load_and_bars_use_config_keys(data_env):
    days = weekdays(date(2025, 1, 1), 5)
    for k, d in enumerate(days):
        indices.write_day(d, indices.parse_index_close(csv_bytes(d=d.strftime("%d-%m-%Y"), close=100.0 + k), d))
    hist = indices.load_indices()
    assert set(hist["key"]) == {"IDX_NIFTY50", "IDX_NIFTYMID150"}  # untracked futures row filtered out
    assert hist.loc[hist["key"] == "IDX_NIFTYMID150", "bucket"].iloc[0] == "MIDCAP"
    out = indices.build_index_bars(["IDX_NIFTY50"], n=3)
    r = out["IDX_NIFTY50"]
    assert len(r["t"]) == len(r["c"]) == len(r["ema200"]) == 3 and r["bucket"] == "INDEX"
    json.loads(json.dumps(out, allow_nan=False))
    indices.write_latest()
    latest = json.loads(paths.indices_latest_json().read_text())
    assert [i["key"] for i in latest["indices"]] == ["IDX_NIFTY50", "IDX_NIFTYMID150"]


def test_default_config_has_no_nanocap_index():
    buckets = {i["bucket"] for i in indices.DEFAULT_CONFIG["indices"]}
    assert "NANOCAP" not in buckets and {"LARGECAP", "MIDCAP", "SMALLCAP", "MICROCAP"} <= buckets


def _div_cfg(**kw):
    return {**indices.DEFAULT_CONFIG["divergence"], **kw}


def test_bearish_divergence_price_at_high_breadth_falling():
    days = weekdays(date(2025, 1, 1), 60)
    close = pd.Series([100.0 + i for i in range(60)], index=days)       # new high on the last day
    pct = pd.Series([70.0 - i * 0.8 for i in range(60)], index=days)    # -8 pts per 10 sessions would be too small
    assert indices.divergence(close, pct, _div_cfg())["divergence"] is None
    pct = pd.Series([80.0 - i * 1.5 for i in range(60)], index=days)    # -15 pts over 10 sessions
    r = indices.divergence(close, pct, _div_cfg())
    assert r["divergence"] == "bearish" and r["dist_high"] == 0.0 and r["pct_above_chg"] == -15.0


def test_bullish_divergence_price_at_low_breadth_rising():
    days = weekdays(date(2025, 1, 1), 60)
    close = pd.Series([200.0 - i for i in range(60)], index=days)
    pct = pd.Series([10.0 + i * 1.5 for i in range(60)], index=days)
    assert indices.divergence(close, pct, _div_cfg())["divergence"] == "bullish"


def test_divergence_needs_breadth_history_and_far_from_extreme_is_none():
    days = weekdays(date(2025, 1, 1), 60)
    close = pd.Series([100.0] * 30 + [80.0] * 30, index=days)            # 20% below its high, not near the low either
    assert indices.divergence(close, pd.Series(dtype="float64"), _div_cfg())["divergence"] is None
    pct = pd.Series([80.0 - i * 1.5 for i in range(60)], index=days)
    assert indices.divergence(close, pct, _div_cfg())["divergence"] is None


# ---- sync robustness (critic findings)

class BodyClient:
    """Serves a per-date body; a callable or Exception entry is raised/called."""
    def __init__(self, bodies):
        self.bodies, self.calls = bodies, []

    def get(self, url, *, kind="json", **kw):
        self.calls.append(url)
        for key, val in self.bodies.items():
            if key in url:
                if isinstance(val, Exception):
                    raise val
                return val
        return body_for(url)


def _stock_days(n, start=date(2025, 1, 1)):
    days = weekdays(start, n)
    for d in days:
        store.atomic_write_parquet(paths.prices_daily_file(d), pd.DataFrame({"symbol": ["AAA"]}))
    return days


def test_unreadable_body_is_skipped_not_fatal(data_env):
    days = _stock_days(4)
    html = b"<html>Access Denied</html>"
    c = BodyClient({days[1].strftime("%d%m%Y"): html, days[2].strftime("%d%m%Y"): b""})
    res = indices.sync(c, start=days[0])
    assert res == {"fetched": 2, "missing": 0, "failed": 2}
    assert indices.archived_dates() == [days[0], days[3]]


def test_file_dated_for_another_day_is_rejected(data_env):
    days = _stock_days(2)
    stale = csv_bytes(d="31-12-2024")
    res = indices.sync(BodyClient({days[1].strftime("%d%m%Y"): stale}), start=days[0])
    assert res["failed"] == 1 and indices.archived_dates() == [days[0]]


def test_failed_day_is_retried_after_the_ten_day_window(data_env):
    days = _stock_days(40)
    bad = NSEError("403")
    indices.sync(BodyClient({days[2].strftime("%d%m%Y"): bad}), start=days[0])
    assert days[2] not in indices.archived_dates() and len(indices.archived_dates()) == 39
    c = FakeClient()
    assert indices.sync(c).get("fetched") == 1 and days[2] in indices.archived_dates()  # no --from needed


def test_empty_archive_without_start_only_tries_recent_sessions(data_env):
    _stock_days(60)
    c = FakeClient()
    indices.sync(c)
    assert len(c.calls) == indices.RETRY_LOOKBACK_DAYS


def test_network_down_stops_the_run(data_env):
    days = _stock_days(5)
    c = BodyClient({"ind_close_all": NSEError("down", network_down=True)})
    assert indices.sync(c, start=days[0])["failed"] == 1 and len(c.calls) == 1


def test_duplicate_config_entries_are_ignored(data_env):
    store.atomic_write_json(paths.index_config(), {"indices": [
        {"key": "IDX_A", "label": "A", "nse_name": "Nifty 50", "bucket": None},
        {"key": "IDX_A", "label": "B", "nse_name": "Nifty 500", "bucket": None},     # repeated key
        {"key": "IDX_C", "label": "C", "nse_name": "nifty 50", "bucket": None},      # repeated NSE name
        {"key": "NOPREFIX", "label": "D", "nse_name": "Nifty 100", "bucket": None},  # not an IDX_ key
    ]})
    assert [i["key"] for i in indices.load_config()["indices"]] == ["IDX_A"]


def test_divergence_ignores_stale_breadth_for_the_last_session():
    days = weekdays(date(2025, 1, 1), 60)
    close = pd.Series([100.0 + i for i in range(60)], index=days)
    pct = pd.Series([80.0 - i * 1.5 for i in range(60)], index=days)
    assert indices.divergence(close, pct, _div_cfg())["divergence"] == "bearish"
    r = indices.divergence(close, pct.iloc[:-1], _div_cfg())     # breadth missing for the final date
    assert r["divergence"] is None and r["pct_above"] is None


def test_export_paths_serve_index_keys(data_env, capsys):
    from mbi import cli
    days = weekdays(date(2025, 1, 1), 5)
    for d in days:
        indices.write_day(d, indices.parse_index_close(csv_bytes(d=d.strftime("%d-%m-%Y")), d))
    assert cli.main(["export-bars", "IDX_NIFTY50", "--n", "3"]) == 0
    assert len(json.loads(capsys.readouterr().out)["IDX_NIFTY50"]["c"]) == 3
    assert cli.main(["export-stock", "IDX_NIFTY50", "--adjusted"]) == 0
    assert "adj_close" in capsys.readouterr().out.splitlines()[0]
    assert cli.main(["export-stock", "IDX_NOPE", "--adjusted"]) == 1


def test_ma_breadth_run_refreshes_indices_latest(data_env):
    from mbi import pipeline
    from tests.test_metrics import _setup
    sessions, _ = _setup(n_sessions=120)
    for d in sessions[-3:]:
        indices.write_day(d, indices.parse_index_close(csv_bytes(d=d.strftime("%d-%m-%Y")), d))
    pipeline.run_ma_breadth(sessions[-3], sessions[-1])
    assert paths.indices_latest_json().exists()
    assert json.loads(paths.indices_latest_json().read_text())["date"] == sessions[-1].isoformat()
