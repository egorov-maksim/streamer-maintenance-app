// Shared supertest harness: real Express app on a scratch SQLite database (see jest.setup.js).
const request = require("supertest");
const { app } = require("../../server");
const { initDb, runAsync } = require("../../db");
const { ensureUsersSeeded, reseedUsers } = require("../../userStore");

let readyPromise = null;

/** Resolves once schema.sql and migrations have been applied to the scratch database. */
function ready() {
  if (!readyPromise) {
    readyPromise = new Promise((resolve) => initDb(resolve));
  }
  return readyPromise;
}

/** Empties every table so each test starts from a known state. */
async function resetDb() {
  await ready();
  for (const table of ["noise_data", "noise_uploads", "cleaning_events", "eb_cleaning_events", "streamer_deployments", "scue_units", "streamer_types", "vessel_context", "projects", "app_config"]) {
    await runAsync(`DELETE FROM ${table}`);
  }
  // Back to the known AUTH_USERS set from jest.setup.js. Wait for the server's own
  // startup seed first, or it could keep inserting after the delete below.
  await ensureUsersSeeded();
  await runAsync("DELETE FROM users");
  await reseedUsers();
}

/** Logs in a user from the test AUTH_USERS set and returns a Bearer header value. */
async function login(username) {
  const res = await request(app)
    .post("/api/login")
    .send({ username, password: process.env.TEST_PASSWORD });
  if (res.status !== 200) {
    throw new Error(`login failed for ${username}: ${res.status} ${JSON.stringify(res.body)}`);
  }
  return `Bearer ${res.body.token}`;
}

/** Inserts a project row directly and returns it (camelCase keys like the API). */
async function createProject({ projectNumber, vesselTag = "TTN", numCables = 12, sectionsPerCable = 107, useRopeForTail = 1, ebFront = 0 }) {
  const result = await runAsync(
    `INSERT INTO projects (project_number, vessel_tag, num_cables, sections_per_cable, use_rope_for_tail, eb_front)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [projectNumber, vesselTag, numCables, sectionsPerCable, useRopeForTail, ebFront ? 1 : 0]
  );
  return { id: result.lastID, projectNumber, vesselTag, numCables, sectionsPerCable };
}

/** Inserts a streamer type row directly and returns it (camelCase keys like the API). */
async function createStreamerType(project, { name, sectionLength, moduleFrequency, moduleFirstAfter = 1, channelsPerSection, color }) {
  const result = await runAsync(
    `INSERT INTO streamer_types (project_id, name, section_length, module_frequency, module_first_after, channels_per_section, color)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [project.id, name, sectionLength, moduleFrequency, moduleFirstAfter, channelsPerSection, color]
  );
  return { id: result.lastID, name, sectionLength, moduleFrequency, moduleFirstAfter, channelsPerSection, color };
}

/** Upserts a streamer_deployments row directly (type / EB-front override / sections per cable). */
async function setDeployment(project, streamerId, { streamerTypeId = null, ebFront = null, sectionsPerCable = null } = {}) {
  await runAsync(
    `INSERT INTO streamer_deployments (project_id, streamer_id, sections_per_cable, streamer_type_id, eb_front)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(project_id, streamer_id)
     DO UPDATE SET sections_per_cable = excluded.sections_per_cable, streamer_type_id = excluded.streamer_type_id, eb_front = excluded.eb_front`,
    [project.id, streamerId, sectionsPerCable, streamerTypeId, ebFront == null ? null : ebFront ? 1 : 0]
  );
}

/** Marks a project active for its vessel (vessel_context upsert). */
async function activateProject(project) {
  await runAsync(
    `INSERT INTO vessel_context (vessel_tag, active_project_id, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(vessel_tag) DO UPDATE SET active_project_id = excluded.active_project_id`,
    [project.vesselTag, project.id, new Date().toISOString()]
  );
}

module.exports = { app, request, ready, resetDb, login, createProject, createStreamerType, setDeployment, activateProject };
