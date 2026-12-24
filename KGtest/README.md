# KGtest: knowledge-graph explorer (Neo4j AuraDB)

Sandbox that loads the latest MBI session (themes, stocks, sectors, market states) into Neo4j and
explores it. Nothing in `mbi/` or `web/` depends on it. Model: `GRAPH_MODEL.md`.

## Setup
```
cd KGtest
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
```
Create `KGtest/.env` (git-ignored) with `NEO4J_URI` (neo4j+s://...), `NEO4J_USERNAME`, `NEO4J_PASSWORD`
and optionally `NEO4J_DATABASE`. Behind a TLS-inspecting proxy, set `KG_CA_BUNDLE` to your CA file.

## Run
```
.venv/bin/python -m kg.load --dry-run     # build snapshot, print counts (offline)
.venv/bin/python -m kg.load               # load into AuraDB (idempotent, rerun daily)
.venv/bin/uvicorn kg.api:app --port 3111  # UI + API at http://localhost:3111
.venv/bin/python -m pytest                # offline tests
```

## Layout
- `kg/snapshot.py` reads `data/` into nodes and edges (pure, tested). `kg/sectors.py` maps the 112 themes to 18 sectors by hand.
- `kg/load.py` MERGEs nodes, rebuilds edges, removes stale nodes. Graph = latest session only.
- `kg/queries.py` Cypher for the API, including the five insights. `kg/api.py` FastAPI, plus a read-only Cypher endpoint.
- `ui/` no-build front end (ECharts): Overview, Graph (force layout, correlation slider, detail panel), Insights, Themes, Query lab.

AuraDB Free pauses when idle: resume it in the console if the UI shows "Neo4j unreachable".
