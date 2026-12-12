/**
 * Pure helpers for SCUE runs, shared by the main page (cleaning modals, tooltip, events log),
 * the Config page (equipment lists) and the Stats page (SCUE performance). No DOM, no imports.
 */

export const SCUE_METHOD = "scue";

/**
 * Short tag for a SCUE event, e.g. "SCUE 99 · TRACK 515". Missing serials are left out;
 * an event with neither (or another method) gives "".
 * @param {{cleaningMethod?: string, scueSerial?: string|null, trackerSerial?: string|null}} evt
 * @returns {string}
 */
export function formatScueTag(evt) {
  if (!evt || evt.cleaningMethod !== SCUE_METHOD) return "";
  const parts = [];
  if (evt.scueSerial) parts.push(`SCUE ${evt.scueSerial}`);
  if (evt.trackerSerial) parts.push(`TRACK ${evt.trackerSerial}`);
  return parts.join(" · ");
}

/**
 * Splits the project's equipment list into SCUE units and trackers, each in list order.
 * @param {Array<{id: number, kind: string, serial: string, isDefault: boolean}>} units
 * @returns {{scue: Array, tracker: Array}}
 */
export function splitScueUnits(units) {
  const out = { scue: [], tracker: [] };
  for (const u of units || []) {
    if (u && (u.kind === "scue" || u.kind === "tracker")) out[u.kind].push(u);
  }
  return out;
}

/** Serial of the ticked unit in a list, or null. */
export function defaultSerial(list) {
  return (list || []).find((u) => u.isDefault)?.serial ?? null;
}

/**
 * Options of a serial select. The first option is "Not recorded" (value ""). A stored serial
 * that is no longer in the list (removed unit) stays selectable so editing an old event
 * does not silently change it.
 * @param {Array<{serial: string, isDefault: boolean}>} list
 * @param {string|null|undefined} selected - serial to select; undefined picks the default
 * @returns {Array<{value: string, label: string, selected: boolean}>}
 */
export function buildSerialOptions(list, selected) {
  const want = selected === undefined ? defaultSerial(list) ?? "" : selected ?? "";
  const options = [{ value: "", label: "Not recorded", selected: want === "" }];
  for (const u of list || []) {
    options.push({ value: u.serial, label: u.isDefault ? `${u.serial} (default)` : u.serial, selected: u.serial === want });
  }
  if (want !== "" && !options.some((o) => o.selected)) {
    options.push({ value: want, label: `${want} (removed from list)`, selected: true });
  }
  return options;
}

/**
 * ISO timestamp from a date and time input pair (read as local time), or null when either is empty.
 * @param {string} dateVal - "YYYY-MM-DD"
 * @param {string} timeVal - "HH:MM"
 * @returns {string|null}
 */
export function localInputsToIso(dateVal, timeVal) {
  if (!dateVal || !timeVal) return null;
  const d = new Date(`${dateVal}T${timeVal}`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/**
 * Run time and speed for the modal summary.
 * @param {string|null} startIso
 * @param {string|null} finishIso
 * @param {number} distanceM
 * @returns {{durationMin: number, speedMPerMin: number}|{error: string}|null} null when no finish time
 */
export function runSpeed(startIso, finishIso, distanceM) {
  if (!startIso || !finishIso) return null;
  const mins = (Date.parse(finishIso) - Date.parse(startIso)) / 60000;
  if (!Number.isFinite(mins)) return null;
  if (mins <= 0) return { error: "Finish must be after start" };
  return { durationMin: mins, speedMPerMin: distanceM / mins };
}

/** "1 h 40 min", "45 min" */
export function formatDuration(minutes) {
  if (minutes == null || !Number.isFinite(minutes)) return "—";
  const total = Math.round(minutes);
  const h = Math.floor(total / 60);
  const m = total % 60;
  return h > 0 ? `${h} h ${m} min` : `${m} min`;
}

/** "30.0 m/min" or "—" */
export function formatSpeed(speed) {
  return speed == null || !Number.isFinite(speed) ? "—" : `${speed.toFixed(1)} m/min`;
}

/** "SCUE 99", or "Serial not recorded" for runs logged without one. */
export function scueUnitLabel(serial) {
  return serial ? `SCUE ${serial}` : "Serial not recorded";
}

/**
 * One-line finding for a SCUE unit's performance summary.
 * @param {{serial: string|null, timedRuns: number, avgSpeedMPerMin: number|null,
 *   trend: {recentAvg: number, earlierAvg: number, changePct: number}|null}} unit
 * @param {number} [recentCount=5]
 * @returns {string}
 */
export function describeScueTrend(unit, recentCount = 5) {
  const name = scueUnitLabel(unit?.serial);
  if (!unit || !unit.timedRuns) return `${name}: no runs with a finish time yet, so no speed to show.`;
  const t = unit.trend;
  if (!t) {
    return `${name} averages ${unit.avgSpeedMPerMin.toFixed(1)} m/min over ${unit.timedRuns} timed run${unit.timedRuns === 1 ? "" : "s"}.`;
  }
  const pct = Math.abs(t.changePct);
  if (pct < 3) return `${name} is holding steady: last ${recentCount} runs average ${t.recentAvg.toFixed(1)} m/min, about the same as before.`;
  const dir = t.changePct < 0 ? "slower" : "faster";
  return `${name} is getting ${dir}: last ${recentCount} runs average ${t.recentAvg.toFixed(1)} m/min, ${pct.toFixed(0)}% ${t.changePct < 0 ? "below" : "above"} the ${t.earlierAvg.toFixed(1)} m/min before.`;
}

/**
 * ISO range for the Stats page date inputs (local days, end inclusive).
 * @param {string} startDate - "YYYY-MM-DD" or ""
 * @param {string} endDate - "YYYY-MM-DD" or ""
 * @returns {{start: string|null, end: string|null}}
 */
export function dateInputsToRange(startDate, endDate) {
  return {
    start: startDate ? localInputsToIso(startDate, "00:00") : null,
    end: endDate ? new Date(`${endDate}T23:59:59.999`).toISOString() : null,
  };
}
