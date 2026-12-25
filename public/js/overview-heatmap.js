/**
 * Compact section heatmap for the fleet overview: one row per streamer, one coloured cell per
 * section, by days since the last cleaning. Same colours and day count as the Planning heatmap;
 * read-only, with the exact figures in a tooltip.
 */

import { scrapingAgeStyle } from "./heatmap-legend.js";
import { formatSectionLabel } from "./streamer-utils.js";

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

/** Tooltip lines of one section. */
export function sectionTip({ streamerId, index, isTail, days }) {
  const title = `Streamer ${streamerId}, ${formatSectionLabel(index, isTail ? "tail" : "active")}`;
  if (days === null) return [title, "Never cleaned"];
  if (days === 0) return [title, "Cleaned less than a day ago"];
  return [title, `Last cleaned ${days} ${days === 1 ? "day" : "days"} ago`];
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

function showTooltip(cell, event) {
  if (!tooltipEl) {
    tooltipEl = div("section-tooltip overview-hm-tooltip");
    document.body.append(tooltipEl);
    window.addEventListener("scroll", hideTooltip, { passive: true });
  }
  const { streamer, index, tail, days } = cell.dataset;
  const [title, text] = sectionTip({
    streamerId: Number(streamer),
    index: Number(index),
    isTail: tail === "1",
    days: days === "" ? null : Number(days),
  });
  tooltipEl.replaceChildren(div("tooltip-header", title), div("tooltip-row", text));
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
 * @param {{ ageBreaks: number[] }} prefs
 * @param {number} [now]
 */
export function renderOverviewHeatmap(container, streamers, prefs, now = Date.now()) {
  hideTooltip();
  const grid = div("overview-hm");
  grid.setAttribute("role", "img");
  grid.setAttribute("aria-label", `Days since the last cleaning of every section, ${streamers.length} streamers`);
  const widths = rowWidths(streamers);
  streamers.forEach((s, i) => {
    const row = div("overview-hm-row");
    const track = div("overview-hm-track");
    track.style.width = `${widths[i]}%`;
    const addCell = (cleanedAt, index, isTail) => {
      const days = daysSince(cleanedAt, now);
      const cell = div("overview-hm-cell");
      if (isTail && index === 0) cell.classList.add("overview-hm-tail-start");
      Object.assign(cell.dataset, { streamer: s.streamerId, index, tail: isTail ? "1" : "", days: days ?? "" });
      cell.style.backgroundColor = scrapingAgeStyle(days, prefs).backgroundColor;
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
    if (cell) showTooltip(cell, e);
    else hideTooltip();
  });
  grid.addEventListener("mouseleave", hideTooltip);
  container.replaceChildren(grid);
}
