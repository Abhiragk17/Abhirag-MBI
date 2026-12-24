"""Read-side Cypher for the KG explorer. Every insight keeps its Cypher so the UI can show it."""
from __future__ import annotations

from typing import Any

from . import db

# ---- Insights: the questions a graph answers more naturally than flat files ---------------------------------
INSIGHTS: dict[str, dict[str, str]] = {
    "catch_up": {
        "title": "Catch-up candidates",
        "why": "Themes that are not Leading yet, but are tightly correlated with a Leading theme. "
               "Rotation often spreads to correlated neighbours.",
        "cypher": """MATCH (l:Theme {quadrant:'Leading'})-[c:CORRELATED_WITH]-(t:Theme)
WHERE t.quadrant IN ['Improving','Lagging'] AND coalesce(t.low_n,false) = false AND coalesce(l.low_n,false) = false
WITH t, l, c ORDER BY c.corr DESC
WITH t, collect(l.name) AS linked, max(c.corr) AS best
RETURN t.slug AS slug, t.name AS theme, t.sector AS sector, t.quadrant AS quadrant,
       round(t.score,1) AS score, t.ret_1M AS ret_1M, round(best,2) AS best_corr,
       linked[..3] AS leading_neighbours
ORDER BY best DESC, t.score DESC LIMIT 15""",
    },
    "hidden_leaders": {
        "title": "Strong stocks in weak themes",
        "why": "Stocks with high relative strength that sit inside a Lagging or Weakening theme: "
               "idiosyncratic strength the theme score hides.",
        "cypher": """MATCH (s:Stock)-[:IN_THEME]->(t:Theme)
WHERE t.quadrant IN ['Lagging','Weakening'] AND s.rs >= 80 AND s.liquid = true
  AND coalesce(s.suspect,false) = false
RETURN s.symbol AS symbol, t.name AS theme, t.quadrant AS quadrant, s.rs AS rs,
       s.ret_21d AS ret_21d, s.rel_group_21d AS rel_theme_21d, s.bucket AS bucket
ORDER BY s.rs DESC LIMIT 20""",
    },
    "regime_fit": {
        "title": "Best themes for the current market state",
        "why": "Themes whose past average return in today's market state is high and reliable, "
               "combined with their current quadrant.",
        "cypher": """MATCH (m:MarketState {is_current:true})<-[p:PERFORMS_IN]-(t:Theme)
WHERE p.n >= 20 AND p.hit >= 55
RETURN t.slug AS slug, t.name AS theme, m.code AS state, p.avg_bps AS avg_bps, p.hit AS hit_pct,
       p.n AS sessions, t.quadrant AS quadrant, round(t.score,1) AS score
ORDER BY p.avg_bps DESC LIMIT 15""",
    },
    "sector_split": {
        "title": "Sector divergence",
        "why": "Sectors where some themes lead and others lag: the sector view alone would average this away.",
        "cypher": """MATCH (sec:Sector)<-[:IN_SECTOR]-(t:Theme)
WITH sec, collect(CASE WHEN t.quadrant='Leading' THEN t.name END) AS up,
          collect(CASE WHEN t.quadrant='Lagging' THEN t.name END) AS down
WHERE size(up) > 0 AND size(down) > 0
RETURN sec.name AS sector, size(up) AS n_leading, size(down) AS n_lagging,
       up[..3] AS leading, down[..3] AS lagging, sec.avg_score AS avg_score
ORDER BY n_leading + n_lagging DESC""",
    },
    "unthemed": {
        "title": "Strong stocks outside any theme",
        "why": "Screened stocks with no theme assigned and high RS rating: gaps in the theme list worth reviewing.",
        "cypher": """MATCH (s:Stock)
WHERE s.themed = false AND s.rs_rating >= 80
RETURN s.symbol AS symbol, s.bucket AS bucket, s.rs_rating AS rs_rating, s.ret_21d AS ret_21d,
       s.minervini_score AS minervini, s.high_52w_dist AS pct_below_52w_high
ORDER BY s.rs_rating DESC LIMIT 20""",
    },
    "diversifiers": {
        "title": "Leaders with no correlated crowd",
        "why": "Leading themes that have few strong correlations: independent trends rather than one trade repeated.",
        "cypher": """MATCH (t:Theme {quadrant:'Leading'})
WHERE coalesce(t.low_n,false) = false
OPTIONAL MATCH (t)-[c:CORRELATED_WITH]-(n:Theme {quadrant:'Leading'})
WITH t, count(n) AS leading_neighbours
RETURN t.slug AS slug, t.name AS theme, t.sector AS sector, round(t.score,1) AS score,
       leading_neighbours
ORDER BY leading_neighbours ASC, t.score DESC LIMIT 15""",
    },
}


def overview() -> dict[str, Any]:
    meta = db.run("MATCH (m:Meta {id:'snapshot'}) RETURN m.asof AS asof, toString(m.loaded_at) AS loaded_at")
    counts = db.run("MATCH (n) WHERE NOT n:Meta UNWIND labels(n) AS l RETURN l AS label, count(*) AS n ORDER BY n DESC")
    rels = db.run("MATCH ()-[r]->() RETURN type(r) AS type, count(*) AS n ORDER BY n DESC")
    state = db.run("MATCH (m:MarketState) RETURN m.code AS code, m.name AS name, m.days AS days, m.is_current AS current "
                   "ORDER BY m.code")
    quads = db.run("MATCH (t:Theme) RETURN coalesce(t.quadrant,'n/a') AS quadrant, count(*) AS n")
    sectors = db.run("MATCH (s:Sector) RETURN s{.*} AS s ORDER BY s.avg_score DESC")
    return {"meta": meta[0] if meta else None, "labels": counts, "relationships": rels,
            "states": state, "quadrants": quads, "sectors": [r["s"] for r in sectors]}


def themes(quadrant: str | None = None, sector: str | None = None) -> list[dict]:
    return [r["t"] for r in db.run(
        f"MATCH (t:Theme) WHERE ($q IS NULL OR t.quadrant = $q) AND ($s IS NULL OR t.sector = $s) "
        f"RETURN t{{.slug, .name, .sector, .quadrant, .status, .score, .rank, .rs_ratio, .rs_momentum, .pct_ema20, "
        f".ret_1W, .ret_1M, .ret_3M, .rel_1M, .n_eligible, .low_n}} AS t ORDER BY t.score DESC",
        q=quadrant, s=sector)]


def theme_detail(slug: str) -> dict | None:
    rows = db.run("MATCH (t:Theme {slug:$slug}) RETURN t{.*} AS t", slug=slug)
    if not rows:
        return None
    stocks = db.run(
        "MATCH (s:Stock)-[:IN_THEME]->(:Theme {slug:$slug}) "
        "RETURN s{.symbol, .close, .ret_1d, .ret_5d, .ret_21d, .ret_63d, .rs, .rs_rating, .rel_group_21d, .rel_vol, "
        ".from_high, .role, .bucket, .liquid, .above_ema20, .above_ema50} AS s ORDER BY coalesce(s.rs,-1) DESC",
        slug=slug)
    corr = db.run(
        "MATCH (:Theme {slug:$slug})-[c:CORRELATED_WITH]-(n:Theme) "
        "RETURN n.slug AS slug, n.name AS name, n.quadrant AS quadrant, round(n.score,1) AS score, c.corr AS corr "
        "ORDER BY c.corr DESC", slug=slug)
    regime = db.run(
        "MATCH (:Theme {slug:$slug})-[p:PERFORMS_IN]->(m:MarketState) "
        "RETURN m.code AS code, m.name AS name, m.is_current AS current, p.avg_bps AS avg_bps, p.hit AS hit, p.n AS n "
        "ORDER BY m.code", slug=slug)
    return {"theme": rows[0]["t"], "stocks": [r["s"] for r in stocks], "correlated": corr, "regime": regime}


def stock_detail(symbol: str) -> dict | None:
    rows = db.run("MATCH (s:Stock {symbol:$sym}) "
                  "OPTIONAL MATCH (s)-[:IN_THEME]->(t:Theme) RETURN s{.*} AS s, t{.slug, .name, .sector, .quadrant, .score} AS t",
                  sym=symbol)
    if not rows:
        return None
    peers = db.run(
        "MATCH (:Stock {symbol:$sym})-[:IN_THEME]->(t:Theme)<-[:IN_THEME]-(p:Stock) WHERE p.symbol <> $sym "
        "RETURN p.symbol AS symbol, p.rs AS rs, p.ret_21d AS ret_21d, p.role AS role ORDER BY coalesce(p.rs,-1) DESC LIMIT 12",
        sym=symbol)
    neighbours = db.run(
        "MATCH (:Stock {symbol:$sym})-[:IN_THEME]->(:Theme)-[c:CORRELATED_WITH]-(n:Theme) "
        "RETURN n.slug AS slug, n.name AS name, n.quadrant AS quadrant, c.corr AS corr ORDER BY c.corr DESC", sym=symbol)
    return {"stock": rows[0]["s"], "theme": rows[0]["t"], "peers": peers, "correlated_themes": neighbours}


def search(q: str, limit: int = 12) -> list[dict]:
    return db.run(
        "CALL { MATCH (s:Stock) WHERE toLower(s.symbol) CONTAINS toLower($q) "
        "RETURN 'stock' AS kind, s.symbol AS id, s.symbol AS label, s.bucket AS extra LIMIT $n "
        "UNION MATCH (t:Theme) WHERE toLower(t.name) CONTAINS toLower($q) "
        "RETURN 'theme' AS kind, t.slug AS id, t.name AS label, t.quadrant AS extra LIMIT $n "
        "UNION MATCH (x:Sector) WHERE toLower(x.name) CONTAINS toLower($q) "
        "RETURN 'sector' AS kind, x.name AS id, x.name AS label, null AS extra LIMIT $n } "
        "RETURN kind, id, label, extra", q=q, n=limit)


def insight(key: str) -> dict | None:
    spec = INSIGHTS.get(key)
    if not spec:
        return None
    return {"key": key, **spec, "rows": db.run(spec["cypher"])}


# ---- Graph views (nodes + edges for the visualisation) ---------------------------------------------------------
def _theme_node(t: dict) -> dict:
    return {"id": f"T:{t['slug']}", "kind": "theme", "label": t["name"], "quadrant": t.get("quadrant"),
            "score": t.get("score"), "ret_1M": t.get("ret_1M"), "sector": t.get("sector"), "slug": t["slug"]}


def _stock_node(s: dict) -> dict:
    return {"id": f"S:{s['symbol']}", "kind": "stock", "label": s["symbol"], "role": s.get("role"),
            "rs": s.get("rs"), "ret_21d": s.get("ret_21d"), "bucket": s.get("bucket"), "symbol": s["symbol"]}


def graph(mode: str, key: str | None = None) -> dict[str, Any]:
    nodes: dict[str, dict] = {}
    edges: list[dict] = []

    def add_sector(x: dict) -> None:
        nodes[f"X:{x['name']}"] = {"id": f"X:{x['name']}", "kind": "sector", "label": x["name"],
                                   "score": x.get("avg_score"), "n_themes": x.get("n_themes"), "ret_1M": x.get("avg_ret_1M")}

    if mode == "overview":
        for x in db.run("MATCH (s:Sector) RETURN s{.*} AS s"):
            add_sector(x["s"])
        for r in db.run("MATCH (t:Theme)-[:IN_SECTOR]->(s:Sector) RETURN t{.*} AS t, s.name AS sec"):
            nodes[f"T:{r['t']['slug']}"] = _theme_node(r["t"])
            edges.append({"source": f"T:{r['t']['slug']}", "target": f"X:{r['sec']}", "type": "IN_SECTOR"})
        for r in db.run("MATCH (a:Theme)-[c:CORRELATED_WITH]->(b:Theme) RETURN a.slug AS a, b.slug AS b, c.corr AS corr"):
            edges.append({"source": f"T:{r['a']}", "target": f"T:{r['b']}", "type": "CORRELATED_WITH", "weight": r["corr"]})
    elif mode == "sector" and key:
        for r in db.run("MATCH (s:Sector {name:$k}) RETURN s{.*} AS s", k=key):
            add_sector(r["s"])
        for r in db.run("MATCH (t:Theme)-[:IN_SECTOR]->(:Sector {name:$k}) RETURN t{.*} AS t", k=key):
            nodes[f"T:{r['t']['slug']}"] = _theme_node(r["t"])
            edges.append({"source": f"T:{r['t']['slug']}", "target": f"X:{key}", "type": "IN_SECTOR"})
        for r in db.run("MATCH (a:Theme)-[c:CORRELATED_WITH]-(b:Theme) WHERE a.sector = $k AND b.sector = $k AND a.slug < b.slug "
                        "RETURN a.slug AS a, b.slug AS b, c.corr AS corr", k=key):
            edges.append({"source": f"T:{r['a']}", "target": f"T:{r['b']}", "type": "CORRELATED_WITH", "weight": r["corr"]})
        for r in db.run("MATCH (s:Stock)-[:IN_THEME]->(t:Theme {sector:$k}) WHERE s.role = 'leader' "
                        "RETURN s{.symbol, .role, .rs, .ret_21d, .bucket} AS s, t.slug AS t", k=key):
            nodes[f"S:{r['s']['symbol']}"] = _stock_node(r["s"])
            edges.append({"source": f"S:{r['s']['symbol']}", "target": f"T:{r['t']}", "type": "IN_THEME"})
    elif mode == "theme" and key:
        for r in db.run("MATCH (t:Theme {slug:$k}) RETURN t{.*} AS t", k=key):
            nodes[f"T:{key}"] = _theme_node(r["t"])
            for x in db.run("MATCH (s:Sector {name:$n}) RETURN s{.*} AS s", n=r["t"].get("sector")):
                add_sector(x["s"])
                edges.append({"source": f"T:{key}", "target": f"X:{x['s']['name']}", "type": "IN_SECTOR"})
        for r in db.run("MATCH (s:Stock)-[:IN_THEME]->(:Theme {slug:$k}) RETURN s{.symbol, .role, .rs, .ret_21d, .bucket} AS s", k=key):
            nodes[f"S:{r['s']['symbol']}"] = _stock_node(r["s"])
            edges.append({"source": f"S:{r['s']['symbol']}", "target": f"T:{key}", "type": "IN_THEME"})
        for r in db.run("MATCH (:Theme {slug:$k})-[c:CORRELATED_WITH]-(n:Theme) RETURN n{.*} AS n, c.corr AS corr", k=key):
            nodes[f"T:{r['n']['slug']}"] = _theme_node(r["n"])
            edges.append({"source": f"T:{key}", "target": f"T:{r['n']['slug']}", "type": "CORRELATED_WITH", "weight": r["corr"]})
    elif mode == "stock" and key:
        d = stock_detail(key)
        if d:
            nodes[f"S:{key}"] = {**_stock_node(d["stock"]), "center": True}
            if d["theme"]:
                tslug = d["theme"]["slug"]
                nodes[f"T:{tslug}"] = _theme_node({**d["theme"], "ret_1M": None})
                edges.append({"source": f"S:{key}", "target": f"T:{tslug}", "type": "IN_THEME"})
                for p in d["peers"]:
                    nodes[f"S:{p['symbol']}"] = _stock_node(p)
                    edges.append({"source": f"S:{p['symbol']}", "target": f"T:{tslug}", "type": "IN_THEME"})
                for n in d["correlated_themes"]:
                    nodes[f"T:{n['slug']}"] = _theme_node(n)
                    edges.append({"source": f"T:{tslug}", "target": f"T:{n['slug']}", "type": "CORRELATED_WITH", "weight": n["corr"]})
            if d["stock"].get("bucket"):
                nodes[f"B:{d['stock']['bucket']}"] = {"id": f"B:{d['stock']['bucket']}", "kind": "bucket", "label": d["stock"]["bucket"]}
                edges.append({"source": f"S:{key}", "target": f"B:{d['stock']['bucket']}", "type": "IN_BUCKET"})
    edges = [e for e in edges if e["source"] in nodes and e["target"] in nodes]
    return {"mode": mode, "key": key, "nodes": list(nodes.values()), "edges": edges}
