// routes/overview.js
// Read-only fleet overview for supervisors (and the grand superuser).
const express = require("express");
const { getAsync, getAllCamelized } = require("../db");
const { getActiveProjectForVessel } = require("../activeProject");
const { requireRole, ROLES } = require("../middleware/auth");
const { resolveEffectiveConfig } = require("../utils/effectiveConfig");
const { buildLastCleanedMap, summarizeSectionCoverage } = require("../utils/cleanedSections");
const { parseDays, buildPeriods, kpi, deltaPoints, fillDailyKm } = require("../utils/overviewPeriods");
const { previousUploadIndex, buildNoiseOverview, buildEfficiencyPairs } = require("../utils/overviewNoise");
const { MEASURED_AT_SQL, withMeasuredAt, assessCleaningPeriod, toIsoUtc } = require("../utils/noiseUploadTime");
const { SCUE_METHOD, buildScueRuns, summarizeRuns } = require("../utils/scue");
const { sendError, httpError, handleRouteError } = require("../utils/errors");

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_THRESHOLD_DAYS = 10;

const WINDOW_SQL = "datetime(e.cleaned_at) >= datetime(?) AND datetime(e.cleaned_at) < datetime(?)";
// A streamer's own type section length wins over the project's.
const STREAMER_LENGTH_JOINS =
  "LEFT JOIN streamer_deployments sd ON sd.project_id = p.id AND sd.streamer_id = e.streamer_id " +
  "LEFT JOIN streamer_types st ON st.id = sd.streamer_type_id AND st.project_id = p.id";
const METERS_SQL = "(e.section_index_end - e.section_index_start + 1) * COALESCE(st.section_length, p.section_length, 75)";

/** Events and distance (km) of all the vessel's projects within [from, to). */
async function windowTotals(vessel, from, to) {
  const row = await getAsync(
    `SELECT COUNT(*) AS events, COALESCE(SUM(${METERS_SQL}), 0) AS meters
       FROM cleaning_events e JOIN projects p ON p.project_number = e.project_number
       ${STREAMER_LENGTH_JOINS}
      WHERE p.vessel_tag = ? AND ${WINDOW_SQL}`,
    [vessel, from, to]
  );
  return { events: row.events, km: row.meters / 1000 };
}

const MAX_PAIRS = 8;
const MAX_WORST_STREAMERS = 5;

const startOfUtcDay = (ms) => Math.floor(ms / DAY_MS) * DAY_MS;

/** Whole UTC days from `thenMs` to `nowMs` (0 = same UTC day), never negative. */
const wholeUtcDaysSince = (thenMs, nowMs) =>
  Math.max(0, Math.round((startOfUtcDay(nowMs) - startOfUtcDay(thenMs)) / DAY_MS));

/** { at, days } of a stored timestamp: ISO UTC and whole UTC days since; nulls when missing or invalid. */
function ageOf(value, now) {
  const at = value ? toIsoUtc(value) : null;
  return { at, days: at ? wholeUtcDaysSince(Date.parse(at), now.getTime()) : null };
}

const projectRef = (project) =>
  project ? { projectNumber: project.projectNumber, projectName: project.projectName ?? null } : null;

/** Time of the newest row of `table` across all the vessel's projects, or null. */
async function lastCleanedAt(table, vessel) {
  const row = await getAsync(
    `SELECT e.cleaned_at AS cleanedAt
       FROM ${table} e JOIN projects p ON p.project_number = e.project_number
      WHERE p.vessel_tag = ? ORDER BY datetime(e.cleaned_at) DESC LIMIT 1`,
    [vessel]
  );
  return row ? row.cleanedAt : null;
}

/** Section heatmap of the active project: per streamer, when each section was last cleaned. */
function buildHeatmap(events, config) {
  const lastCleaned = buildLastCleanedMap(events, config);
  return Object.entries(lastCleaned).map(([id, sections]) => {
    const activeSections = config.sectionsPerCableMap[id] ?? config.sectionsPerCable;
    return {
      streamerId: Number(id),
      sectionLength: config.streamerGeometry[id].sectionLength,
      active: sections.slice(0, activeSections),
      tail: sections.slice(activeSections),
    };
  });
}

/** RMS per active section of one upload (index = section - 1, null = no reading), per streamer. */
function sectionRmsOf(uploadId, noiseRows, config) {
  const byStreamer = {};
  for (const [id, sections] of Object.entries(config.sectionsPerCableMap)) byStreamer[id] = Array(sections).fill(null);
  for (const row of noiseRows) {
    const arr = byStreamer[row.cableNumber];
    if (row.uploadId === uploadId && arr && row.sectionNumber <= arr.length) arr[row.sectionNumber - 1] = row.rmsValue;
  }
  return byStreamer;
}

/** Cable geometry, coverage and overdue figures of the vessel's active project. */
async function loadCoverage(project, vessel, start, now) {
  const config = await resolveEffectiveConfig({
    projectNumber: project.projectNumber,
    vesselTag: vessel,
    vesselScope: null,
  });
  const events = await getAllCamelized(
    `SELECT streamer_id, section_index_start, section_index_end, section_type, cleaned_at
       FROM cleaning_events WHERE project_number = ? ORDER BY datetime(cleaned_at) DESC`,
    [project.projectNumber]
  );
  const thresholdDays = project.suggestedCleaningThresholdDays ?? DEFAULT_THRESHOLD_DAYS;
  const s = summarizeSectionCoverage(events, config, { windowStart: start, now: now.toISOString(), thresholdDays });
  return {
    config,
    events,
    summary: s,
    coverage: {
      pct: s.coveragePct,
      atWindowStartPct: s.coverageAtStartPct,
      deltaPoints: deltaPoints(s.coveragePct, s.coverageAtStartPct),
      cleanedSections: s.cleanedSections,
      totalSections: s.totalSections,
    },
    overdueSections: { count: s.overdueSections, thresholdDays, totalActiveSections: s.totalActiveSections },
  };
}

/** Noise uploads of the vessel's active project, oldest first, with measuredAt. */
async function loadUploads(project, vessel) {
  const rows = await getAllCamelized(
    `SELECT id, uploaded_at, recorded_at, label, water_speed_start, water_speed_end FROM noise_uploads
      WHERE project_number = ? AND vessel_tag = ? ORDER BY ${MEASURED_AT_SQL} ASC, id ASC`,
    [project.projectNumber, vessel]
  );
  return rows.map(withMeasuredAt);
}

/** Active-section noise cells of the given uploads, in one query. */
async function loadNoiseRows(uploads, config) {
  if (uploads.length === 0) return [];
  const maxSection = Math.max(0, ...Object.values(config.sectionsPerCableMap));
  const ids = uploads.map((u) => u.id);
  return getAllCamelized(
    `SELECT upload_id, cable_number, section_number, rms_value FROM noise_data
      WHERE upload_id IN (${ids.map(() => "?").join(", ")}) AND section_number BETWEEN 1 AND ?`,
    [...ids, maxSection]
  );
}

/** Distance (km) and events per cleaning method within [from, to), longest distance first. */
async function loadMethods(vessel, from, to) {
  const rows = await getAllCamelized(
    `SELECT e.cleaning_method AS method, COUNT(*) AS events, SUM(${METERS_SQL}) AS meters
       FROM cleaning_events e JOIN projects p ON p.project_number = e.project_number
       ${STREAMER_LENGTH_JOINS}
      WHERE p.vessel_tag = ? AND ${WINDOW_SQL}
      GROUP BY e.cleaning_method ORDER BY meters DESC, method ASC`,
    [vessel, from, to]
  );
  return rows.map((r) => ({ method: r.method, km: r.meters / 1000, events: r.events }));
}

/**
 * SCUE runs and speed of all the vessel's projects, this period against the previous one.
 * Runs are built per project because section lengths differ between projects.
 * @returns {Promise<Object|null>} null when the vessel has never logged a SCUE run
 */
async function loadScue(vessel, { start, end, prevStart }) {
  const projects = await getAllCamelized(
    `SELECT DISTINCT p.project_number
       FROM cleaning_events e JOIN projects p ON p.project_number = e.project_number
      WHERE p.vessel_tag = ? AND e.cleaning_method = ?`,
    [vessel, SCUE_METHOD]
  );
  if (projects.length === 0) return null;
  const startMs = Date.parse(start);
  const current = [];
  const previous = [];
  for (const { projectNumber } of projects) {
    const events = await getAllCamelized(
      `SELECT e.id, e.streamer_id, e.section_index_start, e.section_index_end, e.section_type, e.cleaning_method,
              e.cleaned_at, e.finished_at, e.scue_serial, e.tracker_serial
         FROM cleaning_events e WHERE e.project_number = ? AND e.cleaning_method = ? AND ${WINDOW_SQL}`,
      [projectNumber, SCUE_METHOD, prevStart, end]
    );
    if (events.length === 0) continue;
    const config = await resolveEffectiveConfig({ projectNumber, vesselTag: vessel, vesselScope: null });
    for (const run of buildScueRuns(events, config.streamerGeometry, config.sectionLength || 75)) {
      (Date.parse(toIsoUtc(run.startedAt)) >= startMs ? current : previous).push(run);
    }
  }
  const cur = summarizeRuns(current);
  const prev = summarizeRuns(previous);
  return {
    runs: kpi(cur.runs, prev.runs),
    avgSpeedMPerMin: kpi(cur.avgSpeedMPerMin, prev.avgSpeedMPerMin),
    runsMissingFinish: cur.runsMissingFinish,
  };
}

/** eBird cleanings of all the vessel's projects: this period, the previous one and the latest. */
async function loadEbirds(vessel, { start, end, prevStart }, now) {
  const count = async (from, to) =>
    (
      await getAsync(
        `SELECT COUNT(*) AS n FROM eb_cleaning_events e JOIN projects p ON p.project_number = e.project_number
          WHERE p.vessel_tag = ? AND ${WINDOW_SQL}`,
        [vessel, from, to]
      )
    ).n;
  const [cur, prev, last] = await Promise.all([
    count(start, end),
    count(prevStart, start),
    lastCleanedAt("eb_cleaning_events", vessel),
  ]);
  const age = ageOf(last, now);
  return { cleaned: kpi(cur, prev), lastCleanedAt: age.at, daysSinceLast: age.days };
}

/** One row of the fleet table; same definitions as the vessel detail. */
async function loadFleetRow(vessel, { start, end, prevStart }, now) {
  const [cur, prev, last, project] = await Promise.all([
    windowTotals(vessel, start, end),
    windowTotals(vessel, prevStart, start),
    lastCleanedAt("cleaning_events", vessel),
    getActiveProjectForVessel(vessel),
  ]);
  const row = {
    vessel,
    project: projectRef(project),
    coverage: null,
    overdueSections: null,
    daysSinceLastCleaning: ageOf(last, now).days,
    distanceKm: kpi(cur.km, prev.km),
    noise: null,
    daysSinceLastNoiseUpload: null,
  };
  if (!project) return row;

  const { config, coverage, overdueSections } = await loadCoverage(project, vessel, start, now);
  const uploads = await loadUploads(project, vessel);
  // Only the two uploads being compared; the full history belongs to the vessel detail.
  const compared = [uploads[previousUploadIndex(uploads, start)], uploads[uploads.length - 1]].filter(Boolean);
  const rows = await loadNoiseRows(compared, config);
  const noise = buildNoiseOverview(compared, rows, config.sectionsPerCableMap, config.numCables, start, end);
  return {
    ...row,
    coverage,
    overdueSections,
    noise: { latestAvgRms: noise.latestAvgRms, previousAvgRms: noise.previousAvgRms, deltaPct: noise.deltaPct },
    daysSinceLastNoiseUpload: ageOf(uploads[uploads.length - 1]?.measuredAt, now).days,
  };
}

/** Most overdue sections first, then the larger share, then vessel tag; no active project last. */
function compareFleetRows(a, b) {
  const oa = a.overdueSections;
  const ob = b.overdueSections;
  if (!oa || !ob) return (oa ? 0 : 1) - (ob ? 0 : 1) || a.vessel.localeCompare(b.vessel);
  const share = (o) => (o.totalActiveSections > 0 ? o.count / o.totalActiveSections : 0);
  return ob.count - oa.count || share(ob) - share(oa) || a.vessel.localeCompare(b.vessel);
}

async function listVessels() {
  const rows = await getAllCamelized(
    "SELECT DISTINCT vessel_tag FROM projects WHERE vessel_tag IS NOT NULL ORDER BY vessel_tag"
  );
  return rows.map((r) => r.vesselTag);
}

const NO_PAIR_FIGURES = { meanImprovementPct: null, improvedSharePct: null };

/**
 * Noise block, efficiency block and freshness of the active project's noise uploads.
 * @returns {Promise<{ noise: Object, efficiency: Object, lastNoiseUploadAt: string|null, daysSinceLastNoiseUpload: number|null }>}
 */
async function loadNoiseAndEfficiency({ project, vessel, config, start, end, now, distancePerCleaningDayKm }) {
  const uploads = await loadUploads(project, vessel);

  const latest = uploads[uploads.length - 1];
  const latestMs = latest ? Date.parse(latest.measuredAt) : NaN;
  const hasLatest = !Number.isNaN(latestMs);

  const noiseRows = await loadNoiseRows(uploads, config);
  const noise = buildNoiseOverview(uploads, noiseRows, config.sectionsPerCableMap, config.numCables, start, end);

  const base = { ...NO_PAIR_FIGURES, distancePerCleaningDayKm, pairs: [] };
  let efficiency;
  if (uploads.length < 2) {
    efficiency = {
      status: "insufficient_uploads",
      reason: "At least 2 noise uploads are needed to measure the effect of cleaning.",
      ...base,
    };
  } else {
    const pairUploads = uploads.slice(-(MAX_PAIRS + 1));
    const rowsByUploadId = new Map();
    for (const row of noiseRows) {
      if (!rowsByUploadId.has(row.uploadId)) rowsByUploadId.set(row.uploadId, []);
      rowsByUploadId.get(row.uploadId).push(row);
    }
    const events = await getAllCamelized(
      `SELECT id, streamer_id, section_index_start, section_index_end, section_type, cleaned_at, cleaning_method
         FROM cleaning_events WHERE project_number = ? AND section_type = 'active'`,
      [project.projectNumber]
    );
    const pairs = buildEfficiencyPairs(pairUploads, rowsByUploadId, events, MAX_PAIRS);
    const newest = pairs[pairs.length - 1];
    const { periodByEventId } = assessCleaningPeriod(pairUploads[pairUploads.length - 2], pairUploads[pairUploads.length - 1], events);
    const cleanedInside = [...periodByEventId.values()].some((p) => p === "inside");
    efficiency = cleanedInside
      ? {
          status: "ok",
          reason: null,
          meanImprovementPct: newest.meanImprovementPct,
          improvedSharePct: newest.improvedSharePct,
          distancePerCleaningDayKm,
          pairs,
        }
      : {
          status: "no_events",
          reason: "No cleaning was logged between the two newest noise uploads.",
          ...base,
          pairs,
        };
  }

  return {
    noise: { ...noise, latestSectionRms: latest ? sectionRmsOf(latest.id, noiseRows, config) : null },
    efficiency,
    lastNoiseUploadAt: hasLatest ? latest.measuredAt : null,
    daysSinceLastNoiseUpload: hasLatest ? wholeUtcDaysSince(latestMs, now.getTime()) : null,
  };
}

function createOverviewRouter(authMiddleware) {
  const router = express.Router();
  const guard = requireRole([ROLES.SUPERVISOR, ROLES.GRAND_SUPER_USER]);

  router.get("/api/overview/vessels", authMiddleware, guard, async (_req, res) => {
    try {
      res.json({ vessels: await listVessels() });
    } catch (err) {
      handleRouteError(res, err, "Failed to load vessels");
    }
  });

  router.get("/api/overview/fleet", authMiddleware, guard, async (req, res) => {
    try {
      const days = parseDays(req.query.days);
      if (days === null) throw httpError(400, "days must be 7, 30 or 90");
      const now = new Date();
      const periods = buildPeriods(days, now);
      const vessels = await Promise.all((await listVessels()).map((v) => loadFleetRow(v, periods, now)));
      res.json({ days, generatedAt: now.toISOString(), vessels: vessels.sort(compareFleetRows) });
    } catch (err) {
      handleRouteError(res, err, "Failed to load the fleet");
    }
  });

  // Section readings of one earlier upload, for the heatmap; the overview itself carries the latest.
  router.get("/api/overview/noise-sections", authMiddleware, guard, async (req, res) => {
    try {
      const vessel = typeof req.query.vessel === "string" ? req.query.vessel.trim() : "";
      if (!vessel) throw httpError(400, "vessel is required");
      if (typeof req.query.upload !== "string" || !/^\d{1,15}$/.test(req.query.upload)) throw httpError(400, "upload must be an upload id");
      const uploadId = Number(req.query.upload);
      const project = await getActiveProjectForVessel(vessel);
      const upload = project && (await loadUploads(project, vessel)).find((u) => u.id === uploadId);
      if (!upload) throw httpError(404, "Noise upload not found in the vessel's active project");
      const config = await resolveEffectiveConfig({ projectNumber: project.projectNumber, vesselTag: vessel, vesselScope: null });
      const rows = await loadNoiseRows([upload], config);
      res.json({ uploadId, measuredAt: upload.measuredAt, sectionRms: sectionRmsOf(uploadId, rows, config) });
    } catch (err) {
      handleRouteError(res, err, "Failed to load the noise upload");
    }
  });

  router.get("/api/overview", authMiddleware, guard, async (req, res) => {
    try {
      const vessel = typeof req.query.vessel === "string" ? req.query.vessel.trim() : "";
      if (!vessel) throw httpError(400, "vessel is required");
      const days = parseDays(req.query.days);
      if (days === null) throw httpError(400, "days must be 7, 30 or 90");
      const known = await getAsync("SELECT 1 AS ok FROM projects WHERE vessel_tag = ? LIMIT 1", [vessel]);
      if (!known) throw httpError(404, "Unknown vessel");

      const now = new Date();
      const periods = buildPeriods(days, now);
      const { start, end, prevStart } = periods;

      const [cur, prev, daily, last, project, methods, scue, ebirds] = await Promise.all([
        windowTotals(vessel, start, end),
        windowTotals(vessel, prevStart, start),
        getAllCamelized(
          `SELECT DATE(e.cleaned_at) AS date, SUM(${METERS_SQL}) AS meters
             FROM cleaning_events e JOIN projects p ON p.project_number = e.project_number
                  ${STREAMER_LENGTH_JOINS}
            WHERE p.vessel_tag = ? AND ${WINDOW_SQL}
            GROUP BY DATE(e.cleaned_at) ORDER BY date ASC`,
          [vessel, start, end]
        ),
        lastCleanedAt("cleaning_events", vessel),
        getActiveProjectForVessel(vessel),
        loadMethods(vessel, start, end),
        loadScue(vessel, periods),
        loadEbirds(vessel, periods, now),
      ]);

      const { at: lastCleaningAt, days: daysSinceLastCleaning } = ageOf(last, now);

      const distancePerCleaningDayKm = daily.length > 0 ? cur.km / daily.length : null;

      let coverage = null;
      let overdueSections = null;
      let heatmap = null;
      let noise = null;
      let efficiency = {
        status: "no_active_project",
        reason: "The vessel has no active project.",
        ...NO_PAIR_FIGURES,
        distancePerCleaningDayKm,
        pairs: [],
      };
      let lastNoiseUploadAt = null;
      let daysSinceLastNoiseUpload = null;
      if (project) {
        const loaded = await loadCoverage(project, vessel, start, now);
        const { config, summary } = loaded;
        coverage = loaded.coverage;
        heatmap = buildHeatmap(loaded.events, config);
        overdueSections = {
          ...loaded.overdueSections,
          neverCleaned: summary.neverCleanedSections,
          pastThreshold: summary.overdueSections - summary.neverCleanedSections,
          worstStreamers: summary.overdueByStreamer
            .filter((o) => o.overdue > 0)
            .sort((a, b) => b.overdue - a.overdue || a.streamerId - b.streamerId)
            .slice(0, MAX_WORST_STREAMERS),
        };
        ({ noise, efficiency, lastNoiseUploadAt, daysSinceLastNoiseUpload } = await loadNoiseAndEfficiency({
          project,
          vessel,
          config,
          start,
          end,
          now,
          distancePerCleaningDayKm,
        }));
      }

      res.json({
        vessel,
        days,
        generatedAt: now.toISOString(),
        project: projectRef(project),
        freshness: {
          lastCleaningAt,
          daysSinceLastCleaning,
          lastNoiseUploadAt,
          daysSinceLastNoiseUpload,
        },
        cleaning: {
          coverage,
          distanceKm: kpi(cur.km, prev.km),
          events: kpi(cur.events, prev.events),
          overdueSections,
          dailyDistanceKm: fillDailyKm(daily, start, end),
          methods,
          heatmap,
        },
        scue,
        ebirds,
        noise,
        efficiency,
      });
    } catch (err) {
      handleRouteError(res, err, "Failed to load overview");
    }
  });

  return router;
}

module.exports = { createOverviewRouter };
