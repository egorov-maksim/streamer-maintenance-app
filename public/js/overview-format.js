/** Pure formatting helpers for the fleet overview page. */

const HIGHER_IS_GOOD = new Set(["coverage", "distance", "improvement", "events", "scueSpeed"]);
const HIGHER_IS_BAD = new Set(["noise", "overdue", "daysSinceCleaning"]);

const isNum = (n) => typeof n === "number" && Number.isFinite(n);

/** @param {number|null|undefined} deltaPct @param {"pct"|"pts"} unit */
export function formatDelta(deltaPct, unit) {
  if (!isNum(deltaPct)) return "—";
  const suffix = unit === "pts" ? " pts" : "%";
  if (deltaPct === 0) return `= 0${suffix}`;
  const arrow = deltaPct > 0 ? "▲" : "▼";
  const sign = deltaPct > 0 ? "+" : "-";
  return `${arrow} ${sign}${Math.abs(deltaPct)}${suffix}`;
}

/** @returns {"good"|"bad"|"neutral"} */
export function deltaTone(kpiKey, delta) {
  if (!isNum(delta) || delta === 0) return "neutral";
  if (HIGHER_IS_GOOD.has(kpiKey)) return delta > 0 ? "good" : "bad";
  if (HIGHER_IS_BAD.has(kpiKey)) return delta > 0 ? "bad" : "good";
  return "neutral";
}

export function formatKm(n) {
  if (!isNum(n)) return "—";
  return n.toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

export function formatDays(n) {
  if (!isNum(n)) return "no data";
  return n === 0 ? "today" : `${n} d`;
}

/** Overdue count with its share of active sections, e.g. "212 (17%)". */
export function formatOverdue(overdue) {
  if (!overdue || !isNum(overdue.count)) return "—";
  const { count, totalActiveSections: total } = overdue;
  if (!isNum(total) || total <= 0) return String(count);
  const pct = Math.round((count / total) * 100);
  let share = `${pct}%`;
  if (pct === 0 && count > 0) share = "<1%";
  else if (pct === 100 && count < total) share = ">99%";
  return `${count} (${share})`;
}

/** Name of a noise upload in the picker, e.g. "2026-12-21 08:17 UTC — Seq 12". */
export function formatUpload({ measuredAt, label }) {
  const iso = typeof measuredAt === "string" ? measuredAt : "";
  const time = iso.length >= 16 ? `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC` : "Unknown time";
  return label ? `${time} — ${label}` : time;
}

/** Water speed at the start and end of a noise sequence, in knots with one decimal. */
export function formatWaterSpeed(start, end) {
  const known = [start, end].filter(isNum).map((n) => Math.round(n * 10) / 10);
  if (known.length === 0) return "—";
  return known.length === 2 && known[0] !== known[1] ? `${known[0]} → ${known[1]} kts` : `${known[0]} kts`;
}
