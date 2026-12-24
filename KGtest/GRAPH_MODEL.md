# Graph model (v1, snapshot only)

Source of truth stays in `data/`. The graph holds only the latest session
(`themes_latest.json -> date`) and is rebuilt/overwritten by a loader.
Every node and edge carries no history; each node has `asof`.

## Findings that shaped the model
- 112 themes defined in `Indian_Micro_Sector_Themes.txt`; 1297 stocks, **each in exactly one theme**.
  So there is no stock-in-many-themes overlap, and a theme-overlap (Jaccard) edge would be empty.
- No sector/industry/company-name data anywhere. Only cap bucket (LARGECAP..NANOCAP) for 1001 stocks.
- Screener covers 1001 stocks (215 columns); only 694 of them are in a theme.
  1297 themed stocks vs 1001 screener stocks -> some stocks have theme data but no screener data, and vice versa.
- Theme correlation (60d) and regime stats cover 105 of the 112 themes.
- Symbol aliases exist in `themes_latest.json` coverage, but the stock files already use NSE symbols, so no aliasing is applied; a mismatch would show up as a stock with no theme.

## Nodes
| Label | Key | Properties | Source |
|---|---|---|---|
| `Stock` | `symbol` | close, ret_1d, ret_5d, ret_21d, ret_63d, ret_126d, rs, rel_group_21d, rel_group_63d, rel_vol, from_high, above_ema20, above_ema50, tv_cr, liquid, is_new, role (leader/laggard/new/none) | `themes_stocks.json` |
| | | + (when in screener): ret_12m, rs_rating, rsi_14d, adx_14d, high_52w_dist, range_pos_52w, minervini_score, alpha_mkt_1m, alpha_mkt_3m, new_high_20d, atr_pct_14d | `screener_latest.json` |
| `Theme` | `slug` | name, score, score_5d, rank, rank_5d, rs_ratio, rs_momentum, quadrant, pct_ema20, pct_ema50, pct_near_high, vol_exp, ret_1D/1W/1M/3M/6M, rel_1D/1W/1M/3M/6M, n_total, n_eligible, low_n, status (emerging / deteriorating / thrust / none), days_in_leading | `themes_latest.json`, digest |
| `Bucket` | `name` | LARGECAP, MIDCAP, SMALLCAP, MICROCAP, NANOCAP | screener `bucket` |
| `MarketState` | `code` | LS, BD, EU, LD, BR, PA; `is_current` | `themes_regime.json` |

## Relationships
| Edge | Properties | Notes |
|---|---|---|
| `(Stock)-[:IN_THEME]->(Theme)` | none | 1297 edges |
| `(Stock)-[:IN_BUCKET]->(Bucket)` | none | 1001 edges |
| `(Theme)-[:CORRELATED_WITH]->(Theme)` | corr, window=60 | top 5 per theme, corr >= 0.5; ~500 edges |
| `(Theme)-[:PERFORMS_IN]->(MarketState)` | avg_bps, hit, n | static regime stats, 105 x 6 |

## Added after review
- `Sector` layer (18 nodes, `IN_SECTOR` edges): hand-made mapping in `kg/sectors.py`; the snapshot warns about unmapped themes.
- Theme `status` is emerging > deteriorating > thrust; `is_thrust` is kept separately because a theme can be in several lists.
- Stock `suspect` flag is stored; the hidden-leaders insight excludes suspect stocks.

## Optional, off by default
- `(Stock)-[:CORRELATED_WITH]->(Stock)`: not stored today; compute from prices, top 5 per stock.

## Size
About 1.4k nodes and 3.5k edges. AuraDB Free limit is far higher.

## Daily load
One transaction: `MERGE` on key and `SET` properties, delete nodes not in the snapshot, rebuild all edges, update `Meta`.
The loader refuses to run when a node label is near-empty or the input files carry different dates (`--allow-stale` overrides).
Unique constraints on `Stock.symbol`, `Theme.slug`, `Bucket.name`, `MarketState.code`.
