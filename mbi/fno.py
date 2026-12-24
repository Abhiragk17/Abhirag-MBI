"""F&O archive and analytics: futures OI build-up, option chain (PCR, max pain, OI walls), implied volatility,
participant positioning and the MWPL / ban watch.

Sources (all NSE archives, one file per session, history back to at least 2023):

* ``BhavCopy_NSE_FO`` (UDiFF): every futures and options contract. Open interest is in *shares* (divide by the lot
  size for lots). Archived slim (active contracts only, options within +/-60% of the underlying), never overwritten.
* ``fao_participant_oi`` / ``fao_participant_vol``: FII, DII, Pro and Client long / short positions.
* ``combineoi`` (MWPL, market-wide position limit) and ``fo_secban``: how close each stock is to the ban.

Everything derived (``fno_daily.parquet`` and the JSON the web app reads) is rebuilt offline from the archive by
``build()``; nothing here feeds breadth or the classifier.

Definitions
* Build-up (futures, all expiries): price up + OI up = long build-up (LB); price down + OI up = short build-up (SB);
  price up + OI down = short covering (SC); price down + OI down = long unwinding (LU). Price is the near-month future's
  close vs its previous close.
* PCR = put OI / call OI on the nearest option expiry that still has a trading day left.
* Max pain = the strike where option writers' total payout is smallest (computed from open interest).
* Call wall / put wall = the strike above (below) spot with the most call (put) OI: where writers are concentrated.
* ATM IV is solved from the at-the-money call and put (Black-76, forward from put-call parity, 6.5% rate).
"""
from __future__ import annotations

import io
import logging
import math
import zipfile
from datetime import date, datetime
from typing import Any

import numpy as np
import pandas as pd

from . import paths, store
from .nse_client import NSEClient, NSEError, NSENotFound
from .status import now_iso

log = logging.getLogger(__name__)

A = "https://nsearchives.nseindia.com"
BHAV_URL = A + "/content/fo/BhavCopy_NSE_FO_0_0_0_{ymd}_F_0000.csv.zip"
PART_OI_URL = A + "/content/nsccl/fao_participant_oi_{dmy}.csv"
PART_VOL_URL = A + "/content/nsccl/fao_participant_vol_{dmy}.csv"
MWPL_URL = A + "/archives/nsccl/mwpl/combineoi_{dmy}.zip"
BAN_URL = A + "/archives/fo/sec_ban/fo_secban_{dmy}.csv"

RETRY_LOOKBACK_DAYS = 10
RISK_FREE = 0.065
STRIKE_BAND = (0.4, 1.6)          # options kept in the archive: strike within this band of the underlying
BUILDUP_MIN_RET = 0.05            # % : price moves smaller than this are not classified
BUILDUP_MIN_OI = 0.25             # % : OI changes smaller than this are not classified
NEAR_BAN = 80.0                   # MWPL usage % shown as "near ban"
BUILDUP_LABEL = {"LB": "Long build-up", "SB": "Short build-up", "SC": "Short covering", "LU": "Long unwinding"}
PARTICIPANTS = ["Client", "DII", "FII", "Pro"]

BHAV_COLUMNS = ["kind", "symbol", "expiry", "strike", "opt", "close", "prev_close", "settle", "und", "oi", "oi_chg", "volume", "lot"]
DAILY_COLUMNS = [
    "date", "symbol", "kind", "lot", "spot", "fut_close", "fut_ret_pct", "fut_oi", "fut_oi_chg", "fut_oi_chg_pct", "fut_oi_val_cr",
    "fut_vol", "near_expiry", "next_expiry", "dte", "rollover_pct", "basis_pct", "carry_ann_pct", "buildup",
    "opt_expiry", "opt_dte", "call_oi", "put_oi", "call_oi_chg", "put_oi_chg", "pcr_oi", "pcr_vol", "pcr_oi_all", "max_pain",
    "call_wall", "put_wall", "call_wall_oi", "put_wall_oi", "call_add_strike", "put_add_strike", "atm_strike", "atm_iv", "iv_skew",
]


# --------------------------------------------------------------------------- parsing

def parse_bhav(content: bytes, d: date) -> pd.DataFrame:
    """One session's F&O file, slimmed: active contracts only, options within STRIKE_BAND of the underlying."""
    with zipfile.ZipFile(io.BytesIO(content)) as z:
        raw = pd.read_csv(z.open(next(n for n in z.namelist() if n.lower().endswith(".csv"))))
    raw.columns = [c.strip() for c in raw.columns]
    stamped = pd.to_datetime(raw["TradDt"], errors="coerce").dt.date.dropna()
    if len(stamped) and (stamped != d).any():  # a stale or mis-dated file must not be archived under d for good
        raise ValueError(f"F&O file for {d} is dated {sorted(set(stamped))[0]}")
    df = pd.DataFrame({
        "kind": raw["FinInstrmTp"].astype(str).str.strip(), "symbol": raw["TckrSymb"].astype(str).str.strip().str.upper(),
        "expiry": pd.to_datetime(raw["XpryDt"], errors="coerce").dt.date, "strike": raw["StrkPric"].fillna(0).astype("float32"),
        "opt": raw["OptnTp"].fillna("").astype(str).str.strip(),
        "close": raw["ClsPric"].astype("float32"), "prev_close": raw["PrvsClsgPric"].astype("float32"),
        "settle": raw["SttlmPric"].astype("float32"), "und": raw["UndrlygPric"].astype("float32"),
        "oi": raw["OpnIntrst"].fillna(0).astype("int64"), "oi_chg": raw["ChngInOpnIntrst"].fillna(0).astype("int64"),
        "volume": raw["TtlTradgVol"].fillna(0).astype("int64"), "lot": raw["NewBrdLotQty"].fillna(0).astype("int32"),
    })
    df = df[df["kind"].isin(["STF", "IDF", "STO", "IDO"]) & df["expiry"].notna() & ((df["oi"] > 0) | (df["volume"] > 0))]
    is_opt = df["kind"].isin(["STO", "IDO"])
    lo, hi = STRIKE_BAND
    far = is_opt & (df["und"] > 0) & ((df["strike"] < lo * df["und"]) | (df["strike"] > hi * df["und"]))
    df = df[~far].sort_values(["kind", "symbol", "expiry", "opt", "strike"]).reset_index(drop=True)
    for c in ("kind", "symbol", "opt"):
        df[c] = df[c].astype("category")
    return df[BHAV_COLUMNS]


_PART_COLS = ["client", "fi_long", "fi_short", "fs_long", "fs_short", "oic_long", "oip_long", "oic_short", "oip_short",
              "osc_long", "osp_long", "osc_short", "osp_short", "tot_long", "tot_short"]


def _parse_participant_file(content: bytes, prefix: str) -> pd.DataFrame:
    raw = pd.read_csv(io.BytesIO(content), skiprows=1, header=None, skipinitialspace=True, dtype=str).iloc[1:]
    raw = raw.iloc[:, :len(_PART_COLS)]
    raw.columns = _PART_COLS[:raw.shape[1]]
    raw["client"] = raw["client"].astype(str).str.strip()
    raw = raw[raw["client"].str.upper().isin([p.upper() for p in PARTICIPANTS + ["TOTAL"]])]
    out = pd.DataFrame({"client": raw["client"].map(lambda c: "Total" if c.upper() == "TOTAL" else next(p for p in PARTICIPANTS if p.upper() == c.upper()))})
    for c in _PART_COLS[1:raw.shape[1]]:
        out[f"{prefix}{c}"] = pd.to_numeric(raw[c].astype(str).str.replace(",", "").str.strip(), errors="coerce").to_numpy()
    return out.reset_index(drop=True)


def parse_participant(oi: bytes, vol: bytes | None, d: date) -> pd.DataFrame:
    """FII / DII / Pro / Client positions: ``oi_*`` open contracts, ``v_*`` traded contracts (NaN when the volume file is missing)."""
    df = _parse_participant_file(oi, "oi_")
    if vol is not None:
        try:
            df = df.merge(_parse_participant_file(vol, "v_"), on="client", how="left")
        except Exception as e:  # noqa: BLE001 - the volume file is a bonus
            log.warning("participant volume file unreadable for %s: %s", d, e)
    df["date"] = d
    return df


def parse_mwpl(content: bytes, ban: bytes | None, d: date) -> pd.DataFrame:
    """MWPL usage per F&O stock and the ban flag. ``usage_pct`` = future-equivalent OI / MWPL."""
    with zipfile.ZipFile(io.BytesIO(content)) as z:
        raw = pd.read_csv(z.open(next(n for n in z.namelist() if n.lower().endswith(".csv"))), skipinitialspace=True)
    raw.columns = [str(c).strip() for c in raw.columns]
    num = lambda c: pd.to_numeric(raw[c], errors="coerce")  # noqa: E731
    # Before Oct 2025 NSE measured usage on raw open interest and the file has no future-equivalent column.
    fut_eq = "Future Equivalent Open Interest" if "Future Equivalent Open Interest" in raw.columns else "Open Interest"
    df = pd.DataFrame({"symbol": raw["NSE Symbol"].astype(str).str.strip().str.upper(), "mwpl": num("MWPL"),
                       "oi": num("Open Interest"), "fut_eq_oi": num(fut_eq),
                       "limit": raw["Limit for Next Day"].astype(str).str.strip()})
    df["usage_pct"] = (df["fut_eq_oi"] / df["mwpl"].where(df["mwpl"] > 0) * 100).round(2)
    banned: set[str] = set()
    if ban:
        for line in ban.decode("utf-8", errors="replace").splitlines()[1:]:
            parts = [p.strip() for p in line.split(",")]
            if len(parts) >= 2 and parts[0].isdigit():
                banned.add(parts[1].upper())
    df["banned"] = df["symbol"].isin(banned)
    df["date"] = d
    return df.drop_duplicates("symbol").reset_index(drop=True)


# --------------------------------------------------------------------------- archive

def archived_dates(kind: str = "bhav") -> list[date]:
    root = paths.fno_dir() / kind
    if not root.exists():
        return []
    out = []
    for p in root.glob("*/*.parquet"):
        try:
            out.append(date.fromisoformat(p.stem))
        except ValueError:
            continue
    return sorted(out)


def write_day(kind: str, d: date, df: pd.DataFrame) -> None:
    """Raw days are never overwritten: a second write for the same session is ignored."""
    p = paths.fno_daily_file(kind, d)
    if not p.exists():
        store.atomic_write_bytes(p, _parquet_bytes(df))


def _parquet_bytes(df: pd.DataFrame) -> bytes:
    buf = io.BytesIO()
    df.to_parquet(buf, index=False, compression="zstd", compression_level=9)
    return buf.getvalue()


def read_day(kind: str, d: date) -> pd.DataFrame | None:
    p = paths.fno_daily_file(kind, d)
    return pd.read_parquet(p) if p.exists() else None


def fetch_bhav(client: NSEClient, d: date) -> pd.DataFrame | None:
    try:
        return parse_bhav(client.get(BHAV_URL.format(ymd=d.strftime("%Y%m%d")), kind="bytes"), d)
    except NSENotFound:
        return None


def _get_optional(client: NSEClient, url: str) -> bytes | None:
    try:
        return client.get(url, kind="bytes")
    except NSENotFound:
        return None          # the file genuinely does not exist; any other failure propagates so the day is retried, not archived wrong


def fetch_participant(client: NSEClient, d: date) -> pd.DataFrame | None:
    dmy = d.strftime("%d%m%Y")
    oi = _get_optional(client, PART_OI_URL.format(dmy=dmy))
    if oi is None:
        return None
    return parse_participant(oi, _get_optional(client, PART_VOL_URL.format(dmy=dmy)), d)


def fetch_mwpl(client: NSEClient, d: date) -> pd.DataFrame | None:
    dmy = d.strftime("%d%m%Y")
    content = _get_optional(client, MWPL_URL.format(dmy=dmy))
    if content is None:
        return None
    return parse_mwpl(content, _get_optional(client, BAN_URL.format(dmy=dmy)), d)


_FETCH = {"bhav": fetch_bhav, "participant": fetch_participant, "mwpl": fetch_mwpl}


def sync(client: NSEClient, *, start: date | None = None, end: date | None = None) -> dict[str, dict[str, int]]:
    """Fetch every missing file of each kind for the archived stock sessions.

    With ``start`` every missing session in range is tried. Otherwise an empty archive tries only the last
    ``RETRY_LOOKBACK_DAYS`` sessions and a populated one retries gaps within its last 30 sessions, so the daily job
    stays quick. A bad file counts as failed and is skipped; nothing is raised.
    """
    sessions = [d for d in store.archived_dates() if (start is None or d >= start) and (end is None or d <= end)]
    res: dict[str, dict[str, int]] = {}
    for kind, fetch in _FETCH.items():
        have = set(archived_dates(kind))
        pool = sessions
        if start is None:
            pool = [d for d in sessions if d > min(have)][-30:] if have else sessions[-RETRY_LOOKBACK_DAYS:]
        todo = [d for d in pool if d not in have]
        counts = {"fetched": 0, "missing": 0, "failed": 0}
        for k, d in enumerate(todo, 1):
            try:
                df = fetch(client, d)
            except NSEError as e:
                log.warning("fno %s %s failed: %s", kind, d, e)
                counts["failed"] += 1
                if e.network_down:
                    break
                continue
            except Exception as e:  # noqa: BLE001 - unreadable body: skip this day, keep the rest
                log.warning("fno %s %s unreadable: %s: %s", kind, d, type(e).__name__, e)
                counts["failed"] += 1
                continue
            if df is None or not len(df):
                counts["missing"] += 1
                continue
            write_day(kind, d, df)
            counts["fetched"] += 1
            if k % 50 == 0:
                log.info("fno %s %d/%d (%s)", kind, k, len(todo), d)
        res[kind] = counts
    try:
        build()
    except Exception:  # noqa: BLE001 - derived views are rebuildable offline; the archive above is what matters
        log.exception("fno build failed (the archive is unaffected; rerun `python -m mbi fno --build`)")
    return res


# --------------------------------------------------------------------------- option maths

def _ncdf(x: np.ndarray) -> np.ndarray:
    """Standard normal CDF (Abramowitz & Stegun 7.1.26 erf, error < 1.5e-7): no scipy needed."""
    z = np.abs(x) / math.sqrt(2.0)
    t = 1.0 / (1.0 + 0.3275911 * z)
    y = 1.0 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * np.exp(-z * z)
    return 0.5 * (1.0 + np.where(x >= 0, y, -y))


def black76(F: np.ndarray, K: np.ndarray, T: np.ndarray, sig: np.ndarray, r: float, call: bool) -> np.ndarray:
    sq = sig * np.sqrt(T)
    d1 = (np.log(F / K) + 0.5 * sq * sq) / sq
    d2 = d1 - sq
    df = np.exp(-r * T)
    return df * (F * _ncdf(d1) - K * _ncdf(d2)) if call else df * (K * _ncdf(-d2) - F * _ncdf(-d1))


def implied_vol(price: np.ndarray, F: np.ndarray, K: np.ndarray, T: np.ndarray, call: bool, r: float = RISK_FREE) -> np.ndarray:
    """Black-76 implied volatility (decimal) by bisection; NaN where the price is below intrinsic or the inputs are bad."""
    price, F, K, T = (np.asarray(x, dtype="float64") for x in (price, F, K, T))
    ok = (price > 0) & (F > 0) & (K > 0) & (T > 0)
    Fs, Ks, Ts = np.where(ok, F, 1.0), np.where(ok, K, 1.0), np.where(ok, T, 1.0)
    lo, hi = np.full(price.shape, 0.005), np.full(price.shape, 5.0)
    intrinsic = np.exp(-r * Ts) * (np.maximum(Fs - Ks, 0.0) if call else np.maximum(Ks - Fs, 0.0))
    ok &= (price > intrinsic + 1e-9) & (black76(Fs, Ks, Ts, hi, r, call) > price)
    for _ in range(60):
        mid = 0.5 * (lo + hi)
        up = black76(Fs, Ks, Ts, mid, r, call) < price
        lo, hi = np.where(up, mid, lo), np.where(up, hi, mid)
    return np.where(ok, 0.5 * (lo + hi), np.nan)


# --------------------------------------------------------------------------- daily analytics

def _pick(g: pd.DataFrame, col: str, how: str) -> pd.Series:
    """Per-symbol row of ``g`` where ``col`` is smallest / largest (g needs a 'symbol' column and a unique index)."""
    if not len(g):
        return pd.Series(dtype=float)
    idx = g.groupby("symbol", observed=True)[col].idxmin() if how == "min" else g.groupby("symbol", observed=True)[col].idxmax()
    return g.loc[idx.dropna().astype(int)].set_index("symbol")


def analyze_day(df: pd.DataFrame, d: date) -> pd.DataFrame:
    """One row per underlying for the session: futures build-up, term structure, chain stats and ATM IV."""
    D = pd.Timestamp(d)
    df = df.copy()
    df["expiry"] = pd.to_datetime(df["expiry"])
    for c in ("kind", "symbol", "opt"):
        df[c] = df[c].astype(str)
    fut = df[df["kind"].isin(["STF", "IDF"]) & (df["expiry"] >= D)].sort_values(["symbol", "expiry"]).reset_index(drop=True)
    if not len(fut):
        return pd.DataFrame(columns=DAILY_COLUMNS)
    fut["rank"] = fut.groupby("symbol").cumcount()
    fut["px"] = fut["settle"].where(fut["settle"] > 0, fut["close"])
    fut["val"] = fut["oi"] * fut["px"]
    g = fut.groupby("symbol")
    near = fut[fut["rank"] == 0].set_index("symbol")
    nxt = fut[fut["rank"] == 1].set_index("symbol")
    tot_oi, tot_chg, val = g["oi"].sum(), g["oi_chg"].sum(), g["val"].sum() / 1e7
    far_oi = fut[fut["rank"] >= 1].groupby("symbol")["oi"].sum().reindex(tot_oi.index).fillna(0)
    out = pd.DataFrame(index=tot_oi.index)
    out["date"] = d
    out["kind"] = np.where(near["kind"].reindex(out.index) == "IDF", "index", "stock")
    out["lot"] = near["lot"].reindex(out.index)
    out["spot"] = near["und"].reindex(out.index)
    out["fut_close"] = near["close"].reindex(out.index)
    prev = near["prev_close"].where(near["prev_close"] > 0)
    out["fut_ret_pct"] = ((near["close"] / prev - 1) * 100).reindex(out.index)
    out["fut_oi"], out["fut_oi_chg"] = tot_oi, tot_chg
    base = (tot_oi - tot_chg).where((tot_oi - tot_chg) > 0)
    out["fut_oi_chg_pct"] = tot_chg / base * 100
    out["fut_oi_val_cr"] = val
    out["fut_vol"] = g["volume"].sum()
    out["near_expiry"] = near["expiry"].reindex(out.index).dt.date
    out["next_expiry"] = nxt["expiry"].reindex(out.index).dt.date
    dte = (near["expiry"] - D).dt.days.reindex(out.index)
    out["dte"] = dte
    out["rollover_pct"] = (far_oi / tot_oi.where(tot_oi > 0) * 100)
    basis = (near["px"] / near["und"].where(near["und"] > 0) - 1) * 100
    out["basis_pct"] = basis.reindex(out.index)
    out["carry_ann_pct"] = (out["basis_pct"] * 365.0 / dte.where(dte >= 1))
    up, oi_up = out["fut_ret_pct"], out["fut_oi_chg_pct"]
    sig = (up.abs() >= BUILDUP_MIN_RET) & (oi_up.abs() >= BUILDUP_MIN_OI)
    out["buildup"] = np.select([sig & (up > 0) & (oi_up > 0), sig & (up < 0) & (oi_up > 0), sig & (up > 0) & (oi_up < 0), sig & (up < 0) & (oi_up < 0)],
                               ["LB", "SB", "SC", "LU"], default="")

    opts = df[df["kind"].isin(["STO", "IDO"])]
    for c in ("opt_expiry", "opt_dte", "call_oi", "put_oi", "call_oi_chg", "put_oi_chg", "pcr_oi", "pcr_vol", "pcr_oi_all", "max_pain",
              "call_wall", "put_wall", "call_wall_oi", "put_wall_oi", "call_add_strike", "put_add_strike", "atm_strike", "atm_iv", "iv_skew"):
        out[c] = np.nan
    if len(opts):
        all_c = opts[opts["opt"] == "CE"].groupby("symbol")["oi"].sum()
        all_p = opts[opts["opt"] == "PE"].groupby("symbol")["oi"].sum()
        out["pcr_oi_all"] = (all_p / all_c.where(all_c > 0)).reindex(out.index)
        _chain_stats(out, opts[opts["expiry"] > D], D)
    out["opt_expiry"] = pd.to_datetime(out["opt_expiry"]).dt.date
    out = out.reset_index().rename(columns={"index": "symbol"})
    for c in DAILY_COLUMNS:
        if c not in out.columns:
            out[c] = np.nan
    return out[DAILY_COLUMNS]


def _chain_stats(out: pd.DataFrame, o: pd.DataFrame, D: pd.Timestamp) -> None:
    """Fill the option columns of ``out`` (in place) from the nearest expiry that still has a trading day left."""
    if not len(o):
        return
    first = o.groupby("symbol")["expiry"].min().rename("opt_exp")
    o = o.join(first, on="symbol")
    o = o[o["expiry"] == o["opt_exp"]].copy()
    o["px"] = o["settle"].where(o["settle"] > 0, o["close"])
    cols = ["oi", "oi_chg", "volume", "px"]
    ce = o[o["opt"] == "CE"].groupby(["symbol", "strike"])[cols].sum()
    pe = o[o["opt"] == "PE"].groupby(["symbol", "strike"])[cols].sum()
    ch = ce.join(pe, how="outer", lsuffix="_ce", rsuffix="_pe").fillna(0).reset_index().sort_values(["symbol", "strike"]).reset_index(drop=True)
    ch["spot"] = ch["symbol"].map(out["spot"])
    K = ch["strike"].astype("float64")
    sym = ch.groupby("symbol")

    exp = first.reindex(out.index)
    out["opt_expiry"] = exp
    out["opt_dte"] = (exp - D).dt.days
    out["call_oi"], out["put_oi"] = sym["oi_ce"].sum(), sym["oi_pe"].sum()
    out["call_oi_chg"], out["put_oi_chg"] = sym["oi_chg_ce"].sum(), sym["oi_chg_pe"].sum()
    out["pcr_oi"] = out["put_oi"] / out["call_oi"].where(out["call_oi"] > 0)
    cv, pv = sym["volume_ce"].sum(), sym["volume_pe"].sum()
    out["pcr_vol"] = pv / cv.where(cv > 0)

    # max pain: payout to holders if the underlying settles at each listed strike
    lvl = ch["symbol"]
    cum_ce, cum_ceK = ch["oi_ce"].groupby(lvl).cumsum(), (ch["oi_ce"] * K).groupby(lvl).cumsum()
    tot_pe, tot_peK = ch["oi_pe"].groupby(lvl).transform("sum"), (ch["oi_pe"] * K).groupby(lvl).transform("sum")
    cum_pe, cum_peK = ch["oi_pe"].groupby(lvl).cumsum(), (ch["oi_pe"] * K).groupby(lvl).cumsum()
    ch["pain"] = (K * cum_ce - cum_ceK) + ((tot_peK - cum_peK) - K * (tot_pe - cum_pe))
    out["max_pain"] = _pick(ch, "pain", "min")["strike"].reindex(out.index)

    above, below = ch[ch["strike"] >= ch["spot"]], ch[ch["strike"] <= ch["spot"]]
    cw, pw = _pick(above, "oi_ce", "max"), _pick(below, "oi_pe", "max")
    out["call_wall"], out["call_wall_oi"] = cw["strike"].reindex(out.index), cw["oi_ce"].reindex(out.index)
    out["put_wall"], out["put_wall_oi"] = pw["strike"].reindex(out.index), pw["oi_pe"].reindex(out.index)
    ca, pa = _pick(above, "oi_chg_ce", "max"), _pick(below, "oi_chg_pe", "max")
    out["call_add_strike"] = ca["strike"].where(ca["oi_chg_ce"] > 0).reindex(out.index)
    out["put_add_strike"] = pa["strike"].where(pa["oi_chg_pe"] > 0).reindex(out.index)

    # ATM IV and skew: forward from put-call parity at the strike nearest spot that has both prices
    both = ch[(ch["px_ce"] > 0) & (ch["px_pe"] > 0)].copy()
    if not len(both):
        return
    both["dist"] = (both["strike"] - both["spot"]).abs()
    atm = _pick(both.reset_index(drop=True), "dist", "min")
    T = (out["opt_dte"] / 365.0).reindex(atm.index)
    Ka = atm["strike"].astype("float64")
    Fp = Ka + (atm["px_ce"] - atm["px_pe"]) * np.exp(RISK_FREE * T)
    spot = atm["spot"].astype("float64")
    Fa = Fp.where((Fp / spot - 1).abs() < 0.05, spot * np.exp(RISK_FREE * T))
    ivc = implied_vol(atm["px_ce"].to_numpy(), Fa.to_numpy(), Ka.to_numpy(), T.to_numpy(), True)
    ivp = implied_vol(atm["px_pe"].to_numpy(), Fa.to_numpy(), Ka.to_numpy(), T.to_numpy(), False)
    iv = pd.Series(np.nanmean(np.vstack([ivc, ivp]), axis=0) if len(atm) else [], index=atm.index) if len(atm) else pd.Series(dtype=float)
    out["atm_strike"] = Ka.reindex(out.index)
    out["atm_iv"] = (iv * 100).reindex(out.index)
    # skew: OTM put near 95% of the forward vs OTM call near 105%
    fwd = Fa
    ch["fwd"] = ch["symbol"].map(fwd)
    ch["T"] = ch["symbol"].map(T)
    puts = ch[(ch["px_pe"] > 0) & (ch["strike"] < ch["fwd"])].copy()
    calls = ch[(ch["px_ce"] > 0) & (ch["strike"] > ch["fwd"])].copy()
    if len(puts) and len(calls):
        puts["dist"], calls["dist"] = (puts["strike"] - 0.95 * puts["fwd"]).abs(), (calls["strike"] - 1.05 * calls["fwd"]).abs()
        pp, cc = _pick(puts.reset_index(drop=True), "dist", "min"), _pick(calls.reset_index(drop=True), "dist", "min")
        ivp5 = pd.Series(implied_vol(pp["px_pe"].to_numpy(), pp["fwd"].to_numpy(), pp["strike"].astype("float64").to_numpy(), pp["T"].to_numpy(), False), index=pp.index)
        ivc5 = pd.Series(implied_vol(cc["px_ce"].to_numpy(), cc["fwd"].to_numpy(), cc["strike"].astype("float64").to_numpy(), cc["T"].to_numpy(), True), index=cc.index)
        out["iv_skew"] = ((ivp5 - ivc5) * 100).reindex(out.index)


# --------------------------------------------------------------------------- derived table and outputs

HISTORY_SESSIONS = 260
SPARK_SESSIONS = 40


def _nn(x: Any, nd: int = 2) -> Any:
    if x is None:
        return None
    if isinstance(x, (date, datetime)):
        return x.isoformat()[:10]
    if isinstance(x, (float, np.floating)):
        return None if not np.isfinite(x) else round(float(x), nd)
    if isinstance(x, (np.integer,)):
        return int(x)
    if isinstance(x, (bool, np.bool_)):
        return bool(x)
    return None if pd.isna(x) else x


def _recs(df: pd.DataFrame, nd: int = 2) -> list[dict[str, Any]]:
    return [{k: _nn(v, nd) for k, v in r.items()} for r in df.to_dict(orient="records")]


def load_table() -> pd.DataFrame:
    p = paths.fno_table_file()
    if not p.exists():
        return pd.DataFrame(columns=DAILY_COLUMNS)
    t = pd.read_parquet(p)
    t["date"] = pd.to_datetime(t["date"]).dt.date
    return t


def build(*, full: bool = False) -> dict[str, Any]:
    """Analyse every archived session that is not in ``fno_daily.parquet`` yet, then rewrite the web outputs."""
    dates = archived_dates("bhav")
    if not dates:
        return {"sessions": 0, "new": 0}
    table = pd.DataFrame(columns=DAILY_COLUMNS) if full else load_table()
    have = set(table["date"]) if len(table) else set()
    frames = []
    for d in dates:
        if d in have:
            continue
        raw = read_day("bhav", d)
        if raw is not None and len(raw):
            frames.append(analyze_day(raw, d))
    if frames:
        table = pd.concat([table] + frames if len(table) else frames, ignore_index=True)
        table = table.sort_values(["date", "symbol"]).reset_index(drop=True)
        store.atomic_write_parquet(paths.fno_table_file(), table)
    write_outputs(table)
    return {"sessions": len(dates), "new": len(frames)}


def _participant_history() -> dict[str, Any]:
    days = archived_dates("participant")[-HISTORY_SESSIONS:]
    frames = [f for f in (read_day("participant", d) for d in days) if f is not None]
    if not frames:
        return {"dates": [], "series": {}, "latest": {}}
    p = pd.concat(frames, ignore_index=True)
    p["date"] = pd.to_datetime(p["date"]).dt.date
    dates = sorted(p["date"].unique())
    series: dict[str, Any] = {}
    latest: dict[str, Any] = {}
    num = [c for c in p.columns if c.startswith(("oi_", "v_"))]
    for who in PARTICIPANTS:
        g = p[p["client"] == who].set_index("date").reindex(dates)
        net = lambda a, b: (g[a] - g[b])  # noqa: E731
        fi_l, fi_s = g["oi_fi_long"], g["oi_fi_short"]
        series[who] = {
            "idx_fut_net": [_nn(x, 0) for x in net("oi_fi_long", "oi_fi_short")],
            "idx_fut_long_pct": [_nn(x, 1) for x in fi_l / (fi_l + fi_s).where((fi_l + fi_s) > 0) * 100],
            "stk_fut_net": [_nn(x, 0) for x in net("oi_fs_long", "oi_fs_short")],
            "idx_call_net": [_nn(x, 0) for x in net("oi_oic_long", "oi_oic_short")],
            "idx_put_net": [_nn(x, 0) for x in net("oi_oip_long", "oi_oip_short")],
            "stk_call_net": [_nn(x, 0) for x in net("oi_osc_long", "oi_osc_short")],
            "stk_put_net": [_nn(x, 0) for x in net("oi_osp_long", "oi_osp_short")],
        }
        last = g.dropna(how="all").iloc[-1] if len(g.dropna(how="all")) else None
        if last is not None:
            latest[who] = {c: _nn(last.get(c), 0) for c in num if c in g.columns}
    return {"dates": [d.isoformat() for d in dates], "series": series, "latest": latest}


def write_outputs(table: pd.DataFrame) -> None:
    """The JSON the F&O page reads: latest rows, short histories, participants and the MWPL watch."""
    out_dir = paths.fno_dir()
    if not len(table):
        store.atomic_write_json(out_dir / "fno_latest.json", {"generated_at": now_iso(), "date": None, "indices": [], "stocks": []})
        return
    dates = sorted(table["date"].unique())
    L = dates[-1]
    t = table.copy()
    t["date"] = pd.to_datetime(t["date"])
    hist = t[t["date"] >= pd.Timestamp(dates[-HISTORY_SESSIONS:][0])]

    # per-symbol features that need history
    piv = lambda c: hist.pivot(index="date", columns="symbol", values=c)  # noqa: E731
    oi_p, iv_p, spot_p, ne_p = piv("fut_oi"), piv("atm_iv"), piv("spot"), piv("near_expiry")
    last = hist[hist["date"] == pd.Timestamp(L)].set_index("symbol")
    f = pd.DataFrame(index=last.index)
    f["oi_chg_5d_pct"] = ((oi_p.iloc[-1] / oi_p.iloc[-6] - 1) * 100) if len(oi_p) > 5 else np.nan
    if len(ne_p) > 5:      # a monthly expiry inside the window removes a contract's OI: the two totals are not comparable
        f.loc[(ne_p.iloc[-1] != ne_p.iloc[-6]).reindex(f.index).fillna(True).to_numpy(), "oi_chg_5d_pct"] = np.nan
    f["ret_5d_pct"] = ((spot_p.iloc[-1] / spot_p.iloc[-6] - 1) * 100) if len(spot_p) > 5 else np.nan
    ivh = iv_p.tail(252)
    f["iv_pctile"] = ivh.rank(pct=True).iloc[-1] * 100
    f.loc[ivh.count() < 60, "iv_pctile"] = np.nan
    f["iv_avg_20d"] = iv_p.tail(20).mean()

    mwpl_days = archived_dates("mwpl")
    mw = read_day("mwpl", mwpl_days[-1]) if mwpl_days and mwpl_days[-1] == L else None     # never join another session's MWPL / ban data
    if mw is not None:
        mwi = mw.set_index("symbol")
        f["mwpl_usage_pct"], f["banned"] = mwi["usage_pct"], mwi["banned"]
        f["mwpl_limit"] = mwi["limit"]
    rows = last.join(f).reset_index().rename(columns={"index": "symbol"})
    rows = rows.drop(columns=["date"])
    rows["sector"] = None
    idx_rows, stk_rows = rows[rows["kind"] == "index"], rows[rows["kind"] == "stock"]

    # index sparks
    sp = {}
    for s in idx_rows["symbol"]:
        g = hist[hist["symbol"] == s].sort_values("date").tail(SPARK_SESSIONS)
        sp[s] = {"dates": [d.date().isoformat() for d in g["date"]], "spot": [_nn(x) for x in g["spot"]],
                 "pcr_oi": [_nn(x, 3) for x in g["pcr_oi"]], "atm_iv": [_nn(x) for x in g["atm_iv"]],
                 "fut_oi_val_cr": [_nn(x, 0) for x in g["fut_oi_val_cr"]]}

    # market-wide history: build-up breadth and positioning
    stocks_h = hist[hist["kind"] == "stock"]
    bc = stocks_h.groupby(["date", "buildup"]).size().unstack(fill_value=0).reindex(columns=["LB", "SB", "SC", "LU"], fill_value=0)
    day_tot = stocks_h.groupby("date").agg(oi_val=("fut_oi_val_cr", "sum"), iv=("atm_iv", "median"), pcr=("pcr_oi", "median"),
                                           n=("symbol", "count"), carry=("carry_ann_pct", "median"))
    mkt = {"dates": [d.date().isoformat() for d in day_tot.index],
           "buildup": {k: [int(x) for x in bc[k].reindex(day_tot.index).fillna(0)] for k in bc.columns},
           "stock_fut_oi_val_cr": [_nn(x, 0) for x in day_tot["oi_val"]],
           "median_atm_iv": [_nn(x) for x in day_tot["iv"]], "median_pcr": [_nn(x, 3) for x in day_tot["pcr"]],
           "median_carry_ann_pct": [_nn(x) for x in day_tot["carry"]], "n": [int(x) for x in day_tot["n"]]}
    idx_hist = {}
    for s in idx_rows["symbol"]:
        g = hist[hist["symbol"] == s].sort_values("date")
        idx_hist[s] = {"dates": [d.date().isoformat() for d in g["date"]], **{c: [_nn(x, 3 if c == "pcr_oi" else 2) for x in g[c]]
                       for c in ("spot", "fut_oi", "fut_oi_val_cr", "pcr_oi", "atm_iv", "basis_pct", "max_pain", "call_wall", "put_wall", "iv_skew")}}
    store.atomic_write_json(out_dir / "fno_history.json", {"generated_at": now_iso(), "market": mkt, "indices": idx_hist})

    mw_list = []
    if mw is not None:
        mw_list = _recs(mw.sort_values("usage_pct", ascending=False).drop(columns=["date"]).head(80))
    ban_hist = []
    for d in mwpl_days[-30:]:
        m = read_day("mwpl", d)
        if m is not None:
            ban_hist.append({"date": d.isoformat(), "banned": sorted(m.loc[m["banned"], "symbol"])})

    expiries = {
        "stock_near": _nn(stk_rows["near_expiry"].mode().iloc[0]) if len(stk_rows) and stk_rows["near_expiry"].notna().any() else None,
        "index": {r["symbol"]: {"near": _nn(r["near_expiry"]), "opt": _nn(r["opt_expiry"]), "dte": _nn(r["opt_dte"], 0)} for r in idx_rows.to_dict(orient="records")},
    }
    counts = {k: int((stk_rows["buildup"] == k).sum()) for k in ("LB", "SB", "SC", "LU")}
    payload = {
        "generated_at": now_iso(), "date": L.isoformat(), "n_sessions": len(dates), "archive_start": dates[0].isoformat(),
        "expiries": expiries, "buildup_counts": counts, "buildup_labels": BUILDUP_LABEL,
        "indices": [{**r, "spark": sp.get(r["symbol"])} for r in _recs(idx_rows, 3)],
        "stocks": _recs(stk_rows.drop(columns=["kind", "sector"]), 3),
        "mwpl": mw_list, "mwpl_date": mwpl_days[-1].isoformat() if mw is not None else None, "ban_history": ban_hist,
        "near_ban_pct": NEAR_BAN,
    }
    store.atomic_write_json(out_dir / "fno_latest.json", payload)
    store.atomic_write_json(out_dir / "fno_participants.json", {"generated_at": now_iso(), **_participant_history()})
    log.info("fno: %d stocks + %d indices as of %s", len(stk_rows), len(idx_rows), L)


# --------------------------------------------------------------------------- per-underlying export (the /fno/<symbol> page)

def symbol_history(symbol: str, n: int = 250) -> dict[str, Any]:
    sym = symbol.upper()
    t = load_table()
    g = t[t["symbol"] == sym].sort_values("date").tail(n)
    if not len(g):
        return {"symbol": sym, "dates": []}
    iv = g["atm_iv"]
    hist = lambda c, nd=2: [_nn(x, nd) for x in g[c]]  # noqa: E731
    out = {
        "symbol": sym, "kind": g["kind"].iloc[-1], "lot": _nn(g["lot"].iloc[-1], 0), "dates": [d.isoformat() for d in g["date"]],
        "spot": hist("spot"), "fut_close": hist("fut_close"), "fut_oi": hist("fut_oi", 0), "fut_oi_val_cr": hist("fut_oi_val_cr", 0),
        "fut_oi_chg_pct": hist("fut_oi_chg_pct"), "fut_ret_pct": hist("fut_ret_pct"), "buildup": [x or None for x in g["buildup"]],
        "pcr_oi": hist("pcr_oi", 3), "pcr_vol": hist("pcr_vol", 3), "atm_iv": hist("atm_iv"), "iv_skew": hist("iv_skew"),
        "basis_pct": hist("basis_pct", 3), "carry_ann_pct": hist("carry_ann_pct"), "rollover_pct": hist("rollover_pct", 1),
        "max_pain": hist("max_pain", 2), "call_wall": hist("call_wall", 2), "put_wall": hist("put_wall", 2),
        "iv_pctile": _nn(iv.tail(252).rank(pct=True).iloc[-1] * 100, 0) if iv.notna().sum() >= 60 and pd.notna(iv.iloc[-1]) else None,   # same rank as the dashboard
    }
    mw = []
    for d in archived_dates("mwpl")[-60:]:
        m = read_day("mwpl", d)
        if m is not None and (m["symbol"] == sym).any():
            r = m[m["symbol"] == sym].iloc[0]
            mw.append({"date": d.isoformat(), "usage_pct": _nn(r["usage_pct"]), "banned": bool(r["banned"])})
    out["mwpl"] = mw
    return out


def chain(symbol: str, expiry: date | None = None, d: date | None = None) -> dict[str, Any]:
    """Option chain of one underlying for one expiry on the latest (or given) archived session, plus the futures term structure."""
    sym = symbol.upper()
    days = archived_dates("bhav")
    if not days:
        return {"symbol": sym, "expiries": [], "strikes": []}
    d = d if d in days else days[-1]
    raw = read_day("bhav", d)
    raw = raw[raw["symbol"].astype(str) == sym].copy() if raw is not None else pd.DataFrame()
    if not len(raw):
        return {"symbol": sym, "date": d.isoformat(), "expiries": [], "strikes": []}
    raw["expiry"] = pd.to_datetime(raw["expiry"])
    for c in ("kind", "opt"):
        raw[c] = raw[c].astype(str)
    D = pd.Timestamp(d)
    fut = raw[raw["kind"].isin(["STF", "IDF"]) & (raw["expiry"] >= D)].sort_values("expiry")
    spot = float(raw["und"].replace(0, np.nan).dropna().iloc[0]) if raw["und"].replace(0, np.nan).notna().any() else None
    term = [{"expiry": r.expiry.date().isoformat(), "dte": int((r.expiry - D).days), "close": _nn(r.close), "oi": int(r.oi), "oi_chg": int(r.oi_chg),
             "volume": int(r.volume), "basis_pct": _nn((r.settle / spot - 1) * 100, 3) if spot and r.settle > 0 else None} for r in fut.itertuples()]
    opts = raw[raw["kind"].isin(["STO", "IDO"]) & (raw["expiry"] >= D)]
    exps = sorted(opts["expiry"].unique())
    res: dict[str, Any] = {"symbol": sym, "date": d.isoformat(), "spot": _nn(spot), "lot": _nn(raw["lot"].max(), 0), "term": term,
                           "expiries": [pd.Timestamp(e).date().isoformat() for e in exps], "strikes": []}
    if not exps:
        return res
    want = pd.Timestamp(expiry) if expiry is not None and pd.Timestamp(expiry) in exps else next((e for e in exps if e > D), exps[0])
    res["expiry"] = want.date().isoformat()
    o = opts[opts["expiry"] == want].copy()
    o["px"] = o["settle"].where(o["settle"] > 0, o["close"])
    cols = ["oi", "oi_chg", "volume", "px"]
    ce = o[o["opt"] == "CE"].groupby("strike")[cols].sum()
    pe = o[o["opt"] == "PE"].groupby("strike")[cols].sum()
    ch = ce.join(pe, how="outer", lsuffix="_ce", rsuffix="_pe").fillna(0).sort_index()
    if not len(ch):
        return res
    tot = ch["oi_ce"] + ch["oi_pe"]
    atm_i = int(np.argmin(np.abs(ch.index.to_numpy(dtype="float64") - (spot or ch.index.to_numpy()[len(ch) // 2]))))
    near = np.zeros(len(ch), dtype=bool)
    near[max(0, atm_i - 12): atm_i + 13] = True
    shown = ch[near | (tot >= 0.05 * tot.max()).to_numpy()]
    K = ch.index.to_numpy(dtype="float64")
    pain = [(np.maximum(k - K, 0) * ch["oi_ce"].to_numpy()).sum() + (np.maximum(K - k, 0) * ch["oi_pe"].to_numpy()).sum() for k in K]
    res.update({
        "pcr_oi": _nn(ch["oi_pe"].sum() / ch["oi_ce"].sum(), 3) if ch["oi_ce"].sum() > 0 else None,
        "call_oi": int(ch["oi_ce"].sum()), "put_oi": int(ch["oi_pe"].sum()), "max_pain": _nn(K[int(np.argmin(pain))]),
        "atm_strike": _nn(K[atm_i]), "dte": int((want - D).days),
        "strikes": [{"strike": _nn(k), "ce_oi": int(r.oi_ce), "ce_chg": int(r.oi_chg_ce), "ce_vol": int(r.volume_ce), "ce_px": _nn(r.px_ce),
                     "pe_oi": int(r.oi_pe), "pe_chg": int(r.oi_chg_pe), "pe_vol": int(r.volume_pe), "pe_px": _nn(r.px_pe)}
                    for k, r in zip(shown.index, shown.itertuples())],
    })
    return res


# --------------------------------------------------------------------------- screener fields

# key, label, unit, description, kind, decimals. The screener registers these under "F&O".
FIELD_SPECS: list[tuple[str, str, str, str, str, int]] = [
    ("in_fno", "In F&O segment", "flag", "1 if the stock has futures and options.", "flag", 0),
    ("fno_oi_val_cr", "Futures OI value", "₹ cr", "Value of open interest in the stock's futures, all expiries.", "num", 0),
    ("fno_oi_chg_pct", "Futures OI change 1D", "%", "Change in total futures open interest today.", "num", 1),
    ("fno_oi_chg_5d_pct", "Futures OI change 5D", "%", "Change in total futures open interest over 5 sessions.", "num", 1),
    ("fno_long_buildup", "Long build-up", "flag", "1 if futures price and open interest both rose today: new longs.", "flag", 0),
    ("fno_short_buildup", "Short build-up", "flag", "1 if futures price fell while open interest rose: new shorts.", "flag", 0),
    ("fno_short_covering", "Short covering", "flag", "1 if futures price rose while open interest fell: shorts closing.", "flag", 0),
    ("fno_long_unwinding", "Long unwinding", "flag", "1 if futures price and open interest both fell: longs closing.", "flag", 0),
    ("fno_pcr", "Put-call ratio (OI)", "x", "Put OI over call OI on the nearest expiry. Above 1.3 put-heavy, below 0.7 call-heavy.", "num", 2),
    ("fno_atm_iv", "ATM implied volatility", "%", "At-the-money implied volatility of the nearest expiry.", "num", 1),
    ("fno_iv_pctile", "IV percentile (1Y)", "0-100", "Rank of today's ATM IV within the last year. 80+ = options are expensive, 20- = cheap.", "num", 0),
    ("fno_carry_pct", "Futures carry (annualised)", "%", "Near-month futures premium over spot, annualised to expiry.", "num", 1),
    ("fno_mwpl_pct", "MWPL used", "%", "Share of the market-wide position limit in use. 95% = ban.", "num", 0),
    ("fno_banned", "In F&O ban", "flag", "1 if the stock is in the F&O ban: no fresh positions.", "flag", 0),
]
FIELD_KEYS = [f[0] for f in FIELD_SPECS]


def screener_fields(symbols: list[str], latest: date | None) -> dict[str, pd.Series]:
    """F&O fields for ``symbols``. Empty (NaN) unless the F&O file is for the same session as the screener."""
    idx = pd.Index(symbols)
    out = {k: pd.Series(np.nan, index=idx) for k in FIELD_KEYS}
    js = store.read_json(paths.fno_dir() / "fno_latest.json", None)
    if not js or not js.get("stocks") or (latest is not None and js.get("date") != latest.isoformat()):
        return out
    f = pd.DataFrame(js["stocks"]).drop_duplicates("symbol").set_index("symbol").reindex(idx)
    infno = f["fut_oi_val_cr"].notna()
    num = lambda c: pd.to_numeric(f[c], errors="coerce") if c in f else pd.Series(np.nan, index=idx)  # noqa: E731
    out["in_fno"] = infno.astype(float)
    out["fno_oi_val_cr"], out["fno_oi_chg_pct"], out["fno_oi_chg_5d_pct"] = num("fut_oi_val_cr"), num("fut_oi_chg_pct"), num("oi_chg_5d_pct")
    for key, code in (("fno_long_buildup", "LB"), ("fno_short_buildup", "SB"), ("fno_short_covering", "SC"), ("fno_long_unwinding", "LU")):
        out[key] = (f["buildup"] == code).astype(float).where(infno)
    out["fno_pcr"], out["fno_atm_iv"], out["fno_iv_pctile"], out["fno_carry_pct"] = num("pcr_oi"), num("atm_iv"), num("iv_pctile"), num("carry_ann_pct")
    out["fno_mwpl_pct"] = num("mwpl_usage_pct")
    out["fno_banned"] = (f["banned"].fillna(False).astype(bool)).astype(float).where(infno) if "banned" in f else pd.Series(np.nan, index=idx)
    return out
