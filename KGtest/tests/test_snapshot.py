"""Offline tests: snapshot builder and API guards. No Neo4j connection needed."""
from __future__ import annotations

import json
from pathlib import Path

import pytest

from kg.sectors import SECTORS, THEME_TO_SECTOR
from kg.snapshot import build_snapshot


def _write(d: Path, rel: str, obj) -> None:
    p = d / rel
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(obj))


@pytest.fixture()
def data_dir(tmp_path: Path) -> Path:
    slugs = ["cables-wires", "bearings", "forgings-castings"]
    names = ["CABLES & WIRES", "BEARINGS", "FORGINGS & CASTINGS"]
    groups = [
        {"name": n, "slug": s, "score": 50.0 + i, "quadrant": q, "low_n": False, "ret_1M": 1.0, "ret_1W": 0.5, "ret_3M": 2.0,
         "spark": [1, 2], "leaders": ["X"]}
        for i, (n, s, q) in enumerate(zip(names, slugs, ["Leading", "Lagging", "Improving"]))
    ]
    _write(tmp_path, "themes/themes_latest.json", {
        "date": "2026-01-02", "groups": groups,
        "emerging": [{"slug": "forgings-castings", "days_in_leading": 2}], "deteriorating": [], "thrusts": [],
    })
    _write(tmp_path, "themes/themes_stocks.json", {"stocks": [
        {"symbol": "POLYCAB", "group": "CABLES & WIRES", "close": 10.0, "ret_1d": float("nan"), "rs": 80.0,
         "role": "leader", "new": False, "liquid": True},
        {"symbol": "SKF", "group": "BEARINGS", "close": 5.0, "ret_1d": float("nan"), "rs": 20.0, "role": "", "new": True},
    ]})
    _write(tmp_path, "themes/themes_corr.json", {
        "window": 60, "slugs": slugs,
        "matrix": [[1.0, 0.9, 0.3], [0.9, 1.0, 0.55], [0.3, 0.55, 1.0]],
    })
    _write(tmp_path, "themes/themes_regime.json", {
        "states": ["BD", "LD"], "days": {"BD": 5, "LD": 9}, "current": "LD",
        "rows": [{"slug": "bearings", "BD": {"avg_bps": 1.0, "hit": 50.0, "n": 5}, "LD": {"avg_bps": -1.0, "hit": 40.0, "n": 9}}],
    })
    cols = ["symbol", "bucket", "group", "close", "ret_1d", "ret_1w", "ret_1m", "ret_3m", "ret_6m", "rel_vol", "rs_rating"]
    _write(tmp_path, "screener/screener_latest.json", {"columns": cols, "rows": [
        ["POLYCAB", "LARGECAP", "CABLES & WIRES", 10.0, 1.0, 2.0, 3.0, 4.0, 5.0, 1.1, 90],
        ["LUPIN", "LARGECAP", None, 100.0, 1.0, 2.0, 3.0, 4.0, 5.0, 0.9, 85],
    ]})
    return tmp_path


def test_every_theme_maps_to_exactly_one_sector():
    all_slugs = [s for v in SECTORS.values() for s in v]
    assert len(all_slugs) == len(set(all_slugs)) == len(THEME_TO_SECTOR)


def test_real_data_has_full_sector_coverage():
    from kg.snapshot import DATA_DIR
    if not (DATA_DIR / "themes/themes_latest.json").exists():
        pytest.skip("no data/ in this checkout")
    snap = build_snapshot()
    assert not [w for w in snap.warnings if "no sector mapping" in w]


def test_snapshot_shapes(data_dir):
    snap = build_snapshot(data_dir)
    assert snap.asof == "2026-01-02"
    stocks = {s["symbol"]: s for s in snap.nodes["Stock"]}
    assert set(stocks) == {"POLYCAB", "SKF", "LUPIN"}
    assert "ret_1d" not in stocks["SKF"]  # NaN dropped, not stored
    assert stocks["POLYCAB"]["ret_1d"] == 1.0  # NaN in themes file is filled from the screener
    assert stocks["SKF"]["role"] == "none" and stocks["SKF"]["is_new"] is True
    assert stocks["LUPIN"]["themed"] is False and stocks["POLYCAB"]["themed"] is True
    assert stocks["POLYCAB"]["rs_rating"] == 90
    assert {e["stock"] for e in snap.edges["IN_THEME"]} == {"POLYCAB", "SKF"}
    assert len(snap.edges["IN_BUCKET"]) == 2


def test_theme_status_and_sector_aggregates(data_dir):
    snap = build_snapshot(data_dir)
    themes = {t["slug"]: t for t in snap.nodes["Theme"]}
    assert themes["forgings-castings"]["status"] == "emerging"
    assert themes["forgings-castings"]["days_in_leading"] == 2
    assert themes["cables-wires"]["status"] == "none"
    assert "spark" not in themes["cables-wires"] and "leaders" not in themes["cables-wires"]
    cap = next(s for s in snap.nodes["Sector"] if s["name"] == "Capital Goods & Industrials")
    assert cap["n_themes"] == 3 and cap["n_leading"] == 1 and cap["n_lagging"] == 1


def test_correlation_edges_are_deduped_and_thresholded(data_dir):
    snap = build_snapshot(data_dir)
    pairs = {(e["a"], e["b"]): e["corr"] for e in snap.edges["CORRELATED_WITH"]}
    assert pairs == {("bearings", "cables-wires"): 0.9, ("bearings", "forgings-castings"): 0.55}


def test_regime_edges(data_dir):
    snap = build_snapshot(data_dir)
    assert len(snap.edges["PERFORMS_IN"]) == 2
    assert [m["code"] for m in snap.nodes["MarketState"] if m["is_current"]] == ["LD"]


def test_theme_in_two_lists_keeps_thrust_flag(data_dir):
    d = json.loads((data_dir / "themes/themes_latest.json").read_text())
    d["thrusts"] = [{"slug": "bearings"}]
    d["deteriorating"] = [{"slug": "bearings"}]
    (data_dir / "themes/themes_latest.json").write_text(json.dumps(d))
    t = {x["slug"]: x for x in build_snapshot(data_dir).nodes["Theme"]}["bearings"]
    assert t["status"] == "deteriorating" and t["is_thrust"] is True


def test_json_null_values_are_dropped(data_dir):
    d = json.loads((data_dir / "themes/themes_stocks.json").read_text())
    d["stocks"][0]["rs"] = None
    (data_dir / "themes/themes_stocks.json").write_text(json.dumps(d))
    stocks = {s["symbol"]: s for s in build_snapshot(data_dir).nodes["Stock"]}
    assert "rs" not in stocks["POLYCAB"]


def test_date_mismatch_blocks_load(data_dir):
    from kg.load import SnapshotError, check_snapshot
    d = json.loads((data_dir / "screener/screener_latest.json").read_text())
    d["date"] = "2025-12-31"
    (data_dir / "screener/screener_latest.json").write_text(json.dumps(d))
    snap = build_snapshot(data_dir)
    assert any(w.startswith("date mismatch") for w in snap.warnings)
    with pytest.raises(SnapshotError):
        check_snapshot(snap)


def test_tiny_snapshot_is_refused(data_dir):
    from kg.load import SnapshotError, check_snapshot
    with pytest.raises(SnapshotError):
        check_snapshot(build_snapshot(data_dir))  # fixture has 3 themes / 3 stocks


def test_snapshot_is_deterministic(data_dir):
    assert build_snapshot(data_dir).counts() == build_snapshot(data_dir).counts()


BYPASSES = [
    "MATCH (n) SET n.x = 1", "MATCH (n) DETACH DELETE n", "CREATE (:X)", "CALL dbms.components()",
    "LOAD/**/CSV FROM 'https://example.com/x' AS r RETURN r", "CALL `apoc`.`load`.`json`('https://example.com')",
    "CALL/**/dbms.listConnections()", "CALL `dbms`.listConfig()", "SHOW TRANSACTIONS",
    "TERMINATE TRANSACTIONS 'x'", "MATCH (n) RETURN n; MATCH (m) DELETE m", "MATCH (n) // x\nDELETE n",
    "RETURN 1 UNION CALL { MATCH (n) DELETE n }", "FOREACH (x IN [1] | CREATE (:X))",
]


@pytest.mark.parametrize("q", BYPASSES)
def test_cypher_sandbox_rejects(q):
    from kg.api import is_read_only
    assert not is_read_only(q)


@pytest.mark.parametrize("q", [
    "MATCH (t:Theme {slug:'cables-wires'})-[c:CORRELATED_WITH]-(n:Theme) RETURN n.name, c.corr ORDER BY c.corr DESC",
    "MATCH (s:Stock) WHERE s.rs >= 80 RETURN count(s) AS n",
    "UNWIND [1,2] AS x RETURN x",
])
def test_cypher_sandbox_allows_reads(q):
    from kg.api import is_read_only
    assert is_read_only(q)
