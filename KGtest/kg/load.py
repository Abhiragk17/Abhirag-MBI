"""Load the latest snapshot into Neo4j (idempotent; safe to re-run daily).

    python -m kg.load            # from KGtest/
    python -m kg.load --dry-run  # build and count only, no database needed
"""
from __future__ import annotations

import argparse
import sys

from . import db
from .snapshot import Snapshot, build_snapshot

CONSTRAINTS = [
    "CREATE CONSTRAINT stock_symbol IF NOT EXISTS FOR (n:Stock) REQUIRE n.symbol IS UNIQUE",
    "CREATE CONSTRAINT theme_slug IF NOT EXISTS FOR (n:Theme) REQUIRE n.slug IS UNIQUE",
    "CREATE CONSTRAINT sector_name IF NOT EXISTS FOR (n:Sector) REQUIRE n.name IS UNIQUE",
    "CREATE CONSTRAINT bucket_name IF NOT EXISTS FOR (n:Bucket) REQUIRE n.name IS UNIQUE",
    "CREATE CONSTRAINT state_code IF NOT EXISTS FOR (n:MarketState) REQUIRE n.code IS UNIQUE",
]
INDEXES = [
    "CREATE INDEX theme_quadrant IF NOT EXISTS FOR (n:Theme) ON (n.quadrant)",
    "CREATE INDEX stock_role IF NOT EXISTS FOR (n:Stock) ON (n.role)",
]

# label -> key property
NODE_KEYS = {"Sector": "name", "Bucket": "name", "MarketState": "code", "Theme": "slug", "Stock": "symbol"}

# edge type -> (Cypher that creates edges from $rows). All are rebuilt each run.
EDGE_QUERIES = {
    "IN_SECTOR": "UNWIND $rows AS r MATCH (t:Theme {slug:r.theme}), (s:Sector {name:r.sector}) CREATE (t)-[:IN_SECTOR]->(s)",
    "IN_THEME": "UNWIND $rows AS r MATCH (a:Stock {symbol:r.stock}), (t:Theme {slug:r.theme}) CREATE (a)-[:IN_THEME]->(t)",
    "IN_BUCKET": "UNWIND $rows AS r MATCH (a:Stock {symbol:r.stock}), (b:Bucket {name:r.bucket}) CREATE (a)-[:IN_BUCKET]->(b)",
    "PERFORMS_IN": ("UNWIND $rows AS r MATCH (t:Theme {slug:r.theme}), (m:MarketState {code:r.state}) "
                    "CREATE (t)-[:PERFORMS_IN {avg_bps:r.avg_bps, hit:r.hit, n:r.n}]->(m)"),
    "CORRELATED_WITH": ("UNWIND $rows AS r MATCH (a:Theme {slug:r.a}), (b:Theme {slug:r.b}) "
                        "CREATE (a)-[:CORRELATED_WITH {corr:r.corr, window:r.window}]->(b)"),
}
BATCH = 500


def _chunks(rows: list, n: int = BATCH):
    for i in range(0, len(rows), n):
        yield rows[i:i + n]


MIN_ROWS = {"Theme": 50, "Stock": 500, "Sector": 5, "Bucket": 1, "MarketState": 1}


def check_snapshot(snap: Snapshot, allow_stale: bool = False) -> None:
    """Refuse to load a snapshot that would wipe the graph (empty input) or mix sessions."""
    for label, minimum in MIN_ROWS.items():
        n = len(snap.nodes.get(label, []))
        if n < minimum:
            raise SnapshotError(f"{label}: only {n} rows (expected >= {minimum}); an input file is probably empty or failed to build")
    for etype in ("IN_THEME", "IN_SECTOR", "IN_BUCKET"):
        if not snap.edges.get(etype):
            raise SnapshotError(f"no {etype} edges in snapshot")
    stale = [w for w in snap.warnings if w.startswith("date mismatch")]
    if stale and not allow_stale:
        raise SnapshotError("; ".join(stale) + " (rerun the missing job, or pass --allow-stale)")


class SnapshotError(RuntimeError):
    pass


def load(snap: Snapshot) -> dict[str, int]:
    """Write the snapshot in ONE transaction: readers see the old graph or the new one, never half."""
    drv = db.get_driver()

    def work(tx) -> dict[str, int]:
        written: dict[str, int] = {}
        for label, key in NODE_KEYS.items():
            rows = snap.nodes.get(label, [])
            q = f"UNWIND $rows AS r MERGE (n:{label} {{{key}: r.{key}}}) SET n = r"
            for chunk in _chunks(rows):
                tx.run(q, rows=chunk).consume()
            # drop nodes that are no longer in the snapshot (e.g. delisted stocks); guarded by check_snapshot
            tx.run(f"MATCH (n:{label}) WHERE NOT n.{key} IN $keep DETACH DELETE n", keep=[r[key] for r in rows]).consume()
        for etype, q in EDGE_QUERIES.items():
            tx.run(f"MATCH ()-[r:{etype}]->() DELETE r").consume()
            n = 0
            for chunk in _chunks(snap.edges.get(etype, [])):
                n += tx.run(q, rows=chunk).consume().counters.relationships_created
            written[etype] = n
        tx.run("MERGE (m:Meta {id:'snapshot'}) SET m.asof = $asof, m.loaded_at = datetime()", asof=snap.asof).consume()
        return written

    with drv.session(database=db.database()) as s:
        for q in CONSTRAINTS + INDEXES:  # schema changes can't share a transaction with writes
            s.run(q).consume()
        written = s.execute_write(work)
    for etype, n in written.items():
        want = len(snap.edges.get(etype, []))
        if n != want:
            raise SnapshotError(f"{etype}: wrote {n} of {want} edges (an endpoint node is missing); transaction was committed, inspect the data")
    return written


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--dry-run", action="store_true", help="build the snapshot and print counts only")
    ap.add_argument("--allow-stale", action="store_true", help="load even if input files are from different dates")
    args = ap.parse_args(argv)

    snap = build_snapshot()
    print(f"snapshot asof {snap.asof}")
    for k, v in snap.counts().items():
        print(f"  {k:24s} {v}")
    for w in snap.warnings[:10]:
        print("  warning:", w)
    if len(snap.warnings) > 10:
        print(f"  ... {len(snap.warnings) - 10} more warnings")
    if args.dry_run:
        return 0
    try:
        check_snapshot(snap, args.allow_stale)
        written = load(snap)
    except (db.ConfigError, SnapshotError) as e:
        print(f"error: {e}", file=sys.stderr)
        return 2
    finally:
        db.close()
    print("loaded edges:", ", ".join(f"{k}={v}" for k, v in written.items()))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
