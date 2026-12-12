// routes/scueUnits.js
const express = require("express");
const { runAsync, getAsync, getAllCamelized, getOneCamelized, execAtomic, sqlLiteral } = require("../db");
const { requireValidId, toInt } = require("../utils/validation");
const { sendError } = require("../utils/errors");
const { UNIT_KINDS, validateSerial } = require("../utils/scue");

const COLUMNS = "id, kind, serial, is_default";

/** API shape: isDefault as a boolean. */
const toApi = (row) => (row ? { ...row, isDefault: row.isDefault === 1 } : row);

/**
 * SCUE equipment router: per-project serial lists (SCUE units and trackers) offered in the
 * cleaning modal, each with at most one default.
 * @param {function} authMiddleware
 * @param {function} superUserOnly
 * @returns {express.Router}
 */
function createScueUnitsRouter(authMiddleware, superUserOnly) {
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
      sendError(res, 403, `Cannot ${action} SCUE equipment for project from another vessel`);
      return null;
    }
    return project;
  }

  async function loadUnit(req, res, project) {
    const unitId = toInt(req.params.unitId, NaN);
    if (Number.isNaN(unitId)) {
      sendError(res, 400, "Invalid unit id");
      return null;
    }
    const unit = await getOneCamelized(`SELECT ${COLUMNS} FROM scue_units WHERE id = ? AND project_id = ?`, [unitId, project.id]);
    if (!unit) {
      sendError(res, 404, "Serial not found");
      return null;
    }
    return unit;
  }

  router.get("/api/projects/:id/scue-units", authMiddleware, async (req, res) => {
    try {
      const project = await loadProject(req, res, "view");
      if (!project) return;
      const rows = await getAllCamelized(
        `SELECT ${COLUMNS} FROM scue_units WHERE project_id = ? ORDER BY kind, id`,
        [project.id]
      );
      res.json(rows.map(toApi));
    } catch (err) {
      console.error(err);
      sendError(res, 500, "Failed to fetch SCUE equipment");
    }
  });

  router.post("/api/projects/:id/scue-units", authMiddleware, superUserOnly, async (req, res) => {
    try {
      const project = await loadProject(req, res, "change");
      if (!project) return;
      const kind = req.body?.kind;
      if (!UNIT_KINDS.includes(kind)) return sendError(res, 400, "kind must be 'scue' or 'tracker'");
      const parsed = validateSerial(req.body?.serial);
      if (!parsed.ok) return sendError(res, 400, parsed.message);
      const clash = await getAsync(
        "SELECT id FROM scue_units WHERE project_id = ? AND kind = ? AND serial = ?",
        [project.id, kind, parsed.value]
      );
      if (clash) return sendError(res, 409, `Serial ${parsed.value} is already in the list`);
      // The first serial of a list becomes its default, so the modal always has one picked.
      const existing = await getAsync("SELECT COUNT(*) AS n FROM scue_units WHERE project_id = ? AND kind = ?", [project.id, kind]);
      const isDefault = existing.n === 0 ? 1 : 0;
      const result = await runAsync(
        "INSERT INTO scue_units (project_id, kind, serial, is_default) VALUES (?, ?, ?, ?)",
        [project.id, kind, parsed.value, isDefault]
      );
      res.json(toApi(await getOneCamelized(`SELECT ${COLUMNS} FROM scue_units WHERE id = ?`, [result.lastID])));
    } catch (err) {
      if (err.message?.includes("UNIQUE constraint failed")) return sendError(res, 409, "Serial is already in the list");
      console.error(err);
      sendError(res, 500, "Failed to add serial");
    }
  });

  // Makes one serial the default of its list (and clears the others of the same kind).
  router.put("/api/projects/:id/scue-units/:unitId/default", authMiddleware, superUserOnly, async (req, res) => {
    try {
      const project = await loadProject(req, res, "change");
      if (!project) return;
      const unit = await loadUnit(req, res, project);
      if (!unit) return;
      await execAtomic([
        `UPDATE scue_units SET is_default = 0 WHERE project_id = ${sqlLiteral(project.id)} AND kind = ${sqlLiteral(unit.kind)}`,
        `UPDATE scue_units SET is_default = 1 WHERE id = ${sqlLiteral(unit.id)}`,
      ]);
      res.json(toApi(await getOneCamelized(`SELECT ${COLUMNS} FROM scue_units WHERE id = ?`, [unit.id])));
    } catch (err) {
      console.error(err);
      sendError(res, 500, "Failed to set default serial");
    }
  });

  // Removing a serial only takes it off the list for new events; past events keep their text copy.
  router.delete("/api/projects/:id/scue-units/:unitId", authMiddleware, superUserOnly, async (req, res) => {
    try {
      const project = await loadProject(req, res, "change");
      if (!project) return;
      const unit = await loadUnit(req, res, project);
      if (!unit) return;
      await runAsync("DELETE FROM scue_units WHERE id = ?", [unit.id]);
      // Keep a default in the list when the default itself was removed.
      if (unit.isDefault === 1) {
        await runAsync(
          `UPDATE scue_units SET is_default = 1 WHERE id = (
             SELECT id FROM scue_units WHERE project_id = ? AND kind = ? ORDER BY id LIMIT 1)`,
          [project.id, unit.kind]
        );
      }
      res.json({ success: true });
    } catch (err) {
      console.error(err);
      sendError(res, 500, "Failed to remove serial");
    }
  });

  return router;
}

module.exports = { createScueUnitsRouter };
