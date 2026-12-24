"""Security master and surveillance archive: parsing, ASM staleness guard, circuit-hit detection."""
import re
from datetime import date

import numpy as np
import pandas as pd

from mbi import paths, securities, store
from mbi.nse_client import NSENotFound
from tests.conftest import weekdays

QUOTE = {"equityResponse": [{
    "metaData": {"isinCode": "INE002A01018"},
    "tradeInfo": {"issuedSize": 1000000, "totalMarketCap": 2.0e9, "ffmc": 5.0e8, "faceValue": 10, "impactCost": 0.04,
                  "applicableMargin": 12.5},
    "secInfo": {"macro": "Energy", "sector": "Oil Gas & Consumable Fuels", "industryInfo": "Petroleum Products",
                "basicIndustry": "Refineries & Marketing", "listingDate": "29-Nov-1995 00:00:00", "indexList": ["NIFTY 50", "NIFTY 500"]},
}]}

SEC_LIST = (b"Symbol,Series,Security Name,Band,Remarks\n"
            b"AAA,EQ,AAA LTD,20,-\nBBB,BE,BBB LTD,5,GSM STAGE - II\nCCC,EQ,CCC LTD,No Band,-\nDDD,BZ,DDD LTD,2,GSM STAGE - 0\n")


def test_parse_quote_keeps_free_float_factor_and_classification():
    r = securities.parse_quote(QUOTE, "reliance")
    assert r["symbol"] == "RELIANCE" and r["ff_factor"] == 0.25 and r["mcap_cr"] == 200.0 and r["ffmc_cr"] == 50.0
    assert r["sector"] == "Oil Gas & Consumable Fuels" and r["basic_industry"] == "Refineries & Marketing"
    assert r["indices"] == "NIFTY 50;NIFTY 500" and r["listing_date"] == "1995-11-29"
    assert securities.parse_quote({"equityResponse": []}, "X") is None
    assert securities.parse_quote({"equityResponse": [{"tradeInfo": {"issuedSize": 0}}]}, "X") is None


def test_parse_sec_list_band_series_and_gsm():
    df = securities.parse_sec_list(SEC_LIST, date(2026, 12, 18)).set_index("symbol")
    assert df.loc["AAA", "band_pct"] == 20 and np.isnan(df.loc["CCC", "band_pct"])        # "No Band" -> NaN
    assert df.loc["BBB", "gsm_stage"] == "II" and df.loc["DDD", "gsm_stage"] == "0" and pd.isna(df.loc["AAA", "gsm_stage"])
    assert not df["asm_known"].any()          # history never claims "not on the ASM list"


def test_asm_is_ignored_when_stamped_for_another_day():
    js = {"longterm": {"data": [{"symbol": "AAA", "asmSurvIndicator": "Stage III", "asmTime": "17-Dec-2026"}]},
          "shortterm": {"data": []}}
    assert securities.parse_asm(js, date(2026, 12, 18)) is None
    js["longterm"]["data"][0]["asmTime"] = "18-Dec-2026"
    js["shortterm"]["data"] = [{"symbol": "AAA", "asmSurvIndicator": "Stage II", "asmTime": "18-Dec-2026"}]
    assert securities.parse_asm(js, date(2026, 12, 18)) == {"AAA": {"lt": 3, "st": 2}}


def test_circuit_hits_use_previous_close_band_and_tick():
    idx = pd.bdate_range("2026-01-01", periods=3)
    prev = pd.DataFrame({"U": [100.0, 100.0, 100.0], "L": [100.0, 100.0, 100.0], "N": [100.0, 100.0, 100.0]}, index=idx)
    close = pd.DataFrame({"U": [105.0, 110.0, 120.0], "L": [95.0, 90.0, 80.0], "N": [105.0, 99.0, 100.0]}, index=idx)
    band = pd.DataFrame({"U": [5.0, 10.0, 20.0], "L": [5.0, 10.0, 20.0], "N": [10.0, 10.0, 0.0]}, index=idx)
    up, lo = securities.circuit_hits(close, prev, band)
    assert up["U"].all() and lo["L"].all() and not up["N"].any() and not lo["N"].any()
    assert not lo["U"].any() and not up["L"].any()


def test_surveillance_sync_archives_and_flags(data_env):
    days = weekdays(date(2026, 12, 14), 3)
    for d in days:
        store.atomic_write_parquet(paths.prices_daily_file(d), pd.DataFrame({"symbol": ["AAA"]}))

    class C:
        def __init__(self): self.calls = []
        def get(self, url, *, kind="json", **kw):
            self.calls.append(url)
            if "reportASM" in url:
                return {"longterm": {"data": [{"symbol": "AAA", "asmSurvIndicator": "Stage I", "asmTime": days[-1].strftime("%d-%b-%Y")}]}, "shortterm": {"data": []}}
            if "reportGSM" in url:
                return [{"symbol": "CCC", "gsmStage": "IV", "gsmTime": days[-1].strftime("%d-%b-%Y") + " 08:00:00"}]
            if days[1].strftime("%d%m%Y") in url:
                raise NSENotFound("404")
            return SEC_LIST

    c = C()
    assert securities.sync_surveillance(c, start=days[0]) == {"fetched": 2, "missing": 1, "failed": 0}
    last = securities.load_surveillance([days[-1]]).set_index("symbol")
    assert last.loc["AAA", "asm_lt"] == 1 and last.loc["BBB", "asm_lt"] == 0 and last["asm_known"].all() and last.loc["CCC", "gsm_stage"] == "IV"
    first = securities.load_surveillance([days[0]])
    assert not first["asm_known"].any() and first["asm_lt"].isna().all()   # backfilled day: ASM unknown, not "none"

    close = pd.DataFrame({"AAA": [100.0, 100.0, 100.0]}, index=pd.DatetimeIndex(pd.to_datetime(days)))
    out = securities.screener_fields(["AAA", "BBB", "CCC", "ZZZ"], days, close, close.shift(1).fillna(100.0))
    assert out["t2t"]["BBB"] == 1 and out["t2t"]["AAA"] == 0 and out["gsm_flag"]["BBB"] == 1 and out["gsm_flag"]["AAA"] == 0
    assert out["asm_lt_stage"]["AAA"] == 1 and out["surveilled"]["AAA"] == 1 and out["surveilled"]["CCC"] == 1
    assert out["band_pct"]["AAA"] == 20 and out["band_pct"]["CCC"] == 0 and np.isnan(out["band_pct"]["ZZZ"])


def test_mcap_uses_latest_raw_close_and_snapshot(data_env):
    snap = pd.DataFrame([securities.parse_quote(QUOTE, "AAA")])
    securities._save_snapshot(snap)
    close = pd.DataFrame({"AAA": [1900.0, 2000.0]}, index=pd.bdate_range("2026-12-17", periods=2))
    out = securities.screener_fields(["AAA"], [], close, close)
    assert out["mcap_cr"]["AAA"] == 1000000 * 2000.0 / 1e7 and out["ff_pct"]["AAA"] == 25.0
    assert out["ffmc_cr"]["AAA"] == out["mcap_cr"]["AAA"] * 0.25


def test_field_specs_are_registered_in_the_screener():
    from mbi import screener
    keys = {f["key"] for f in screener.FIELDS}
    assert set(securities.FIELD_KEYS) <= keys and len(securities.FIELD_KEYS) == len(set(securities.FIELD_KEYS))


def _surv(d, rows):
    df = pd.DataFrame(rows, columns=["symbol", "series", "band_pct", "gsm_stage", "asm_lt", "asm_st", "asm_known"])
    df["date"] = d
    return df


def test_circuit_uses_the_previous_sessions_band_file(data_env):
    days = weekdays(date(2026, 12, 14), 3)
    # sec_list of D-1 says 5% for the next session; D's own file (published after the close) already says 20%
    for d, band in zip(days, (5.0, 5.0, 20.0)):
        securities.write_surveillance_day(d, _surv(d, [("AAA", "EQ", band, None, np.nan, np.nan, False)]))
    ts = pd.DatetimeIndex(pd.to_datetime(days))
    close = pd.DataFrame({"AAA": [100.0, 100.0, 105.0]}, index=ts)
    prev = pd.DataFrame({"AAA": [100.0, 100.0, 100.0]}, index=ts)
    out = securities.screener_fields(["AAA"], days, close, prev)
    assert out["upper_circuit"]["AAA"] == 1          # +5% on a day whose band was 5% (same-day file would say 20% and miss it)
    assert out["band_pct"]["AAA"] == 20              # the band in force for the next session


def test_asm_empty_or_renamed_response_is_unknown_not_none():
    assert securities.parse_asm({}, D := date(2026, 12, 18)) is None
    assert securities.parse_asm({"longterm": {"rows": []}, "shortterm": {"rows": []}}, D) is None
    assert securities.parse_asm({"longterm": {"data": []}, "shortterm": {"data": []}}, D) is None
    stale = [{"symbol": "AAA", "gsmStage": "I", "gsmTime": "17-Dec-2026 08:00:00"}]
    assert securities.parse_gsm(stale, D) is None and securities.parse_gsm([], D) is None
    assert securities.parse_gsm([{**stale[0], "gsmTime": "18-Dec-2026 08:00:00"}], D) == {"AAA": "I"}


def test_surveillance_fields_stay_empty_when_the_archive_lags_the_screener(data_env):
    days = weekdays(date(2026, 12, 14), 3)
    securities.write_surveillance_day(days[0], _surv(days[0], [("AAA", "BE", 5.0, "II", 1.0, 0.0, True)]))
    ts = pd.DatetimeIndex(pd.to_datetime(days))
    close = pd.DataFrame({"AAA": [100.0, 100.0, 105.0]}, index=ts)
    out = securities.screener_fields(["AAA"], days, close, close.shift(1))
    assert out["t2t"].isna().all() and out["upper_circuit"].isna().all() and out["surveilled"].isna().all()


def test_surveilled_is_unknown_without_asm_and_zero_with_it(data_env):
    d = date(2026, 12, 18)
    securities.write_surveillance_day(d, _surv(d, [("AAA", "EQ", 20.0, None, np.nan, np.nan, False), ("BBB", "BE", 5.0, None, np.nan, np.nan, False)]))
    ts = pd.DatetimeIndex([pd.Timestamp(d)])
    close = pd.DataFrame({"AAA": [100.0], "BBB": [100.0]}, index=ts)
    out = securities.screener_fields(["AAA", "BBB"], [d], close, close)
    assert np.isnan(out["surveilled"]["AAA"]) and out["surveilled"]["BBB"] == 1     # BE is T2T whatever ASM says
    securities.paths.surveillance_daily_file(d).unlink()
    securities.write_surveillance_day(d, _surv(d, [("AAA", "EQ", 20.0, None, 0.0, 0.0, True)]))
    assert securities.screener_fields(["AAA"], [d], close[["AAA"]], close[["AAA"]])["surveilled"]["AAA"] == 0


def test_refresh_snapshot_stubs_missing_symbols_and_spreads_the_refresh(data_env):
    from datetime import datetime, timedelta

    class Q:
        def __init__(self): self.calls = []
        def get(self, url, *, params=None, **kw):
            self.calls.append(params["symbol"])
            return {"equityResponse": []} if params["symbol"] == "GHOST" else QUOTE

    c = Q()
    now = datetime(2026, 12, 21, 10, 0)
    r = securities.refresh_snapshot(c, [("GHOST", "EQ"), ("AAA", "EQ"), ("BBB", "EQ")], now=now, max_calls=10)
    assert r == {"fetched": 2, "missing": 1, "failed": 0}
    c2 = Q()
    securities.refresh_snapshot(c2, [("GHOST", "EQ"), ("AAA", "EQ")], now=now + timedelta(days=1), max_calls=10)
    assert c2.calls == []                                   # the stub ages like a real row: no re-asking every run
    c3 = Q()
    securities.refresh_snapshot(c3, [("GHOST", "EQ"), ("AAA", "EQ"), ("BBB", "EQ")], now=now + timedelta(days=30), max_calls=2)
    assert len(c3.calls) == 2                               # the per-run budget is honoured


def test_market_cap_is_withheld_when_the_snapshot_predates_a_split(data_env):
    securities._save_snapshot(pd.DataFrame([securities.parse_quote(QUOTE, "AAA")]))        # implied price 2000 at fetch
    ts = pd.bdate_range("2026-12-17", periods=2)
    out = securities.screener_fields(["AAA"], [], pd.DataFrame({"AAA": [1000.0, 1000.0]}, index=ts), pd.DataFrame({"AAA": [1000.0, 1000.0]}, index=ts))
    assert np.isnan(out["mcap_cr"]["AAA"]) and np.isnan(out["ffmc_cr"]["AAA"])           # 1:2 split since the snapshot: share count is stale
