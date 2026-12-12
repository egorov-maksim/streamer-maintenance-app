// routes/stats.js
const express = require("express");
const { getAsync, getAllCamelized, getOneCamelized } = require("../db");
const { loadConfig } = require("../config");
const { resolveEffectiveConfig, buildSectionsPerCableMap } = require("../utils/effectiveConfig");
const { collectCleanedSections } = require("../utils/cleanedSections");
const { toInt, isSafeText } = require("../utils/validation");
const { sendError, httpError, handleRouteError } = require("../utils/errors");
const { buildEventsWhereClause } = require("../utils/queryHelpers");
const { calculateEBRange } = require("../utils/eb");
const {
  computeSectionCleanCounts,
  groupSectionCleanCounts,
  rankMostCleaned,
  summarizeByStreamer,
} = require("../utils/sectionCleanCounts");
const { MEASURED_AT_SQL, withMeasuredAt, assessCleaningPeriod } = require("../utils/noiseUploadTime");
const {
  expandEventsToSectionKeys,
  buildNoiseMap,
  computeNoiseEfficiency,
  computeNoiseEfficiencyByRange,
} = require("../utils/cleaningNoiseEfficiency");
const { buildNoiseRmsHistory } = require("../utils/noiseRmsHistory");
const { SCUE_METHOD, buildScueRuns, buildScuePerformance } = require("../utils/scue");

/**
 * Resolve config for stats/last-cleaned: when project is in query or the vessel has an active project, use that project's sectionsPerCable and useRopeForTail.
 * Also resolves a per-streamer sectionsPerCableMap for endpoints that need per-cable sizes.
 */
async function getEffectiveConfig(req) {
  const config = await loadConfig();
  return resolveEffectiveConfig({
    projectNumber: req.query?.project,
    vesselTag: req.vesselScope || config.vesselTag,
    vesselScope: req.vesselScope,
  });
}

/**
 * Parses the optional ?excludeMethods=scue,knife filter of /api/last-cleaned. Lets the
 * heatmap ask "when was this last cleaned by hand?" by leaving out methods such as SCUE.
 * Methods are excluded rather than listed so events with an unusual method keep counting.
 * @param {*} raw - query value
 * @returns {string[]|null} methods to leave out, or null when no filter was given
 */
function parseExcludeMethods(raw) {
  if (raw === undefined || raw === null || raw === "") return null;
  const methods = String(raw).split(",").map((m) => m.trim()).filter(Boolean);
  if (methods.length === 0 || methods.length > 20 || !methods.every((m) => isSafeText(m))) {
    throw httpError(400, "Invalid excludeMethods filter");
  }
  return methods;
}

/**
 * Create stats router (stats, last-cleaned, stats/filter, eb-range).
 * @param {function} authMiddleware
 * @returns {express.Router}
 */
function createStatsRouter(authMiddleware) {
  const router = express.Router();

  router.get("/api/eb-range", authMiddleware, async (req, res) => {
    try {
      const startSection = toInt(req.query.start, NaN);
      const endSection = toInt(req.query.end, NaN);
      const sectionType = req.query.sectionType;
      if (Number.isNaN(startSection) || Number.isNaN(endSection)) {
        return sendError(res, 400, "start and end query params required");
      }
      const config = await getEffectiveConfig(req);
      // A streamer's type decides its EB spacing, first EB and length; without one the project default applies.
      const streamerId = toInt(req.query.streamerId, NaN);
      const g = Number.isNaN(streamerId) ? undefined : config.streamerGeometry?.[streamerId];
      const geometry = g
        ? { sectionsPerCable: g.sectionsPerCable, moduleFrequency: g.moduleFrequency, moduleFirstAfter: g.moduleFirstAfter, ebFront: g.ebFront }
        : { sectionsPerCable: config.sectionsPerCable, moduleFrequency: config.moduleFrequency, moduleFirstAfter: config.moduleFirstAfter, ebFront: config.ebFront };
      const sectionsPerCable = geometry.sectionsPerCable ?? 107;
      const isTail =
        sectionType === "tail" ||
        (startSection >= sectionsPerCable && endSection >= sectionsPerCable);
      if (isTail) {
        return res.json({ ebRange: "—" });
      }
      const ebRange = calculateEBRange(startSection, endSection, geometry);
      res.json({ ebRange });
    } catch (err) {
      handleRouteError(res, err, "Failed to calculate EB range");
    }
  });

  router.get("/api/stats", authMiddleware, async (req, res) => {
    try {
      const { project } = req.query;
      const config = await getEffectiveConfig(req);
      const sectionLength = config.sectionLength || 1;
      const tailSections = config.useRopeForTail ? 0 : 5;
      const sectionsPerCableMap = config.sectionsPerCableMap;
      // Sum effective sections across all streamers
      const totalAvailableSections = Object.values(sectionsPerCableMap).reduce((a, b) => a + b, 0);
      const totalAvailableTail = config.numCables * tailSections;

      let whereClause = "";
      const params = [];
      if (project) {
        whereClause = " WHERE project_number = ?";
        params.push(project);
      }
      if (req.vesselScope) {
        whereClause += whereClause ? " AND vessel_tag = ?" : " WHERE vessel_tag = ?";
        params.push(req.vesselScope);
      }

      const totalEvents = await getAsync(
        `SELECT COUNT(*) as count FROM cleaning_events${whereClause}`,
        params
      );
      const perStreamer = await getAllCamelized(
        `SELECT streamer_id, SUM(section_index_end - section_index_start + 1) AS sections FROM cleaning_events${whereClause} GROUP BY streamer_id`,
        params
      );

      let totalSectionsCleaned = 0;
      let totalDistance = 0;
      for (const row of perStreamer) {
        const sections = row.sections || 0;
        totalSectionsCleaned += sections;
        totalDistance += sections * (config.streamerGeometry[row.streamerId]?.sectionLength ?? sectionLength);
      }

      const allEvents = await getAllCamelized(
        `SELECT streamer_id, section_index_start, section_index_end, section_type FROM cleaning_events${whereClause}`,
        params
      );
      const { active: uniqueActiveSections, tail: uniqueTailSections, all: uniqueSections } = collectCleanedSections(
        allEvents,
        config
      );

      res.json({
        totalEvents: totalEvents.count,
        totalSections: totalSectionsCleaned,
        totalDistance,
        uniqueCleanedSections: uniqueSections.size,
        activeCleanedSections: uniqueActiveSections.size,
        tailCleanedSections: uniqueTailSections.size,
        totalAvailableSections,
        totalAvailableTail,
      });
    } catch (err) {
      handleRouteError(res, err, "Failed to get stats");
    }
  });

  router.get("/api/last-cleaned", authMiddleware, async (req, res) => {
    try {
      const { project } = req.query;
      const excludeMethods = parseExcludeMethods(req.query.excludeMethods);
      const config = await getEffectiveConfig(req);
      const cableCount = config.numCables;
      const tailSections = config.useRopeForTail ? 0 : 5;
      const sectionsPerCableMap = config.sectionsPerCableMap;

      let sql = `SELECT streamer_id, section_index_start, section_index_end, section_type, cleaned_at FROM cleaning_events`;
      const params = [];
      const conditions = [];
      if (excludeMethods) {
        conditions.push(`cleaning_method NOT IN (${excludeMethods.map(() => "?").join(", ")})`);
        params.push(...excludeMethods);
      }
      if (project) {
        conditions.push("project_number = ?");
        params.push(project);
      }
      if (req.vesselScope) {
        conditions.push("vessel_tag = ?");
        params.push(req.vesselScope);
      }
      if (conditions.length > 0) {
        sql += " WHERE " + conditions.join(" AND ");
      }
      sql += " ORDER BY datetime(cleaned_at) DESC";
      const rows = await getAllCamelized(sql, params);

      const map = {};
      for (let streamerId = 1; streamerId <= cableCount; streamerId++) {
        const effectiveSections = sectionsPerCableMap[streamerId] ?? config.sectionsPerCable;
        map[streamerId] = Array(effectiveSections + tailSections).fill(null);
      }
      for (const r of rows) {
        const arr = map[r.streamerId];
        if (!arr) continue;
        const effectiveSections = sectionsPerCableMap[r.streamerId] ?? config.sectionsPerCable;
        const base = r.sectionType === "tail" ? effectiveSections : 0;
        const totalSections = effectiveSections + tailSections;
        for (let s = r.sectionIndexStart; s <= r.sectionIndexEnd; s++) {
          const idx = base + s;
          if (idx < totalSections && !arr[idx]) arr[idx] = r.cleanedAt;
        }
      }
      res.json({ lastCleaned: map });
    } catch (err) {
      handleRouteError(res, err, "Failed to compute last-cleaned");
    }
  });

  router.get("/api/last-cleaned-filtered", authMiddleware, async (req, res) => {
    try {
      const { start, end, project } = req.query;
      const config = await getEffectiveConfig(req);
      const cableCount = config.numCables;
      const tailSections = config.useRopeForTail ? 0 : 5;
      const sectionsPerCableMap = config.sectionsPerCableMap;

      const { sql: baseWhereSql, params: baseParams } = buildEventsWhereClause({
        project,
        start,
        end,
      });

      let whereSql = baseWhereSql;
      const whereParams = [...baseParams];
      if (req.vesselScope) {
        if (!whereSql) {
          whereSql = " WHERE vessel_tag = ?";
        } else {
          whereSql += " AND vessel_tag = ?";
        }
        whereParams.push(req.vesselScope);
      }
      const sql =
        `SELECT streamer_id, section_index_start, section_index_end, section_type, cleaned_at FROM cleaning_events` +
        whereSql +
        " ORDER BY datetime(cleaned_at) DESC";
      const rows = await getAllCamelized(sql, whereParams);

      const map = {};
      for (let streamerId = 1; streamerId <= cableCount; streamerId++) {
        const effectiveSections = sectionsPerCableMap[streamerId] ?? config.sectionsPerCable;
        map[streamerId] = Array(effectiveSections + tailSections).fill(null);
      }
      for (const r of rows) {
        const arr = map[r.streamerId];
        if (!arr) continue;
        const effectiveSections = sectionsPerCableMap[r.streamerId] ?? config.sectionsPerCable;
        const base = r.sectionType === "tail" ? effectiveSections : 0;
        const totalSections = effectiveSections + tailSections;
        for (let s = r.sectionIndexStart; s <= r.sectionIndexEnd; s++) {
          const idx = base + s;
          if (idx < totalSections && !arr[idx]) arr[idx] = r.cleanedAt;
        }
      }
      res.json({ lastCleaned: map });
    } catch (err) {
      handleRouteError(res, err, "Failed to compute filtered last-cleaned");
    }
  });

  /**
   * GET /api/stats/section-clean-counts
   *
   * How many times each section was cleaned: the sum of cleaning_count (1 per logged event)
   * over the events whose range covers the section.
   *
   * Query params:
   *   project - optional project_number (defaults to all events in the caller's vessel scope)
   *   start   - optional ISO date (YYYY-MM-DD); lower bound for cleaned_at
   *   end     - optional ISO date (YYYY-MM-DD); upper bound for cleaned_at
   *   limit   - optional size of the mostCleaned ranking (default 10, max 100)
   *
   * Response:
   *   sections    - one row per cleaned section: streamerId, sectionType, sectionIndex (0-based),
   *                 count, byMethod, lastCleanedAt
   *   mostCleaned - neighbouring sections with the same count joined into ranges, highest count first
   *   perStreamer - sectionsCleaned, totalCleanings and maxCount per streamer
   *   maxCount, sectionsCleaned, totalCleanings - totals over all sections
   */
  router.get("/api/stats/section-clean-counts", authMiddleware, async (req, res) => {
    try {
      const { start, end, project } = req.query;
      const limit = Math.min(Math.max(toInt(req.query.limit, 10), 1), 100);
      const config = await getEffectiveConfig(req);

      const { sql: baseWhereSql, params } = buildEventsWhereClause({ project, start, end });
      let whereSql = baseWhereSql;
      if (req.vesselScope) {
        whereSql += whereSql ? " AND vessel_tag = ?" : " WHERE vessel_tag = ?";
        params.push(req.vesselScope);
      }

      const events = await getAllCamelized(
        "SELECT streamer_id, section_index_start, section_index_end, section_type, cleaning_method, cleaned_at, cleaning_count " +
          `FROM cleaning_events${whereSql}`,
        params
      );

      const sections = computeSectionCleanCounts(events, config);
      res.json({
        sectionsCleaned: sections.length,
        totalCleanings: sections.reduce((sum, s) => sum + s.count, 0),
        maxCount: sections.reduce((max, s) => Math.max(max, s.count), 0),
        mostCleaned: rankMostCleaned(groupSectionCleanCounts(sections), limit),
        perStreamer: summarizeByStreamer(sections),
        sections,
      });
    } catch (err) {
      handleRouteError(res, err, "Failed to get section clean counts");
    }
  });

  router.get("/api/stats/filter", authMiddleware, async (req, res) => {
    try {
      const { start, end, project } = req.query;
      const config = await getEffectiveConfig(req);
      const sectionLength = config.sectionLength || 1;
      const sectionsPerCableMap = config.sectionsPerCableMap;

      const { sql: baseWhereSql, params: baseParams } = buildEventsWhereClause({
        project,
        start,
        end,
      });

      let whereSql = baseWhereSql;
      const whereParams = [...baseParams];
      if (req.vesselScope) {
        if (!whereSql) {
          whereSql = " WHERE vessel_tag = ?";
        } else {
          whereSql += " AND vessel_tag = ?";
        }
        whereParams.push(req.vesselScope);
      }

      const sql =
        "SELECT * FROM cleaning_events" + whereSql + " ORDER BY datetime(cleaned_at) DESC";
      const rows = await getAllCamelized(sql, whereParams);

      const totalSectionsCleaned = rows.reduce(
        (acc, r) => acc + (r.sectionIndexEnd - r.sectionIndexStart + 1),
        0
      );
      const lengthOf = (streamerId) => config.streamerGeometry[streamerId]?.sectionLength ?? sectionLength;
      const totalDistance = rows.reduce(
        (acc, r) => acc + (r.sectionIndexEnd - r.sectionIndexStart + 1) * lengthOf(r.streamerId),
        0
      );
      const lastCleaning = rows[0]?.cleanedAt || null;

      const uniqueSections = new Set();
      const uniqueActiveSections = new Set();
      const uniqueTailSections = new Set();
      const byMethod = {};
      for (const r of rows) {
        const len = (r.sectionIndexEnd - r.sectionIndexStart + 1) * lengthOf(r.streamerId);
        byMethod[r.cleaningMethod] = (byMethod[r.cleaningMethod] || 0) + len;
        const isTail = r.sectionType === "tail";
        const effectiveSections = sectionsPerCableMap[r.streamerId] ?? config.sectionsPerCable;
        const base = isTail ? effectiveSections : 0;
        for (let s = r.sectionIndexStart; s <= r.sectionIndexEnd; s++) {
          const globalIdx = base + s;
          uniqueSections.add(`${r.streamerId}-${globalIdx}`);
          if (isTail) {
            uniqueTailSections.add(`${r.streamerId}-${globalIdx}`);
          } else {
            uniqueActiveSections.add(`${r.streamerId}-${globalIdx}`);
          }
        }
      }
      res.json({
        events: rows.length,
        totalDistance,
        lastCleaning,
        byMethod,
        uniqueCleanedSections: uniqueSections.size,
        activeCleanedSections: uniqueActiveSections.size,
        tailCleanedSections: uniqueTailSections.size,
      });
    } catch (err) {
      handleRouteError(res, err, "Failed to get filtered stats");
    }
  });

  /**
   * GET /api/stats/cleaning-noise-efficiency
   *
   * Compares RMS noise between two noise uploads for sections that were
   * cleaned in a given date window. Only active-type events contribute;
   * tail events do not appear in noise CSVs and are excluded.
   *
   * Query params:
   *   project        - required; project_number to scope events and uploads
   *   uploadBeforeId - optional int; defaults to second-latest upload for the project
   *   uploadAfterId  - optional int; defaults to latest upload for the project
   *   start          - optional ISO date (YYYY-MM-DD); lower bound for cleaned_at
   *   end            - optional ISO date (YYYY-MM-DD); upper bound for cleaned_at
   *
   * An upload's time is its sequence time (recorded_at) when entered, otherwise its upload time.
   * The response carries `warnings` when the uploads are in the wrong order or cleaning events
   * fall outside the time between them; the comparison is still computed. Each entry in `ranges`
   * has `period` ("inside" | "before" | "after") and `outsidePeriod`.
   */
  router.get("/api/stats/cleaning-noise-efficiency", authMiddleware, async (req, res) => {
    try {
      const { project, start, end } = req.query;
      const uploadBeforeId = toInt(req.query.uploadBeforeId, NaN);
      const uploadAfterId = toInt(req.query.uploadAfterId, NaN);

      if (!project) {
        return sendError(res, 400, "project query param is required");
      }

      // Verify project exists and apply vessel scope
      const projectRow = await getOneCamelized(
        "SELECT project_number, vessel_tag FROM projects WHERE project_number = ?",
        [project]
      );
      if (!projectRow) {
        return sendError(res, 404, `Project ${project} not found`);
      }
      if (req.vesselScope && projectRow.vesselTag !== req.vesselScope) {
        return sendError(res, 403, "Project does not belong to your vessel");
      }

      // Build scoped upload scope conditions
      const uploadConditions = ["project_number = ?"];
      const uploadScopeParams = [project];
      if (req.vesselScope) {
        uploadConditions.push("vessel_tag = ?");
        uploadScopeParams.push(req.vesselScope);
      }
      const uploadScopeWhere = " WHERE " + uploadConditions.join(" AND ");

      // Resolve the two upload rows, defaulting to latest and second-latest
      let uploadBefore, uploadAfter;

      if (!Number.isNaN(uploadBeforeId) && !Number.isNaN(uploadAfterId)) {
        // Both supplied explicitly
        [uploadBefore, uploadAfter] = await Promise.all([
          getOneCamelized(
            `SELECT id, uploaded_at, recorded_at, label FROM noise_uploads${uploadScopeWhere} AND id = ?`,
            [...uploadScopeParams, uploadBeforeId]
          ),
          getOneCamelized(
            `SELECT id, uploaded_at, recorded_at, label FROM noise_uploads${uploadScopeWhere} AND id = ?`,
            [...uploadScopeParams, uploadAfterId]
          ),
        ]);
        if (!uploadBefore) return sendError(res, 404, `Upload ${uploadBeforeId} not found for this project`);
        if (!uploadAfter) return sendError(res, 404, `Upload ${uploadAfterId} not found for this project`);
      } else {
        // Default: latest two uploads
        const latestTwo = await getAllCamelized(
          `SELECT id, uploaded_at, recorded_at, label FROM noise_uploads${uploadScopeWhere} ORDER BY ${MEASURED_AT_SQL} DESC, id DESC LIMIT 2`,
          uploadScopeParams
        );
        if (latestTwo.length < 2) {
          return res.json({
            status: "insufficient_uploads",
            message: "At least 2 noise uploads are required to compare. Upload a second noise file first.",
            cellsInEvents: 0,
            cellsPaired: 0,
            skippedMissing: 0,
            meanImprovementPct: null,
            medianImprovementPct: null,
            improvedCount: 0,
            improvedSharePct: null,
            meanRmsBefore: null,
            meanRmsAfter: null,
            warnings: [],
            uploadBefore: withMeasuredAt(latestTwo[1] ?? null),
            uploadAfter: withMeasuredAt(latestTwo[0] ?? null),
          });
        }
        // latestTwo[0] = newest (after), latestTwo[1] = older (before)
        uploadAfter = latestTwo[0];
        uploadBefore = latestTwo[1];
      }
      uploadBefore = withMeasuredAt(uploadBefore);
      uploadAfter = withMeasuredAt(uploadAfter);

      // Fetch active cleaning events in the date window
      const { sql: baseWhereSql, params: baseParams } = buildEventsWhereClause({
        project,
        start,
        end,
      });

      let eventWhere = baseWhereSql;
      const eventParams = [...baseParams];
      if (req.vesselScope) {
        eventWhere += eventWhere ? " AND vessel_tag = ?" : " WHERE vessel_tag = ?";
        eventParams.push(req.vesselScope);
      }

      // Only active events — tail sections are absent from noise CSVs
      const activeCondition = eventWhere ? " AND section_type = 'active'" : " WHERE section_type = 'active'";
      const eventSql =
        "SELECT id, streamer_id, section_index_start, section_index_end, section_type, cleaned_at, cleaning_method " +
        "FROM cleaning_events" +
        eventWhere +
        activeCondition +
        " ORDER BY datetime(cleaned_at) DESC";

      const cleaningEvents = await getAllCamelized(eventSql, eventParams);

      const sectionKeys = expandEventsToSectionKeys(cleaningEvents);

      // Warn (never block) when the uploads are in the wrong order or the cleaning
      // did not happen between them.
      const { warnings, periodByEventId } = assessCleaningPeriod(uploadBefore, uploadAfter, cleaningEvents);

      if (sectionKeys.size === 0) {
        return res.json({
          status: "no_events",
          message: "No active cleaning events found in the selected date window.",
          cellsInEvents: 0,
          cellsPaired: 0,
          skippedMissing: 0,
          meanImprovementPct: null,
          medianImprovementPct: null,
          improvedCount: 0,
          improvedSharePct: null,
          meanRmsBefore: null,
          meanRmsAfter: null,
          warnings,
          uploadBefore,
          uploadAfter,
        });
      }

      // Fetch noise data for both uploads in one query, split in memory
      const noiseRows = await getAllCamelized(
        "SELECT upload_id, cable_number, section_number, rms_value FROM noise_data WHERE upload_id IN (?, ?)",
        [uploadBefore.id, uploadAfter.id]
      );

      const rowsBefore = noiseRows.filter((r) => r.uploadId === uploadBefore.id);
      const rowsAfter = noiseRows.filter((r) => r.uploadId === uploadAfter.id);

      const noiseMapBefore = buildNoiseMap(rowsBefore);
      const noiseMapAfter = buildNoiseMap(rowsAfter);

      const kpi = computeNoiseEfficiency(sectionKeys, noiseMapBefore, noiseMapAfter);
      // period: "inside" | "before" | "after" the time between the two uploads
      const ranges = computeNoiseEfficiencyByRange(cleaningEvents, noiseMapBefore, noiseMapAfter).map((range) => {
        const period = periodByEventId.get(range.id) || "unknown";
        return { ...range, period, outsidePeriod: period === "before" || period === "after" };
      });

      res.json({
        status: "ok",
        ...kpi,
        ranges,
        warnings,
        uploadBefore,
        uploadAfter,
      });
    } catch (err) {
      console.error("GET /api/stats/cleaning-noise-efficiency failed", err);
      sendError(res, 500, "Failed to compute cleaning noise efficiency");
    }
  });

  /**
   * GET /api/stats/noise-rms-history
   *
   * Returns average RMS per streamer for each noise upload batch on a project,
   * averaged over all active sections with positive RMS in that upload.
   * Uploads are ordered oldest → newest for trend charts.
   *
   * Query params:
   *   project - required project_number
   */
  router.get("/api/stats/noise-rms-history", authMiddleware, async (req, res) => {
    try {
      const { project } = req.query;
      if (!project) {
        return sendError(res, 400, "project query param is required");
      }

      const projectRow = await getOneCamelized(
        "SELECT id, project_number, vessel_tag, num_cables, sections_per_cable FROM projects WHERE project_number = ?",
        [project]
      );
      if (!projectRow) {
        return sendError(res, 404, `Project ${project} not found`);
      }
      if (req.vesselScope && projectRow.vesselTag !== req.vesselScope) {
        return sendError(res, 403, "Project does not belong to your vessel");
      }

      const config = await loadConfig();
      const numCables = projectRow.numCables ?? config.numCables;
      const defaultSections = projectRow.sectionsPerCable ?? config.sectionsPerCable;
      const sectionsPerCableMap = await buildSectionsPerCableMap(
        projectRow.id,
        numCables,
        defaultSections
      );

      const uploadConditions = ["project_number = ?"];
      const uploadParams = [project];
      if (req.vesselScope) {
        uploadConditions.push("vessel_tag = ?");
        uploadParams.push(req.vesselScope);
      }
      const uploadWhere = uploadConditions.join(" AND ");

      const uploads = (
        await getAllCamelized(
          `SELECT id, uploaded_at, recorded_at, label, water_speed_start, water_speed_end FROM noise_uploads WHERE ${uploadWhere} ORDER BY ${MEASURED_AT_SQL} ASC, id ASC`,
          uploadParams
        )
      ).map(withMeasuredAt);

      if (uploads.length === 0) {
        return res.json({ uploads: [], streamers: [], waterSpeedAvg: [] });
      }

      const uploadIds = uploads.map((u) => u.id);
      const placeholders = uploadIds.map(() => "?").join(", ");
      const noiseRows = await getAllCamelized(
        `SELECT upload_id, cable_number, section_number, rms_value FROM noise_data WHERE upload_id IN (${placeholders})`,
        uploadIds
      );

      const history = buildNoiseRmsHistory(uploads, noiseRows, sectionsPerCableMap, numCables);
      res.json(history);
    } catch (err) {
      console.error("GET /api/stats/noise-rms-history failed", err);
      sendError(res, 500, "Failed to fetch noise RMS history");
    }
  });

  /**
   * GET /api/stats/scue-performance?project=&start=&end=
   * SCUE runs of a project grouped by SCUE serial: distance, running time, speed (m/min),
   * recent trend, speed per streamer and the run list. start/end (ISO) limit runs by start time.
   */
  router.get("/api/stats/scue-performance", authMiddleware, async (req, res) => {
    try {
      const { project, start, end } = req.query;
      if (!project) return sendError(res, 400, "project query param is required");
      for (const [name, value] of [["start", start], ["end", end]]) {
        if (value !== undefined && value !== "" && Number.isNaN(Date.parse(value))) {
          return sendError(res, 400, `Invalid ${name} time`);
        }
      }
      const config = await getEffectiveConfig(req);
      const projectRow = await getOneCamelized(
        "SELECT project_number, vessel_tag FROM projects WHERE project_number = ?",
        [project]
      );
      if (!projectRow) return sendError(res, 404, `Project ${project} not found`);

      const conditions = ["cleaning_method = ?", "project_number = ?"];
      const params = [SCUE_METHOD, project];
      if (req.vesselScope) {
        conditions.push("vessel_tag = ?");
        params.push(req.vesselScope);
      }
      if (start) {
        conditions.push("datetime(cleaned_at) >= datetime(?)");
        params.push(new Date(start).toISOString());
      }
      if (end) {
        conditions.push("datetime(cleaned_at) <= datetime(?)");
        params.push(new Date(end).toISOString());
      }
      const events = await getAllCamelized(
        `SELECT id, streamer_id, section_index_start, section_index_end, section_type, cleaning_method,
                cleaned_at, finished_at, scue_serial, tracker_serial
           FROM cleaning_events WHERE ${conditions.join(" AND ")}`,
        params
      );
      const runs = buildScueRuns(events, config.streamerGeometry, config.sectionLength || 75);
      res.json(buildScuePerformance(runs));
    } catch (err) {
      handleRouteError(res, err, "Failed to get SCUE performance");
    }
  });

  return router;
}

module.exports = { createStatsRouter };
