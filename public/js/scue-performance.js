/**
 * SCUE Performance section of the Stats page: per SCUE serial, speed (m/min) of each run,
 * totals, recent trend, speed per streamer, a comparison of units and the run list.
 * Speed = distance cleaned / (finish - start); runs without a finish time are counted but
 * left out of speed. Uses the page's project filter and Start/End dates.
 */

import * as API from "./api.js";
import { safeGet, formatDateTime } from "./ui.js";
import {
  scueUnitLabel,
  describeScueTrend,
  dateInputsToRange,
  formatDuration,
  formatSpeed,
} from "./scue-format.js";

const RECENT = 5;
const MAX_BARS = 30;

let units = [];
let selectedSerial;
let bound = false;
let loadToken = 0;

const keyOf = (serial) => (serial == null ? "" : String(serial));
const km = (m) => `${(m / 1000).toFixed(1)} km`;
const shortDate = (iso) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" });

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function setVisible(id, visible) {
  safeGet(id)?.classList.toggle("hidden", !visible);
}

function kpi(title, value, sub, tone) {
  const box = el("div", "kpi");
  box.append(el("div", "kpi-title", title), el("div", "kpi-value", value));
  const s = el("div", "kpi-sub" + (tone ? ` scue-kpi-${tone}` : ""), sub);
  box.appendChild(s);
  return box;
}

function renderKpis(u) {
  const box = safeGet("scue-kpis");
  if (!box) return;
  const trend = u.trend;
  let trendText = "Needs more than 5 timed runs";
  let tone = "";
  if (trend) {
    trendText = `${trend.changePct < 0 ? "▼" : "▲"} ${Math.abs(trend.changePct).toFixed(0)}% last ${RECENT} runs`;
    tone = trend.changePct <= -3 ? "down" : trend.changePct >= 3 ? "up" : "";
  }
  box.replaceChildren(
    kpi("Average speed", u.avgSpeedMPerMin == null ? "—" : `${u.avgSpeedMPerMin.toFixed(1)} m/min`, trendText, tone),
    kpi("Distance cleaned", km(u.distanceM), `${u.runs} run${u.runs === 1 ? "" : "s"}`),
    kpi("Running time", formatDuration(u.runningMin), u.timedRuns ? `${formatDuration(u.runningMin / u.timedRuns)} per run` : "No timed runs"),
    kpi("Best run", formatSpeed(u.bestSpeedMPerMin), "Fastest timed run"),
    kpi("Runs missing finish", String(u.runsMissingFinish), u.runsMissingFinish ? "Add finish time from Edit in the log" : "All runs timed", u.runsMissingFinish ? "down" : "")
  );
}

function renderSpeedChart(u) {
  const box = safeGet("scue-speed-chart");
  if (!box) return;
  const timed = u.runList.filter((r) => r.speedMPerMin != null).slice(0, MAX_BARS).reverse(); // oldest → newest
  box.replaceChildren();
  if (timed.length === 0) {
    box.appendChild(el("p", "text-muted", "No runs with a finish time yet."));
    box.removeAttribute("aria-label");
    return;
  }
  const max = Math.max(...timed.map((r) => r.speedMPerMin), u.avgSpeedMPerMin || 0) * 1.15;
  const plot = el("div", "scue-bars-plot");
  if (u.avgSpeedMPerMin != null) {
    const line = el("div", "scue-bars-avg");
    line.style.bottom = `${(u.avgSpeedMPerMin / max) * 100}%`;
    line.appendChild(el("span", "scue-bars-avg-label", `avg ${u.avgSpeedMPerMin.toFixed(1)}`));
    plot.appendChild(line);
  }
  const labels = el("div", "scue-bars-labels");
  timed.forEach((r, i) => {
    const col = el("div", "scue-bar-col");
    col.title = `${formatDateTime(r.startedAt)} · Streamer ${r.streamerId} · ${formatSpeed(r.speedMPerMin)}`;
    const pct = (r.speedMPerMin / max) * 100;
    const bar = el("div", "scue-bar" + (i >= timed.length - RECENT ? " recent" : ""));
    bar.style.height = `${pct}%`;
    const value = el("span", "scue-bar-value", r.speedMPerMin.toFixed(0));
    value.style.bottom = `calc(${pct}% + 2px)`;
    col.append(bar, value);
    plot.appendChild(col);
    labels.appendChild(el("span", "scue-bar-label", shortDate(r.startedAt)));
  });
  box.append(plot, labels);
  box.setAttribute("aria-label", `Speed per run for ${scueUnitLabel(u.serial)}, ${timed.length} timed runs, average ${formatSpeed(u.avgSpeedMPerMin)}`);
}

function renderByStreamer(u) {
  const box = safeGet("scue-by-streamer");
  if (!box) return;
  box.replaceChildren();
  if (u.byStreamer.length === 0) {
    box.appendChild(el("p", "text-muted", "No timed runs yet."));
    return;
  }
  const max = Math.max(...u.byStreamer.map((s) => s.avgSpeedMPerMin)) * 1.05;
  for (const s of u.byStreamer) {
    const row = el("div", "scue-hbar-row");
    row.appendChild(el("span", "scue-hbar-name", `S${s.streamerId}`));
    const track = el("div", "scue-hbar-track");
    const fill = el("div", "scue-hbar-fill");
    fill.style.width = `${(s.avgSpeedMPerMin / max) * 100}%`;
    track.appendChild(fill);
    row.appendChild(track);
    row.appendChild(el("span", "scue-hbar-value", `${s.avgSpeedMPerMin.toFixed(1)} m/min · ${s.runs} run${s.runs === 1 ? "" : "s"}`));
    box.appendChild(row);
  }
}

function cellRow(values, className) {
  const tr = document.createElement("tr");
  if (className) tr.className = className;
  for (const [label, text] of values) {
    const td = el("td", null, text);
    td.dataset.label = label;
    tr.appendChild(td);
  }
  return tr;
}

function renderCompare() {
  const body = safeGet("scue-compare-body");
  if (!body) return;
  body.replaceChildren(
    ...units.map((u) =>
      cellRow(
        [
          ["Unit", scueUnitLabel(u.serial)],
          ["Runs", String(u.runs)],
          ["Distance", km(u.distanceM)],
          ["Running time", formatDuration(u.runningMin)],
          ["Avg speed", formatSpeed(u.avgSpeedMPerMin)],
          ["Best run", formatSpeed(u.bestSpeedMPerMin)],
          ["Missing finish", String(u.runsMissingFinish)],
        ],
        keyOf(u.serial) === keyOf(selectedSerial) ? "scue-row-selected" : ""
      )
    )
  );
}

function sectionText(r) {
  if (r.sectionStart == null) return r.hasTail ? "Tail" : "—";
  const pad = (n) => String(n + 1).padStart(2, "0");
  return `AS${pad(r.sectionStart)}–AS${pad(r.sectionEnd)}${r.hasTail ? " + tail" : ""}`;
}

function renderRuns(u) {
  const body = safeGet("scue-runs-body");
  const title = safeGet("scue-runs-title");
  if (title) title.textContent = `Runs of ${scueUnitLabel(u.serial)}`;
  if (!body) return;
  body.replaceChildren(
    ...u.runList.map((r) =>
      cellRow([
        ["Start", formatDateTime(r.startedAt)],
        ["Finish", r.finishedAt ? formatDateTime(r.finishedAt) : "—"],
        ["Streamer", `S${r.streamerId}`],
        ["Sections", sectionText(r)],
        ["Distance", `${r.distanceM.toLocaleString()} m`],
        ["Duration", formatDuration(r.durationMin)],
        ["Speed", formatSpeed(r.speedMPerMin)],
        ["Tracker", r.trackerSerial ? `TRACK ${r.trackerSerial}` : "—"],
      ])
    )
  );
}

function renderSelected() {
  const u = units.find((x) => keyOf(x.serial) === keyOf(selectedSerial));
  if (!u) return;
  const finding = safeGet("scue-finding");
  if (finding) finding.textContent = describeScueTrend(u, RECENT);
  renderKpis(u);
  renderSpeedChart(u);
  renderByStreamer(u);
  renderCompare();
  renderRuns(u);
}

function fillUnitSelect() {
  const select = safeGet("scue-unit-select");
  if (!select) return;
  select.replaceChildren(
    ...units.map((u) => {
      const opt = document.createElement("option");
      opt.value = keyOf(u.serial);
      opt.textContent = `${scueUnitLabel(u.serial)} (${u.runs} run${u.runs === 1 ? "" : "s"})`;
      return opt;
    })
  );
  select.value = keyOf(selectedSerial);
}

function bindOnce() {
  if (bound) return;
  bound = true;
  safeGet("scue-unit-select")?.addEventListener("change", (e) => {
    const u = units.find((x) => keyOf(x.serial) === e.target.value);
    selectedSerial = u ? u.serial : undefined;
    renderSelected();
  });
}

/**
 * Loads and draws the section for a project (null hides it behind the "select a project" notice).
 * @param {string|null} projectNumber
 */
export async function renderScuePerformance(projectNumber) {
  bindOnce();
  const token = ++loadToken;
  setVisible("scue-no-project", !projectNumber);
  if (!projectNumber) {
    setVisible("scue-content", false);
    setVisible("scue-empty", false);
    return;
  }
  const { start, end } = dateInputsToRange(safeGet("filter-start")?.value || "", safeGet("filter-end")?.value || "");
  let data;
  try {
    data = await API.fetchScuePerformance({ project: projectNumber, start, end });
  } catch (err) {
    console.error("Failed to load SCUE performance", err);
    data = null;
  }
  if (token !== loadToken) return;
  units = data?.units || [];
  const empty = safeGet("scue-empty");
  if (empty) {
    empty.textContent = data
      ? "No SCUE runs in this project for the chosen dates. Record a cleaning with the SCUE method to see its speed here."
      : "Could not load SCUE performance. Try again later.";
  }
  setVisible("scue-empty", units.length === 0);
  setVisible("scue-content", units.length > 0);
  if (units.length === 0) return;
  if (!units.some((u) => keyOf(u.serial) === keyOf(selectedSerial))) selectedSerial = units[0].serial;
  fillUnitSelect();
  renderSelected();
}
