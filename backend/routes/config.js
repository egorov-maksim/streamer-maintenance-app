// routes/config.js
const express = require("express");
const humps = require("humps");
const { defaultConfig, loadConfig, saveConfig } = require("../config");
const { runAsync, getAllCamelized } = require("../db");
const { getActiveProjectForVessel } = require("../activeProject");
const { toInt } = require("../utils/validation");
const { sendError } = require("../utils/errors");
const { isGlobalUser } = require("../middleware/auth");
const { buildSectionsPerCableMap, buildStreamerGeometryMap } = require("../utils/effectiveConfig");

/**
 * Build a map of streamer_id -> sections_per_cable for overrides set in a project's deployments.
 * Only includes entries that actually differ from the project default (i.e. sections_per_cable IS NOT NULL).
 * @param {number} projectId
 * @returns {Promise<Object>} e.g. { "3": 120, "7": 120 }
 */
async function buildSectionsPerCableOverrides(projectId) {
  const rows = await getAllCamelized(
    "SELECT streamer_id, sections_per_cable FROM streamer_deployments WHERE project_id = ? AND sections_per_cable IS NOT NULL",
    [projectId]
  );
  const overrides = {};
  for (const row of rows) {
    overrides[row.streamerId] = row.sectionsPerCable;
  }
  return overrides;
}

/**
 * Add the streamer-type fields (moduleFirstAfter, streamerGeometry, streamerTypes) to a config
 * response. Shared by GET and PUT so the two never drift; without a project they are empty defaults.
 * @param {Object} base camelized config response being built
 * @param {Object|null} activeProject
 */
async function applyStreamerTypeFields(base, activeProject) {
  if (!activeProject) {
    base.moduleFirstAfter = 1;
    base.streamerGeometry = {};
    base.streamerTypes = [];
    return;
  }
  base.moduleFirstAfter = activeProject.moduleFirstAfter ?? 1;
  const sectionsPerCableMap = await buildSectionsPerCableMap(activeProject.id, base.numCables, base.sectionsPerCable);
  base.streamerGeometry = await buildStreamerGeometryMap(activeProject, base.numCables, sectionsPerCableMap);
  base.streamerTypes = await getAllCamelized(
    `SELECT id, name, section_length, module_frequency, module_first_after, channels_per_section, color
       FROM streamer_types WHERE project_id = ? ORDER BY id`,
    [activeProject.id]
  );
}

/**
 * Create config router (GET/PUT /api/config).
 * @param {function} authMiddleware
 * @param {function} superUserOnly
 * @returns {express.Router}
 */
function createConfigRouter(authMiddleware, superUserOnly) {
  const router = express.Router();

  router.get("/api/config", authMiddleware, async (req, res) => {
    try {
      const config = await loadConfig();
      const base = humps.camelizeKeys(config);
      const vesselTag = req.vesselScope || config.vesselTag;
      const activeProject = await getActiveProjectForVessel(vesselTag);
      if (activeProject) {
        base.activeProjectNumber = activeProject.projectNumber;
        base.vesselTag = activeProject.vesselTag || null;
        base.numCables = activeProject.numCables ?? base.numCables;
        base.sectionsPerCable = activeProject.sectionsPerCable ?? base.sectionsPerCable;
        base.sectionLength = activeProject.sectionLength ?? base.sectionLength;
        base.moduleFrequency = activeProject.moduleFrequency ?? base.moduleFrequency;
        base.channelsPerSection = activeProject.channelsPerSection ?? base.channelsPerSection;
        base.useRopeForTail = activeProject.useRopeForTail === 1;
        base.ebFront = activeProject.ebFront === 1;
        // Per-project threshold — not stored in global app_config
        base.suggestedCleaningThresholdDays = activeProject.suggestedCleaningThresholdDays ?? 10;
        base.sectionsPerCableOverrides = await buildSectionsPerCableOverrides(activeProject.id);
      } else {
        base.ebFront = false;
        base.sectionsPerCableOverrides = {};
      }
      await applyStreamerTypeFields(base, activeProject);
      res.json(base);
    } catch (err) {
      console.error(err);
      sendError(res, 500, "Failed to load config");
    }
  });

  router.put("/api/config", authMiddleware, superUserOnly, async (req, res) => {
    try {
      const bodyData = humps.decamelizeKeys(req.body);
      const partial = {
        numCables: toInt(bodyData?.num_cables, defaultConfig.numCables),
        sectionsPerCable: toInt(bodyData?.sections_per_cable, defaultConfig.sectionsPerCable),
        sectionLength: toInt(bodyData?.section_length, defaultConfig.sectionLength),
        moduleFrequency: toInt(bodyData?.module_frequency, defaultConfig.moduleFrequency),
        useRopeForTail: Boolean(bodyData?.use_rope_for_tail),
        channelsPerSection: toInt(bodyData?.channels_per_section, defaultConfig.channelsPerSection),
        vesselTag: bodyData?.vessel_tag || null,
      };
      if (bodyData?.active_project_number !== undefined) {
        partial.activeProjectNumber = bodyData.active_project_number || null;
      }

      if (req.vesselScope) {
        partial.vesselTag = req.vesselScope;
        const activeProject = await getActiveProjectForVessel(req.vesselScope);
        if (activeProject) {
          // Omitted ebFront keeps the stored flag; the global config never stores it.
          const ebFront = bodyData?.eb_front == null ? activeProject.ebFront : bodyData.eb_front ? 1 : 0;
          await runAsync(
            `UPDATE projects SET
            num_cables = ?,
            sections_per_cable = ?,
            section_length = ?,
            module_frequency = ?,
            channels_per_section = ?,
            use_rope_for_tail = ?,
            eb_front = ?,
            vessel_tag = ?
          WHERE id = ?`,
            [
              partial.numCables,
              partial.sectionsPerCable,
              partial.sectionLength,
              partial.moduleFrequency,
              partial.channelsPerSection,
              partial.useRopeForTail ? 1 : 0,
              ebFront,
              partial.vesselTag,
              activeProject.id,
            ]
          );
        }
      } else {
        if (!isGlobalUser(req.user)) {
          return sendError(res, 403, "Grand SuperUser access required to change global configuration");
        }
        await saveConfig(partial);
      }

      const config = await loadConfig();
      const base = humps.camelizeKeys(config);
      let activeProject = null;
      if (req.vesselScope) {
        activeProject = await getActiveProjectForVessel(req.vesselScope);
        if (activeProject) {
          base.activeProjectNumber = activeProject.projectNumber;
          base.vesselTag = activeProject.vesselTag || null;
          base.numCables = activeProject.numCables ?? base.numCables;
          base.sectionsPerCable = activeProject.sectionsPerCable ?? base.sectionsPerCable;
          base.sectionLength = activeProject.sectionLength ?? base.sectionLength;
          base.moduleFrequency = activeProject.moduleFrequency ?? base.moduleFrequency;
          base.channelsPerSection = activeProject.channelsPerSection ?? base.channelsPerSection;
          base.useRopeForTail = activeProject.useRopeForTail === 1;
          base.ebFront = activeProject.ebFront === 1;
          base.suggestedCleaningThresholdDays = activeProject.suggestedCleaningThresholdDays ?? 10;
          base.sectionsPerCableOverrides = await buildSectionsPerCableOverrides(activeProject.id);
        } else {
          base.ebFront = false;
          base.sectionsPerCableOverrides = {};
        }
      } else {
        base.ebFront = false;
        base.sectionsPerCableOverrides = {};
      }
      await applyStreamerTypeFields(base, activeProject);
      res.json(base);
    } catch (err) {
      console.error(err);
      sendError(res, 500, "Failed to save config");
    }
  });

  return router;
}

module.exports = { createConfigRouter };
