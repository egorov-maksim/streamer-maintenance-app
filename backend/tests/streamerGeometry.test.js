const { app, request, resetDb, login, createProject, createStreamerType, setDeployment, activateProject } = require("./helpers/app");
const { runAsync } = require("../db");
const { resolveEffectiveConfig, buildStreamerGeometryMap, buildSectionsPerCableMap } = require("../utils/effectiveConfig");

async function makeProject(extra = {}) {
  const p = await createProject({ projectNumber: "TTN-G", vesselTag: "TTN", numCables: 4, sectionsPerCable: 107, ...extra });
  await runAsync("UPDATE projects SET section_length = 75, module_frequency = 4, module_first_after = 1, channels_per_section = 6 WHERE id = ?", [p.id]);
  return p;
}
const row = (p) => ({ id: p.id, numCables: 4, sectionsPerCable: 107, sectionLength: 75, moduleFrequency: 4, moduleFirstAfter: 1, channelsPerSection: 6, ebFront: 0 });
const gs2 = { name: "GS2", sectionLength: 100, moduleFrequency: 3, moduleFirstAfter: 2, channelsPerSection: 8, color: "#be185d" };

describe("buildStreamerGeometryMap", () => {
  beforeEach(resetDb);

  it("uses project values without a type and type values with one", async () => {
    const p = await makeProject();
    const t = await createStreamerType(p, gs2);
    await setDeployment(p, 2, { streamerTypeId: t.id, sectionsPerCable: 120 });
    const spc = await buildSectionsPerCableMap(p.id, 4, 107);
    const geo = await buildStreamerGeometryMap(row(p), 4, spc);
    expect(geo[1]).toEqual({
      typeId: null, typeName: null, color: null, ebFront: false,
      sectionLength: 75, moduleFrequency: 4, moduleFirstAfter: 1, channelsPerSection: 6, sectionsPerCable: 107,
    });
    expect(geo[2]).toEqual({
      typeId: t.id, typeName: "GS2", color: "#be185d", ebFront: false,
      sectionLength: 100, moduleFrequency: 3, moduleFirstAfter: 2, channelsPerSection: 8, sectionsPerCable: 120,
    });
    expect(Object.keys(geo)).toHaveLength(4);
  });

  it("resolves ebFront from the override, else the project tick", async () => {
    const p = await makeProject({ ebFront: 1 });
    await setDeployment(p, 1, { ebFront: false });
    await setDeployment(p, 3, { ebFront: true });
    const spc = await buildSectionsPerCableMap(p.id, 4, 107);
    const geo = await buildStreamerGeometryMap({ ...row(p), ebFront: 1 }, 4, spc);
    expect(geo[1].ebFront).toBe(false);
    expect(geo[2].ebFront).toBe(true);

    const off = await buildStreamerGeometryMap({ ...row(p), ebFront: 0 }, 4, spc);
    expect(off[2].ebFront).toBe(false);
    expect(off[3].ebFront).toBe(true);
  });

  it("gives every streamer the project default when there are no types or deployments", async () => {
    const p = await makeProject();
    const spc = await buildSectionsPerCableMap(p.id, 4, 107);
    const geo = await buildStreamerGeometryMap(row(p), 4, spc);
    for (let i = 1; i <= 4; i++) {
      expect(geo[i]).toMatchObject({ typeId: null, sectionLength: 75, moduleFrequency: 4, moduleFirstAfter: 1, channelsPerSection: 6, sectionsPerCable: 107 });
    }
  });

  it("falls back to the app-config defaults when the project row holds NULLs", async () => {
    const p = await makeProject();
    await runAsync("UPDATE projects SET section_length = NULL, module_frequency = NULL, channels_per_section = NULL WHERE id = ?", [p.id]);
    await activateProject(p);
    const cfg = await resolveEffectiveConfig({ vesselTag: "TTN" });
    expect(cfg.streamerGeometry[1]).toMatchObject({ sectionLength: 75, moduleFrequency: 4, channelsPerSection: 6 });
    const spc = await buildSectionsPerCableMap(p.id, 4, 107);
    const nullRow = { ...row(p), sectionLength: null, moduleFrequency: null, channelsPerSection: null };
    const geo = await buildStreamerGeometryMap(nullRow, 4, spc);
    expect(geo[1]).toMatchObject({ sectionLength: 75, moduleFrequency: 4, channelsPerSection: 6 });
  });

  it("resolveEffectiveConfig exposes project-level fields and the geometry", async () => {
    const p = await makeProject();
    await activateProject(p);
    const cfg = await resolveEffectiveConfig({ vesselTag: "TTN" });
    expect(cfg).toMatchObject({ moduleFrequency: 4, channelsPerSection: 6, moduleFirstAfter: 1, sectionLength: 75, ebFront: false });
    expect(cfg.streamerGeometry[1].sectionLength).toBe(75);
  });

  it("falls back to app-config values without a project", async () => {
    const cfg = await resolveEffectiveConfig({ vesselTag: "NOPE" });
    expect(cfg.streamerGeometry[1]).toMatchObject({ typeId: null, ebFront: false, moduleFirstAfter: 1 });
    expect(Object.keys(cfg.streamerGeometry)).toHaveLength(cfg.numCables);
  });
});

describe("/api/config streamer type fields", () => {
  let sup;
  beforeEach(async () => {
    await resetDb();
    sup = await login("ttnsuper");
  });

  it("GET and PUT return streamerGeometry, streamerTypes and moduleFirstAfter", async () => {
    const p = await makeProject();
    await activateProject(p);
    const t = await createStreamerType(p, gs2);
    await setDeployment(p, 2, { streamerTypeId: t.id });

    const get = await request(app).get("/api/config").set("Authorization", sup);
    expect(get.status).toBe(200);
    expect(get.body.moduleFirstAfter).toBe(1);
    expect(get.body.streamerTypes).toEqual([{ id: t.id, name: "GS2", sectionLength: 100, moduleFrequency: 3, moduleFirstAfter: 2, channelsPerSection: 8, color: "#be185d" }]);
    expect(get.body.streamerGeometry["2"]).toMatchObject({ typeId: t.id, typeName: "GS2", sectionLength: 100 });
    expect(get.body.streamerGeometry["1"].typeId).toBeNull();

    const put = await request(app).put("/api/config").set("Authorization", sup)
      .send({ numCables: 4, sectionsPerCable: 107, sectionLength: 75, moduleFrequency: 4, channelsPerSection: 6 });
    expect(put.status).toBe(200);
    expect(put.body.moduleFirstAfter).toBe(1);
    expect(put.body.streamerTypes).toHaveLength(1);
    expect(put.body.streamerGeometry["2"].typeName).toBe("GS2");
  });

  it("returns empty defaults without an active project", async () => {
    const get = await request(app).get("/api/config").set("Authorization", sup);
    expect(get.body).toMatchObject({ streamerGeometry: {}, streamerTypes: [], moduleFirstAfter: 1 });
  });
});

describe("streamer deployments type and EB-front", () => {
  let sup;
  let p;
  let other;
  beforeEach(async () => {
    await resetDb();
    sup = await login("ttnsuper");
    p = await makeProject();
    other = await createProject({ projectNumber: "TTN-O", vesselTag: "TTN" });
  });
  const url = () => `/api/projects/${p.id}/streamer-deployments`;
  const put = (body) => request(app).put(url()).set("Authorization", sup).send(body);
  const get = () => request(app).get(url()).set("Authorization", sup);

  it("persists, returns and clears streamerTypeId and ebFront", async () => {
    const t = await createStreamerType(p, gs2);
    expect((await put({ 2: { streamerTypeId: t.id, ebFront: true, sectionsPerCable: 110 } })).status).toBe(200);
    let body = (await get()).body;
    expect(body[2]).toMatchObject({ streamerTypeId: t.id, ebFront: true, sectionsPerCable: 110 });

    await put({ 2: { streamerTypeId: t.id, ebFront: false } });
    expect((await get()).body[2].ebFront).toBe(false);

    await put({ 2: { streamerTypeId: null, ebFront: null } });
    body = (await get()).body;
    expect(body[2].streamerTypeId).toBeNull();
    expect(body[2].ebFront).toBeNull();
  });

  it("returns nulls when unset", async () => {
    await put({ 3: { deploymentDate: "2026-01-01" } });
    expect((await get()).body[3]).toMatchObject({ streamerTypeId: null, ebFront: null });
  });

  it("rejects a type from another project with 400", async () => {
    const foreign = await createStreamerType(other, gs2);
    const res = await put({ 2: { streamerTypeId: foreign.id } });
    expect(res.status).toBe(400);
    expect(res.body.error || res.body.message).toMatch(/streamer type/i);
    expect((await get()).body[2]).toBeUndefined();
  });

  it("rejects a non-object streamer entry with 400 and writes nothing", async () => {
    expect((await put({ 2: 5 })).status).toBe(400);
    expect((await put({ 2: "x" })).status).toBe(400);
    expect((await put({ 2: null })).status).toBe(400);
    expect((await put({ 2: [1] })).status).toBe(400);
    const res = await put({ 1: { deploymentDate: "2026-01-01" }, 2: 5 });
    expect(res.status).toBe(400);
    expect(res.body.error || res.body.message).toMatch(/streamer 2/i);
  });

  it("rejects a non-integer streamerTypeId with 400", async () => {
    expect((await put({ 2: { streamerTypeId: "abc" } })).status).toBe(400);
  });

  it("keeps type and ebFront when the keys are omitted from a PUT", async () => {
    const t = await createStreamerType(p, gs2);
    await put({ 2: { streamerTypeId: t.id, ebFront: true } });
    expect((await put({ 2: { deploymentDate: "2026-02-02" } })).status).toBe(200);
    expect((await get()).body[2]).toMatchObject({ deploymentDate: "2026-02-02", streamerTypeId: t.id, ebFront: true });
  });

  it("clears each key independently when sent as null", async () => {
    const t = await createStreamerType(p, gs2);
    await put({ 2: { streamerTypeId: t.id, ebFront: true } });
    await put({ 2: { streamerTypeId: null } });
    expect((await get()).body[2]).toMatchObject({ streamerTypeId: null, ebFront: true });
    await put({ 2: { ebFront: null } });
    expect((await get()).body[2]).toMatchObject({ streamerTypeId: null, ebFront: null });
  });

  it("rejects loosely typed ebFront and streamerTypeId with 400", async () => {
    expect((await put({ 2: { ebFront: "false" } })).status).toBe(400);
    expect((await put({ 2: { streamerTypeId: true } })).status).toBe(400);
    expect((await put({ 2: { streamerTypeId: "7" } })).status).toBe(400);
  });
});
