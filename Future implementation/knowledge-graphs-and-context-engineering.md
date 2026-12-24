# Knowledge Graphs and Context Engineering: Future Implementation Ideas

Status: ideas only, nothing implemented. Written from the project description in CLAUDE.md, not from a code review. Check against the current `mbi/` and `web/` code before building.

## 1. Knowledge graph

The data is already relational, but it sits in flat JSON and parquet files. A graph would make the relationships queryable.

**Nodes:** Stock, Theme, Sector, Industry, Regime state, Date, Event (results, corporate actions).

**Edges:**
- `BELONGS_TO`: stock to theme (many-to-many)
- `PEER_OF`
- `SUPPLIES_TO`
- `LEADS` / `LAGS`: theme to theme
- `ENTERED_STATE`: stock to regime, with date

### Use cases
1. **Overlapping themes.** A stock like a cable maker can sit in "Cables & Wires", "Power T&D" and "Capex". A graph can show that three "leading" themes are driven by the same 12 stocks, so they aren't independent signals.
2. **Lead/lag between themes.** Compute lagged correlations between theme RRG paths and store them as edges. Example: "Auto ancillaries historically turn about 2 weeks after Autos". Rotation alerts become "this theme is moving, and its usual followers haven't moved yet".
3. **Supply-chain contagion.** If EMS or semiconductors break down, query the downstream themes that depend on them (`SUPPLIES_TO`) and flag them as at risk.
4. **Breadth by cluster.** Group stocks by graph community instead of the official sector. Then ask whether the 5 stocks hitting 52-week highs are one cluster or spread across the market.
5. **Explainable screener hits.** For each hit, return its path: stock, theme, theme rank, regime state. That path is a traceable "why".

### Implementation notes
- Start small: NetworkX or a SQLite edges table, rebuilt by `recompute`. A graph database isn't needed at this scale.
- Rebuilding offline from the archive keeps the rule that derived data must be rebuildable.
- Keep it deterministic and free of look-ahead, so `daily` and `recompute` give identical results.
- If an output file schema changes in `mbi/`, update the reader in `web/lib` and `web/app/api`.
- Add tests in `tests/` for any change to themes or the classifier.

## 2. Context engineering (for the AI features)

This is about controlling what the model sees. It matters more than the model choice.

1. **Pre-computed briefing packets.** Don't hand the LLM raw CSVs. Have Python build a compact, structured daily summary: regime, breadth deltas vs. 5 and 20 days ago, top and bottom 5 themes with RRG quadrant changes, and new alerts. About 1-2k tokens, deterministic and cacheable.
2. **Retrieval over `explanations/`.** The manual already defines the terms (VR, EMA320, quadrants). Retrieve only the relevant section when the user asks "what does this mean?", so answers match the project's definitions.
3. **Tool use instead of stuffing.** Give the model small tools such as `get_theme(slug)`, `get_stock_state(symbol)` and `compare_dates(a, b)`. It then pulls only what it needs. The model quotes tool output and doesn't recompute numbers, so they stay exact.
4. **Historical analogs.** Index past dates by their breadth/regime fingerprint. Then "today looks like 2024-06-04 and 2023-03-20" is retrieved, with what happened over the next 20 sessions. Must stay look-ahead-safe.
5. **Prompt caching.** Put the stable parts first (system prompt, methodology, config thresholds). Put the daily packet last, so each day's call is cheap.
6. **Guardrails.** Tell the model that classification comes only from the Python classifier. This follows the existing rule against duplicating classifier logic in TypeScript. Thresholds live in `data/config/regime_config.json`.

## 3. Combined (GraphRAG-style)

Ask "why is Defence leading?". The system walks the graph to the constituents, the correlated themes and the recent state changes. It packs only that subgraph into the context. The model then writes the narrative from verified facts.

## 4. Suggested order

1. **Daily briefing packet + tool-based Q&A.** Cheapest and most useful, no new infrastructure.
2. **Theme overlap and lead/lag edges.** Computed in `mbi/themes` and exposed through one API route.
3. **Historical analog retrieval.** Last, since it needs the most care to avoid look-ahead.

## 5. Open questions
- How are the current AI features built (prompts, data passed in, model used)? Review before designing.
- Where should graph edges be stored: `data/` as a derived file, or SQLite?
- How should edge staleness be handled when themes are recomputed?
- After any user-visible change, run `/update-manual` so `explanations/` and the PDF stay current.
