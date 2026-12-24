"""Build the latest-session graph snapshot from ``data/`` (offline, no Neo4j needed).

Pure function of the JSON files, so it can be tested and diffed without a database.
See GRAPH_MODEL.md for the model this implements.
"""
from __future__ import annotations

import json
import math
import os
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from .sectors import THEME_TO_SECTOR

REPO = Path(__file__).resolve().parents[2]
DATA_DIR = Path(os.environ.get("MBI_DATA_DIR", REPO / "data"))

# Market states, from mbi/classifier.py STATES (names only; thresholds stay in Python there).
STATE_NAMES = {
    "BD": "Bullish Domination", "LD": "Lack of Demand", "EU": "Euphoria / Overheated",
    "BR": "Bearish Domination", "LS": "Lack of Supply", "PA": "Panic / Overheated Decline",
}
BUCKET_ORDER = ["LARGECAP", "MIDCAP", "SMALLCAP", "MICROCAP", "NANOCAP"]

THEME_SKIP = {"spark", "leaders"}
STOCK_FROM_THEMES = [
    "close", "ret_1d", "ret_5d", "ret_21d", "ret_63d", "ret_126d", "rs", "rel_group_21d",
    "rel_group_63d", "rel_vol", "from_high", "above_ema20", "above_ema50", "tv_cr", "liquid",
    "traded", "role", "suspect",
]
STOCK_FROM_SCREENER = [
    "ret_12m", "rs_rating", "rsi_14d", "adx_14d", "high_52w_dist", "range_pos_52w",
    "minervini_score", "alpha_mkt_1m", "alpha_mkt_3m", "new_high_20d", "atr_pct_14d",
]
CORR_TOP_K = 5
CORR_MIN = 0.5


@dataclass
class Snapshot:
    asof: str
    nodes: dict[str, list[dict[str, Any]]] = field(default_factory=dict)
    edges: dict[str, list[dict[str, Any]]] = field(default_factory=dict)
    warnings: list[str] = field(default_factory=list)

    def counts(self) -> dict[str, int]:
        return {**{f"node:{k}": len(v) for k, v in self.nodes.items()},
                **{f"edge:{k}": len(v) for k, v in self.edges.items()}}


def _clean(v: Any) -> Any:
    """JSON value -> Neo4j-safe property (no NaN, no nested containers)."""
    if isinstance(v, float) and (math.isnan(v) or math.isinf(v)):
        return None
    if isinstance(v, (dict, list)):
        return None
    return v


def _props(src: dict, keys: list[str] | None = None, skip: set[str] | None = None) -> dict:
    keys = keys if keys is not None else [k for k in src if k not in (skip or set())]
    return {k: _clean(src.get(k)) for k in keys if k in src and _clean(src.get(k)) is not None}


def _read(rel: str, data_dir: Path) -> Any:
    with open(data_dir / rel) as f:
        return json.load(f)


def build_snapshot(data_dir: Path | None = None) -> Snapshot:
    d = Path(data_dir) if data_dir else DATA_DIR
    themes = _read("themes/themes_latest.json", d)
    tstocks = _read("themes/themes_stocks.json", d)
    corr = _read("themes/themes_corr.json", d)
    regime = _read("themes/themes_regime.json", d)
    screener = _read("screener/screener_latest.json", d)

    asof = themes["date"]
    snap = Snapshot(asof=asof)
    for label, doc in (("themes_stocks", tstocks), ("screener", screener)):
        if doc.get("date") != asof:
            snap.warnings.append(f"date mismatch: {label} is {doc.get('date')}, themes_latest is {asof}")

    # ---- Themes ----------------------------------------------------------------
    # A theme can be in several lists (e.g. thrust and deteriorating). `status` keeps the most
    # informative one (emerging > deteriorating > thrust); the thrust flag is kept separately.
    status: dict[str, dict] = {}
    for g in themes.get("thrusts", []):
        status.setdefault(g["slug"], {})["status"] = "thrust"
        status[g["slug"]]["is_thrust"] = True
    for g in themes.get("deteriorating", []):
        status.setdefault(g["slug"], {})["status"] = "deteriorating"
    for g in themes.get("emerging", []):
        status.setdefault(g["slug"], {}).update(status="emerging", days_in_leading=g.get("days_in_leading"))

    name_to_slug = {g["name"]: g["slug"] for g in themes["groups"]}
    theme_nodes = []
    for g in themes["groups"]:
        n = _props(g, skip=THEME_SKIP | {"name", "slug"})
        n.update(slug=g["slug"], name=g["name"], asof=asof)
        n.update(status=status.get(g["slug"], {}).get("status", "none"),
                 is_thrust=status.get(g["slug"], {}).get("is_thrust", False))
        if "days_in_leading" in status.get(g["slug"], {}):
            n["days_in_leading"] = status[g["slug"]]["days_in_leading"]
        sector = THEME_TO_SECTOR.get(g["slug"])
        if sector is None:
            snap.warnings.append(f"theme {g['slug']} has no sector mapping")
        n["sector"] = sector
        theme_nodes.append(n)
    snap.nodes["Theme"] = theme_nodes

    # ---- Sectors (aggregates of their themes) -------------------------------------
    by_sector: dict[str, list[dict]] = {}
    for n in theme_nodes:
        if n.get("sector"):
            by_sector.setdefault(n["sector"], []).append(n)

    def avg(rows: list[dict], key: str) -> float | None:
        vals = [r[key] for r in rows if r.get(key) is not None and not r.get("low_n")]
        return round(sum(vals) / len(vals), 2) if vals else None

    snap.nodes["Sector"] = [
        {
            "name": s, "asof": asof, "n_themes": len(rows),
            "n_leading": sum(1 for r in rows if r.get("quadrant") == "Leading"),
            "n_improving": sum(1 for r in rows if r.get("quadrant") == "Improving"),
            "n_weakening": sum(1 for r in rows if r.get("quadrant") == "Weakening"),
            "n_lagging": sum(1 for r in rows if r.get("quadrant") == "Lagging"),
            "avg_score": avg(rows, "score"), "avg_ret_1W": avg(rows, "ret_1W"),
            "avg_ret_1M": avg(rows, "ret_1M"), "avg_ret_3M": avg(rows, "ret_3M"),
        }
        for s, rows in sorted(by_sector.items())
    ]
    snap.edges["IN_SECTOR"] = [{"theme": n["slug"], "sector": n["sector"]} for n in theme_nodes if n.get("sector")]

    # ---- Stocks ---------------------------------------------------------------------
    stocks: dict[str, dict] = {}
    stock_theme: dict[str, str] = {}
    for s in tstocks["stocks"]:
        sym = s["symbol"]
        n = _props(s, STOCK_FROM_THEMES)
        n.update(symbol=sym, is_new=bool(s.get("new")), in_screener=False)
        if n.get("role") == "":
            n["role"] = "none"
        stocks[sym] = n
        slug = name_to_slug.get(s.get("group"))
        if slug:
            stock_theme[sym] = slug
        else:
            snap.warnings.append(f"stock {sym}: unknown group {s.get('group')!r}")

    cols = screener["columns"]
    idx = {c: i for i, c in enumerate(cols)}
    stock_bucket: dict[str, str] = {}
    for row in screener["rows"]:
        sym = row[idx["symbol"]]
        n = stocks.setdefault(sym, {"symbol": sym, "is_new": False, "role": "none"})
        n["in_screener"] = True
        for k in STOCK_FROM_SCREENER:
            if k in idx and _clean(row[idx[k]]) is not None:
                n[k] = _clean(row[idx[k]])
        # the screener has closes/returns for stocks the themes file lacks; fill gaps only
        for k, sk in (("close", "close"), ("ret_1d", "ret_1d"), ("ret_5d", "ret_1w"), ("ret_21d", "ret_1m"),
                      ("ret_63d", "ret_3m"), ("ret_126d", "ret_6m"), ("rel_vol", "rel_vol")):
            if k not in n and _clean(row[idx[sk]]) is not None:
                n[k] = _clean(row[idx[sk]])
        b = row[idx["bucket"]]
        if b:
            stock_bucket[sym] = b
            n["bucket"] = b
        g = row[idx["group"]]
        if sym not in stock_theme and g in name_to_slug:
            stock_theme[sym] = name_to_slug[g]
    for n in stocks.values():
        n["asof"] = asof
        n["themed"] = n["symbol"] in stock_theme
    snap.nodes["Stock"] = list(stocks.values())
    snap.edges["IN_THEME"] = [{"stock": s, "theme": t} for s, t in stock_theme.items()]

    # ---- Buckets ----------------------------------------------------------------------
    present = set(stock_bucket.values())
    snap.nodes["Bucket"] = [{"name": b, "rank": i} for i, b in enumerate(BUCKET_ORDER) if b in present]
    snap.edges["IN_BUCKET"] = [{"stock": s, "bucket": b} for s, b in stock_bucket.items()]

    # ---- Market states + regime stats ---------------------------------------------------
    current = regime.get("current")
    days = regime.get("days", {})
    snap.nodes["MarketState"] = [
        {"code": c, "name": STATE_NAMES.get(c, c), "days": days.get(c), "is_current": c == current}
        for c in regime.get("states", [])
    ]
    perf = []
    for row in regime.get("rows", []):
        for c in regime.get("states", []):
            cell = row.get(c)
            if isinstance(cell, dict):
                perf.append({"theme": row["slug"], "state": c, **{k: _clean(cell.get(k)) for k in ("avg_bps", "hit", "n")}})
    snap.edges["PERFORMS_IN"] = perf

    # ---- Theme <-> theme correlation (top-K per theme, deduped as unordered pairs) -----------
    slugs, m = corr["slugs"], corr["matrix"]
    pairs: dict[tuple[str, str], float] = {}
    for i, a in enumerate(slugs):
        ranked = sorted(((m[i][j], slugs[j]) for j in range(len(slugs)) if j != i and m[i][j] is not None),
                        reverse=True)[:CORR_TOP_K]
        for r, b in ranked:
            if r >= CORR_MIN:
                pairs[tuple(sorted((a, b)))] = round(r, 3)
    snap.edges["CORRELATED_WITH"] = [{"a": a, "b": b, "corr": r, "window": corr.get("window")}
                                     for (a, b), r in sorted(pairs.items())]
    return snap
