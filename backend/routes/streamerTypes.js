// routes/streamerTypes.js
const express = require("express");
const { runAsync, getAsync, getAllCamelized, getOneCamelized } = require("../db");
const { requireValidId, toInt } = require("../utils/validation");
const { sendError } = require("../utils/errors");
const { pickDefaultColor, validateStreamerTypeInput } = require("../utils/streamerTypes");

const COLUMNS = "id, name, section_length, module_frequency, module_first_after, channels_per_section, color";

/**
 * Streamer types router: named per-project layouts (section length, EB spacing, first EB, channels, colour).
 * @param {function} authMiddleware
 * @param {function} superUserOnly
 * @returns {express.Router}
 */
function createStreamerTypesRouter(authMiddleware, superUserOnly) {
  const router = express.Router();

  /** Loads the project and enforces vessel scope; sends the error and returns null when refused. */
  async function loadProject(req, res, action) {
    const id = requireValidId(req, res);
    if (id === null) return null;
    const project = await getAsync("SELECT * FROM projects WHERE id = ?", [id]);
    if (!project) {
      sendError(res, 404, "Project not found");
      return null;
    }
    if (req.vesselScope && project.vessel_tag !== req.vesselScope) {
      sendError(res, 403, `Cannot ${action} streamer types for project from another vessel`);
      return null;
    }
    return project;
  }

  const isDuplicate = (err) => err.message?.includes("UNIQUE constraint failed");

  router.get("/api/projects/:id/streamer-types", authMiddleware, async (req, res) => {
    try {
      const project = await loadProject(req, res, "view");
      if (!project) return;
      const rows = await getAllCamelized(`SELECT ${COLUMNS} FROM streamer_types WHERE project_id = ? ORDER BY id`, [project.id]);
      res.json(rows);
    } catch (err) {
      console.error(err);
      sendError(res, 500, "Failed to fetch streamer types");
    }
  });

  router.post("/api/projects/:id/streamer-types", authMiddleware, superUserOnly, async (req, res) => {
    try {
      const project = await loadProject(req, res, "change");
      if (!project) return;
      const parsed = validateStreamerTypeInput(req.body);
      if (!parsed.ok) return sendError(res, 400, parsed.message);
      const v = parsed.value;
      let color = v.color;
      if (!color) {
        const used = await getAllCamelized("SELECT color FROM streamer_types WHERE project_id = ?", [project.id]);
        color = pickDefaultColor(used.map((r) => r.color));
      }
      const result = await runAsync(
        `INSERT INTO streamer_types (project_id, name, section_length, module_frequency, module_first_after, channels_per_section, color)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [project.id, v.name, v.sectionLength, v.moduleFrequency, v.moduleFirstAfter, v.channelsPerSection, color]
      );
      res.json(await getOneCamelized(`SELECT ${COLUMNS} FROM streamer_types WHERE id = ?`, [result.lastID]));
    } catch (err) {
      if (isDuplicate(err)) return sendError(res, 409, "A streamer type with this name already exists");
      console.error(err);
      sendError(res, 500, "Failed to create streamer type");
    }
  });

  router.put("/api/projects/:id/streamer-types/:typeId", authMiddleware, superUserOnly, async (req, res) => {
    try {
      const project = await loadProject(req, res, "change");
      if (!project) return;
      const typeId = toInt(req.params.typeId, NaN);
      if (Number.isNaN(typeId)) return sendError(res, 400, "Invalid type id");
      const existing = await getOneCamelized(`SELECT ${COLUMNS} FROM streamer_types WHERE id = ? AND project_id = ?`, [typeId, project.id]);
      if (!existing) return sendError(res, 404, "Streamer type not found");
      const parsed = validateStreamerTypeInput(req.body);
      if (!parsed.ok) return sendError(res, 400, parsed.message);
      const v = parsed.value;
      await runAsync(
        `UPDATE streamer_types SET name = ?, section_length = ?, module_frequency = ?, module_first_after = ?,
           channels_per_section = ?, color = ? WHERE id = ?`,
        [v.name, v.sectionLength, v.moduleFrequency, v.moduleFirstAfter, v.channelsPerSection, v.color || existing.color, typeId]
      );
      res.json(await getOneCamelized(`SELECT ${COLUMNS} FROM streamer_types WHERE id = ?`, [typeId]));
    } catch (err) {
      if (isDuplicate(err)) return sendError(res, 409, "A streamer type with this name already exists");
      console.error(err);
      sendError(res, 500, "Failed to update streamer type");
    }
  });

  router.delete("/api/projects/:id/streamer-types/:typeId", authMiddleware, superUserOnly, async (req, res) => {
    try {
      const project = await loadProject(req, res, "change");
      if (!project) return;
      const typeId = toInt(req.params.typeId, NaN);
      if (Number.isNaN(typeId)) return sendError(res, 400, "Invalid type id");
      const existing = await getAsync("SELECT id FROM streamer_types WHERE id = ? AND project_id = ?", [typeId, project.id]);
      if (!existing) return sendError(res, 404, "Streamer type not found");
      const users = await getAllCamelized(
        "SELECT streamer_id FROM streamer_deployments WHERE project_id = ? AND streamer_type_id = ? ORDER BY streamer_id",
        [project.id, typeId]
      );
      if (users.length > 0) {
        const nums = users.map((u) => u.streamerId).join(", ");
        return sendError(res, 409, `Streamer type is used by streamers ${nums}; change those streamers first`);
      }
      await runAsync("DELETE FROM streamer_types WHERE id = ?", [typeId]);
      res.json({ success: true });
    } catch (err) {
      console.error(err);
      sendError(res, 500, "Failed to delete streamer type");
    }
  });

  return router;
}

module.exports = { createStreamerTypesRouter };
