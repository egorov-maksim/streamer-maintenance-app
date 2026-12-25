// utils/cleanedSections.js
const { toIsoUtc } = require("./noiseUploadTime");

const DAY_MS = 24 * 60 * 60 * 1000;

const round1 = (n) => Math.round(n * 10) / 10;
const pct = (part, whole) => (whole > 0 ? round1((part / whole) * 100) : 0);

/**
 * Unique cleaned sections as `${streamerId}-${globalIdx}` keys, where a tail section's
 * global index is offset by its streamer's active section count to keep keys unique.
 * @param {Array<{streamerId: number, sectionIndexStart: number, sectionIndexEnd: number, sectionType: string}>} events
 * @param {{ sectionsPerCable: number, sectionsPerCableMap: Object<number,number> }} config
 * @returns {{ active: Set<string>, tail: Set<string>, all: Set<string> }}
 */
function collectCleanedSections(events, config) {
  const sectionsPerCableMap = config.sectionsPerCableMap;
  const all = new Set();
  const active = new Set();
  const tail = new Set();
  for (const evt of events) {
    const isTail = evt.sectionType === "tail";
    // Use the streamer's effective sections as tail base offset to keep keys globally unique
    const effectiveSections = sectionsPerCableMap[evt.streamerId] ?? config.sectionsPerCable;
    const base = isTail ? effectiveSections : 0;
    for (let s = evt.sectionIndexStart; s <= evt.sectionIndexEnd; s++) {
      const globalIdx = base + s;
      all.add(`${evt.streamerId}-${globalIdx}`);
      if (isTail) {
        tail.add(`${evt.streamerId}-${globalIdx}`);
      } else {
        active.add(`${evt.streamerId}-${globalIdx}`);
      }
    }
  }
  return { active, tail, all };
}

/**
 * When each section was last cleaned, per streamer: active sections first, then the 5 tail
 * sections (none when a rope is used for the tail). null = never cleaned.
 * @param {Array<{streamerId: number, sectionIndexStart: number, sectionIndexEnd: number, sectionType: string, cleanedAt: string}>} events newest first
 * @param {{ numCables: number, sectionsPerCable: number, sectionsPerCableMap: Object<number,number>, useRopeForTail: boolean }} config
 * @returns {Object<number, Array<string|null>>} streamer number -> cleanedAt per section
 */
function buildLastCleanedMap(events, config) {
  const tailSections = config.useRopeForTail ? 0 : 5;
  const activeCount = (streamerId) => config.sectionsPerCableMap[streamerId] ?? config.sectionsPerCable;
  const map = {};
  for (let streamerId = 1; streamerId <= config.numCables; streamerId++) {
    map[streamerId] = Array(activeCount(streamerId) + tailSections).fill(null);
  }
  for (const e of events) {
    const arr = map[e.streamerId];
    if (!arr) continue;
    const base = e.sectionType === "tail" ? activeCount(e.streamerId) : 0;
    for (let s = e.sectionIndexStart; s <= e.sectionIndexEnd; s++) {
      const idx = base + s;
      if (idx < arr.length && !arr[idx]) arr[idx] = e.cleanedAt;
    }
  }
  return map;
}

/**
 * Section coverage of a set of cleaning events, matching the stats page:
 * (active + tail sections cleaned) / (active + tail sections available).
 * Indices outside a streamer's section count are ignored, as in /api/last-cleaned.
 * A section is overdue when it was never cleaned or last cleaned more than thresholdDays
 * before `now`; only active sections are checked for that. overdueByStreamer lists every
 * streamer in number order; its overdue count includes the never-cleaned sections.
 * @param {Array<{streamerId: number, sectionIndexStart: number, sectionIndexEnd: number, sectionType: string, cleanedAt: string}>} events
 * @param {{ numCables: number, sectionsPerCable: number, sectionsPerCableMap: Object<number,number>, useRopeForTail: boolean }} config
 * @param {{ windowStart: string, now: string, thresholdDays: number }} opts
 */
function summarizeSectionCoverage(events, config, { windowStart, now, thresholdDays }) {
  const tailSections = config.useRopeForTail ? 0 : 5;
  const activeCount = (streamerId) => config.sectionsPerCableMap[streamerId] ?? config.sectionsPerCable;
  let totalActiveSections = 0;
  for (let id = 1; id <= config.numCables; id++) totalActiveSections += activeCount(id);
  const totalSections = totalActiveSections + config.numCables * tailSections;

  // Per section: earliest and latest cleaning time (ms), keyed like collectCleanedSections.
  const seen = new Map();
  let lastCleanedMs = null;
  for (const evt of events) {
    if (!(evt.streamerId >= 1 && evt.streamerId <= config.numCables)) continue;
    const isTail = evt.sectionType === "tail";
    const limit = isTail ? tailSections : activeCount(evt.streamerId);
    const at = Date.parse(toIsoUtc(evt.cleanedAt));
    if (Number.isNaN(at)) continue;
    const from = Math.max(0, evt.sectionIndexStart);
    const to = Math.min(limit - 1, evt.sectionIndexEnd);
    if (from > to) continue;
    if (lastCleanedMs === null || at > lastCleanedMs) lastCleanedMs = at;
    for (let s = from; s <= to; s++) {
      const key = `${evt.streamerId}-${isTail ? "t" : "a"}${s}`;
      const entry = seen.get(key);
      if (!entry) seen.set(key, { first: at, last: at });
      else {
        if (at < entry.first) entry.first = at;
        if (at > entry.last) entry.last = at;
      }
    }
  }

  const startMs = Date.parse(windowStart);
  const cutoffMs = Date.parse(now) - thresholdDays * DAY_MS;
  let cleanedAtStart = 0;
  const activeByStreamer = new Map(); // streamer -> { cleaned, fresh } active section counts
  for (const [key, entry] of seen) {
    if (entry.first < startMs) cleanedAtStart++;
    const [streamer, section] = key.split("-");
    if (section[0] !== "a") continue;
    const counts = activeByStreamer.get(Number(streamer)) || { cleaned: 0, fresh: 0 };
    counts.cleaned++;
    if (entry.last >= cutoffMs) counts.fresh++;
    activeByStreamer.set(Number(streamer), counts);
  }
  const overdueByStreamer = [];
  for (let id = 1; id <= config.numCables; id++) {
    const total = activeCount(id);
    const { cleaned, fresh } = activeByStreamer.get(id) || { cleaned: 0, fresh: 0 };
    overdueByStreamer.push({ streamerId: id, overdue: total - fresh, neverCleaned: total - cleaned, totalSections: total });
  }
  const sum = (field) => overdueByStreamer.reduce((n, s) => n + s[field], 0);

  return {
    cleanedSections: seen.size,
    totalSections,
    coveragePct: pct(seen.size, totalSections),
    coverageAtStartPct: pct(cleanedAtStart, totalSections),
    overdueSections: sum("overdue"),
    neverCleanedSections: sum("neverCleaned"),
    overdueByStreamer,
    totalActiveSections,
    lastCleanedAt: lastCleanedMs === null ? null : new Date(lastCleanedMs).toISOString(),
  };
}

module.exports = { collectCleanedSections, buildLastCleanedMap, summarizeSectionCoverage };
