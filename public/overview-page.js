import { safeGet, methodLabel } from "./js/ui.js";
import { apiCall, setUnauthorizedHandler } from "./js/api.js";
import { formatDelta, deltaTone, formatKm, formatDays, formatOverdue, formatWaterSpeed, formatUpload } from "./js/overview-format.js";
import {
  loadSession,
  validateSession,
  showLogin,
  showApp,
  clearSession,
  handleLogin,
  handleLogout,
  setupPasswordToggle,
  setOnShowAppCallback,
} from "./js/auth.js";
import {
  loadHeatmapLegendPrefs,
  noiseLegendGradient,
  renderAgeTicks,
  renderNoiseTicks,
  scrapingAgeLegendGradient,
} from "./js/heatmap-legend.js";
import { renderOverviewHeatmap } from "./js/overview-heatmap.js";
import { startVersionCheck } from "./js/version-check.js";

const STORAGE_KEY = "overview.selection";
const ALLOWED_DAYS = [7, 30, 90];
const DASH = "—";

const NO_PROJECT_MSG = "No active project — coverage, noise and efficiency need one";
const NO_CLEANING_MSG = "No cleaning in this period";
const NO_NOISE_MSG = "No noise uploads yet";
const NO_PAIRED_MSG = "No paired noise readings for the cleaned sections";
const NO_SCUE_MSG = "No SCUE runs in this period";
const MAX_READINGS = 5;
const NO_CHART_LIB_MSG = "Charts are unavailable (chart library not loaded).";

let vessels = [];
let selection = { vessel: null, days: 30, heatmap: "age" };
let shownData = null; // overview on screen, so the heatmap can be recoloured without a request
let heatmapNoise = null; // noise upload on the heatmap: { uploadId, measuredAt, sectionRms }
let uploadSeq = 0;
let requestSeq = 0;
let fleetSeq = 0;
let listenersBound = false;
const charts = { daily: null, rms: null, efficiency: null };

const isNum = (n) => typeof n === "number" && Number.isFinite(n);

/* ---------- selection persistence ---------- */

function readStoredSelection() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function storeSelection() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(selection));
  } catch {
    /* storage unavailable: the page works without it */
  }
}

function resolveSelection(stored) {
  const vessel = stored && vessels.includes(stored.vessel) ? stored.vessel : vessels[0] || null;
  const days = stored && ALLOWED_DAYS.includes(Number(stored.days)) ? Number(stored.days) : 30;
  return { vessel, days, heatmap: stored && stored.heatmap === "noise" ? "noise" : "age" };
}

/* ---------- small DOM helpers ---------- */

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function clear(node) {
  if (node) node.replaceChildren();
}

function setMsg(id, text) {
  const node = safeGet(id);
  if (!node) return;
  node.textContent = text || "";
  node.classList.toggle("hidden", !text);
}

function showChart(canvasId, visible) {
  const canvas = safeGet(canvasId);
  if (canvas && canvas.parentElement) canvas.parentElement.classList.toggle("hidden", !visible);
}

function destroyCharts() {
  for (const key of Object.keys(charts)) {
    if (charts[key]) {
      charts[key].destroy();
      charts[key] = null;
    }
  }
}

function cssVar(name, fallback) {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}

function dateLabel(iso) {
  return typeof iso === "string" && iso.length >= 10 ? iso.slice(0, 10) : DASH;
}

function ago(n) {
  if (!isNum(n)) return "no data";
  return n === 0 ? "today" : `${formatDays(n)} ago`;
}

/** Captioned table from header labels and rows of cell texts. */
function simpleTable(caption, headers, rows) {
  const wrap = el("div");
  wrap.append(el("h3", "overview-subtitle", caption));
  const scroll = el("div", "overview-table-scroll");
  const table = el("table", "overview-table overview-table-compact");
  const headRow = el("tr");
  for (const h of headers) {
    const th = el("th", "", h);
    th.scope = "col";
    headRow.append(th);
  }
  const head = el("thead");
  head.append(headRow);
  const body = el("tbody");
  for (const cells of rows) {
    const tr = el("tr");
    for (const text of cells) tr.append(el("td", "", text));
    body.append(tr);
  }
  table.append(head, body);
  scroll.append(table);
  wrap.append(scroll);
  return wrap;
}

/* ---------- inline error with retry ---------- */

function showError(message, onRetry, id = "overview-error") {
  const box = safeGet(id);
  if (!box) return;
  clear(box);
  box.append(el("span", "overview-error-text", message));
  const btn = el("button", "overview-retry-btn", "Retry");
  btn.type = "button";
  btn.addEventListener("click", onRetry);
  box.append(btn);
  box.classList.remove("hidden");
}

function hideError(id = "overview-error") {
  const box = safeGet(id);
  if (!box) return;
  clear(box);
  box.classList.add("hidden");
}

/* ---------- states ---------- */

function renderLoading() {
  uploadSeq++; // a noise upload still loading belongs to the overview being replaced
  destroyCharts();
  clear(safeGet("overview-kpis"));
  for (const id of ["overview-overdue", "overview-methods", "overview-ebirds", "overview-scue-kpis", "overview-noise-readings"]) {
    clear(safeGet(id));
  }
  safeGet("overview-scue")?.classList.add("hidden");
  safeGet("overview-heatmap-body")?.classList.add("hidden");
  clear(safeGet("overview-heatmap"));
  const title = safeGet("overview-detail-title");
  if (title) title.textContent = selection.vessel || "";
  clear(safeGet("overview-worst-streamers"));
  clear(safeGet("overview-efficiency-stats"));
  for (const id of ["overview-daily-distance-chart", "overview-rms-chart", "overview-efficiency-chart"]) {
    showChart(id, false);
  }
  for (const id of ["overview-heatmap-msg", "overview-cleaning-msg", "overview-noise-msg", "overview-efficiency-msg"]) {
    setMsg(id, "Loading…");
  }
  const ctx = safeGet("overview-context");
  if (ctx) ctx.textContent = "Loading…";
}

/* ---------- context + KPIs ---------- */

function renderContext(data) {
  const ctx = safeGet("overview-context");
  if (!ctx) return;
  const p = data.project;
  const project = p
    ? `Project ${p.projectNumber}${p.projectName ? ` – ${p.projectName}` : ""}`
    : "No active project";
  const f = data.freshness || {};
  ctx.textContent = `${project} · Last cleaning: ${ago(f.daysSinceLastCleaning)} · Last noise upload: ${ago(f.daysSinceLastNoiseUpload)}`;
}

function kpiTile({ title, value, deltaText, tone, sub }) {
  const tile = el("div", "kpi");
  tile.append(el("div", "kpi-title", title));
  tile.append(el("div", "kpi-value", value));
  if (deltaText) tile.append(el("div", `overview-delta overview-delta-${tone || "neutral"}`, deltaText));
  tile.append(el("div", "kpi-sub", sub || ""));
  return tile;
}

function renderKpis(data) {
  const box = safeGet("overview-kpis");
  if (!box) return;
  clear(box);
  const c = data.cleaning || {};
  const eff = data.efficiency || {};
  const noise = data.noise;
  const cov = c.coverage;
  const tiles = [];

  tiles.push(
    cov
      ? kpiTile({
          title: "Coverage",
          value: isNum(cov.pct) ? `${cov.pct}%` : DASH,
          deltaText: formatDelta(cov.deltaPoints, "pts"),
          tone: deltaTone("coverage", cov.deltaPoints),
          sub: `${cov.cleanedSections ?? DASH} / ${cov.totalSections ?? DASH} sections`,
        })
      : kpiTile({ title: "Coverage", value: DASH, sub: "No active project" })
  );

  const od = c.overdueSections;
  tiles.push(
    od
      ? kpiTile({
          title: "Overdue sections",
          value: formatOverdue(od),
          sub: `${od.neverCleaned} never cleaned · ${od.pastThreshold} over ${od.thresholdDays} days ago`,
        })
      : kpiTile({ title: "Overdue sections", value: DASH, sub: "No active project" })
  );

  const dist = c.distanceKm || {};
  tiles.push(
    kpiTile({
      title: "Distance",
      value: isNum(dist.value) ? `${formatKm(dist.value)} km` : DASH,
      deltaText: formatDelta(dist.deltaPct, "pct"),
      tone: deltaTone("distance", dist.deltaPct),
      sub: isNum(dist.previous) ? `previous: ${formatKm(dist.previous)} km` : "",
    })
  );

  const ev = c.events || {};
  tiles.push(
    kpiTile({
      title: "Cleanings",
      value: isNum(ev.value) ? String(ev.value) : DASH,
      deltaText: formatDelta(ev.deltaPct, "pct"),
      tone: deltaTone("events", ev.deltaPct),
      sub: "events",
    })
  );

  tiles.push(
    noise && isNum(noise.latestAvgRms)
      ? kpiTile({
          title: "Avg noise",
          value: String(noise.latestAvgRms),
          deltaText: formatDelta(noise.deltaPct, "pct"),
          tone: deltaTone("noise", noise.deltaPct),
          sub: "latest mean RMS",
        })
      : kpiTile({
          title: "Avg noise",
          value: DASH,
          sub: data.project ? NO_NOISE_MSG : "No active project",
        })
  );

  if (eff.status === "ok" && isNum(eff.meanImprovementPct)) {
    tiles.push(
      kpiTile({
        title: "Noise improvement",
        value: `${eff.meanImprovementPct}%`,
        sub: isNum(eff.improvedSharePct) ? `${eff.improvedSharePct}% of sections improved` : "",
      })
    );
  } else {
    let sub = "Not available";
    if (eff.status === "ok") sub = "No paired readings";
    else if (eff.status === "no_active_project") sub = "No active project";
    tiles.push(kpiTile({ title: "Noise improvement", value: DASH, sub }));
  }

  box.append(...tiles);
}

/* ---------- charts ---------- */

function baseOptions(yTitle) {
  const text = cssVar("--muted", "#6b7280");
  const grid = cssVar("--border", "#e5e7eb");
  return {
    responsive: true,
    maintainAspectRatio: false,
    plugins: { legend: { display: false } },
    scales: {
      x: { ticks: { color: text, maxRotation: 60, autoSkip: true }, grid: { color: grid } },
      y: {
        beginAtZero: true,
        title: { display: true, text: yTitle, color: text },
        ticks: { color: text },
        grid: { color: grid },
      },
    },
  };
}

function drawChart(key, canvasId, config) {
  const canvas = safeGet(canvasId);
  if (!canvas || !window.Chart) return false;
  if (charts[key]) charts[key].destroy();
  charts[key] = new window.Chart(canvas, config);
  return true;
}

/** Draws a chart if the library exists; returns true when drawn. */
function tryChart(key, canvasId, config) {
  showChart(canvasId, true);
  if (drawChart(key, canvasId, config)) return true;
  showChart(canvasId, false);
  return false;
}

/* ---------- sections ---------- */

function renderHeatmap(data) {
  const streamers = data.cleaning && data.cleaning.heatmap;
  const body = safeGet("overview-heatmap-body");
  const box = safeGet("overview-heatmap");
  if (!body || !box) return;
  setMsg("overview-heatmap-msg", streamers ? null : "No active project — the heatmap needs one");
  body.classList.toggle("hidden", !streamers);
  if (!streamers) return;
  const sectionRms = heatmapNoise ? heatmapNoise.sectionRms : null;
  const rmsDate = heatmapNoise ? dateLabel(heatmapNoise.measuredAt) : "";
  // A vessel without noise uploads falls back to age; the choice is kept for the next vessel.
  const mode = selection.heatmap === "noise" && sectionRms ? "noise" : "age";
  const noisy = mode === "noise";
  for (const m of ["age", "noise"]) {
    const btn = safeGet(`overview-hm-${m}`);
    btn.classList.toggle("active", m === mode);
    btn.setAttribute("aria-pressed", String(m === mode));
  }
  safeGet("overview-hm-noise").disabled = !sectionRms;
  safeGet("overview-hm-upload-row").classList.toggle("hidden", !noisy);
  const what = noisy
    ? `RMS noise measured on ${rmsDate}`
    : `Days since the last cleaning${sectionRms ? "" : ` (${NO_NOISE_MSG.toLowerCase()})`}`;
  safeGet("overview-hm-desc").textContent =
    `${what}, from the first section (left) to the tail (right). Point at or tap a section for details.`;
  safeGet("overview-hm-grey-label").textContent = noisy ? "No noise reading" : "Never cleaned";

  const prefs = loadHeatmapLegendPrefs();
  safeGet("overview-hm-bar").style.background = noisy ? noiseLegendGradient(prefs) : scrapingAgeLegendGradient(prefs);
  (noisy ? renderNoiseTicks : renderAgeTicks)(safeGet("overview-hm-ticks"), prefs);
  renderOverviewHeatmap(box, streamers, { mode, sectionRms, rmsDate, prefs });
}

/** Starts a newly loaded vessel on its latest noise upload and lists its uploads, newest first. */
function resetHeatmapNoise(data) {
  uploadSeq++;
  setMsg("overview-hm-upload-msg", null);
  const uploads = data.noise ? [...data.noise.rmsHistory].reverse() : [];
  heatmapNoise = uploads.length > 0 ? { ...uploads[0], sectionRms: data.noise.latestSectionRms } : null;
  const select = safeGet("overview-hm-upload");
  if (!select) return;
  select.replaceChildren(
    ...uploads.map((u, i) => {
      const opt = el("option", "", formatUpload(u) + (i === 0 ? " (latest)" : ""));
      opt.value = String(u.uploadId);
      return opt;
    })
  );
}

/** Loads the picked upload; on failure the heatmap and the picker stay on the one shown. */
async function pickNoiseUpload(uploadId) {
  const mySeq = ++uploadSeq;
  setMsg("overview-hm-upload-msg", "Loading…");
  try {
    const picked = await apiCall(
      `/api/overview/noise-sections?vessel=${encodeURIComponent(shownData.vessel)}&upload=${encodeURIComponent(uploadId)}`
    );
    if (mySeq !== uploadSeq) return;
    heatmapNoise = picked;
    setMsg("overview-hm-upload-msg", null);
    renderHeatmap(shownData);
  } catch (err) {
    if (mySeq !== uploadSeq) return;
    safeGet("overview-hm-upload").value = String(heatmapNoise.uploadId);
    setMsg("overview-hm-upload-msg", `Could not load that noise upload: ${err && err.message ? err.message : "unknown error"}`);
  }
}

function renderCleaning(data) {
  const c = data.cleaning || {};
  const daily = Array.isArray(c.dailyDistanceKm) ? c.dailyDistanceKm : [];
  setMsg("overview-cleaning-msg", null);
  showChart("overview-daily-distance-chart", false);
  if (!daily.some((d) => isNum(d.km) && d.km > 0)) {
    setMsg("overview-cleaning-msg", NO_CLEANING_MSG);
  } else {
    const ok = tryChart("daily", "overview-daily-distance-chart", {
      type: "bar",
      data: {
        labels: daily.map((d) => dateLabel(d.date)),
        datasets: [
          {
            label: "Distance (km)",
            data: daily.map((d) => (isNum(d.km) ? Math.round(d.km * 100) / 100 : null)),
            backgroundColor: cssVar("--primary", "#2563eb"),
          },
        ],
      },
      options: baseOptions("km"),
    });
    if (!ok) setMsg("overview-cleaning-msg", NO_CHART_LIB_MSG);
  }

  const box = safeGet("overview-overdue");
  clear(box);
  if (!box) return;
  const days = data.freshness ? data.freshness.daysSinceLastCleaning : null;
  box.append(el("p", "overview-fact", `Days since last cleaning: ${formatDays(days)}`));
  const od = c.overdueSections;
  if (od) {
    const line = el(
      "p",
      "overview-fact" + (od.count > 0 ? " overview-fact-bad" : ""),
      `${od.count} sections not cleaned in the last ${od.thresholdDays} days, of ${od.totalActiveSections}`
    );
    box.append(line);
    const worst = od.worstStreamers || [];
    if (worst.length > 0) {
      box.append(
        simpleTable(
          "Streamers with the most overdue sections",
          ["Streamer", "Overdue", "Never cleaned", `Over ${od.thresholdDays} days ago`],
          worst.map((s) => [
            String(s.streamerId),
            `${s.overdue} of ${s.totalSections}`,
            String(s.neverCleaned),
            String(s.overdue - s.neverCleaned),
          ])
        )
      );
    }
  } else {
    box.append(el("p", "overview-fact overview-muted", `Overdue sections: ${NO_PROJECT_MSG}`));
  }

  const methodsBox = safeGet("overview-methods");
  clear(methodsBox);
  const methods = Array.isArray(c.methods) ? c.methods : [];
  if (methodsBox && methods.length > 0) {
    methodsBox.append(
      simpleTable(
        "Distance by cleaning method",
        ["Method", "Distance", "Cleanings"],
        methods.map((m) => [methodLabel(m.method), `${formatKm(m.km)} km`, String(m.events)])
      )
    );
  }

  const ebBox = safeGet("overview-ebirds");
  clear(ebBox);
  const eb = data.ebirds;
  if (ebBox && eb) {
    ebBox.append(el("h3", "overview-subtitle", "eBirds"));
    const { value, previous } = eb.cleaned;
    ebBox.append(el("p", "overview-fact", `${value} cleaned in this period (previous: ${previous})`));
    ebBox.append(el("p", "overview-fact", `Last eBird cleaning: ${ago(eb.daysSinceLast)}`));
  }
}

function renderScue(data) {
  const section = safeGet("overview-scue");
  const box = safeGet("overview-scue-kpis");
  if (!section || !box) return;
  clear(box);
  const scue = data.scue;
  section.classList.toggle("hidden", !scue);
  if (!scue) return;
  const { runs, avgSpeedMPerMin: speed, runsMissingFinish } = scue;
  setMsg("overview-scue-msg", runs.value === 0 ? NO_SCUE_MSG : null);
  box.append(
    kpiTile({
      title: "Runs",
      value: String(runs.value),
      deltaText: formatDelta(runs.deltaPct, "pct"),
      tone: deltaTone("events", runs.deltaPct),
      sub: `previous: ${runs.previous}`,
    }),
    kpiTile({
      title: "Average speed",
      value: isNum(speed.value) ? `${speed.value} m/min` : DASH,
      deltaText: formatDelta(speed.deltaPct, "pct"),
      tone: deltaTone("scueSpeed", speed.deltaPct),
      sub: isNum(speed.previous) ? `previous: ${speed.previous} m/min` : "",
    }),
    kpiTile({
      title: "Runs without a finish time",
      value: String(runsMissingFinish),
      sub: runsMissingFinish > 0 ? "not counted in the speed" : "",
    })
  );
}

function renderNoise(data) {
  const noise = data.noise;
  const list = safeGet("overview-worst-streamers");
  const readings = safeGet("overview-noise-readings");
  clear(list);
  clear(readings);
  setMsg("overview-noise-msg", null);
  showChart("overview-rms-chart", false);

  if (!data.project) {
    setMsg("overview-noise-msg", NO_PROJECT_MSG);
    return;
  }
  const history = noise && Array.isArray(noise.rmsHistory) ? noise.rmsHistory : [];
  if (history.length === 0) {
    setMsg("overview-noise-msg", NO_NOISE_MSG);
    return;
  }
  const ok = tryChart("rms", "overview-rms-chart", {
    type: "line",
    data: {
      labels: history.map((h) => dateLabel(h.measuredAt)),
      datasets: [
        {
          label: "Mean RMS",
          data: history.map((h) => (isNum(h.avgRms) ? h.avgRms : null)),
          borderColor: cssVar("--primary", "#2563eb"),
          backgroundColor: cssVar("--primary", "#2563eb"),
          tension: 0.2,
          spanGaps: true,
        },
      ],
    },
    options: (() => {
      const o = baseOptions("RMS");
      o.plugins.tooltip = {
        callbacks: {
          afterLabel: (ctx) => {
            const h = history[ctx.dataIndex];
            return `Water speed: ${formatWaterSpeed(h.waterSpeedStart, h.waterSpeedEnd)}`;
          },
        },
      };
      return o;
    })(),
  });
  if (!ok) setMsg("overview-noise-msg", NO_CHART_LIB_MSG);

  if (readings) {
    readings.append(
      simpleTable(
        "Latest noise readings",
        ["Date", "Mean RMS", "Water speed"],
        history
          .slice(-MAX_READINGS)
          .reverse()
          .map((h) => [
            dateLabel(h.measuredAt),
            isNum(h.avgRms) ? String(h.avgRms) : DASH,
            formatWaterSpeed(h.waterSpeedStart, h.waterSpeedEnd),
          ])
      )
    );
  }

  const worst = (noise.worstStreamers || []).slice(0, 5);
  if (list && worst.length > 0) {
    list.append(el("h3", "overview-subtitle", "Noisiest streamers"));
    const ol = el("ol", "overview-list");
    for (const s of worst) {
      ol.append(el("li", "", `Streamer ${s.streamerId} — avg RMS ${isNum(s.avgRms) ? s.avgRms : DASH}`));
    }
    list.append(ol);
  }
}

function renderEfficiency(data) {
  const eff = data.efficiency || {};
  const stats = safeGet("overview-efficiency-stats");
  clear(stats);
  setMsg("overview-efficiency-msg", null);
  showChart("overview-efficiency-chart", false);

  if (stats) {
    const per = isNum(eff.distancePerCleaningDayKm) ? `${(Math.round(eff.distancePerCleaningDayKm * 10) / 10).toFixed(1)} km` : DASH;
    stats.append(el("p", "overview-fact", `Distance per cleaning day: ${per}`));
  }

  if (eff.status === "no_active_project") {
    setMsg("overview-efficiency-msg", NO_PROJECT_MSG);
    return;
  }

  const pairs = Array.isArray(eff.pairs) ? eff.pairs : [];
  const withData = pairs.filter((p) => isNum(p.meanImprovementPct));

  let message = null;
  if (eff.status === "insufficient_uploads" || eff.status === "no_events") {
    message = eff.reason || "Efficiency is not available yet";
  } else if (eff.status === "ok" && !isNum(eff.meanImprovementPct)) {
    message = NO_PAIRED_MSG;
  } else if (withData.length === 0) {
    message = NO_PAIRED_MSG;
  }

  if (withData.length > 0) {
    const ok = tryChart("efficiency", "overview-efficiency-chart", {
      type: "bar",
      data: {
        labels: pairs.map((p) => dateLabel(p.afterMeasuredAt)),
        datasets: [
          {
            label: "Mean improvement (%)",
            data: pairs.map((p) => (isNum(p.meanImprovementPct) ? p.meanImprovementPct : null)),
            // Negative = noise got worse: red; otherwise green. Bars start at zero.
            backgroundColor: pairs.map((p) =>
              isNum(p.meanImprovementPct) && p.meanImprovementPct < 0
                ? cssVar("--danger", "#ef4444")
                : cssVar("--success", "#16a34a")
            ),
          },
        ],
      },
      options: (() => {
        const o = baseOptions("% improvement");
        // Colour is not the only signal: the tooltip carries the signed value and its direction.
        o.plugins.tooltip = {
          callbacks: {
            label: (ctx) => {
              const v = ctx.parsed.y;
              if (!isNum(v)) return "No data";
              const signed = `${v > 0 ? "+" : ""}${v}%`;
              return v < 0 ? `${signed} (noise increased)` : v > 0 ? `${signed} (noise reduced)` : signed;
            },
          },
        };
        return o;
      })(),
    });
    if (!ok && !message) message = NO_CHART_LIB_MSG;
  }
  setMsg("overview-efficiency-msg", message);
}

/* ---------- fleet table ---------- */

const FLEET_HEADERS = ["Vessel", "Project", "Coverage", "Overdue", "Last clean", "Distance", "Avg noise", "Last noise upload"];

function fleetCell(text, deltaText, tone) {
  const td = el("td", "", text);
  if (deltaText && deltaText !== DASH) td.append(" ", el("span", `overview-delta overview-delta-${tone}`, deltaText));
  return td;
}

function fleetRow(v) {
  const tr = el("tr");
  tr.dataset.vessel = v.vessel;
  const btn = el("button", "overview-vessel-btn", v.vessel);
  btn.type = "button";
  const first = el("td");
  first.append(btn);
  tr.append(first);
  // The button's own click bubbles here, so keyboard and mouse share one handler.
  tr.addEventListener("click", () => selectVessel(v.vessel, true));

  const { coverage: cov, noise, distanceKm: dist } = v;
  const hasNoise = noise && isNum(noise.latestAvgRms);
  tr.append(
    el("td", v.project ? "" : "overview-muted", v.project ? v.project.projectNumber : "No active project"),
    cov ? fleetCell(`${cov.pct}%`, formatDelta(cov.deltaPoints, "pts"), deltaTone("coverage", cov.deltaPoints)) : fleetCell(DASH),
    fleetCell(formatOverdue(v.overdueSections)),
    fleetCell(ago(v.daysSinceLastCleaning)),
    fleetCell(`${formatKm(dist.value)} km`, formatDelta(dist.deltaPct, "pct"), deltaTone("distance", dist.deltaPct)),
    hasNoise
      ? fleetCell(String(noise.latestAvgRms), formatDelta(noise.deltaPct, "pct"), deltaTone("noise", noise.deltaPct))
      : fleetCell(DASH),
    fleetCell(isNum(v.daysSinceLastNoiseUpload) ? ago(v.daysSinceLastNoiseUpload) : DASH)
  );
  return tr;
}

function markSelectedVessel() {
  for (const tr of document.querySelectorAll("#overview-fleet-table tbody tr")) {
    const on = tr.dataset.vessel === selection.vessel;
    tr.classList.toggle("is-selected", on);
    tr.querySelector("button").setAttribute("aria-pressed", String(on));
  }
}

async function loadFleet() {
  const mySeq = ++fleetSeq;
  const box = safeGet("overview-fleet-table");
  if (!box) return;
  hideError("overview-fleet-error");
  clear(box);
  setMsg("overview-fleet-msg", "Loading…");
  try {
    const data = await apiCall(`/api/overview/fleet?days=${selection.days}`);
    if (mySeq !== fleetSeq) return;
    const table = el("table", "overview-table overview-fleet-table");
    const headRow = el("tr");
    for (const h of FLEET_HEADERS) {
      const th = el("th", "", h);
      th.scope = "col";
      headRow.append(th);
    }
    const head = el("thead");
    head.append(headRow);
    const body = el("tbody");
    body.append(...data.vessels.map(fleetRow));
    table.append(head, body);
    const scroll = el("div", "overview-table-scroll");
    scroll.append(table);
    box.append(scroll);
    setMsg("overview-fleet-msg", null);
    markSelectedVessel();
  } catch (err) {
    if (mySeq !== fleetSeq) return;
    setMsg("overview-fleet-msg", null);
    if (err && err.message === "Session expired") return;
    showError(`Could not load the fleet: ${err && err.message ? err.message : "unknown error"}`, loadFleet, "overview-fleet-error");
  }
}

/** Shows a vessel's detail; with scroll, brings it into view (used by the fleet table). */
async function selectVessel(vessel, scroll) {
  selection.vessel = vessel;
  storeSelection();
  const select = safeGet("overview-vessel");
  if (select) select.value = vessel;
  markSelectedVessel();
  await loadOverview();
  // Only after rendering: while loading, the page is too short to scroll that far.
  if (scroll && selection.vessel === vessel) safeGet("overview-detail")?.scrollIntoView({ block: "start" });
}

/* ---------- loading ---------- */

async function loadOverview() {
  if (!selection.vessel) return;
  const mySeq = ++requestSeq;
  hideError();
  renderLoading();
  try {
    const qs = `vessel=${encodeURIComponent(selection.vessel)}&days=${selection.days}`;
    const data = await apiCall(`/api/overview?${qs}`);
    if (mySeq !== requestSeq) return;
    shownData = data;
    resetHeatmapNoise(data);
    renderContext(data);
    renderKpis(data);
    // Each section renders on its own so one failing block cannot blank the rest.
    for (const render of [renderHeatmap, renderCleaning, renderScue, renderNoise, renderEfficiency]) {
      try {
        render(data);
      } catch (err) {
        console.error("Overview section failed", err);
      }
    }
  } catch (err) {
    if (mySeq !== requestSeq) return;
    if (err && err.message === "Session expired") return; // unauthorized handler returns to login
    const ctx = safeGet("overview-context");
    if (ctx) ctx.textContent = "";
    for (const id of ["overview-heatmap-msg", "overview-cleaning-msg", "overview-noise-msg", "overview-efficiency-msg"]) setMsg(id, null);
    showError(`Could not load the overview: ${err && err.message ? err.message : "unknown error"}`, loadOverview);
  }
}

function fillVesselPicker() {
  const select = safeGet("overview-vessel");
  if (!select) return;
  clear(select);
  for (const v of vessels) {
    const opt = document.createElement("option");
    opt.value = v;
    opt.textContent = v;
    select.append(opt);
  }
  if (selection.vessel) select.value = selection.vessel;
  const days = safeGet("overview-days");
  if (days) days.value = String(selection.days);
}

function bindControls() {
  if (listenersBound) return;
  listenersBound = true;
  const vesselSel = safeGet("overview-vessel");
  const daysSel = safeGet("overview-days");
  if (vesselSel) {
    vesselSel.addEventListener("change", () => {
      selectVessel(vesselSel.value, false);
    });
  }
  const uploadSel = safeGet("overview-hm-upload");
  if (uploadSel) uploadSel.addEventListener("change", () => pickNoiseUpload(uploadSel.value));
  for (const mode of ["age", "noise"]) {
    safeGet(`overview-hm-${mode}`)?.addEventListener("click", () => {
      selection.heatmap = mode;
      storeSelection();
      renderHeatmap(shownData);
    });
  }
  if (daysSel) {
    daysSel.addEventListener("change", () => {
      selection.days = ALLOWED_DAYS.includes(Number(daysSel.value)) ? Number(daysSel.value) : 30;
      storeSelection();
      loadFleet();
      loadOverview();
    });
  }
}

async function initOverviewApp() {
  bindControls();
  hideError();
  try {
    const res = await apiCall("/api/overview/vessels");
    vessels = Array.isArray(res && res.vessels) ? res.vessels : [];
  } catch (err) {
    if (err && err.message === "Session expired") return;
    showError(`Could not load vessels: ${err && err.message ? err.message : "unknown error"}`, initOverviewApp);
    return;
  }
  if (vessels.length === 0) {
    fillVesselPicker();
    const ctx = safeGet("overview-context");
    if (ctx) ctx.textContent = "No vessels found";
    return;
  }
  selection = resolveSelection(readStoredSelection());
  fillVesselPicker();
  await Promise.all([loadFleet(), loadOverview()]);
}

async function init() {
  // A 401 from any request drops back to the login screen (same as the main app).
  setUnauthorizedHandler(() => {
    requestSeq++;
    fleetSeq++;
    clearSession();
    showLogin();
  });
  setOnShowAppCallback(initOverviewApp);

  const loginForm = safeGet("login-form");
  if (loginForm) loginForm.addEventListener("submit", handleLogin);

  const logoutBtn = safeGet("logout-btn");
  if (logoutBtn) logoutBtn.addEventListener("click", handleLogout);

  setupPasswordToggle();

  if (loadSession()) {
    const isValid = await validateSession();
    if (isValid) {
      showApp();
      return;
    }
  }

  showLogin();
}

init();
startVersionCheck();
