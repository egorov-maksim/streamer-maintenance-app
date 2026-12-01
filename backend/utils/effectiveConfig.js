// utils/effectiveConfig.js
const { getAllCamelized, getOneCamelized } = require("../db");
const { loadConfig } = require("../config");
const { getActiveProjectForVessel } = require("../activeProject");
const { httpError } = require("./errors");

/**
 * Build a per-streamer effective sections map for a project, using the project default
 * for any streamer that does not have a specific override in streamer_deployments.
 * @param {number|null} projectId
 * @param {number} numCables
 * @param {number} defaultSections
 * @returns {Promise<Object>} e.g. { 1: 107, 2: 107, 3: 120, ... }
 */
async function buildSectionsPerCableMap(projectId, numCables, defaultSections) {
  const map = {};
  for (let i = 1; i <= numCables; i++) {
    map[i] = defaultSections;
  }
  if (projectId == null) return map;
  const overrides = await getAllCamelized(
    "SELECT streamer_id, sections_per_cable FROM streamer_deployments WHERE project_id = ? AND sections_per_cable IS NOT NULL",
    [projectId]
  );
  for (const row of overrides) {
    if (map[row.streamerId] !== undefined) {
      map[row.streamerId] = row.sectionsPerCable;
    }
  }
  return map;
}

/**
 * Build the per-streamer geometry of a project: a streamer with a type takes the type's section
 * length / module spacing / first-after / channels, otherwise the project's own values. ebFront is
 * the streamer's own override when set, else the project tick.
 * @param {Object} projectRow camelized project row (or an app-config stand-in with id null);
 *   NULL section length / module spacing / channels fall back to the app config
 * @param {number} numCables
 * @param {Object} sectionsPerCableMap from buildSectionsPerCableMap
 * @returns {Promise<Object>} streamer number -> { typeId, typeName, color, ebFront, sectionLength,
 *   moduleFrequency, moduleFirstAfter (1-based), channelsPerSection, sectionsPerCable }
 */
async function buildStreamerGeometryMap(projectRow, numCables, sectionsPerCableMap) {
  const config = await loadConfig();
  const rows = projectRow?.id == null ? [] : await getAllCamelized(
    `SELECT d.streamer_id, d.eb_front AS deployment_eb_front, t.id AS type_id, t.name AS type_name, t.color AS type_color,
            t.section_length AS type_section_length, t.module_frequency AS type_module_frequency,
            t.module_first_after AS type_module_first_after, t.channels_per_section AS type_channels_per_section
       FROM streamer_deployments d
       LEFT JOIN streamer_types t ON t.id = d.streamer_type_id AND t.project_id = d.project_id
      WHERE d.project_id = ?`,
    [projectRow.id]
  );
  const byStreamer = new Map(rows.map((r) => [r.streamerId, r]));
  const projectEbFront = projectRow?.ebFront === 1;
  const geometry = {};
  for (let i = 1; i <= numCables; i++) {
    const r = byStreamer.get(i);
    const hasType = r?.typeId != null;
    geometry[i] = {
      typeId: hasType ? r.typeId : null,
      typeName: hasType ? r.typeName : null,
      color: hasType ? r.typeColor : null,
      ebFront: r?.deploymentEbFront != null ? r.deploymentEbFront === 1 : projectEbFront,
      sectionLength: hasType ? r.typeSectionLength : projectRow.sectionLength ?? config.sectionLength,
      moduleFrequency: hasType ? r.typeModuleFrequency : projectRow.moduleFrequency ?? config.moduleFrequency,
      moduleFirstAfter: hasType ? r.typeModuleFirstAfter : projectRow.moduleFirstAfter ?? 1,
      channelsPerSection: hasType ? r.typeChannelsPerSection : projectRow.channelsPerSection ?? config.channelsPerSection,
      sectionsPerCable: sectionsPerCableMap[i],
    };
  }
  return geometry;
}

/**
 * Resolve the cable geometry of a vessel: the project named by projectNumber, or else the
 * active project of vesselTag, falling back to the app config. The vessel is passed
 * explicitly so a global user (no vesselScope) never silently gets another vessel's geometry.
 * @param {{ projectNumber?: string, vesselTag: string, vesselScope?: string|null }} opts
 * @returns {Promise<Object>} app config plus numCables, sectionsPerCable, useRopeForTail, ebFront, sectionLength, sectionsPerCableMap
 */
async function resolveEffectiveConfig({ projectNumber, vesselTag, vesselScope }) {
  const config = await loadConfig();
  let projectRow = null;
  if (projectNumber) {
    projectRow = await getOneCamelized("SELECT * FROM projects WHERE project_number = ?", [projectNumber]);
    // A vessel-scoped user may not read another vessel's cable geometry via ?project=.
    if (projectRow && vesselScope && projectRow.vesselTag !== vesselScope) {
      throw httpError(403, "Project does not belong to your vessel");
    }
  } else {
    projectRow = await getActiveProjectForVessel(vesselTag);
  }
  const numCables = projectRow?.numCables ?? config.numCables;
  const sectionsPerCable = projectRow?.sectionsPerCable ?? config.sectionsPerCable;
  const sectionsPerCableMap = await buildSectionsPerCableMap(projectRow?.id ?? null, numCables, sectionsPerCable);
  // Without a project row the app-config values stand in for the project's own.
  const geometryBase = projectRow ?? {
    id: null,
    sectionLength: config.sectionLength,
    moduleFrequency: config.moduleFrequency,
    moduleFirstAfter: 1,
    channelsPerSection: config.channelsPerSection,
    ebFront: 0,
  };
  const streamerGeometry = await buildStreamerGeometryMap(geometryBase, numCables, sectionsPerCableMap);
  return {
    ...config,
    numCables,
    sectionsPerCable,
    useRopeForTail: projectRow != null ? projectRow.useRopeForTail === 1 : config.useRopeForTail,
    ebFront: projectRow != null ? projectRow.ebFront === 1 : false,
    sectionLength: projectRow?.sectionLength ?? config.sectionLength,
    moduleFrequency: projectRow?.moduleFrequency ?? config.moduleFrequency,
    channelsPerSection: projectRow?.channelsPerSection ?? config.channelsPerSection,
    moduleFirstAfter: projectRow?.moduleFirstAfter ?? 1,
    sectionsPerCableMap,
    streamerGeometry,
  };
}

module.exports = { buildSectionsPerCableMap, buildStreamerGeometryMap, resolveEffectiveConfig };
