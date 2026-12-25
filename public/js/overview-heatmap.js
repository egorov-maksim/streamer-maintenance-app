/**
 * Compact section heatmap for the fleet overview: one row per streamer, one coloured cell per
 * section, by days since the last cleaning or by RMS noise. Same colours and day count as the
 * Planning heatmap; read-only, with the exact figures in a tooltip.
 */

import { scrapingAgeStyle, rmsToColor } from "./heatmap-legend.js";
import { formatSectionLabel } from "./streamer-utils.js";

/** Sections without a noise reading; matches the "no data" swatch of the noise legend. */
const NO_RMS_COLOR = "#9ca3af";
const DAY_MS = 24 * 60 * 60 * 1000;

/** Whole days since a timestamp, never negative; null when never cleaned or unreadable. */
export function daysSince(cleanedAt, now = Date.now()) {
  const ms = cleanedAt ? now - new Date(cleanedAt).getTime() : NaN;
  return Number.isNaN(ms) ? null : Math.max(0, Math.floor(ms / DAY_MS));
}

/**
 * Row widths in percent of the longest streamer, by physical length (sections x section length).
 * @param {Array<{ sectionLength: number, active: Array, tail: Array }>} streamers
 * @returns {number[]}
 */
export function rowWidths(streamers) {
  const lengths = streamers.map((s) => (s.active.length + s.tail.length) * (s.sectionLength || 1));
  const longest = Math.max(1, ...lengths);
  return lengths.map((l) => (l / longest) * 100);
}

/** Tooltip lines of one section: title, cleaning age and, when there is a reading, its RMS. */
export function sectionTip({ streamerId, index, isTail, days, rms = null, rmsDate = "" }) {
  const lines = [`Streamer ${streamerId}, ${formatSectionLabel(index, isTail ? "tail" : "active")}`];
  if (days === null) lines.push("Never cleaned");
  else if (days === 0) lines.push("Cleaned less than a day ago");
  else lines.push(`Last cleaned ${days} ${days === 1 ? "day" : "days"} ago`);
  if (rms > 0) lines.push(`RMS noise ${rms.toFixed(2)}${rmsDate ? ` (${rmsDate})` : ""}`);
  return lines;
}

/** Cell colour in the given mode; a missing or zero RMS counts as no reading, as on Planning. */
export function cellColor(mode, { days, rms }, prefs) {
  if (mode === "noise") return rmsToColor(rms, prefs) || NO_RMS_COLOR;
  return scrapingAgeStyle(days, prefs).backgroundColor;
}

function div(className, text) {
  const node = document.createElement("div");
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

let tooltipEl = null;

function hideTooltip() {
  if (tooltipEl) tooltipEl.classList.remove("show");
}

function showTooltip(cell, event, rmsDate) {
  if (!tooltipEl) {
    tooltipEl = div("section-tooltip overview-hm-tooltip");
    document.body.append(tooltipEl);
    window.addEventListener("scroll", hideTooltip, { passive: true });
  }
  const { streamer, index, tail, days, rms } = cell.dataset;
  const [title, ...lines] = sectionTip({
    streamerId: Number(streamer),
    index: Number(index),
    isTail: tail === "1",
    days: days === "" ? null : Number(days),
    rms: rms === "" ? null : Number(rms),
    rmsDate,
  });
  tooltipEl.replaceChildren(div("tooltip-header", title), ...lines.map((line) => div("tooltip-row", line)));
  tooltipEl.classList.add("show");
  const { width, height } = tooltipEl.getBoundingClientRect();
  const x = event.clientX + 15 + width > window.innerWidth ? event.clientX - width - 15 : event.clientX + 15;
  const y = event.clientY + 15 + height > window.innerHeight ? event.clientY - height - 15 : event.clientY + 15;
  tooltipEl.style.left = `${Math.max(8, x)}px`;
  tooltipEl.style.top = `${Math.max(8, y)}px`;
}

/**
 * Draws the heatmap into `container`, replacing what was there.
 * @param {HTMLElement} container
 * @param {Array<{ streamerId: number, sectionLength: number, active: Array<string|null>, tail: Array<string|null> }>} streamers
 * @param {object} opts
 * @param {"age"|"noise"} opts.mode - what the colours show
 * @param {Object<number, Array<number|null>>|null} opts.sectionRms - RMS per streamer and active section
 * @param {string} opts.rmsDate - date of that reading, shown in the tooltip
 * @param {{ ageBreaks: number[], noiseCleanPivot: number, noisyMax: number }} opts.prefs
 * @param {number} [opts.now]
 */
export function renderOverviewHeatmap(container, streamers, { mode, sectionRms, rmsDate, prefs, now = Date.now() }) {
  hideTooltip();
  const grid = div("overview-hm");
  grid.setAttribute("role", "img");
  grid.setAttribute("aria-label", `${mode === "noise" ? "RMS noise" : "Days since the last cleaning"} of every section, ${streamers.length} streamers`);
  const widths = rowWidths(streamers);
  streamers.forEach((s, i) => {
    const row = div("overview-hm-row");
    const track = div("overview-hm-track");
    track.style.width = `${widths[i]}%`;
    const addCell = (cleanedAt, index, isTail) => {
      const days = daysSince(cleanedAt, now);
      const rms = isTail ? null : sectionRms?.[s.streamerId]?.[index] ?? null;
      const cell = div("overview-hm-cell");
      if (isTail && index === 0) cell.classList.add("overview-hm-tail-start");
      Object.assign(cell.dataset, { streamer: s.streamerId, index, tail: isTail ? "1" : "", days: days ?? "", rms: rms ?? "" });
      cell.style.backgroundColor = cellColor(mode, { days, rms }, prefs);
      track.append(cell);
    };
    s.active.forEach((at, index) => addCell(at, index, false));
    s.tail.forEach((at, index) => addCell(at, index, true));
    const area = div("overview-hm-area");
    area.append(track);
    row.append(div("overview-hm-label", `S${s.streamerId}`), area);
    grid.append(row);
  });
  // Browsers also send these for a tap, so the tooltip works on touch screens.
  grid.addEventListener("mousemove", (e) => {
    const cell = e.target.closest(".overview-hm-cell");
    if (cell) showTooltip(cell, e, rmsDate);
    else hideTooltip();
  });
  grid.addEventListener("mouseleave", hideTooltip);
  container.replaceChildren(grid);
}
