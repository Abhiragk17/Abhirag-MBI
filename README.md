# Market Breadth Indicator (India)

End-of-day breadth for the top 1000 NSE stocks, built from the v3 build spec (kept in git history: `git show HEAD:MARKET_BREADTH_SPEC.md`).
Python jobs fetch and archive data and compute the indicators; a Next.js app charts them.

## Quick start

```bash
pip install -r requirements.txt
python -m mbi backfill --from 2025-01-01      # ~4 min of bhavcopies + nanocap ranking
cd web && npm install && npm run build && npm start   # http://localhost:3000
```

Then run `python -m mbi daily` after ~6:30 PM IST each trading day. You can also press
**Refresh data** in the UI, which spawns the same job.

No network? `MBI_DATA_DIR=/tmp/mbi-demo python -m mbi demo` writes synthetic data you can
use to try the UI. The command refuses to touch an archive that holds real data.

## Commands (`python -m mbi …`)

| Command | What it does |
|---|---|
| `daily [--date D] [--offline]` | Ingests new sessions and retries recent failed or fallback days, then computes and classifies |
| `backfill --from D [--to D] [--fallback] [--rebuild]` | Bulk-downloads bhavcopies (UDiFF from 2024-07-08, legacy format before that) |
| `recompute [--from] [--to] [--states-only]` | Rebuilds the indicators from the archive, offline |
| `universe --refresh [--nanocap-only] [--amfi-file X]` / `--diff [A] [B]` (`seed` allowed) / `--show` | Builds, compares or shows universe versions |
| `themes` | Group analytics from `Indian_Micro_Sector_Themes.txt`: leaderboard, rotation (RRG), movers, alerts, digest. Also runs at the end of `daily`. Writes `data/themes/` |
| `screener` | Technical screener table: 287 indicators per stock (highs/lows, moving averages, crossovers, RSI/MACD/ADX, VSTOP, relative strength, volume, patterns). Also runs at the end of `daily`. Writes `data/screener/screener_latest.json` |
| `delivery [--from D]` | NSE delivery % and VWAP archive; feeds the accumulation score (stock page, Scanner, Themes, Dashboard). Also runs in `daily`. Writes `data/delivery/` |
| `mtf [--from D]` | NSE margin trading (MTF) book per stock and market-wide (NSE only, published the next evening). Also runs in `daily`. Writes `data/mtf/` |
| `securities [--from D] [--all]` | Market cap, free float, NSE sector / industry and the price band, ASM, GSM and trade-for-trade archive. Also runs in `daily`. Writes `data/securities/` |
| `fno [--from D] [--build [--full]]` | Futures and options bhavcopy, participant OI, MWPL and ban list; build-up, option chain, IV and the `/fno` pages. `--build` re-analyses offline. Also runs in `daily`. Writes `data/fno/` |
| `consolidate` | Rebuilds `data/prices/prices_all.parquet` |
| `compare --date A --date B [--ema 20]` | Prints two days side by side |
| `export-stock SYM [--adjusted]`, `export-history`, `day-detail --date D`, `print-config`, `classify-preview --config F` | Helpers that the UI calls |

## Layout

```
mbi/        nse_client, universe, ingest, adjust, metrics, classifier, store, status, pipeline, cli, demo
web/        Next.js 14 (App Router) + Tailwind + ECharts; API routes read data/ and spawn python
data/       prices/daily/YYYY/*.parquet (raw, never overwritten), breadth/, meta/, config/
tests/      pytest, mapped to spec section 11
explanations/  guides to every feature, screenshots, and `Market Breadth Manual.pdf` (the whole manual in one file)
issues/     known problems recorded to solve later
```

Config files (all under `data/config/`, created on first run):
- `split_adjustments.json`: `SPLIT_ADJUSTED_STOCKS`, seeded from `splits_seed.csv`.
- `regime_config.json`: classifier thresholds. Edit it in the UI (Config page) or by hand, then run `mbi recompute --states-only`.
- `calendar.json`: `extra_sessions` lists weekend trading days. `short_sessions` lists Muhurat-style sessions; they are archived but skipped in the maths. Verify these dates.
- `app_config.json`: `include_today_in_avg` and `detail_days`, the number of recent days that get a pre-built per-stock table. Older days are computed on demand.

## Implementation notes and deviations

- **Archive scope.** Each daily parquet holds every EQ/BE/BZ/RR/IV row with an `INE…` ISIN, about 2,000 rows, not just the 1000. The nanocap liquidity filter needs history for stocks before they enter the universe. Columns follow spec 5.2, plus `series` and `isin`.
- **EMA window.** EMA(t) is computed over the last 320 sessions ending at t, seeded from the first close in that window. That is about 13× the EMA50 time constant, so `daily` and `recompute` produce identical values however the runs are chunked.
- **Extra history columns.** The history file adds `state_raw_ema10/50`, `rule_emaN`, `dp_emaN` and `days_in_state_emaN` after the spec's columns. State codes: BD, LD, EU, BR, LS, PA.
- **Nanocap share counts.** NSE `quote-equity` is blocked by bot protection for plain HTTP clients. The chain is NSE (3 probes), then yfinance `fast_info.shares`, then the previous ranking. Results are cached in `data/meta/shares_outstanding.csv` for 180 days. The AMFI xlsx is also supported.
- **Playwright fallback.** Implemented but optional: `pip install playwright && python -m playwright install chromium`.
- **Universe history.** Dates before the earliest universe version use that earliest version, so backfilled history carries survivorship bias.
- **Classifier preview.** The Config page's preview runs the Python classifier, so the defaults and the rules live in one place.

## Scanner

`/scanner` filters about 1,000 stocks on 212 technical fields (see `scanning.txt` for the term list this was built from).
Build conditions with a searchable field picker (`Close > 1.3 × 52W low` works: compare a field against another field), match all or any,
restrict the universe by bucket, theme group, liquidity and trading status, pick result columns, sort, export CSV, link to each stock's chart,
and save scans in the browser. Sixteen ready-made scans cover breakouts, trend template, leaders, crossovers, VSTOP flips, pullbacks, squeezes and more.
The page reads `data/screener/screener_latest.json`; filtering runs in the browser. Conventions:

- Distances are in %. `High distance` is how far the close is below the high (0 = at the high); `Low distance` is how far above the low.
- "Last ... change / cross" fields count periods since the event, and 1 means it happened on the latest bar.
- Weekly and monthly indicators are built from the daily bars; the unfinished current week or month is the latest bar.
- The archive is short (about two years): 3Y and 5Y fields stay empty, "all-time" means since the archive starts, and ADX 12M needs about 25 months.
- Benchmarks: real NSE Nifty 50 and Nifty 500 (`alpha_n50_*`, `crs_n500_*` and so on, from the index archive) plus the older equal-weight proxies (Largecap bucket, whole market), kept so saved scans still work. "Industry" uses your theme group, or the stock's NSE industry when it has none.
- Custom fields beyond the term list: RS rating (1-99), trend-template score, Bollinger squeeze, NR7, inside bar, range contraction, volume dry-up, up/down volume, extension in ATRs, pullback to EMA20.

## Themes & sector rotation

`/themes` ranks the 137 groups in `Indian_Micro_Sector_Themes.txt` (override with `data/config/themes.txt`), including large-cap groups (private and PSU banks, NBFCs, pharma, IT services, auto OEMs, steel, oil and gas and more). `Indian_Theme_Sectors.json` rolls them up into 23 sectors (override with `data/config/theme_sectors.json`); the **Sectors** tab ranks sectors and drills into their groups. A **Benchmark** picker on the page chooses what relative strength is measured against: all theme stocks (default), the top-1000 universe, or one market-cap bucket.
Each group is an equal-weight index of its liquid stocks; relative strength is measured against all theme stocks.
Views: leaderboard and heatmap, rotation graph (RRG, with a time slider), top group and stock movers, a stock explorer
(leaders and laggards inside each group), emerging and fading themes, breadth thrusts, a daily digest, a TradingView-style
watchlist export, the groups that work in each market state, and group correlation. `/themes/<group>` has the detail page.
Everything is editable on the Config page (thresholds, score weights, aliases, the group list), stored in `data/config/theme_config.json` and `data/config/themes.txt`.
Full explanation: [explanations/themes and sector rotation.md](explanations/themes%20and%20sector%20rotation.md).

## Delivery, surveillance and F&O

`python -m mbi delivery`, `securities` and `fno` (each with `--from 2025-01-01` for history) add NSE delivery %, market cap / free float, price bands and ASM / GSM / trade-for-trade status, and the full futures and options archive. They are display extras: a failure never fails the breadth job. The accumulation score appears on stock pages, in the Scanner and in the Themes leaderboard; `/fno` is the derivatives dashboard. ASM has no history on NSE, so it is recorded from the day the job first runs. Full explanation: [delivery size and surveillance.md](explanations/delivery%20size%20and%20surveillance.md) and [futures and options.md](explanations/futures%20and%20options.md).

## AI insights (Claude Agent SDK)

Context-aware AI sits on top of the computed data. It lives entirely in `web/` (`web/lib/ai`, `web/app/api/ai`, `web/components/ai`); nothing in `mbi/` changes.

| Where | What it does |
|---|---|
| Dashboard | **AI market briefing**: regime read, what changed vs. prior session and recent weeks, bucket divergences, and `find_similar_days` analogs (what breadth did 5/10/20 sessions after comparable days) |
| Themes | **AI rotation brief**: where money is flowing, what is fading, whether leadership is broad or narrow against the breadth regime |
| Theme group | **AI group read**: trajectory, who drives the group, concentration |
| Stock page | **AI stock read**: setup, standing versus group peers, risk/invalidation |
| Scanner | **Describe a scan** in plain English (mapped to real fields, validated, match-count tested, loosened if too tight), plus **AI read of these matches** |
| Everywhere | **Ask AI** copilot (⌘K / Ctrl+K). Each page registers what it shows (`useAiContext`), so questions can be terse |

How it works:
- The agent gets only read-only in-process tools over `data/` (`web/lib/ai/tools.ts`): market snapshot, breadth history, similar days, theme overview/group, stock snapshot, field search, run scan. Built-in tools (files, shell, web) are disabled and project settings are not loaded.
- Insights are cached per data date in `data/ai/` (git-ignored). Cards check the cache on load and only spend tokens when you click Generate or Regenerate.
- Auth: uses the Claude Code login on the machine running `npm start`, or `ANTHROPIC_API_KEY`. `MBI_AI_MODEL` picks the model (default `sonnet`).
- Output is descriptive analysis of EOD data, not investment advice. The prompts forbid price targets and buy/sell calls.
