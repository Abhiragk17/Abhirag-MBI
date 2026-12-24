"""Delivery archive: parsing, never-overwrite, split-proof accumulation maths, no look-ahead."""
import re
from datetime import date

import numpy as np
import pandas as pd

from mbi import delivery, paths, store
from mbi.nse_client import NSENotFound
from tests.conftest import weekdays

HEADER = ("SYMBOL, SERIES, DATE1, PREV_CLOSE, OPEN_PRICE, HIGH_PRICE, LOW_PRICE, LAST_PRICE, CLOSE_PRICE, AVG_PRICE, "
          "TTL_TRD_QNTY, TURNOVER_LACS, NO_OF_TRADES, DELIV_QTY, DELIV_PER\n")


def csv_bytes(d="05-Jan-2026"):
    rows = [
        f"AAA, EQ, {d}, 100, 100, 105, 99, 104, 104, 102.5, 1000, 10.25, 50, 600, 60.00",
        f"AAA, BE, {d}, 100, 100, 105, 99, 104, 104, 102.5, 10, 0.1, 5, 10, 100.00",     # second series of AAA: EQ wins
        f"BBB, BE, {d}, 50, 50, 52, 49, 51, 51, 50.5, 400, 2.0, 20, -, -",               # no delivery data
        f"CCC, SM, {d}, 10, 10, 11, 9, 10, 10, 10, 100, 0.1, 5, 50, 50.00",               # series not kept
    ]
    return (HEADER + "\n".join(rows) + "\n").encode()


class FakeClient:
    def __init__(self, missing=()):
        self.missing, self.calls = set(missing), []

    def get(self, url, *, kind="json", **kw):
        self.calls.append(url)
        if any(m in url for m in self.missing):
            raise NSENotFound("404")
        m = re.search(r"sec_bhavdata_full_(\d{2})(\d{2})(\d{4})", url)
        d = date(int(m[3]), int(m[2]), int(m[1]))
        return csv_bytes(d.strftime("%d-%b-%Y"))


def test_parse_handles_dash_series_and_picks_eq():
    df = delivery.parse_delivery(csv_bytes(), date(2026, 1, 5))
    assert sorted(df["symbol"]) == ["AAA", "BBB"]
    a = df[df["symbol"] == "AAA"].iloc[0]
    assert a["series"] == "EQ" and a["deliv_per"] == 60.0 and a["vwap"] == 102.5
    assert pd.isna(df[df["symbol"] == "BBB"].iloc[0]["deliv_per"])


def test_parse_rejects_a_file_dated_for_another_session():
    try:
        delivery.parse_delivery(csv_bytes("06-Jan-2026"), date(2026, 1, 5))
    except ValueError as e:
        assert "dated" in str(e)
    else:
        raise AssertionError("mis-dated file was accepted")


def test_sync_archives_missing_sessions_and_never_overwrites(data_env):
    days = weekdays(date(2026, 1, 5), 3)
    for d in days:
        store.atomic_write_parquet(paths.prices_daily_file(d), pd.DataFrame({"symbol": ["AAA"]}))
    res = delivery.sync(FakeClient(missing=[days[1].strftime("%d%m%Y")]), start=days[0])
    assert res == {"fetched": 2, "missing": 1, "failed": 0}
    assert delivery.archived_dates() == [days[0], days[2]]
    c2 = FakeClient()
    assert delivery.sync(c2, start=days[0])["fetched"] == 1 and len(c2.calls) == 1   # only the gap is retried
    first = pd.read_parquet(paths.delivery_daily_file(days[0]))
    delivery.write_day(days[0], first.assign(deliv_per=-1.0))
    assert (pd.read_parquet(paths.delivery_daily_file(days[0]))["deliv_per"].dropna() >= 0).all()


# --------------------------------------------------------------------------- metrics

N = 80


def frames(close, vol, per, spread=1.0):
    idx = pd.bdate_range("2025-01-01", periods=len(close))
    c = pd.DataFrame({"X": close}, index=idx, dtype=float)
    v = pd.DataFrame({"X": vol}, index=idx, dtype=float)
    p = pd.DataFrame({"X": per}, index=idx, dtype=float)
    return c, c + spread, c - spread, v, p


def test_accumulation_scores_high_and_distribution_low():
    # up days carry heavy delivery and close at the high; down days are thin and close at the low
    close = np.cumsum(np.where(np.arange(N) % 2 == 0, 1.0, -0.6)) + 100
    up = np.arange(N) % 2 == 0
    vol = np.where(up, 3000.0, 1000.0)
    per = np.where(up, 70.0, 35.0)
    c, h, l, v, p = frames(close, vol, per)
    h = c.where(~pd.Series(up, index=c.index).to_frame("X").astype(bool), c + 0.1) + 0.0
    m = delivery.metrics(c, c + 0.1, c - 1.0, v, p)
    assert m["deliv_updown_20d"]["X"] > 2 and m["deliv_flow_20d"]["X"] > 0 and m["accum_score"]["X"] >= 65
    assert m["accum_flag"]["X"] == 1 and m["distrib_flag"]["X"] == 0
    # mirror: heavy delivery on down days that close at the low
    close2 = np.cumsum(np.where(np.arange(N) % 2 == 0, 0.6, -1.0)) + 200
    vol2 = np.where(np.arange(N) % 2 == 0, 1000.0, 3000.0)
    per2 = np.where(np.arange(N) % 2 == 0, 35.0, 70.0)
    c2, _, _, v2, p2 = frames(close2, vol2, per2)
    m2 = delivery.metrics(c2, c2 + 1.0, c2 - 0.1, v2, p2)
    assert m2["accum_score"]["X"] <= 25 and m2["accum_flag"]["X"] == 0 and m2["dist_days_20d"]["X"] >= 3


def test_no_look_ahead_and_split_proof():
    rng = np.random.default_rng(3)
    close = 100 + np.cumsum(rng.normal(0, 1, N))
    vol = rng.integers(1000, 5000, N).astype(float)
    per = rng.uniform(30, 70, N)
    c, h, l, v, p = frames(close, vol, per)
    base = delivery.metrics(c, h, l, v, p)
    # a future row must not change the as-of-yesterday numbers
    c2, h2, l2, v2, p2 = frames(np.append(close, 500.0), np.append(vol, 9e6), np.append(per, 99.0))
    again = delivery.metrics(c2.iloc[:-1], h2.iloc[:-1], l2.iloc[:-1], v2.iloc[:-1], p2.iloc[:-1])
    for k in delivery.FIELD_KEYS:
        assert (base[k]["X"] == again[k]["X"]) or (np.isnan(base[k]["X"]) and np.isnan(again[k]["X"])), k
    # a 1:5 split (price / 5, volume x 5, adjusted back) leaves every field unchanged: delivery % and shapes are scale-free
    cs, hs, ls, vs, ps = c / 5, h / 5, l / 5, v * 5, p
    scaled = delivery.metrics(cs, hs, ls, vs, ps)
    for k in ("deliv_pct", "deliv_updown_20d", "deliv_flow_20d", "accum_score", "deliv_qty_rel"):
        assert np.isclose(base[k]["X"], scaled[k]["X"], equal_nan=True), k


def test_short_history_gives_no_score():
    c, h, l, v, p = frames(np.linspace(100, 110, 30), [1000] * 30, [50] * 30)
    m = delivery.metrics(c, h, l, v, p)
    assert np.isnan(m["accum_score"]["X"]) and np.isnan(m["accum_flag"]["X"]) and m["deliv_pct"]["X"] == 50   # unknown, not "no"


def test_field_specs_are_registered_in_the_screener():
    from mbi import screener
    keys = {f["key"] for f in screener.FIELDS}
    assert set(delivery.FIELD_KEYS) <= keys and len(delivery.FIELD_KEYS) == len(set(delivery.FIELD_KEYS))


def test_missing_todays_delivery_leaves_every_field_empty():
    rng = np.random.default_rng(5)
    close, vol, per = 100 + np.cumsum(rng.normal(0, 1, N)), rng.integers(1000, 5000, N).astype(float), rng.uniform(30, 70, N)
    c, h, l, v, p = frames(close, vol, per)
    p.iloc[-1] = np.nan                                        # today's file is not published yet
    m = delivery.metrics(c, h, l, v, p)
    assert all(np.isnan(m[k]["X"]) for k in delivery.FIELD_KEYS)       # no blend of 19 old delivery days with today's price


def test_flat_range_days_do_not_dilute_the_money_flow():
    close = np.linspace(100, 130, N)
    vol, per = np.full(N, 2000.0), np.full(N, 60.0)
    c, h, l, v, p = frames(close, vol, per, spread=0.0)
    h.iloc[:, :] = c.to_numpy() + 0.5
    l.iloc[:, :] = c.to_numpy() - 1.5                          # every day closes in the upper part of its range (clv = +0.5)
    base = delivery.metrics(c, h, l, v, p)["deliv_flow_20d"]["X"]
    h2, l2 = h.copy(), l.copy()
    h2.iloc[-5:], l2.iloc[-5:] = c.iloc[-5:], c.iloc[-5:]      # five locked days with high == low
    assert abs(delivery.metrics(c, h2, l2, v, p)["deliv_flow_20d"]["X"] - base) < 1e-9


def test_stock_history_json_has_no_infinities():
    assert delivery._nn(float("inf")) is None and delivery._nn(float("nan")) is None and delivery._nn(3.14159, 2) == 3.14
