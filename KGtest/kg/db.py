"""Neo4j connection, configured from KGtest/.env (never printed or logged)."""
from __future__ import annotations

import os
from pathlib import Path

import certifi
from dotenv import load_dotenv
from neo4j import Driver, GraphDatabase, TrustCustomCAs, unit_of_work

load_dotenv(Path(__file__).resolve().parents[1] / ".env")

_driver: Driver | None = None


class ConfigError(RuntimeError):
    pass


def _env(*names: str) -> str | None:
    for n in names:
        if os.environ.get(n):
            return os.environ[n]
    return None


def database() -> str:
    return _env("NEO4J_DATABASE") or "neo4j"


def get_driver() -> Driver:
    global _driver
    if _driver is None:
        uri = _env("NEO4J_URI")
        user = _env("NEO4J_USERNAME", "NEO4J_USER")
        pwd = _env("NEO4J_PASSWORD")
        missing = [n for n, v in (("NEO4J_URI", uri), ("NEO4J_USERNAME", user), ("NEO4J_PASSWORD", pwd)) if not v]
        if missing:
            raise ConfigError(f"Missing in KGtest/.env: {', '.join(missing)}")
        kwargs = {}
        if uri.startswith(("neo4j+s://", "bolt+s://")):
            # python.org builds on macOS ignore the system keychain; verify against certifi's CA bundle instead
            # (override with KG_CA_BUNDLE if you are behind a TLS-inspecting proxy).
            kwargs["trusted_certificates"] = TrustCustomCAs(_env("KG_CA_BUNDLE") or certifi.where())
            uri = uri.replace("+s://", "://", 1)
            kwargs["encrypted"] = True
        _driver = GraphDatabase.driver(uri, auth=(user, pwd), **kwargs)
    return _driver


def close() -> None:
    global _driver
    if _driver is not None:
        _driver.close()
        _driver = None


def run(query: str, **params):
    """Read query -> list of dict records."""
    with get_driver().session(database=database()) as s:
        return s.execute_read(lambda tx: [r.data() for r in tx.run(query, **params)])


def run_limited(query: str, limit: int, timeout: float = 10.0) -> tuple[list[dict], bool]:
    """Read query with a server-side timeout; stops fetching after ``limit`` rows. -> (rows, truncated)."""
    @unit_of_work(timeout=timeout)
    def work(tx):
        res = tx.run(query)
        rows = []
        for rec in res:
            if len(rows) == limit:
                res.consume()
                return rows, True
            rows.append(rec.data())
        return rows, False

    with get_driver().session(database=database()) as s:
        return s.execute_read(work)
