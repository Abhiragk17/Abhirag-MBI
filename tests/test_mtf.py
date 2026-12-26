import io
import zipfile
from datetime import date

import numpy as np
import pandas as pd
import pytest

from mbi import mtf


def make_zip(total_lakh: float = 300.0, stamped: str = "23-DEC-2026") -> bytes:
    text = (f"SEBI REPORT AS ON Reporting date {stamped},,,\n,,,\nSr.No.,Particulars,Rs. In Lakhs ,\n"
            f"1,Open,250.00,\n2,New,100.00,\n3,Closed,50.00,\n4,Net,{total_lakh:.2f},\n,,,\n"
            "Symbol,Name,Qty Fin,Amt Fin\nAAA,A LTD,10,100.00\nBBB,B LTD,20,200.00\n,,,\n * rounded,,,\n")
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("mrg_trading_final_23122026.csv", text)
    return buf.getvalue()


def test_parse_converts_lakh_to_crore_and_keeps_totals():
    df = mtf.parse_mtf(make_zip(), date(2026, 12, 23))
    assert list(df["symbol"]) == ["AAA", "BBB"]
    assert list(df["amt_cr"]) == [1.0, 2.0]
    assert df["book_cr"].iloc[0] == 3.0 and df["new_cr"].iloc[0] == 1.0


@pytest.mark.parametrize("content", [make_zip(stamped="22-DEC-2026"), make_zip(total_lakh=900.0)])
def test_parse_rejects_wrong_date_or_totals(content):
    with pytest.raises(ValueError):
        mtf.parse_mtf(content, date(2026, 12, 23))


def test_revised_file_reads_the_corrected_right_hand_table():
    text = ("SEBI REPORT AS ON 23-DEC-2026,,,,,,,,,\n"
            ",1,Open,0.00,,,,1,Open,250.00\n,2,New,0.00,,,,2,New,100.00\n"
            ",3,Closed,0.00,,,,3,Closed,50.00\n,4,Net,0.00,,,,4,Net,300.00\n"
            "Symbol,Name,Qty,Amt,,,Symbol,Name,Qty,Amt\n"
            ",,,,,,AAA,A LTD,10,100.00\n * rounded,,,,,,BBB,B LTD,20,200.00\n")
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("mrg_trading_final_23122026.csv", text)
    df = mtf.parse_mtf(buf.getvalue(), date(2026, 12, 23))
    assert list(df["amt_cr"]) == [1.0, 2.0] and df["book_cr"].iloc[0] == 3.0


def day(open_cr: float, book_cr: float, d: date) -> pd.DataFrame:
    return pd.DataFrame({"date": d, "symbol": ["AAA"], "qty": 1.0, "amt_cr": book_cr, "open_cr": open_cr,
                         "new_cr": 0.0, "closed_cr": 0.0, "book_cr": book_cr})


def test_a_day_that_contradicts_both_neighbours_is_suspect(data_env):
    days = [date(2026, 4, n) for n in (27, 28, 29, 30)]
    for d, (o, b) in zip(days, [(100, 100), (100, 101), (110, 111), (101, 102)]):
        mtf.write_day(d, day(o, b, d))
    assert mtf.suspect_dates() == {days[2]}


def test_revision_is_kept_beside_the_first_download(data_env, monkeypatch):
    d = date(2026, 4, 27)
    mtf.write_day(d, day(100, 100, d))
    monkeypatch.setattr(mtf, "fetch_mtf", lambda client, x: day(100, 105, x))
    assert mtf.check_revisions(None, [d]) == 1
    assert list(mtf.load_mtf([d])["amt_cr"]) == [105]
    assert list(pd.read_parquet(mtf.paths.mtf_daily_file(d))["amt_cr"]) == [100]
    assert mtf.check_revisions(None, [d]) == 0


def test_raw_day_is_never_overwritten(data_env):
    d = date(2026, 12, 23)
    mtf.write_day(d, mtf.parse_mtf(make_zip(), d))
    changed = mtf.parse_mtf(make_zip(), d).assign(amt_cr=99.0)
    mtf.write_day(d, changed)
    assert list(mtf.load_mtf([d])["amt_cr"]) == [1.0, 2.0]


def frames(n: int = 30):
    idx = pd.bdate_range("2026-01-01", periods=n)
    c = pd.DataFrame({"UP": 100.0, "TINY": 100.0}, index=idx)
    v = pd.DataFrame(1_000_000.0, index=idx, columns=c.columns)        # Rs 10 cr a day
    amt = pd.DataFrame({"UP": np.linspace(10, 39, n), "TINY": 0.5}, index=idx)
    return amt, c, v


def test_metrics_changes_days_and_flag():
    amt, c, v = frames()
    out = mtf.metrics(amt, c, v, pd.Series({"UP": 1000.0, "TINY": 1000.0}))
    assert out["mtf_amt_cr"]["UP"] == 39
    assert np.isclose(out["mtf_chg_5d_pct"]["UP"], (39 / 34 - 1) * 100)
    assert np.isclose(out["mtf_days"]["UP"], 3.9)
    assert np.isclose(out["mtf_pct_mcap"]["UP"], 3.9)
    assert out["mtf_up_price_flat"]["UP"] == 1 and np.isnan(out["mtf_up_price_flat"]["TINY"])
    assert np.isnan(out["mtf_chg_5d_pct"]["TINY"])      # starting book under Rs 1 cr


def test_metrics_use_the_latest_file_without_looking_ahead_and_expire():
    amt, c, v = frames()
    late = amt.copy()
    late.iloc[-1] = np.nan                              # today's file not published yet
    c.iloc[-1] = 500.0
    out = mtf.metrics(late, c, v)
    assert out["mtf_amt_cr"]["UP"] == 38
    assert out["mtf_up_price_flat"]["UP"] == 1          # today's price jump is after the file's date
    stale = amt.copy()
    stale.iloc[-(mtf.MAX_AGE + 1):] = np.nan
    assert mtf.metrics(stale, c, v)["mtf_amt_cr"].isna().all()
