/** Hover help for every concept in the app: what it is, and how to read it.
 * Thresholds quoted are the starting defaults in regime_config.json (editable on Config). */
export interface GlossaryEntry { title: string; what: string; read?: string }

export const GLOSSARY = {
  // ---------------------------------------------------------------- header
  session: {
    title: "Session",
    what: "The latest NSE trading day whose end-of-day data has been downloaded and computed.",
    read: "Every number on the dashboard is as of this day's close. NSE publishes the data after about 6:30 PM IST.",
  },
  universe: {
    title: "Universe version",
    what: "The date of the stock list in use: the top 1000 NSE stocks by market cap, split into five rank buckets.",
    read: "It's rebuilt every six months after the June and December index reconstitutions. Past days keep the list that was in force then.",
  },
  data_status: {
    title: "Data status",
    what: "Health of the latest download: OK, recovered, from a fallback source, partial, or failed.",
    read: "Anything other than OK means some numbers may rest on incomplete data. See Data & Quality for details.",
  },
  ema_selector: {
    title: "EMA span",
    what: "Which exponential moving average (10, 20 or 50 sessions) is used for breadth and for the market situation everywhere in the app.",
    read: "EMA10 reacts within days (short-term swings), EMA20 is the medium-term default, EMA50 shows the slower trend.",
  },
  refresh: {
    title: "Refresh data",
    what: "Runs the daily job (python -m mbi daily). It fetches any missing sessions, retries recent failed days, recomputes and reclassifies.",
    read: "It takes a few seconds. Run it once a day after NSE publishes, around 6:30 PM IST.",
  },

  // ---------------------------------------------------------------- market situation
  market_situation: {
    title: "Market situation",
    what: "One of six states (Bullish domination, Lack of demand, Euphoria, Bearish domination, Lack of supply, Panic), decided from breadth (P) and volume ratio (VR) for the selected bucket.",
    read: "It describes current conditions, not a forecast. The playbook line suggests which setups tend to suit the state.",
  },
  sessions_in_state: {
    title: "Sessions in state",
    what: "How many trading days the current confirmed state has lasted.",
    read: "A new state is confirmed only after it shows up 2 sessions in a row, which filters one-day noise. A low count means a fresh change, a high count an established condition.",
  },
  raw_state: {
    title: "Raw state (no smoothing)",
    what: "Shows each day's classification on its own, without the 2-session confirmation filter.",
    read: "Raw reacts a day earlier but flips more often. Use it to spot a change that hasn't been confirmed yet.",
  },
  breadth: {
    title: "Breadth: % above EMA (P)",
    what: "The percentage of valid stocks in the bucket whose close is above their own EMA.",
    read: "Above 60% is strong (most stocks trending up), 40–60% mixed, below 40% weak. 80% and above is overheated and below 20% oversold.",
  },
  dp: {
    title: "dP: 5-session trend",
    what: "Breadth today minus breadth five sessions ago, in percentage points.",
    read: "Positive means breadth is improving, negative means it's deteriorating. It only tips the decision in two borderline cells of the rule table.",
  },
  vol_ratio: {
    title: "Volume ratio (VR)",
    what: "The number of stocks trading at 1.5× or more of their 20-day average volume, divided by the number trading below 0.5× of it.",
    read: "Below 0.5 is a quiet market, 0.5–1 normal, above 1 active and above 2 a climax day. VR shows intensity, not direction: read it together with breadth.",
  },
  vol_regime: {
    title: "Volume regime",
    what: "A plain-language band for the volume ratio.",
    read: "<0.25 extreme low demand / fear · 0.25–0.5 choppy and muted (most common) · 0.5–0.7 improving · 0.7–1 building demand · 1–2 high demand · ≥2 extreme excess / climax.",
  },
  rule_grid: {
    title: "How it was decided",
    what: "The decision table: rows are breadth zones, columns are volume-ratio zones, and each cell names the state it produces. Today's cell is outlined.",
    read: "Two overrides run first: panic (VR ≥ 2 with P < 30) and euphoria (P ≥ 80). Cells marked X/Y switch to Y when the 5-session trend condition holds.",
  },
  playbook: {
    title: "Playbook: focus on",
    what: "The trade setups that typically suit the current state.",
    read: "Use it as a filter for which setups to prioritise, not as a signal to trade.",
  },
  valid: {
    title: "Valid stocks",
    what: "Stocks counted in today's numbers. A stock is excluded if it didn't trade, has fewer than 50 sessions of history, shows an unexplained price jump (possible unadjusted split), or has no volume average.",
    read: "If many stocks are excluded, the bucket's numbers rest on a smaller sample.",
  },
  buckets: {
    title: "Buckets",
    what: "The 1000 stocks are split by market-cap rank: Largecap 1–100, Midcap 101–250, Smallcap 251–500, Microcap 501–750, Nanocap 751–1000, plus ALL.",
    read: "Each bucket is computed independently. Smaller caps naturally have lower volume ratios, so compare a bucket against its own history.",
  },

  // ---------------------------------------------------------------- dashboard charts
  range: {
    title: "Date range and zoom",
    what: "Sets the period shown by every chart below. You can also drag or scroll on any chart to zoom, and all charts follow.",
    read: "Use 1M or 3M to read recent day-by-day changes and 1Y or All for regimes and cycles.",
  },
  bucket_picker: {
    title: "Bucket for single-bucket charts",
    what: "Chooses the bucket for charts that show one bucket at a time: heavy vs light volume bars, % above EMA, state map and state statistics.",
  },
  vr_chart: {
    title: "Volume ratio over time",
    what: "Each line is one bucket's daily volume ratio. The guide lines mark the regime edges (0.25, 0.5, 1, 2).",
    read: "Spikes above 2 are climax days: in a weak market often capitulation, in a strong one a blow-off. Long stretches below 0.5 mean a muted market with little conviction. Log scale keeps spikes from flattening the rest.",
  },
  vr_buckets: {
    title: "Buckets to plot",
    what: "Tick the buckets to draw. Fewer lines are easier to read.",
    read: "ALL is the overall market. Add one bucket to compare it against the whole.",
  },
  hl_bars: {
    title: "Heavy vs light volume stocks",
    what: "Upward bars are stocks trading at 1.5× or more of their normal volume, downward bars stocks below 0.5×. The ratio of the two is the volume ratio.",
    read: "Shows whether a VR change came from more heavy-volume stocks or from fewer quiet ones.",
  },
  ema_chart: {
    title: "% of stocks above EMA",
    what: "Breadth over time for the EMA chosen in the header. The shaded zones mark overheated (≥80%) and oversold (<20%).",
    read: "A rising line means more stocks are recovering their trend. Readings near the extremes tend to revert. Divergence between buckets shows where strength or weakness is concentrated.",
  },
  timeline: {
    title: "Market situation timeline",
    what: "One coloured cell per day per bucket, showing that day's state.",
    read: "Long bands are persistent regimes. Frequent colour changes mean an unsettled, choppy market.",
  },
  heatmap: {
    title: "Heatmap",
    what: "Days across, buckets down, each cell coloured by breadth or by volume ratio.",
    read: "Spot whether strength or weakness started in large caps or small caps and how it spread.",
  },
  state_map: {
    title: "State map",
    what: "Plots the bucket on the decision grid (VR across, breadth up) with a trail of the last 10 sessions. The slider replays history.",
    read: "The direction of the trail shows where the market is heading: for example, moving up from bottom-left means a recovery from fear.",
  },
  state_stats: {
    title: "State statistics",
    what: "How often each state occurred in the selected range, and how long it typically lasted.",
    read: "Days = total sessions in the state · Share = % of the range · Runs = separate stretches · Avg run = typical length · Longest = longest stretch.",
  },
  transitions: {
    title: "Transition matrix",
    what: "How many times the state changed from one state (row) to another (column).",
    read: "Darker cells are common transitions, e.g. how often Panic gives way to Lack of supply versus straight to Bullish.",
  },
  compare_days: {
    title: "Compare days",
    what: "Puts two sessions side by side for every bucket: state, volume ratio, breadth and counts, with the difference B − A.",
    read: "Useful for checking what changed over a week or since a key day.",
  },

  // ---------------------------------------------------------------- stocks
  stocks_table: {
    title: "Stocks",
    what: "The per-stock inputs behind the breadth numbers for one session.",
    read: "Sort by rel_vol to see which stocks drove the volume ratio, or filter to excluded stocks to see why they were left out.",
  },
  rel_vol: {
    title: "rel_vol: relative volume",
    what: "Today's volume ÷ the stock's average volume over the previous 20 sessions.",
    read: "≥ 1.5 counts as heavy (▲ high) and < 0.5 as light (▼ low). Values in between aren't counted in the volume ratio.",
  },
  close_adj: {
    title: "Close",
    what: "The raw closing price. A ÷ factor appears when the stock had a split or bonus, and the EMAs use the adjusted price.",
  },
  ema_flags: {
    title: "Above / below EMA",
    what: "Whether the stock's split-adjusted close is above its 10, 20 and 50 session EMA. The selected EMA is in bold.",
    read: "Hover a flag to see the EMA value. Breadth (P) is the share of valid stocks marked ▲ above.",
  },
  stock_status: {
    title: "Status",
    what: "Valid stocks are counted. Excluded stocks are left out of that day's numbers, with the reason shown.",
  },
  archive: {
    title: "Archive",
    what: "Downloads this stock's full stored daily open, high, low, close and volume as CSV.",
  },

  // ---------------------------------------------------------------- data & quality
  last_job: {
    title: "Last job",
    what: "The most recent background run (daily, backfill, recompute or reclassify) and its result.",
    read: "Run daily fetches new sessions. Recompute rebuilds every indicator from the stored archive without downloading.",
  },
  universe_card: {
    title: "Universe & calendar",
    what: "Where the stock list came from, how old it is, the holiday calendar source, and network status.",
    read: "A stale nanocap list or an old universe means bucket membership may be out of date.",
  },
  downloads: {
    title: "Downloads",
    what: "Export the full indicator history, or one stock's raw or split-adjusted OHLCV.",
  },
  suspected: {
    title: "Suspected unadjusted events",
    what: "Stocks whose close jumped by more than ×1.6 or fell below ×0.6 of the previous close with no split-list entry, which usually means an unrecorded split or bonus.",
    read: "They're excluded from that day's counts. If it's a real split, add the suggested line to the split list and recompute.",
  },
  split_list: {
    title: "Split list",
    what: "The splits and bonuses used to adjust historical prices and volumes, so the EMAs and averages don't see false jumps.",
    read: "Rows with issues are ignored until fixed.",
  },
  day_log: {
    title: "Per-day status log",
    what: "For each session: data source, download attempts, missing symbols, excluded symbols and any errors.",
    read: "Status ok means clean data. Recovered or fallback means the data came another way. Partial means some symbols are missing.",
  },
  events: {
    title: "Recent events",
    what: "A timeline of recoveries, fallbacks and failures recorded by the downloader and jobs.",
  },
  run_log: {
    title: "Run log",
    what: "Raw text output of the background jobs, for debugging.",
  },

  // ---------------------------------------------------------------- config
  cfg_thresholds: {
    title: "Market situation thresholds",
    what: "All the cut-offs used to turn breadth and volume ratio into a state.",
    read: "Changes only affect the labels, not the underlying numbers. Check the live preview, then Save & reclassify to apply to all history.",
  },
  p_zones: {
    title: "P zones",
    what: "Breadth cut-offs: VL < L ≤ M ≤ H ≤ VH. Each value is the lower edge of that zone (inclusive).",
    read: "Defaults: L 20, M 40, H 60, VH 80.",
  },
  vr_zones: {
    title: "VR zones",
    what: "Volume-ratio cut-offs for the decision table's columns: low < mid ≤ high. Extreme is used by the panic override.",
    read: "Defaults: mid 0.5, high 1.0, extreme 2.0.",
  },
  panic: {
    title: "Panic override",
    what: "Before the table is used: if VR is at least this value and breadth is below this level, the state is Panic.",
    read: "It catches capitulation days: a volume climax while most stocks are already broken.",
  },
  euphoria: {
    title: "Euphoria override",
    what: "Before the table is used: if breadth is at or above this level, the state is Euphoria regardless of volume.",
  },
  trend_smoothing: {
    title: "Trend & smoothing",
    what: "dP window: how many sessions back the breadth trend (dP) compares. confirm_days: how many consecutive days a new state must appear before it's confirmed.",
    read: "A larger confirm_days gives fewer false flips but slower reaction.",
  },
  decision_table: {
    title: "Decision table",
    what: "The state for every breadth zone × volume zone combination. Starred cells switch to their second state when a trend condition on dP holds.",
  },
  live_preview: {
    title: "Live preview",
    what: "How many stored day × bucket states would change if the edited config were applied, per EMA.",
    read: "A small number means a fine-tune. A large one means you're redefining the states.",
  },
  raw_json: {
    title: "Raw JSON",
    what: "The full config file, including table cells and regime bands. Edit here for anything without a form field, then Apply JSON.",
  },
  th_page: {
    title: "Themes & sector rotation",
    what: "Groups the 1,297 stocks in your theme file into 112 industries and themes, and shows which ones are leading, rotating in, or fading.",
    read: "Start with the Leaderboard for who leads, then the Rotation graph for who is turning, then Movers for individual stocks.",
  },
  th_group_index: {
    title: "Group index",
    what: "An equal-weight index of the group's counted stocks: each day it moves by the average return of those stocks, chained over time.",
    read: "Equal weight keeps one giant stock from dominating a small theme. It is not a tradable index.",
  },
  th_market_bar: {
    title: "Market (equal weight)",
    what: "The benchmark every group is compared with: an equal-weight index of every counted stock across all groups.",
    read: "If a group beats this line, it is outperforming the typical theme stock, not a cap-weighted index like the Nifty.",
  },
  th_recompute: {
    title: "Recompute themes",
    what: "Re-runs the theme analytics (python -m mbi themes) from the stored price archive. It does not download anything.",
    read: "Use it after changing settings or the group list on the Config page. The normal daily refresh already does this for you.",
  },
  th_low_n: {
    title: "Show low-n groups",
    what: "Low-n means the group has fewer counted stocks than the minimum (default 3), usually because most of its stocks are illiquid or newly listed.",
    read: "With so few stocks one name decides the whole group, so these are hidden from rankings and the rotation graph. Tick the box to see them anyway, and treat them with caution.",
  },
  th_leaderboard: {
    title: "Group leaderboard",
    what: "All groups ranked by the leadership score, with returns, breadth and volume side by side. Click a header to sort and a group name to open it.",
    read: "Score near 100 with Leading quadrant, high %>EMA20 and rising volume is the strongest picture. Rank arrows show the change over 5 sessions.",
  },
  th_score: {
    title: "Leadership score (0-100)",
    what: "A blend of four percentile ranks across all groups: relative strength vs the market over 1M/3M/6M, breadth inside the group, RS momentum, and traded-value expansion.",
    read: "90 means ahead of 90% of groups on the blend. It is relative: in a falling market the best group can still be falling. Weights are editable on the Config page.",
  },
  th_quadrant: {
    title: "Rotation quadrant",
    what: "Where the group sits on the rotation graph: Leading (strong and gaining), Weakening (strong but fading), Lagging (weak and fading), Improving (weak but gaining).",
    read: "Groups usually move clockwise: Improving → Leading → Weakening → Lagging.",
  },
  th_rel_3m: {
    title: "3M vs market",
    what: "The group's 3-month return minus the market's, in percentage points.",
    read: "Positive means it beat the average theme stock over 3 months, whatever the market did.",
  },
  th_pct_ema: {
    title: "% above EMA",
    what: "The share of the group's counted stocks closing above their EMA20 (or EMA50).",
    read: "High and rising means the whole group is participating, not just one stock. The arrow shows the change over 5 sessions.",
  },
  th_near_high: {
    title: "Near 52-week high",
    what: "The share of counted stocks within 5% of their 52-week high.",
    read: "Leading themes usually have many stocks near highs.",
  },
  th_vol_exp: {
    title: "Volume expansion",
    what: "The group's average traded value over the last 10 sessions divided by its average over the last 60.",
    read: "Above 1 means more money is flowing in than usual. Below 1 means interest is drying up.",
  },
  th_n: {
    title: "Stocks counted (n)",
    what: "Counted stocks / stocks in the group. A stock counts when it has enough history and enough daily traded value.",
    read: "A big gap means many stocks are illiquid or new, so the group index rests on fewer names.",
  },
  th_heatmap: {
    title: "Group heatmap",
    what: "Every group as a tile, coloured by the metric you pick and sized by how many stocks are counted. Hover for details, click to open.",
    read: "Look for clusters of green (leaders) or red (laggards) sharing a theme. Use the metric switch to compare return, outperformance, score and breadth.",
  },
  th_rrg: {
    title: "Rotation graph (RRG)",
    what: "Plots every group by RS-Ratio (is it stronger than the market over the medium term?) and RS-Momentum (is that strength rising or falling?). Both are centred on 100.",
    read: "Right side = outperforming, top = gaining. The tail shows where the group was in recent weeks, ending at the dot. Click a dot to open the group.",
  },
  th_rs_ratio: {
    title: "RS-Ratio",
    what: "The group's relative strength line (group index ÷ market index) divided by its own moving average, times 100.",
    read: "Above 100 means the group is above its recent relative trend, so it is outperforming.",
  },
  th_rs_momentum: {
    title: "RS-Momentum",
    what: "100 plus the change in RS-Ratio over the momentum window (default 10 sessions).",
    read: "Above 100 means relative strength is rising. A Leading group whose momentum dips below 100 moves to Weakening, an early warning.",
  },
  th_rrg_pick: {
    title: "Groups shown",
    what: "Which groups are plotted. Top 15 / Top 30 use the leadership score on the as-of date. Leading and Improving filter by quadrant.",
    read: "Showing fewer groups keeps the chart readable. 'All' can get crowded.",
  },
  th_rrg_tail: {
    title: "Tail length",
    what: "How many weeks of history each group's trail shows (one point per week).",
    read: "Long tails show a group's full rotation. Short tails show only the latest move.",
  },
  th_rrg_asof: {
    title: "As-of date and play",
    what: "Move the slider to see the chart as it looked on an earlier date, or press Play to watch groups rotate over time.",
    read: "Useful for seeing how past leaders entered Leading, and how long leadership lasted.",
  },
  th_rrg_highlight: {
    title: "Highlight a group",
    what: "Picks one group and dims the others so you can follow its path.",
    read: "The listing beside the chart shows every group by quadrant, with its score.",
  },
  th_movers: {
    title: "Top movers",
    what: "The biggest gainers and losers over the chosen period, for groups (index return) and for stocks.",
    read: "Stocks shown are liquid, not newly listed, and traded today, so illiquid circuit-limit names don't crowd the list.",
  },
  th_rs_stock: {
    title: "Stock RS",
    what: "The stock's percentile rank (0-100) across all liquid theme stocks, averaged over its 1M, 3M and 6M returns.",
    read: "80 means it has beaten 80% of theme stocks. It is relative, not absolute.",
  },
  th_role: {
    title: "Leader / laggard",
    what: "Leader: RS 70 or more and beating its own group over 3 months. Laggard: RS under 30 and trailing its group. New: listed within the last 60 sessions.",
    read: "Leaders in leading groups are the usual place to look for continuation setups.",
  },
  th_vs_group: {
    title: "Vs group",
    what: "The stock's return minus its own group's index return over the same period.",
    read: "Positive means the stock is outperforming its peers, not just riding the theme.",
  },
  th_rel_vol: {
    title: "Relative volume",
    what: "Today's volume divided by the stock's average of the previous 20 sessions.",
    read: "Above 1.5 means unusual activity. Very high values on thin stocks are common and less meaningful.",
  },
  th_explorer: {
    title: "Stock explorer",
    what: "Every liquid theme stock in one table. Filter by group or role, search by symbol, and click a header to sort.",
    read: "Try role = Leaders with a leading group selected to shortlist candidates.",
  },
  th_digest: {
    title: "Daily digest",
    what: "A one-screen summary: the leading groups, leader stocks inside them, the weakest groups, and the alerts.",
    read: "Download it as Markdown or JSON, or export the watchlist.",
  },
  th_emerging: {
    title: "Emerging themes",
    what: "Groups that moved from Improving or Lagging into Leading within the last N sessions (default 10).",
    read: "Early rotation signal: a fresh entry into Leading with rising breadth is more interesting than a group that has been Leading for months.",
  },
  th_deteriorating: {
    title: "Losing leadership",
    what: "Groups that were Leading within the last N sessions and are now Weakening or Lagging.",
    read: "A warning to tighten risk on stocks from these groups.",
  },
  th_thrust: {
    title: "Breadth thrust",
    what: "The share of a group's stocks above EMA20 rose sharply (default 30+ points in 5 sessions) to a high level (default 60%+).",
    read: "Many stocks turning up together suggests real group-wide demand rather than one stock's move.",
  },
  th_watchlist: {
    title: "Watchlist export",
    what: "A text file in the same ###GROUP,NSE:SYMBOL format as your source file: the top stocks (by RS, above EMA50, liquid) of the leading groups.",
    read: "Import it into TradingView as a watchlist. Group and stock counts are set on the Config page.",
  },
  th_regime: {
    title: "Groups by market state",
    what: "For each market-breadth state (BD, LD, EU, BR, LS, PA), the average daily return of each group minus the market, on days the market was in that state.",
    read: "It shows what has tended to work in each state. It is descriptive, not a forecast, and states with few days give noisy numbers.",
  },
  th_corr: {
    title: "Group correlation",
    what: "How closely groups' daily returns move together over the last 60 sessions (1 = identical). The heatmap is ordered so similar groups sit together.",
    read: "Two high-correlation groups are effectively the same bet. Low or negative pairs diversify.",
  },
  th_corr_pick: {
    title: "Pick a group",
    what: "Lists the groups that move most and least like the one you choose.",
    read: "Use it to find real diversifiers for a position.",
  },
  th_group_page: {
    title: "Group page",
    what: "Everything about one group: its index against the market, relative strength, rotation, internal breadth, score history and every stock in it.",
    read: "Faded rows are illiquid stocks that are excluded from the group index.",
  },
  th_illiquid: {
    title: "Illiquid",
    what: "Stocks whose 20-day median traded value is below the minimum on the Config page.",
    read: "They appear in the table but don't affect the group index or the rankings.",
  },
  cfgth_liquidity: {
    title: "Liquidity filter",
    what: "A stock counts in a group only if its 20-day median daily traded value is at least this amount (shown in lakh rupees; 100 lakh = 1 crore).",
    read: "Higher values give cleaner, tradable groups but fewer stocks per group. Lower values include thin micro-caps that can distort small groups.",
  },
  cfgth_history: {
    title: "History and new listings",
    what: "Minimum sessions before a stock counts (skips IPO noise), and how young a stock must be to be tagged 'new'.",
    read: "Recent IPOs often jump 50%+ on listing. Raising the minimum keeps them out longer.",
  },
  cfgth_winsor: {
    title: "Daily return clip",
    what: "Each stock's daily return is capped at this percentage up or down before averaging into the group.",
    read: "Stops a single circuit-limit day from moving a small group. 20% matches NSE's widest regular band.",
  },
  cfgth_min_size: {
    title: "Group size limits",
    what: "Minimum counted stocks for a group to be ranked, and the minimum counted on a given day for the group index to move.",
    read: "Raising the first hides more thin groups. The second only matters on days when many stocks in a group did not trade.",
  },
  cfgth_rrg: {
    title: "Rotation windows",
    what: "RS-Ratio window: the moving-average length that RS is compared with. Momentum window: the lookback for the change in RS-Ratio. Tail step: sessions between tail points. History: how many sessions the graph keeps.",
    read: "Longer windows give smoother, slower rotation. Shorter windows react faster but jitter more.",
  },
  cfgth_weights: {
    title: "Score weights",
    what: "How much each component contributes to the leadership score. They are normalised, so only the ratios matter.",
    read: "Raise 'Relative strength' for a pure trend view. Raise 'Breadth' to favour groups where most stocks participate.",
  },
  cfgth_alerts: {
    title: "Alert thresholds",
    what: "Emerging/deteriorating look-back, and the breadth thrust rule: rise in % above EMA20, within a number of sessions, to at least a level.",
    read: "Tighter thresholds give fewer, stronger alerts.",
  },
  cfgth_misc: {
    title: "Correlation, lists and watchlist",
    what: "Correlation window in sessions, how many stocks each top list shows, and how many groups and stocks per group go into the watchlist export.",
  },
  cfgth_aliases: {
    title: "Symbol aliases",
    what: "Maps a symbol in your group list to the NSE symbol used in the price archive when they differ (for example M_M → M&M).",
    read: "Characters like _ are already tried as & and - automatically. Add an alias only for symbols that still show as unmapped.",
  },
  cfgth_list: {
    title: "Group list",
    what: "The groups and their stocks, one group per line: ###GROUP NAME,NSE:SYMBOL,NSE:SYMBOL. A stock that appears in two groups stays in the first.",
    read: "Saving writes data/config/themes.txt and leaves the original file untouched. Reset returns to the original list.",
  },

  // ---------------------------------------------------------------- delivery, size, surveillance and F&O
  stock_profile: {
    title: "Size, surveillance and delivery",
    what: "NSE data about the company's size, how the exchange treats the stock, and whether buyers are holding or day-trading it.",
    read: "Read the chips first (is it big, liquid, under any watch list?), then the delivery verdict and chart.",
  },
  deliv_pct: {
    title: "Delivery %",
    what: "The share of the day's traded shares that were taken for delivery instead of being bought and sold again the same day.",
    read: "High delivery means people are holding positions (conviction). Low means intraday trading. Compare with the stock's own 50-day average, not with other stocks.",
  },
  accum_score: {
    title: "Accumulation score (0-100)",
    what: "A blend of five checks over the last 20 sessions: delivered volume on up days vs down days (30), delivery money flow (25), accumulation minus distribution days (20), delivery trend (15) and whether price is still un-extended (10).",
    read: "65+ is accumulation, 55+ with flat price is silent accumulation, 20 or less with 3+ distribution days is distribution. It describes behaviour, not a forecast.",
  },
  silent_accum: {
    title: "Silent accumulation",
    what: "Delivery is rising and the score is 55+, yet the price moved less than 8% in a month.",
    read: "Buyers may be absorbing supply quietly before a move. It can also fizzle, so watch whether price starts to follow.",
  },
  deliv_updown: {
    title: "Up / down delivery",
    what: "Delivered shares on up-close days divided by delivered shares on down-close days over 20 sessions.",
    read: "Above 1.5 means holders buy more on strength than they sell on weakness (accumulation). Below 0.7 is the opposite.",
  },
  deliv_flow: {
    title: "Delivery money flow",
    what: "Where each day closed inside its high-low range (+1 at the high, -1 at the low), weighted by delivered shares, over 20 sessions. Shown from -100 to +100.",
    read: "Positive means delivered shares changed hands near the day's high. Negative means near the low.",
  },
  accum_days: {
    title: "Accumulation and distribution days",
    what: "Accumulation day: price closed up on delivered quantity at least 1.25 times its 20-day average. Distribution day: the same on a down close. Counted over the last 20 sessions.",
    read: "Many more accumulation than distribution days suggests steady buying; the reverse suggests holders are selling into moves.",
  },
  deliv_trend: {
    title: "Delivery trend",
    what: "Average delivery % of the last 10 sessions minus the average of the 50 sessions before them, in percentage points.",
    read: "Rising delivery means growing conviction. A big fall means the stock is turning into a day-trading vehicle.",
  },
  deliv_qty_rel: {
    title: "Delivered vs 20D average",
    what: "Today's delivered shares divided by their average over the previous 20 sessions.",
    read: "2 or more is a delivery spike. A spike on an up day is read as buying by holders, on a down day as selling by holders.",
  },
  mcap: {
    title: "Market cap",
    what: "Issued shares multiplied by the latest close, from NSE's share count.",
    read: "It sets the size bucket and how easily the stock can be traded. It is left blank if a split or bonus has made the stored share count stale.",
  },
  free_float: {
    title: "Free float",
    what: "The part of the company's shares that is not held by promoters or locked in, and so is actually available to trade. Free-float market cap is that part's value.",
    read: "A low free float (say under 25%) means a small supply of tradable shares, so the price can move sharply on modest volume.",
  },
  impact_cost: {
    title: "Impact cost",
    what: "NSE's estimate of how much worse than the quoted price a large market order would fill, as a percentage.",
    read: "Under 0.1% is very liquid. Higher means wider spreads and thin order books, so expect slippage.",
  },
  price_band: {
    title: "Circuit band",
    what: "The largest move NSE allows in a day (2%, 5%, 10% or 20%), or no band for index and F&O stocks. Trading stops when the stock hits it.",
    read: "Stocks closing at the upper or lower circuit show one-sided demand or supply. A band cut often follows a runaway move.",
  },
  surveillance: {
    title: "Surveillance (ASM, GSM, trade-for-trade)",
    what: "Watch lists the exchange uses for risky or unusual stocks. ASM (stages 1-4) and GSM raise margins and add restrictions. Trade-for-trade (BE/BZ series) allows delivery trades only, no intraday.",
    read: "Treat any listing as a risk flag: these stocks tend to be volatile and thin. ASM history is only collected from the day the job first ran.",
  },
  margin_pct: {
    title: "Margin",
    what: "The margin NSE currently requires on the stock (VaR plus extreme-loss plus ad hoc).",
    read: "Higher margin means the exchange sees the stock as riskier.",
  },
  nse_sector: {
    title: "NSE sector and industry",
    what: "NSE's own classification of the company, for example Financial Services > Banks.",
    read: "Use it to compare a stock with true industry peers, which can differ from the app's theme groups.",
  },
  deliv_trend_card: {
    title: "Delivery % by market-cap bucket",
    what: "Delivered value as a share of traded value, for the whole market and each size bucket, one point per session.",
    read: "Large caps usually run near 60% and nanocaps near 30%. Sudden jumps often mark index rebalance or expiry days, not conviction. Rising delivery with rising prices is healthier than a rally on falling delivery.",
  },
  th_deliv: {
    title: "Group delivery %",
    what: "Delivered value divided by traded value across the group's liquid, established stocks, with the change against each stock's own 50-day norm.",
    read: "A group whose delivery is rising while it leads on price has holders behind the move.",
  },
  th_accum_net: {
    title: "Accumulation minus distribution",
    what: "Share of the group's stocks with an accumulation signal minus the share with a distribution signal, in percentage points.",
    read: "Positive means more stocks are being accumulated than distributed. Small groups swing a lot, so check n.",
  },
  fno_page: {
    title: "Futures & Options",
    what: "End-of-day derivatives data from NSE: futures and options open interest, prices, implied volatility, who holds what, and the ban list.",
    read: "Open interest (OI) is the number of contracts still open. Rising OI means new positions are being added; falling OI means positions are closing.",
  },
  long_buildup: {
    title: "Long build-up",
    what: "Futures price rose and open interest rose.",
    read: "New buyers are opening long positions, which is usually a supportive sign. Strongest when volume and delivery agree.",
  },
  short_buildup: {
    title: "Short build-up",
    what: "Futures price fell and open interest rose.",
    read: "New sellers are opening short positions, a bearish positioning sign.",
  },
  short_covering: {
    title: "Short covering",
    what: "Futures price rose while open interest fell.",
    read: "Traders who were short are closing out. The rise is fuelled by buying back, not new longs, so it can fade once covering ends.",
  },
  long_unwinding: {
    title: "Long unwinding",
    what: "Futures price fell while open interest fell.",
    read: "Traders who were long are exiting. The fall is from selling out, not new shorts.",
  },
  fno_map: {
    title: "Build-up map",
    what: "Every F&O stock placed by futures price change (across) and futures open-interest change (up). Bubble size is the value of open interest.",
    read: "Right and up is long build-up, left and up short build-up, right and down short covering, left and down long unwinding. Large bubbles matter more than small ones.",
  },
  fut_oi: {
    title: "Futures open interest",
    what: "The value of all open futures contracts for the underlying, across expiries (shares multiplied by settlement price).",
    read: "A rising line with rising price means growing conviction. Falling OI means positions are closing. It drops sharply every monthly expiry.",
  },
  pcr: {
    title: "Put-call ratio (PCR)",
    what: "Open interest in put options divided by open interest in call options on the nearest expiry.",
    read: "Above about 1.3 is put-heavy (often read as support, since put writers defend levels). Below 0.7 is call-heavy. Index PCR jumps when the weekly expiry rolls.",
  },
  atm_iv: {
    title: "Implied volatility (ATM IV)",
    what: "How much movement the option market is pricing in, from the at-the-money call and put, as an annual percentage.",
    read: "Higher means options are dearer and a bigger move is expected. Compare with its own history using the percentile, not with other stocks.",
  },
  iv_pctile: {
    title: "IV percentile",
    what: "Where today's implied volatility ranks among the last year's values, 0 to 100.",
    read: "80+ means options are expensive for this stock; 20 or less means cheap. Cheap options before a compressed price range can precede a move, but not always.",
  },
  iv_skew: {
    title: "IV skew",
    what: "Implied volatility of a put about 5% below the market minus a call about 5% above it, in volatility points.",
    read: "Positive means traders pay more for downside protection than for upside. A rising skew is a sign of growing caution.",
  },
  basis_carry: {
    title: "Basis and cost of carry",
    what: "Basis is the near-month future's premium over the spot price. Carry is the same premium turned into an annual rate.",
    read: "Normally positive and close to interest rates. A sharply higher carry points to aggressive long buying; negative carry (a discount) shows heavy short pressure.",
  },
  rollover: {
    title: "Rollover %",
    what: "The share of futures open interest already sitting in later expiries than the near month.",
    read: "It climbs in the last week before expiry as traders move positions forward. Higher than usual rollover suggests positions are being kept, not closed.",
  },
  max_pain: {
    title: "Max pain",
    what: "The strike price at which option writers would pay out the least if the underlying finished there on expiry, worked out from open interest.",
    read: "Prices sometimes drift toward it near expiry, but it is a tendency, not a rule.",
  },
  call_wall: {
    title: "Call wall (resistance zone)",
    what: "The strike above the current price with the most call open interest.",
    read: "Call writers have the most at stake there, so it often acts as a ceiling until broken or until the writers cover.",
  },
  put_wall: {
    title: "Put wall (support zone)",
    what: "The strike below the current price with the most put open interest.",
    read: "Put writers defend it, so it often acts as a floor until it breaks.",
  },
  range_ruler: {
    title: "Option range ruler",
    what: "A one-line map: put wall on the left, call wall on the right, spot as a dot and max pain as a diamond, with each level's distance from spot.",
    read: "Where option writers are concentrated forms an expected trading range. Spot near a wall is testing it.",
  },
  fno_expiry: {
    title: "Option expiry",
    what: "The nearest option expiry that still has a trading day left, and how many days remain.",
    read: "Index options expire weekly, stock options monthly. Option stats jump when the expiry rolls over.",
  },
  market_pulse: {
    title: "Market pulse: build-up breadth",
    what: "How many F&O stocks fall in each build-up state each day, with the median at-the-money implied volatility.",
    read: "A run of long build-up and short covering is broad risk-on positioning; short build-up and long unwinding the opposite. Rising median IV shows growing nervousness.",
  },
  sector_flow: {
    title: "Sector flow",
    what: "The value of futures OI added or removed today by NSE sector, positive for long build-up and short covering, negative for short build-up and long unwinding.",
    read: "It shows which sectors traders are leaning into or out of today. It is one day's positioning, not a trend.",
  },
  participants: {
    title: "Participant positioning",
    what: "NSE reports open positions by FII (foreign funds), DII (domestic funds), Pro (proprietary traders) and Client (mostly retail).",
    read: "FII index futures % long is the most-watched gauge of foreign mood: a low figure means they are heavily short. Clients often take the opposite side of FIIs.",
  },
  mwpl: {
    title: "MWPL and F&O ban",
    what: "MWPL is the market-wide position limit, the most open interest allowed in a stock. Usage is how much of it is used.",
    read: "At 95% the stock enters the ban: no new positions, only reductions, until usage falls below 80%. Positions are often unwound near the limit, which can move the price.",
  },
  fno_chain: {
    title: "Option chain",
    what: "Open interest for every strike of one expiry: puts on the left, calls on the right. The toggle switches between total OI and today's change.",
    read: "Big bars mark where writers are concentrated. Today's change shows where fresh writing or unwinding is happening.",
  },
  term_structure: {
    title: "Futures term structure",
    what: "Price, open interest and basis for each futures expiry: near, next and far month.",
    read: "Healthy markets show a gentle upward slope. Large OI in the far month means positions are being rolled forward.",
  },
  lot_size: {
    title: "Lot size",
    what: "The number of shares in one futures or options contract.",
    read: "Contract value is price times lot size. Open interest in the app is in shares; divide by the lot size for lots.",
  },
  fno_table: {
    title: "All F&O stocks",
    what: "Every F&O stock with its derivatives metrics. Click a heading to sort.",
    read: "Combine the filters, for example long build-up plus low IV percentile plus low MWPL usage, to find candidates worth a closer look.",
  },
  peers_card: {
    title: "Peers and group standing",
    what: "Compares this stock with the other stocks in its theme group (or, if it has none, with stocks in the same NSE industry), and shows how the group itself is doing.",
    read: "Strong stocks in strong groups are the cleanest setups. A leader in a weak group, or a laggard in a strong one, is a warning to look closer.",
  },
  peer_rank: {
    title: "Rank in group",
    what: "Where the stock stands among its peers by RS rating (a 1-99 score of its 3, 6, 9 and 12-month returns against all stocks). 1st means the strongest of the peers.",
    read: "Top third means a leader of its group; bottom third a laggard. Also check the share of peers it is beating.",
  },
  rel_group: {
    title: "Return vs group",
    what: "The stock's return over the period minus the average return of its peers, in percentage points.",
    read: "Positive means it is outperforming its group. A stock that beats its group over 1M, 3M and 6M is showing consistent leadership.",
  },
  group_standing: {
    title: "Group rotation quadrant",
    what: "The theme group's position on the rotation graph: Leading, Weakening, Lagging or Improving, from its relative strength against the market and the momentum of that strength.",
    read: "Leading and Improving groups attract money; Weakening and Lagging are losing it. The group's rank is out of all theme groups.",
  },
  th_sectors: {
    title: "Sector layer",
    what: "The 137 theme groups are rolled up into about 23 sectors (Financials, Healthcare, Capital Goods and so on). A sector is scored exactly like a group: one equal-weight index of all its stocks, measured against the benchmark.",
    read: "Start here to see which broad part of the market is leading, then open a sector to see which groups inside it are driving it. A strong sector with a few weak groups means the strength is concentrated.",
  },
  th_sector_col: {
    title: "Sector",
    what: "The sector this group belongs to in the sector layer.",
    read: "Use the sector filter to see only the groups of one sector.",
  },
  th_benchmark: {
    title: "Benchmark for relative strength",
    what: "What every group and sector is compared with. The default is an equal-weight index of all theme stocks. You can switch to the whole top-1000 universe or to one market-cap bucket.",
    read: "Pick Largecap to ask 'who is beating large caps?', or Smallcap to compare with small caps. Quadrants and scores change because 'strong' is always relative. Changing it recomputes the Themes page.",
  },
  th_sector_groups: {
    title: "Groups inside the sector",
    what: "The theme groups that belong to this sector, each with its own score and rotation quadrant.",
    read: "If the sector is Leading but most of its groups are Weakening, the strength is narrow. Click a group to open it.",
  },
  // ---------------------------------------------------------------- ATR, home panels, indices
  atr: {
    title: "ATR (average true range)",
    what: "How far the price typically moves in one bar, averaged over 14 bars (Wilder's method) and counting overnight gaps. Shown in rupees (points for an index) and as a percentage of the close.",
    read: "An ATR of 25 (2%) means a normal day covers about ₹25. Traders use it to set stops outside normal noise and to size positions: a higher ATR % means a more volatile stock. On the full chart it follows the bar under the cursor and the chosen timeframe.",
  },
  extension: {
    title: "Over-extended candles (ATR% multiple)",
    what: "The close's % distance from the EMA you choose, divided by ATR(14) as a % of the close. A candle is marked when that reaches your multiple: pink dot above the candle when stretched above the EMA, teal dot below it when stretched below.",
    read: "A stock 9% above its EMA with a 3% ATR is at 3×. A mark means the move is stretched, so chasing is riskier and a pause or pullback is more likely; it is not a reversal signal by itself. Strong trends can stay extended for many sessions. Short EMAs usually need smaller multiples than long ones. The small charts match the full chart for EMA 10, 20, 50 and 200. For other lengths they work from about a year of bars, so long ones (100 or more) can miss or add marks there; trust the full chart.",
  },
  breakout_pct: {
    title: "% within the 52-week high",
    what: "How close to the 52-week high a stock must be to count as in the breakout window. Blank means 3%. The other checks stay the same: above EMA 20 and SMA 50, RSI(14) at least 55.",
    read: "A smaller number keeps only stocks right at the high; a larger one also catches stocks still building up to it. The Breakout window table column always uses 3%.",
  },
  mtf_book: {
    title: "MTF (margin trading facility) book",
    what: "Money brokers have lent clients to buy shares, from NSE's daily disclosure. BSE's smaller book is not included. The file for a session comes out the next evening.",
    read: "A rising book means more leveraged buying; a sharp fall means positions are being closed, sometimes by force. A large book in a weak stock is a risk: falling prices can trigger more selling.",
  },
  mtf_chg: {
    title: "Change in the MTF book",
    what: "Percent change in the funded amount over 1, 5 or 20 sessions. Blank when the starting book was under Rs 1 crore or a file is missing.",
    read: "Rising funding with a flat price can mean leveraged buyers are absorbing supply, or that they are stuck. It is context, not a signal by itself.",
  },
  mtf_days: {
    title: "MTF book in days of traded value",
    what: "The funded amount divided by the average daily NSE traded value of the last 20 sessions.",
    read: "The higher the number, the longer it would take for funded positions to get out, so a sell-off can be sharper.",
  },
  mtf_mcap: {
    title: "MTF book as % of market cap",
    what: "The funded amount as a share of the company's market capitalisation.",
    read: "Higher means a bigger part of the company is held with borrowed money. Compare similar-sized companies.",
  },
  range_52w: {
    title: "52-week range",
    what: "The lowest and highest prices of the last 252 trading sessions, adjusted for splits. If less history is available, it covers all of it.",
    read: "A close near the top of the range shows strength; near the bottom, weakness.",
  },
  home_watchlist: {
    title: "Watchlist",
    what: "The stocks you starred, with their last close and 1-day change. Lists are saved in this browser.",
    read: "Use the menu to switch lists. Click a symbol to preview its chart.",
  },
  home_viewed: {
    title: "Most viewed",
    what: "The stocks you previewed or opened most often, today or over the last week. Counted only in this browser.",
    read: "A quick way back to the names you have been studying. It says nothing about how good a stock is.",
  },
  home_scans: {
    title: "Scans with most matches",
    what: "The ready-made and saved scans that match the most stocks on the latest session.",
    read: "Many matches for bullish scans suggests strength is widespread. Click a scan to see its stocks.",
  },
  home_movers: {
    title: "Market movers",
    what: "The biggest gainers and losers over the chosen period, and stocks that set a new 52-week high or low today. Thinly traded stocks are left out.",
    read: "Look for several movers from the same group: that often points to a theme rather than one-off news.",
  },
  idx_page: {
    title: "NSE indices",
    what: "The main NSE indices with their close, breadth and valuation, from NSE's end-of-day index file.",
    read: "Compare large, mid, small and micro caps to see which part of the market is holding up. Click an index for its full chart.",
  },
  idx_from_high: {
    title: "From high",
    what: "How far the index closed below its highest close of the last 250 sessions.",
    read: "0% means it is at a new high. −10% or lower is commonly called a correction.",
  },
  idx_breadth: {
    title: "% above moving average",
    what: "The share of stocks in the matching market-cap bucket (or in the whole top 1000 for the Nifty 50 and Nifty 500) that closed above their own 50-session simple moving average (the default, set in the index config).",
    read: "Above 60% means most stocks are taking part. A rising index with a falling number here is being carried by a few names.",
  },
  idx_signal: {
    title: "Divergence signal",
    what: "Flags when an index and its breadth disagree. Bearish: the index is near its high while fewer stocks are above their average. Bullish: the index is near its low while more stocks are recovering.",
    read: "It's an early warning, not a trade signal. A dash means there is no clear disagreement: price is not near an extreme, breadth has not moved enough, or breadth data is missing.",
  },
  idx_volume: {
    title: "Index volume",
    what: "The total number of shares traded today across the stocks in the index, in crore shares (1 crore = 10 million).",
    read: "Compare an index with its own past, not with another index: they hold different numbers of stocks.",
  },
  idx_pe: {
    title: "P/E (price to earnings)",
    what: "The index price divided by the combined earnings per share of its companies.",
    read: "Higher means investors pay more for each rupee of profit. It's most useful against the same index's own history.",
  },
  idx_pb: {
    title: "P/B (price to book)",
    what: "The index price divided by the combined net assets (book value) of its companies.",
    read: "Lower is cheaper relative to assets. Useful for bank-heavy indices.",
  },
  idx_yield: {
    title: "Dividend yield",
    what: "Dividends paid over the past year as a percentage of the index price.",
    read: "It usually rises when prices fall. A high yield often goes with a cheaper market.",
  },
  cap_rotation: {
    title: "Cap rotation",
    what: "Each market-cap index divided by the Nifty 100 and rebased to 100 at the start of the range.",
    read: "A rising line means that tier is beating large caps, which usually happens when investors take more risk. All lines falling means money is moving to large caps.",
  },
} satisfies Record<string, GlossaryEntry>;

export type GlossaryKey = keyof typeof GLOSSARY;
