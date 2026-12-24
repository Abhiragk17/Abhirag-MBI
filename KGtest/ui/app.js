"use strict";
// MBI knowledge-graph explorer. No build step: ECharts from CDN, everything else is plain JS.

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const cssVar = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();

const QUADS = ["Leading", "Improving", "Weakening", "Lagging"];
const QUAD_VAR = { Leading: "--good", Improving: "--accent", Weakening: "--warning", Lagging: "--critical" };
const quadColor = q => cssVar(QUAD_VAR[q] || "--muted");

const fmt = (v, d = 1) => (v == null || Number.isNaN(v) ? "–" : Number(v).toLocaleString("en-IN", { maximumFractionDigits: d, minimumFractionDigits: d }));
const pct = v => (v == null ? "–" : `<span class="${v >= 0 ? "pos" : "neg"}">${v > 0 ? "+" : ""}${fmt(v, 1)}%</span>`);
const badge = q => (q ? `<span class="badge" style="background:${quadColor(q)}">${esc(q)}</span>` : "");

const state = { overview: null, themes: [], themeSort: { key: "score", dir: -1 }, graph: null, mode: "overview", key: null };
const charts = {};

async function api(path, opts) {
  const r = await fetch(path, opts);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || j.detail || r.statusText);
  return j;
}
function banner(msg) {
  const b = $("#banner");
  b.hidden = !msg;
  b.textContent = msg || "";
}
const guard = fn => async (...a) => { try { banner(""); return await fn(...a); } catch (e) { banner(e.message); } };

function chart(id) {
  const el = document.getElementById(id);
  if (charts[id] && charts[id].getDom() !== el) { charts[id].dispose(); delete charts[id]; }
  return (charts[id] ||= echarts.init(el));
}
const textStyle = () => ({ color: cssVar("--ink-2"), fontFamily: "system-ui" });

// ---------------------------------------------------------------- tabs
function showTab(name, auto = true) {
  $$(".tabs button").forEach(b => b.setAttribute("aria-selected", String(b.dataset.tab === name)));
  $$(".tab").forEach(t => (t.hidden = t.id !== `tab-${name}`));
  Object.values(charts).forEach(c => c.resize());
  if (name === "insights" && !$("#insights").children.length) loadInsights();
  if (name === "graph" && auto && !state.graph) openGraph("overview");
}
$$(".tabs button").forEach(b => b.addEventListener("click", () => showTab(b.dataset.tab)));
window.addEventListener("resize", () => Object.values(charts).forEach(c => c.resize()));

// ---------------------------------------------------------------- overview
async function loadOverview() {
  state.overview = await api("/api/overview");
  state.themes = await api("/api/themes");
  const o = state.overview;
  $("#asof").textContent = o.meta ? `Snapshot ${o.meta.asof} · latest session only, no history` : "No snapshot loaded";
  const cur = o.states.find(s => s.current);
  const chip = $("#state-chip");
  chip.hidden = !cur;
  if (cur) chip.innerHTML = `Market state <strong>${esc(cur.code)}</strong> · ${esc(cur.name)}`;
  renderOverview();
  fillFocus();
  fillThemeFilters();
  renderThemes();
}

function renderOverview() {
  const o = state.overview;
  const n = l => o.labels.find(x => x.label === l)?.n ?? 0;
  const rels = o.relationships.reduce((a, r) => a + r.n, 0);
  const leading = o.quadrants.find(q => q.quadrant === "Leading")?.n ?? 0;
  $("#kpis").innerHTML = [
    ["Stocks", n("Stock")], ["Themes", n("Theme")], ["Sectors", n("Sector")],
    ["Relationships", rels], ["Leading themes", leading],
  ].map(([l, v]) => `<div class="kpi"><div class="v">${v.toLocaleString("en-IN")}</div><div class="l">${l}</div></div>`).join("");

  // stacked bar: sectors x quadrants
  const sectors = [...o.sectors].sort((a, b) => (a.avg_score ?? 0) - (b.avg_score ?? 0));
  const key = { Leading: "n_leading", Improving: "n_improving", Weakening: "n_weakening", Lagging: "n_lagging" };
  chart("chart-sectors").setOption({
    textStyle: textStyle(),
    grid: { left: 8, right: 16, top: 28, bottom: 8, containLabel: true },
    legend: { top: 0, textStyle: textStyle() },
    tooltip: { trigger: "axis", axisPointer: { type: "shadow" } },
    xAxis: { type: "value", minInterval: 1, splitLine: { lineStyle: { color: cssVar("--line") } } },
    yAxis: { type: "category", data: sectors.map(s => s.name), axisLabel: { color: cssVar("--ink-2") } },
    series: QUADS.map(q => ({
      name: q, type: "bar", stack: "q", barMaxWidth: 22, itemStyle: { color: quadColor(q) },
      data: sectors.map(s => s[key[q]] || 0),
    })),
  }, true);
  chart("chart-sectors").off("click");
  chart("chart-sectors").on("click", p => openGraph("sector", sectors[p.dataIndex].name));

  // schema diagram
  const el = $("#chart-schema");
  const w = el.clientWidth, h = el.clientHeight;
  const pos = { Bucket: [.18, .15], Stock: [.18, .55], Theme: [.52, .55], Sector: [.86, .55], MarketState: [.52, .88] };
  $("#schema-note").textContent = `Themes are also linked to each other by CORRELATED_WITH (${o.relationships.find(r => r.type === "CORRELATED_WITH")?.n ?? 0} edges, 60-day correlation).`;
  const count = Object.fromEntries(o.labels.map(l => [l.label, l.n]));
  const relN = Object.fromEntries(o.relationships.map(r => [r.type, r.n]));
  const col = { Stock: "--muted", Theme: "--accent", Sector: "--sector", Bucket: "--serious", MarketState: "--warning" };
  const E = (s, t, type) => ({ source: s, target: t, label: { show: true, formatter: `${type} · ${relN[type] ?? 0}`, color: cssVar("--ink-2"), fontSize: 11 }, lineStyle: { color: cssVar("--muted"), curveness: s === t ? 0 : 0 } });
  chart("chart-schema").setOption({
    textStyle: textStyle(),
    series: [{
      type: "graph", layout: "none", roam: false, edgeSymbol: ["none", "arrow"], edgeSymbolSize: 8,
      data: Object.keys(pos).map(k => ({
        name: k, x: pos[k][0] * w, y: pos[k][1] * h, symbolSize: 74,
        itemStyle: { color: cssVar(col[k]) }, label: { show: true, position: "inside", color: "#fff", fontWeight: 600, fontSize: 11, formatter: `${k}\n${(count[k] ?? 0).toLocaleString("en-IN")}` },
      })),
      links: [E("Stock", "Theme", "IN_THEME"), E("Stock", "Bucket", "IN_BUCKET"), E("Theme", "Sector", "IN_SECTOR"),
        E("Theme", "MarketState", "PERFORMS_IN")],
    }],
  }, true);
}

// ---------------------------------------------------------------- graph
const KIND_LABEL = { sector: "Sector", theme: "Theme", stock: "Stock", bucket: "Cap bucket" };

function paintLegend() {
  const items = [...QUADS.map(q => [quadColor(q), `Theme · ${q}`]), [cssVar("--sector"), "Sector"],
    [cssVar("--good"), "Stock · leader"], [cssVar("--critical"), "Stock · laggard"], [cssVar("--muted"), "Stock"]];
  $("#legend").innerHTML = items.map(([c, t]) => `<span><i style="background:${c};${t.startsWith("Stock") ? "border-radius:2px" : ""}"></i>${esc(t)}</span>`).join("")
    + `<span><i style="background:${cssVar("--accent")};border-radius:2px;height:2px;width:14px"></i>Correlated (width = corr)</span>`;
}

function fillFocus() {
  const sel = $("#focus");
  const sectors = state.overview.sectors.map(s => `<option value="sector:${esc(s.name)}">${esc(s.name)}</option>`).join("");
  const themes = state.themes.map(t => `<option value="theme:${esc(t.slug)}">${esc(t.name)}</option>`).join("");
  sel.innerHTML = `<option value="overview:">Whole market</option><optgroup label="Sectors">${sectors}</optgroup><optgroup label="Themes">${themes}</optgroup>`;
}
$("#focus").addEventListener("change", e => { const [m, ...k] = e.target.value.split(":"); openGraph(m, k.join(":") || null); });
$("#corr").addEventListener("input", e => { $("#corr-out").textContent = Number(e.target.value).toFixed(2); if (state.graph) renderGraph(); });
$("#btn-overview").addEventListener("click", () => openGraph("overview"));

const openGraph = guard(async (mode, key = null) => {
  showTab("graph", false);
  state.mode = mode; state.key = key;
  $("#corr").value = mode === "overview" ? 0.7 : 0.5;
  $("#corr-out").textContent = Number($("#corr").value).toFixed(2);
  const q = new URLSearchParams({ mode, ...(key ? { key } : {}) });
  state.graph = await api(`/api/graph?${q}`);
  const sel = $("#focus");
  const want = mode === "overview" || mode === "stock" ? "overview:" : `${mode}:${key}`;
  if ($$("option", sel).some(o => o.value === want)) sel.value = want;
  const names = { overview: "Whole market", sector: `Sector · ${key}`, theme: `Theme · ${state.themes.find(t => t.slug === key)?.name ?? key}`, stock: `Stock · ${key}` };
  $("#crumb").textContent = `${names[mode]} · ${state.graph.nodes.length} nodes, ${state.graph.edges.length} edges`;
  paintLegend();
  renderGraph();
  if (mode !== "overview" && key) showPanel(mode, key);
  else $("#panel").innerHTML = `<p class="hint">Click a node for details. Double-click to re-centre the graph on it. Hover to highlight its neighbours.</p>`;
});

function nodeStyle(n) {
  if (n.kind === "sector") return { color: cssVar("--sector"), size: 28 + (n.n_themes || 3) * 2.5 };
  if (n.kind === "theme") return { color: quadColor(n.quadrant), size: 11 + ((n.score ?? 30) / 100) * 17 };
  if (n.kind === "bucket") return { color: cssVar("--serious"), size: 26 };
  const c = n.role === "leader" ? "--good" : n.role === "laggard" ? "--critical" : "--muted";
  return { color: cssVar(c), size: 7 + ((n.rs ?? 40) / 100) * 9 };
}

function renderGraph() {
  const { nodes, edges, mode, key } = state.graph;
  const overview = mode === "overview";
  const data = nodes.map(n => {
    const st = nodeStyle(n);
    const center = n.id === `T:${key}` || n.id === `S:${key}` || n.id === `X:${key}`;
    const showLabel = n.kind === "sector" || (!overview && (n.kind !== "stock" || nodes.length < 70)) || center;
    return {
      ...n, name: n.id, symbol: n.kind === "stock" ? "roundRect" : "circle", symbolSize: center ? st.size + 8 : st.size,
      itemStyle: { color: st.color, borderColor: center ? cssVar("--ink") : cssVar("--surface"), borderWidth: center ? 2.5 : 1 },
      label: { show: showLabel, color: cssVar("--ink"), fontSize: n.kind === "sector" ? 12 : 10, fontWeight: n.kind === "sector" || center ? 600 : 400, position: n.kind === "sector" ? "inside" : "right", formatter: n.kind === "sector" ? n.label.split(" & ")[0] : n.label },
    };
  });
  const minCorr = Number($("#corr").value);
  const links = edges.filter(e => e.type !== "CORRELATED_WITH" || e.weight >= minCorr).map(e => ({
    source: e.source, target: e.target, type: e.type, weight: e.weight,
    lineStyle: e.type === "CORRELATED_WITH"
      ? { color: cssVar("--accent"), width: 0.6 + Math.max(0, (e.weight - 0.5)) * 7, opacity: .55, type: "dashed" }
      : { color: cssVar("--muted"), width: e.type === "IN_SECTOR" ? 1 : 0.8, opacity: .35 },
  }));
  const c = chart("chart-graph");
  c.setOption({
    textStyle: textStyle(), animationDuration: 600,
    tooltip: { confine: true, formatter: tipFormatter },
    series: [{
      type: "graph", layout: "force", roam: true, draggable: true, data, links,
      force: { repulsion: overview ? 150 : 260, gravity: overview ? 0.07 : 0.05, edgeLength: overview ? [25, 110] : [40, 150], friction: 0.15 },
      emphasis: { focus: "adjacency", lineStyle: { width: 3, opacity: 1 } },
      blur: { itemStyle: { opacity: .15 }, lineStyle: { opacity: .05 } },
      scaleLimit: { min: .3, max: 6 },
    }],
  }, true);
  c.off("click"); c.off("dblclick");
  c.on("click", p => { if (p.dataType === "node") showPanelForNode(p.data); });
  c.on("dblclick", p => { if (p.dataType === "node") recentre(p.data); });
}

function tipFormatter(p) {
  if (p.dataType === "edge") {
    return p.data.type === "CORRELATED_WITH" ? `Correlated · ${fmt(p.data.weight, 2)} (60d)` : esc(p.data.type);
  }
  const d = p.data;
  if (d.kind === "theme") return `<b>${esc(d.label)}</b><br>${esc(d.quadrant ?? "n/a")} · score ${fmt(d.score)}<br>1M ${fmt(d.ret_1M)}%`;
  if (d.kind === "stock") return `<b>${esc(d.label)}</b>${d.role && d.role !== "none" ? ` · ${esc(d.role)}` : ""}<br>RS ${fmt(d.rs, 0)} · 21d ${fmt(d.ret_21d)}%`;
  if (d.kind === "sector") return `<b>${esc(d.label)}</b><br>${d.n_themes} themes · avg score ${fmt(d.score)}`;
  return esc(d.label);
}

function recentre(n) {
  if (n.kind === "theme") openGraph("theme", n.slug);
  else if (n.kind === "stock") openGraph("stock", n.symbol);
  else if (n.kind === "sector") openGraph("sector", n.label);
}
function showPanelForNode(n) {
  if (n.kind === "theme") showPanel("theme", n.slug);
  else if (n.kind === "stock") showPanel("stock", n.symbol);
  else if (n.kind === "sector") showPanel("sector", n.label);
  else $("#panel").innerHTML = `<h3>${esc(n.label)}</h3><p class="hint">Market-cap bucket</p>`;
}

// ---------------------------------------------------------------- detail panel
const metric = (l, v) => `<div class="metric"><div class="l">${l}</div><div class="v">${v}</div></div>`;
const pill = (kind, id, label, extra = "") => `<button class="pill" data-kind="${kind}" data-id="${esc(id)}">${esc(label)}${extra}</button>`;

const showPanel = guard(async (kind, id) => {
  const p = $("#panel");
  if (kind === "theme") {
    const d = await api(`/api/theme/${encodeURIComponent(id)}`);
    const t = d.theme;
    p.innerHTML = `<h3>${esc(t.name)}</h3><p class="sub">${esc(t.sector ?? "")}</p><p>${badge(t.quadrant)} ${t.status && t.status !== "none" ? `<span class="hint">· ${esc(t.status)}${t.days_in_leading ? ` (${t.days_in_leading}d)` : ""}</span>` : ""}</p>
      <div class="metrics">${metric("Score", fmt(t.score))}${metric("Rank", fmt(t.rank, 0))}${metric("RS ratio", fmt(t.rs_ratio))}
      ${metric("1W", pct(t.ret_1W))}${metric("1M", pct(t.ret_1M))}${metric("3M", pct(t.ret_3M))}
      ${metric("> EMA20", fmt(t.pct_ema20, 0) + "%")}${metric("Rel 1M", pct(t.rel_1M))}${metric("Stocks", `${t.n_eligible ?? "–"}/${t.n_total ?? "–"}`)}</div>
      <div class="sec"><h4>Avg daily return by market state (bps)</h4><div id="mini-regime" class="mini"></div></div>
      <div class="sec"><h4>Stocks (by RS)</h4><div class="pills">${d.stocks.slice(0, 14).map(s => pill("stock", s.symbol, s.symbol, s.role === "leader" ? " ▲" : s.role === "laggard" ? " ▼" : "")).join("")}</div></div>
      <div class="sec"><h4>Correlated themes</h4><div class="pills">${d.correlated.map(c => pill("theme", c.slug, c.name, ` ${fmt(c.corr, 2)}`)).join("") || '<span class="hint">No stored correlations (top 5 per theme, &ge; 0.5)</span>'}</div></div>`;
    chart("mini-regime").setOption({
      textStyle: textStyle(), grid: { left: 36, right: 6, top: 8, bottom: 22 },
      tooltip: { trigger: "axis", formatter: ps => `${esc(d.regime[ps[0].dataIndex].name)}<br>${fmt(ps[0].value, 1)} bps · hit ${fmt(d.regime[ps[0].dataIndex].hit, 0)}% · n=${d.regime[ps[0].dataIndex].n}` },
      xAxis: { type: "category", data: d.regime.map(r => r.code), axisLabel: { color: cssVar("--ink-2") } },
      yAxis: { type: "value", splitLine: { lineStyle: { color: cssVar("--line") } }, axisLabel: { color: cssVar("--ink-2") } },
      series: [{ type: "bar", data: d.regime.map(r => ({ value: r.avg_bps, itemStyle: { color: r.current ? cssVar("--accent") : cssVar("--muted"), opacity: r.current ? 1 : .55 } })) }],
    }, true);
  } else if (kind === "stock") {
    const d = await api(`/api/stock/${encodeURIComponent(id)}`);
    const s = d.stock;
    p.innerHTML = `<h3>${esc(s.symbol)}</h3><p class="sub">${esc(s.bucket ?? "unscreened")}${s.role && s.role !== "none" ? ` · ${esc(s.role)}` : ""}</p>
      ${d.theme ? `<p>${pill("theme", d.theme.slug, d.theme.name)} ${badge(d.theme.quadrant)}</p>` : '<p class="hint">Not in any theme</p>'}
      <div class="metrics">${metric("Close", fmt(s.close, 2))}${metric("1D", pct(s.ret_1d))}${metric("1W", pct(s.ret_5d))}
      ${metric("1M", pct(s.ret_21d))}${metric("3M", pct(s.ret_63d))}${metric("12M", pct(s.ret_12m))}
      ${metric("RS", fmt(s.rs, 0))}${metric("RS rating", fmt(s.rs_rating, 0))}${metric("RSI 14d", fmt(s.rsi_14d, 0))}
      ${metric("From high", pct(s.from_high))}${metric("vs 52w high", pct(s.high_52w_dist == null ? null : -s.high_52w_dist))}${metric("Rel vol", fmt(s.rel_vol, 2))}
      ${metric("Rel theme 21d", pct(s.rel_group_21d))}${metric("Minervini", fmt(s.minervini_score, 0))}${metric("ADX", fmt(s.adx_14d, 0))}</div>
      <div class="sec"><h4>Theme peers (by RS)</h4><div class="pills">${d.peers.map(x => pill("stock", x.symbol, x.symbol, ` ${fmt(x.rs, 0)}`)).join("") || '<span class="hint">None</span>'}</div></div>
      <div class="sec"><h4>Correlated themes</h4><div class="pills">${d.correlated_themes.map(c => pill("theme", c.slug, c.name, ` ${fmt(c.corr, 2)}`)).join("") || '<span class="hint">None</span>'}</div></div>`;
  } else if (kind === "sector") {
    const s = state.overview.sectors.find(x => x.name === id);
    const ts = state.themes.filter(t => t.sector === id);
    p.innerHTML = `<h3>${esc(id)}</h3><p class="sub">${s?.n_themes ?? ts.length} themes</p>
      <div class="metrics">${metric("Avg score", fmt(s?.avg_score))}${metric("Avg 1W", pct(s?.avg_ret_1W))}${metric("Avg 1M", pct(s?.avg_ret_1M))}
      ${metric("Leading", s?.n_leading ?? 0)}${metric("Improving", s?.n_improving ?? 0)}${metric("Lagging", s?.n_lagging ?? 0)}</div>
      <div class="sec"><h4>Themes</h4><div class="pills">${ts.map(t => pill("theme", t.slug, t.name, ` ${fmt(t.score, 0)}`)).join("")}</div></div>`;
  }
});
$("#panel").addEventListener("click", e => {
  const b = e.target.closest(".pill");
  if (!b) return;
  const { kind, id } = b.dataset;
  openGraph(kind, id);
});

// ---------------------------------------------------------------- insights
const loadInsights = guard(async () => {
  const list = await api("/api/insights");
  const host = $("#insights");
  host.innerHTML = list.map(i => `<article class="card ins" id="ins-${esc(i.key)}"><h2>${esc(i.title)}<button class="btn" data-cy="${esc(i.key)}">Cypher</button></h2><p class="why">${esc(i.why)}</p><div class="body hint">Loading…</div></article>`).join("");
  for (const i of list) {
    try {
      const d = await api(`/api/insights/${i.key}`);
      const art = $(`#ins-${i.key}`);
      $(".body", art).outerHTML = `<div class="table-wrap">${rowsTable(d.rows, true)}</div><pre hidden>${esc(d.cypher)}</pre>`;
    } catch (e) { $(`#ins-${i.key} .body`).textContent = e.message; }
  }
});
$("#insights").addEventListener("click", e => {
  const cy = e.target.closest("[data-cy]");
  if (cy) { const pre = $("pre", cy.closest("article")); pre.hidden = !pre.hidden; return; }
  const tr = e.target.closest("tr[data-slug],tr[data-symbol]");
  if (tr) tr.dataset.slug ? openGraph("theme", tr.dataset.slug) : openGraph("stock", tr.dataset.symbol);
});

function cell(v, k) {
  if (v == null) return "–";
  if (Array.isArray(v)) return esc(v.map(x => (x && typeof x === "object" ? JSON.stringify(x) : x)).join(", "));
  if (typeof v === "object") return `<code>${esc(JSON.stringify(v))}</code>`;
  if (k === "quadrant") return badge(v);
  if (typeof v === "number" && /corr/.test(k)) return fmt(v, 2);
  if (typeof v === "number" && k === "avg_bps") return `<span class="${v >= 0 ? "pos" : "neg"}">${fmt(v, 1)}</span>`;
  if (typeof v === "number") return /(^|_)ret_|^rel_(theme|group|[136][mMwWdD])|^from_high$|^alpha_/.test(k) ? pct(v) : fmt(v, Number.isInteger(v) ? 0 : 1);
  return esc(v);
}
function rowsTable(rows, linkable = false) {
  if (!rows.length) return '<p class="hint" style="padding:12px">No rows.</p>';
  const cols = Object.keys(rows[0]).filter(k => !(linkable && k === "slug"));
  const attr = r => (linkable ? (r.slug ? ` class="click" data-slug="${esc(r.slug)}"` : r.symbol ? ` class="click" data-symbol="${esc(r.symbol)}"` : "") : "");
  return `<table><thead><tr>${cols.map(c => `<th class="${typeof rows[0][c] === "string" || Array.isArray(rows[0][c]) ? "l" : ""}">${esc(c)}</th>`).join("")}</tr></thead>
    <tbody>${rows.map(r => `<tr${attr(r)}>${cols.map(c => `<td class="${Array.isArray(r[c]) ? "l wrap" : typeof r[c] === "string" ? "l" : ""}">${cell(r[c], c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
}

// ---------------------------------------------------------------- themes table
const THEME_COLS = [
  ["name", "Theme", "l"], ["sector", "Sector", "l"], ["quadrant", "Quadrant", "l"], ["score", "Score"], ["rank", "Rank"],
  ["rs_ratio", "RS ratio"], ["pct_ema20", "% > EMA20"], ["ret_1W", "1W"], ["ret_1M", "1M"], ["ret_3M", "3M"], ["rel_1M", "Rel 1M"], ["status", "Status", "l"],
];
function fillThemeFilters() {
  $("#f-sector").innerHTML = `<option value="">All</option>` + state.overview.sectors.map(s => `<option>${esc(s.name)}</option>`).join("");
}
function renderThemes() {
  const q = $("#f-quad").value, s = $("#f-sector").value;
  const { key, dir } = state.themeSort;
  const rows = state.themes.filter(t => (!q || t.quadrant === q) && (!s || t.sector === s))
    .sort((a, b) => {
      const x = a[key], y = b[key];
      if (x == null || y == null) return x == null && y == null ? 0 : x == null ? 1 : -1; // nulls last either way
      const c = typeof x === "string" ? x.localeCompare(y) : x - y;
      return c * dir;
    });
  $("#themes-count").textContent = `${rows.length} themes`;
  $("#themes-table").innerHTML = `<thead><tr>${THEME_COLS.map(([k, l, c]) => `<th class="${c || ""}" data-k="${k}">${l}${k === key ? (dir > 0 ? " ▲" : " ▼") : ""}</th>`).join("")}</tr></thead>
    <tbody>${rows.map(t => `<tr class="click" data-slug="${esc(t.slug)}">${THEME_COLS.map(([k, , c]) => `<td class="${c || ""}">${cell(t[k], k)}</td>`).join("")}</tr>`).join("")}</tbody>`;
}
$("#f-quad").addEventListener("change", renderThemes);
$("#f-sector").addEventListener("change", renderThemes);
$("#themes-table").addEventListener("click", e => {
  const th = e.target.closest("th[data-k]");
  if (th) {
    const k = th.dataset.k;
    state.themeSort = { key: k, dir: state.themeSort.key === k ? -state.themeSort.dir : -1 };
    return renderThemes();
  }
  const tr = e.target.closest("tr[data-slug]");
  if (tr) openGraph("theme", tr.dataset.slug);
});

// ---------------------------------------------------------------- query lab
const EXAMPLES = {
  "Theme neighbours": "MATCH (t:Theme {slug:'cables-wires'})-[c:CORRELATED_WITH]-(n:Theme)\nRETURN n.name AS theme, n.quadrant AS quadrant, c.corr AS corr\nORDER BY c.corr DESC",
  "Leaders per sector": "MATCH (s:Stock {role:'leader'})-[:IN_THEME]->(t:Theme)-[:IN_SECTOR]->(x:Sector)\nRETURN x.name AS sector, count(s) AS leaders, collect(s.symbol)[..5] AS examples\nORDER BY leaders DESC",
  "Two-hop: stocks near a theme": "MATCH (s:Stock)-[:IN_THEME]->(:Theme)-[:CORRELATED_WITH]-(:Theme {slug:'power-t-d-equipment'})\nWHERE s.rs >= 70\nRETURN s.symbol AS symbol, s.rs AS rs, s.ret_21d AS ret_21d\nORDER BY rs DESC LIMIT 20",
  "Within 5% of 52w high, largecap": "MATCH (s:Stock {bucket:'LARGECAP'})\nWHERE s.high_52w_dist <= 5\nRETURN s.symbol AS symbol, s.high_52w_dist AS pct_below_52w_high, s.rs_rating AS rs_rating\nORDER BY s.rs_rating DESC",
};
$("#examples").innerHTML = Object.keys(EXAMPLES).map(k => `<button class="btn" data-ex="${esc(k)}">${esc(k)}</button>`).join("");
$("#cypher").value = EXAMPLES["Theme neighbours"];
$("#examples").addEventListener("click", e => { const b = e.target.closest("[data-ex]"); if (b) $("#cypher").value = EXAMPLES[b.dataset.ex]; });
const runLab = guard(async () => {
  $("#lab-status").textContent = "Running…";
  try {
    const d = await api("/api/cypher", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ query: $("#cypher").value }) });
    $("#lab-table").innerHTML = rowsTable(d.rows);
    $("#lab-status").textContent = `${d.rows.length} rows${d.truncated ? " (truncated)" : ""}`;
  } catch (e) { $("#lab-status").textContent = ""; $("#lab-table").innerHTML = `<tbody><tr><td class="neg">${esc(e.message)}</td></tr></tbody>`; }
});
$("#run").addEventListener("click", runLab);
$("#cypher").addEventListener("keydown", e => { if ((e.ctrlKey || e.metaKey) && e.key === "Enter") runLab(); });

// ---------------------------------------------------------------- search
let searchTimer;
const sBox = $("#search"), sList = $("#search-results");
sBox.addEventListener("input", () => {
  clearTimeout(searchTimer);
  const q = sBox.value.trim();
  if (!q) { sList.hidden = true; return; }
  searchTimer = setTimeout(guard(async () => {
    const rows = await api(`/api/search?q=${encodeURIComponent(q)}`);
    sList.innerHTML = rows.map(r => `<li data-kind="${esc(r.kind)}" data-id="${esc(r.id)}"><span>${esc(r.label)}</span><span class="kind">${esc(r.kind)}${r.extra ? ` · ${esc(r.extra)}` : ""}</span></li>`).join("") || '<li class="hint">No matches</li>';
    sList.hidden = false;
  }), 200);
});
sList.addEventListener("click", e => {
  const li = e.target.closest("li[data-id]");
  if (!li) return;
  sList.hidden = true; sBox.value = "";
  openGraph(li.dataset.kind, li.dataset.id);
});
document.addEventListener("click", e => { if (!e.target.closest(".search")) sList.hidden = true; });

// ---------------------------------------------------------------- boot
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
  if (state.overview) renderOverview();
  if (state.graph) { paintLegend(); renderGraph(); }
});
guard(loadOverview)();
