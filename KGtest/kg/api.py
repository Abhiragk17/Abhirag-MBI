"""FastAPI backend + static UI for the knowledge-graph explorer.

    cd KGtest && .venv/bin/uvicorn kg.api:app --port 3111
"""
from __future__ import annotations

import re
from pathlib import Path

from fastapi import FastAPI, HTTPException, Query
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from neo4j.exceptions import ClientError, ServiceUnavailable
from pydantic import BaseModel

from . import db, queries

app = FastAPI(title="MBI Knowledge Graph")
UI_DIR = Path(__file__).resolve().parents[1] / "ui"

MAX_ROWS = 200
# Allow-list: read-only clauses only. Comments and backticks are stripped first so they can't hide keywords.
BLOCKED = re.compile(
    r"\b(create|merge|delete|detach|set|remove|drop|foreach|load|csv|call|yield|show|terminate|use|grant|deny|"
    r"revoke|alter|start|stop|apoc|dbms|fabric)\b", re.I)
ALLOWED_START = re.compile(r"^(match|optional\s+match|with|unwind|return)\b", re.I)


def is_read_only(query: str) -> bool:
    q = re.sub(r"/\*.*?\*/", " ", query, flags=re.S)
    q = re.sub(r"//[^\n]*", " ", q).replace("`", " ")
    q = re.sub(r"\s+", " ", q).strip()
    return bool(q) and bool(ALLOWED_START.match(q)) and not BLOCKED.search(q) and ";" not in q


@app.exception_handler(db.ConfigError)
async def _config_error(_, exc):
    return JSONResponse({"error": str(exc)}, status_code=503)


@app.exception_handler(ServiceUnavailable)
async def _unavailable(_, exc):
    return JSONResponse({"error": "Neo4j unreachable (AuraDB free instances pause when idle: resume it in the console)."},
                        status_code=503)


@app.get("/api/overview")
def overview():
    return queries.overview()


@app.get("/api/themes")
def themes(quadrant: str | None = None, sector: str | None = None):
    return queries.themes(quadrant, sector)


@app.get("/api/theme/{slug}")
def theme(slug: str):
    d = queries.theme_detail(slug)
    if not d:
        raise HTTPException(404, "theme not found")
    return d


@app.get("/api/stock/{symbol}")
def stock(symbol: str):
    d = queries.stock_detail(symbol.upper())
    if not d:
        raise HTTPException(404, "stock not found")
    return d


@app.get("/api/search")
def search(q: str = Query(min_length=1, max_length=40)):
    return queries.search(q)


@app.get("/api/graph")
def graph(mode: str = "overview", key: str | None = None):
    if mode not in {"overview", "sector", "theme", "stock"}:
        raise HTTPException(400, "mode must be overview, sector, theme or stock")
    return queries.graph(mode, key)


@app.get("/api/insights")
def insight_list():
    return [{"key": k, "title": v["title"], "why": v["why"]} for k, v in queries.INSIGHTS.items()]


@app.get("/api/insights/{key}")
def insight(key: str):
    d = queries.insight(key)
    if not d:
        raise HTTPException(404, "unknown insight")
    return d


class CypherBody(BaseModel):
    query: str


@app.post("/api/cypher")
def cypher(body: CypherBody):
    """Read-only Cypher sandbox. Writes are rejected here and by the read transaction."""
    q = body.query.strip().rstrip(";")
    if not is_read_only(q):
        raise HTTPException(400, "Only read-only MATCH/WITH/UNWIND/RETURN queries are allowed "
                                 "(no CALL, LOAD CSV, SHOW, writes or multiple statements).")
    try:
        rows, truncated = db.run_limited(q, MAX_ROWS)
    except ClientError as e:
        raise HTTPException(400, e.message)
    return {"rows": rows, "truncated": truncated}


@app.get("/")
def index():
    return FileResponse(UI_DIR / "index.html")


app.mount("/static", StaticFiles(directory=UI_DIR), name="static")
