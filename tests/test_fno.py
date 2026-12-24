"""F&O archive: parsing, build-up classification, chain stats against brute force, implied volatility, MWPL."""
import io
import zipfile
from datetime import date

import numpy as np
import pandas as pd

from mbi import fno, paths
from tests.conftest import weekdays

D = date(2026, 12, 18)
EXP = date(2026, 12, 29)
NEXT = date(2027, 1, 25)


def row(kind, sym, expiry, strike=0.0, opt="", close=0.0, prev=0.0, settle=None, und=100.0, oi=0, chg=0, vol=0, lot=100):
    return dict(kind=kind, symbol=sym, expiry=expiry, strike=strike, opt=opt, close=close, prev_close=prev,
                settle=close if settle is None else settle, und=und, oi=oi, oi_chg=chg, volume=vol, lot=lot)


def chain_rows(sigma=0.30, spot=100.0):
    """Strikes 90..110: calls and puts priced from Black-76 so the IV is known; OI shaped to give known walls."""
    T = (EXP - D).days / 365.0
    F = spot * np.exp(fno.RISK_FREE * T)
    K = np.arange(90.0, 115.0, 5.0)
    ce = fno.black76(np.full(K.shape, F), K, np.full(K.shape, T), np.full(K.shape, sigma), fno.RISK_FREE, True)
    pe = fno.black76(np.full(K.shape, F), K, np.full(K.shape, T), np.full(K.shape, sigma), fno.RISK_FREE, False)
    ce_oi, pe_oi = [100, 200, 300, 900, 100], [100, 800, 300, 100, 100]      # call wall at 105, put wall at 95
    out = []
    for k, c, p, co, po in zip(K, ce, pe, ce_oi, pe_oi):
        out.append(row("STO", "AAA", EXP, k, "CE", round(c, 4), und=spot, oi=co, chg=co // 10, vol=co))
        out.append(row("STO", "AAA", EXP, k, "PE", round(p, 4), und=spot, oi=po, chg=po // 10, vol=po))
    return out


def day_frame(extra=()):
    rows = [row("STF", "AAA", EXP, close=101.0, prev=100.0, und=100.0, oi=600, chg=100, vol=50),
            row("STF", "AAA", NEXT, close=102.0, prev=101.0, und=100.0, oi=400, chg=0, vol=10)] + chain_rows() + list(extra)
    return pd.DataFrame(rows)


def test_buildup_rollover_and_basis():
    a = fno.analyze_day(day_frame(), D).set_index("symbol").loc["AAA"]
    assert a["buildup"] == "LB" and abs(a["fut_ret_pct"] - 1.0) < 1e-6                        # price up, OI up
    assert abs(a["fut_oi_chg_pct"] - 100 / 900 * 100) < 1e-9
    assert a["rollover_pct"] == 40.0 and a["dte"] == 11 and a["kind"] == "stock"
    assert abs(a["basis_pct"] - 1.0) < 1e-6 and a["fut_oi"] == 1000


def test_all_four_buildups_and_deadband():
    def one(close, chg):
        f = pd.DataFrame([row("STF", "X", EXP, close=close, prev=100.0, oi=1000, chg=chg)])
        return fno.analyze_day(f, D).iloc[0]["buildup"]
    assert one(101, 100) == "LB" and one(99, 100) == "SB" and one(101, -100) == "SC" and one(99, -100) == "LU"
    assert one(100.01, 100) == "" and one(101, 1) == ""                            # too small to call


def test_chain_walls_pcr_and_max_pain_match_brute_force():
    a = fno.analyze_day(day_frame(), D).set_index("symbol").loc["AAA"]
    assert a["call_wall"] == 105 and a["put_wall"] == 95
    assert abs(a["pcr_oi"] - (100 + 800 + 300 + 100 + 100) / (100 + 200 + 300 + 900 + 100)) < 1e-9
    K = np.arange(90.0, 115.0, 5.0)
    ce, pe = np.array([100, 200, 300, 900, 100]), np.array([100, 800, 300, 100, 100])
    pain = [(np.maximum(k - K, 0) * ce).sum() + (np.maximum(K - k, 0) * pe).sum() for k in K]
    assert a["max_pain"] == K[int(np.argmin(pain))]
    assert a["opt_expiry"] == EXP and a["opt_dte"] == 11


def test_atm_iv_recovers_the_pricing_vol():
    a = fno.analyze_day(day_frame(), D).set_index("symbol").loc["AAA"]
    assert a["atm_strike"] == 100 and abs(a["atm_iv"] - 30.0) < 0.3
    assert abs(a["iv_skew"]) < 0.5                                                  # flat-vol world: no skew


def test_implied_vol_round_trip_and_bad_inputs():
    F, K, T = np.array([100.0, 100.0]), np.array([95.0, 110.0]), np.array([0.1, 0.5])
    for call in (True, False):
        px = fno.black76(F, K, T, np.array([0.22, 0.41]), 0.065, call)
        assert np.allclose(fno.implied_vol(px, F, K, T, call), [0.22, 0.41], atol=1e-4)
    assert np.isnan(fno.implied_vol(np.array([0.0]), np.array([100.0]), np.array([100.0]), np.array([0.1]), True)).all()
    assert np.isnan(fno.implied_vol(np.array([1.0]), np.array([100.0]), np.array([80.0]), np.array([0.1]), True)).all()  # below intrinsic


def test_expiry_day_uses_next_expiry_for_the_chain():
    rows = [row("STF", "AAA", D, close=100.0, prev=99.0, oi=500, chg=10), row("STF", "AAA", EXP, close=100.5, prev=99.5, oi=500, chg=10)]
    for k, oi in ((95.0, 50), (100.0, 80)):
        rows += [row("STO", "AAA", D, k, "PE", 1.0, oi=oi), row("STO", "AAA", EXP, k, "PE", 2.0, oi=oi * 2), row("STO", "AAA", EXP, k, "CE", 2.0, oi=oi)]
    a = fno.analyze_day(pd.DataFrame(rows), D).iloc[0]
    assert a["opt_expiry"] == EXP and a["put_oi"] == 260 and a["near_expiry"] == D


def _csv_zip(name, text):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr(name, text)
    return buf.getvalue()


def test_parse_bhav_slims_and_checks_the_date():
    head = ("TradDt,BizDt,Sgmt,Src,FinInstrmTp,FinInstrmId,ISIN,TckrSymb,SctySrs,XpryDt,FininstrmActlXpryDt,StrkPric,OptnTp,FinInstrmNm,OpnPric,HghPric,LwPric,"
            "ClsPric,LastPric,PrvsClsgPric,UndrlygPric,SttlmPric,OpnIntrst,ChngInOpnIntrst,TtlTradgVol,TtlTrfVal,TtlNbOfTxsExctd,SsnId,NewBrdLotQty,Rmks,Rsvd1,Rsvd2,Rsvd3,Rsvd4\n")
    line = lambda kind, sym, strike, opt, und, oi, vol: (f"2026-12-18,2026-12-18,FO,NSE,{kind},1,,{sym},,2026-12-29,2026-12-29,{strike},{opt},x,1,1,1,5,5,4,{und},5,{oi},1,{vol},1,1,F1,50,,,,,\n")  # noqa: E731
    text = head + line("STF", "AAA", "", "", 100, 10, 5) + line("STO", "AAA", 100, "CE", 100, 10, 5) + line("STO", "AAA", 400, "CE", 100, 10, 5) \
        + line("STO", "AAA", 100, "PE", 100, 0, 0) + line("XXX", "AAA", "", "", 100, 10, 5)
    df = fno.parse_bhav(_csv_zip("a.csv", text), D)
    assert len(df) == 2 and set(df["kind"].astype(str)) == {"STF", "STO"}          # far strike, dead row and unknown kind dropped
    try:
        fno.parse_bhav(_csv_zip("a.csv", text), date(2026, 12, 17))
    except ValueError as e:
        assert "dated" in str(e)
    else:
        raise AssertionError("mis-dated file accepted")


PART = ('"Participant wise Open Interest (no. of contracts) in Equity Derivatives as on Dec 18, 2026",,,,,,,,,,,,,,\r\n'
        "Client Type,Future Index Long,Future Index Short,Future Stock Long,Future Stock Short,Option Index Call Long,Option Index Put Long,"
        "Option Index Call Short,Option Index Put Short,Option Stock Call Long,Option Stock Put Long,Option Stock Call Short,Option Stock Put Short,"
        "Total Long Contracts,Total Short Contracts\r\n"
        "Client,10,20,30,40,1,2,3,4,5,6,7,8,100,200\r\nDII,1,2,3,4,1,1,1,1,1,1,1,1,9,9\r\nFII,46339,141284,3490070,2767288,1,2,3,4,5,6,7,8,5,5\r\n"
        "Pro,1,1,1,1,1,1,1,1,1,1,1,1,1,1\r\nTOTAL,1,1,1,1,1,1,1,1,1,1,1,1,1,1\r\n")


def test_parse_participant_and_mwpl_ban():
    p = fno.parse_participant(PART.encode(), PART.encode(), D)
    fii = p[p["client"] == "FII"].iloc[0]
    assert fii["oi_fi_long"] == 46339 and fii["oi_fi_short"] == 141284 and fii["v_fi_long"] == 46339 and set(p["client"]) >= {"FII", "DII", "Pro", "Client"}
    mw = ("Date, ISIN, Scrip Name, NSE Symbol, MWPL, Open Interest, Future Equivalent Open Interest, Limit for Next Day\r\n"
          "18-DEC-2026,INE1,AAA LTD,AAA,1000,900,950,No Fresh Positions\r\n18-DEC-2026,INE2,BBB LTD,BBB,1000,100,200,1000\r\n")
    df = fno.parse_mwpl(_csv_zip("m.csv", mw), b"Securities in Ban For Trade Date 18-DEC-2026:\n1,AAA\n", D).set_index("symbol")
    assert df.loc["AAA", "usage_pct"] == 95.0 and bool(df.loc["AAA", "banned"]) and not bool(df.loc["BBB", "banned"])
    assert not fno.parse_mwpl(_csv_zip("m.csv", mw), b"No securities in ban", D)["banned"].any()
    old = ("Date, ISIN, Scrip Name, NSE Symbol, MWPL, Open Interest, Limit for Next Day\r\n"
           "02-JAN-2025,INE1,AAA LTD,AAA,1000,900,No Fresh Positions\r\n")
    assert fno.parse_mwpl(_csv_zip("m.csv", old), None, D).iloc[0]["usage_pct"] == 90.0     # pre-Oct-2025 files: raw OI


def test_build_is_incremental_and_chain_export_works(data_env):
    days = weekdays(date(2026, 12, 14), 3)
    for d in days:
        f = day_frame()
        f["kind"], f["symbol"], f["opt"] = f["kind"].astype("category"), f["symbol"].astype("category"), f["opt"].astype("category")
        fno.write_day("bhav", d, f)
    first = fno.write_day("bhav", days[0], day_frame().assign(oi=-1))               # never overwritten
    assert (fno.read_day("bhav", days[0])["oi"] >= 0).all() and first is None
    assert fno.build() == {"sessions": 3, "new": 3} and fno.build() == {"sessions": 3, "new": 0}
    assert paths.fno_table_file().exists() and (paths.fno_dir() / "fno_latest.json").exists()
    h = fno.symbol_history("AAA", 10)
    assert len(h["dates"]) == 3 and h["buildup"][-1] == "LB"
    c = fno.chain("AAA")
    assert c["expiry"] == EXP.isoformat() and c["max_pain"] is not None and len(c["strikes"]) == 5 and len(c["term"]) == 2
    assert fno.chain("NOPE")["strikes"] == []


def test_screener_fields_follow_the_latest_session(data_env):
    from mbi import store
    store.atomic_write_json(paths.fno_dir() / "fno_latest.json", {"date": "2026-12-18", "stocks": [
        {"symbol": "AAA", "fut_oi_val_cr": 500.0, "fut_oi_chg_pct": 4.0, "oi_chg_5d_pct": 9.0, "buildup": "LB", "pcr_oi": 1.4, "atm_iv": 22.0,
         "iv_pctile": 80.0, "carry_ann_pct": 9.0, "mwpl_usage_pct": 96.0, "banned": True}]})
    out = fno.screener_fields(["AAA", "ZZZ"], date(2026, 12, 18))
    assert out["in_fno"]["AAA"] == 1 and out["in_fno"]["ZZZ"] == 0 and out["fno_long_buildup"]["AAA"] == 1 and out["fno_short_buildup"]["AAA"] == 0
    assert out["fno_banned"]["AAA"] == 1 and out["fno_mwpl_pct"]["AAA"] == 96 and out["fno_long_buildup"].isna()["ZZZ"]
    stale = fno.screener_fields(["AAA"], date(2026, 12, 21))             # F&O file is for another session: say nothing
    assert stale["in_fno"].isna().all()
    from mbi import screener
    assert set(fno.FIELD_KEYS) <= {f["key"] for f in screener.FIELDS}


def _days_table(near_expiries, oi):
    rows = []
    for i, (ne, o) in enumerate(zip(near_expiries, oi)):
        r = {c: np.nan for c in fno.DAILY_COLUMNS}
        r.update(date=date(2026, 12, 1 + i), symbol="AAA", kind="stock", fut_oi=o, near_expiry=ne, spot=100.0, atm_iv=20.0 + i, lot=1,
                 fut_close=100.0, fut_ret_pct=0.0, fut_oi_chg=0, fut_oi_chg_pct=0.0, fut_oi_val_cr=1.0, buildup="")
        rows.append(r)
    return pd.DataFrame(rows)


def test_five_day_oi_change_is_withheld_across_an_expiry(data_env):
    import json
    same = _days_table([date(2026, 12, 29)] * 7, [100, 100, 100, 100, 100, 100, 110])
    fno.write_outputs(same)
    r = json.loads((paths.fno_dir() / "fno_latest.json").read_text())["stocks"][0]
    assert r["oi_chg_5d_pct"] == 10.0
    crossed = _days_table([date(2026, 11, 24)] * 3 + [date(2026, 12, 29)] * 4, [200, 200, 200, 100, 100, 100, 100])
    fno.write_outputs(crossed)
    assert json.loads((paths.fno_dir() / "fno_latest.json").read_text())["stocks"][0]["oi_chg_5d_pct"] is None


def test_transient_download_failure_is_not_archived_as_no_ban():
    from mbi.nse_client import NSEError, NSENotFound

    class C:
        def __init__(self, ban_exc): self.ban_exc = ban_exc
        def get(self, url, *, kind="json", **kw):
            if "combineoi" in url:
                return _csv_zip("m.csv", "Date, ISIN, Scrip Name, NSE Symbol, MWPL, Open Interest, Limit for Next Day\r\n18-DEC-2026,INE1,A,AAA,1000,900,x\r\n")
            raise self.ban_exc
    assert fno.fetch_mwpl(C(NSENotFound("404")), D)["banned"].tolist() == [False]       # no ban file at all: nobody banned
    try:
        fno.fetch_mwpl(C(NSEError("HTTP 500")), D)
    except NSEError:
        pass
    else:
        raise AssertionError("a 500 on the ban file must fail the day so it is retried")


def test_mwpl_from_another_session_is_not_joined(data_env):
    import json
    t = _days_table([date(2026, 12, 29)] * 7, [100] * 7)
    fno.write_day("mwpl", date(2026, 12, 6), pd.DataFrame([{"symbol": "AAA", "mwpl": 1000.0, "oi": 900.0, "fut_eq_oi": 900.0, "limit": "x",
                                                         "usage_pct": 90.0, "banned": True, "date": date(2026, 12, 6)}]))
    fno.write_outputs(t)
    js = json.loads((paths.fno_dir() / "fno_latest.json").read_text())
    assert "mwpl_usage_pct" not in js["stocks"][0] or js["stocks"][0]["mwpl_usage_pct"] is None and js["mwpl_date"] is None


def test_index_rows_keep_every_key_even_when_all_null(data_env):
    import json
    t = _days_table([date(2026, 12, 29)] * 7, [100] * 7).assign(kind="index", symbol="NIFTY")
    t["pcr_oi"] = np.nan
    fno.write_outputs(t)
    row = json.loads((paths.fno_dir() / "fno_latest.json").read_text())["indices"][0]
    assert "pcr_oi" in row and row["pcr_oi"] is None
