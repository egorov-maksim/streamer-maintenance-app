// utils/scue.js
// SCUE runs: serial validation for the equipment lists and events, and the run/speed
// figures behind the Stats page's SCUE performance section.

const { isSafeText } = require("./validation");

const SCUE_METHOD = "scue";
const UNIT_KINDS = ["scue", "tracker"];
const SERIAL_MAX = 20;
const MS_PER_MIN = 60 * 1000;

/**
 * Trims and checks a serial number (SCUE or tracker). Serials are short labels such as "99"
 * or "SC-515"; markup and control characters are refused like other free text.
 * @param {*} value
 * @returns {{ok: true, value: string} | {ok: false, message: string}}
 */
function validateSerial(value) {
  if (typeof value !== "string" && typeof value !== "number") {
    return { ok: false, message: "Serial number is required" };
  }
  const serial = String(value).trim();
  if (!serial) return { ok: false, message: "Serial number is required" };
  if (serial.length > SERIAL_MAX) return { ok: false, message: `Serial number must be at most ${SERIAL_MAX} characters` };
  if (!isSafeText(serial, { maxLength: SERIAL_MAX })) return { ok: false, message: "Serial number contains invalid characters" };
  return { ok: true, value: serial };
}

/** True when the value is a string that Date can parse. */
function isValidTimestamp(value) {
  return typeof value === "string" && value.trim() !== "" && !Number.isNaN(Date.parse(value));
}

/**
 * Reads the SCUE fields of an event payload (snake_case keys, as the events routes decamelize).
 * Only a SCUE event keeps them; any other method stores NULL in all three.
 * A key that is absent (undefined) is reported as undefined so an update can keep the
 * stored value; null or "" clears it.
 * @param {Object} body - decamelized request body
 * @param {string} cleaningMethod
 * @param {string} cleanedAt - the run's start time
 * @returns {{ok: true, value: {scue_serial?: string|null, tracker_serial?: string|null, finished_at?: string|null}} | {ok: false, message: string}}
 */
function parseScueEventFields(body, cleaningMethod, cleanedAt) {
  if (cleaningMethod !== SCUE_METHOD) {
    return { ok: true, value: { scue_serial: null, tracker_serial: null, finished_at: null } };
  }
  const value = {};
  for (const key of ["scue_serial", "tracker_serial"]) {
    const raw = body[key];
    if (raw === undefined) continue;
    if (raw === null || raw === "") {
      value[key] = null;
      continue;
    }
    const parsed = validateSerial(raw);
    if (!parsed.ok) return { ok: false, message: `${key === "scue_serial" ? "SCUE" : "Tracker"} serial: ${parsed.message}` };
    value[key] = parsed.value;
  }
  const finished = body.finished_at;
  if (finished !== undefined) {
    if (finished === null || finished === "") {
      value.finished_at = null;
    } else {
      if (!isValidTimestamp(finished)) return { ok: false, message: "Invalid finish time" };
      if (isValidTimestamp(cleanedAt) && Date.parse(finished) <= Date.parse(cleanedAt)) {
        return { ok: false, message: "Finish time must be after the start time" };
      }
      value.finished_at = new Date(finished).toISOString();
    }
  }
  return { ok: true, value };
}

/**
 * Groups SCUE event rows into runs and works out each run's distance, duration and speed.
 * A range that crosses into the tail is stored as two rows (active + tail) with the same
 * streamer, start, finish and serials; those rows are one run.
 * @param {Array<Object>} events - camelCase cleaning_events rows with cleaningMethod 'scue'
 * @param {Object} geometry - streamer number -> { sectionLength }
 * @param {number} defaultSectionLength - used for streamers missing from geometry
 * @returns {Array<{id: number, streamerId: number, scueSerial: string|null, trackerSerial: string|null,
 *   startedAt: string, finishedAt: string|null, sections: number, distanceM: number,
 *   durationMin: number|null, speedMPerMin: number|null, sectionStart: number, sectionEnd: number,
 *   hasTail: boolean}>} newest first
 */
function buildScueRuns(events, geometry, defaultSectionLength) {
  const runs = new Map();
  for (const e of events || []) {
    if (e.cleaningMethod !== SCUE_METHOD) continue;
    const key = [e.streamerId, e.cleanedAt, e.finishedAt || "", e.scueSerial || "", e.trackerSerial || ""].join("|");
    const sections = e.sectionIndexEnd - e.sectionIndexStart + 1;
    const length = geometry?.[e.streamerId]?.sectionLength ?? defaultSectionLength;
    let run = runs.get(key);
    if (!run) {
      run = {
        id: e.id,
        streamerId: e.streamerId,
        scueSerial: e.scueSerial || null,
        trackerSerial: e.trackerSerial || null,
        startedAt: e.cleanedAt,
        finishedAt: e.finishedAt || null,
        sections: 0,
        distanceM: 0,
        sectionStart: null,
        sectionEnd: null,
        hasTail: false,
      };
      runs.set(key, run);
    }
    run.sections += sections;
    run.distanceM += sections * length;
    if (e.sectionType === "tail") {
      run.hasTail = true;
    } else {
      run.sectionStart = run.sectionStart == null ? e.sectionIndexStart : Math.min(run.sectionStart, e.sectionIndexStart);
      run.sectionEnd = run.sectionEnd == null ? e.sectionIndexEnd : Math.max(run.sectionEnd, e.sectionIndexEnd);
    }
  }
  const out = [];
  for (const run of runs.values()) {
    const durationMs = run.finishedAt ? Date.parse(run.finishedAt) - Date.parse(run.startedAt) : NaN;
    const timed = Number.isFinite(durationMs) && durationMs > 0;
    run.durationMin = timed ? durationMs / MS_PER_MIN : null;
    run.speedMPerMin = timed ? run.distanceM / run.durationMin : null;
    out.push(run);
  }
  return out.sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
}

const round1 = (v) => (v == null ? null : Math.round(v * 10) / 10);

/**
 * Totals for a set of runs. Average speed is total distance over total running time of the
 * timed runs (runs without a finish time are counted but left out of speed and time).
 * @param {Array} runs - from buildScueRuns
 * @returns {{runs: number, timedRuns: number, runsMissingFinish: number, distanceM: number,
 *   timedDistanceM: number, runningMin: number, avgSpeedMPerMin: number|null, bestSpeedMPerMin: number|null}}
 */
function summarizeRuns(runs) {
  let distanceM = 0;
  let timedDistanceM = 0;
  let runningMin = 0;
  let timedRuns = 0;
  let best = null;
  for (const r of runs) {
    distanceM += r.distanceM;
    if (r.speedMPerMin != null) {
      timedRuns += 1;
      timedDistanceM += r.distanceM;
      runningMin += r.durationMin;
      best = best == null ? r.speedMPerMin : Math.max(best, r.speedMPerMin);
    }
  }
  return {
    runs: runs.length,
    timedRuns,
    runsMissingFinish: runs.length - timedRuns,
    distanceM,
    timedDistanceM,
    runningMin: round1(runningMin),
    avgSpeedMPerMin: runningMin > 0 ? round1(timedDistanceM / runningMin) : null,
    bestSpeedMPerMin: round1(best),
  };
}

/**
 * Average speed of the latest `count` timed runs compared with the timed runs before them.
 * @param {Array} runs - newest first
 * @param {number} [count=5]
 * @returns {{recentAvg: number, earlierAvg: number, changePct: number}|null} null when either side is empty
 */
function recentSpeedTrend(runs, count = 5) {
  const timed = runs.filter((r) => r.speedMPerMin != null);
  if (timed.length <= count) return null;
  const avg = (list) => {
    const dist = list.reduce((s, r) => s + r.distanceM, 0);
    const mins = list.reduce((s, r) => s + r.durationMin, 0);
    return dist / mins;
  };
  const recentAvg = avg(timed.slice(0, count));
  const earlierAvg = avg(timed.slice(count));
  return {
    recentAvg: round1(recentAvg),
    earlierAvg: round1(earlierAvg),
    changePct: round1(((recentAvg - earlierAvg) / earlierAvg) * 100),
  };
}

/**
 * Average speed per streamer over its timed runs, streamer order.
 * @param {Array} runs
 * @returns {Array<{streamerId: number, runs: number, avgSpeedMPerMin: number}>}
 */
function speedByStreamer(runs) {
  const by = new Map();
  for (const r of runs) {
    if (r.speedMPerMin == null) continue;
    const s = by.get(r.streamerId) || { streamerId: r.streamerId, runs: 0, dist: 0, mins: 0 };
    s.runs += 1;
    s.dist += r.distanceM;
    s.mins += r.durationMin;
    by.set(r.streamerId, s);
  }
  return [...by.values()]
    .sort((a, b) => a.streamerId - b.streamerId)
    .map((s) => ({ streamerId: s.streamerId, runs: s.runs, avgSpeedMPerMin: round1(s.dist / s.mins) }));
}

/**
 * Everything the SCUE performance section shows: one summary per SCUE serial, and per serial
 * its runs, trend and per-streamer speeds. Runs logged without a SCUE serial (before serials
 * were recorded) are grouped under serial null.
 * @param {Array} runs - from buildScueRuns
 * @returns {{units: Array<Object>}}
 */
function buildScuePerformance(runs) {
  const bySerial = new Map();
  for (const r of runs) {
    const key = r.scueSerial ?? null;
    if (!bySerial.has(key)) bySerial.set(key, []);
    bySerial.get(key).push(r);
  }
  const units = [...bySerial.entries()].map(([serial, list]) => ({
    serial,
    ...summarizeRuns(list),
    trend: recentSpeedTrend(list),
    byStreamer: speedByStreamer(list),
    runList: list.map((r) => ({
      ...r,
      distanceM: Math.round(r.distanceM),
      durationMin: round1(r.durationMin),
      speedMPerMin: round1(r.speedMPerMin),
    })),
  }));
  // Serials in natural order ("99" before "102"); unrecorded serial last.
  units.sort((a, b) => {
    if (a.serial == null) return 1;
    if (b.serial == null) return -1;
    return a.serial.localeCompare(b.serial, undefined, { numeric: true, sensitivity: "base" });
  });
  return { units };
}

module.exports = {
  SCUE_METHOD,
  UNIT_KINDS,
  SERIAL_MAX,
  validateSerial,
  parseScueEventFields,
  buildScueRuns,
  summarizeRuns,
  recentSpeedTrend,
  speedByStreamer,
  buildScuePerformance,
};
