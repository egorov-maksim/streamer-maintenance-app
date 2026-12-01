const { app, request, resetDb, login, createProject, createStreamerType } = require("./helpers/app");
const { runAsync, getAsync } = require("../db");
const { TYPE_COLORS, pickDefaultColor } = require("../utils/streamerTypes");

const PALETTE = ["#1d4ed8", "#be185d", "#15803d", "#b45309", "#7c3aed", "#0e7490", "#b91c1c", "#4d7c0f"];

/** WCAG contrast ratio between two #rrggbb colours. */
function contrast(a, b) {
  const lum = (c) => {
    const [r, g, bl] = [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)).map((v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const gs1 = { name: "GS1", sectionLength: 75, moduleFrequency: 4, moduleFirstAfter: 1, channelsPerSection: 6 };
const gs2 = { name: "GS2", sectionLength: 100, moduleFrequency: 5, moduleFirstAfter: 2, channelsPerSection: 8 };

describe("streamer types palette", () => {
  it("is the agreed palette and readable on white", () => {
    expect(TYPE_COLORS).toEqual(PALETTE);
    for (const c of TYPE_COLORS) expect(contrast(c, "#ffffff")).toBeGreaterThanOrEqual(4.5);
  });

  it("picks the first unused colour, cycling when all are used", () => {
    expect(pickDefaultColor([])).toBe(PALETTE[0]);
    expect(pickDefaultColor([PALETTE[0]])).toBe(PALETTE[1]);
    expect(pickDefaultColor([PALETTE[1]])).toBe(PALETTE[0]);
    expect(pickDefaultColor([...PALETTE])).toBe(PALETTE[0]);
    expect(pickDefaultColor([...PALETTE, "#000000"])).toBe(PALETTE[1]);
  });
});

describe("streamer types API", () => {
  let ttn;
  let ram;
  let sup;
  let admin;
  let ramAdmin;
  beforeEach(async () => {
    await resetDb();
    ttn = await createProject({ projectNumber: "TTN-1", vesselTag: "TTN" });
    ram = await createProject({ projectNumber: "RAM-1", vesselTag: "RAM" });
    sup = await login("ttnsuper");
    admin = await login("ttnadmin");
    ramAdmin = await login("ramadmin");
  });

  const url = (p, suffix = "") => `/api/projects/${p.id}/streamer-types${suffix}`;
  const post = (auth, p, body) => request(app).post(url(p)).set("Authorization", auth).send(body);

  it("creates GS1 and GS2 with distinct default palette colours", async () => {
    const a = await post(sup, ttn, gs1);
    const b = await post(sup, ttn, gs2);
    expect(a.status).toBe(200);
    expect(a.body).toMatchObject(gs1);
    expect(b.body).toMatchObject(gs2);
    expect(a.body.color).toBe(PALETTE[0]);
    expect(b.body.color).toBe(PALETTE[1]);

    const list = await request(app).get(url(ttn)).set("Authorization", admin);
    expect(list.status).toBe(200);
    expect(list.body.map((t) => t.name)).toEqual(["GS1", "GS2"]);
  });

  it("keeps an explicit palette colour", async () => {
    const res = await post(sup, ttn, { ...gs1, color: PALETTE[3] });
    expect(res.body.color).toBe(PALETTE[3]);
  });

  it("rejects a duplicate name with 409", async () => {
    await post(sup, ttn, gs1);
    const res = await post(sup, ttn, gs1);
    expect(res.status).toBe(409);
  });

  it.each([
    ["empty name", { name: "" }],
    ["21 character name", { name: "x".repeat(21) }],
    ["zero section length", { sectionLength: 0 }],
    ["zero first-after", { moduleFirstAfter: 0 }],
    ["zero channels", { channelsPerSection: 0 }],
    ["colour outside the palette", { color: "#123456" }],
  ])("rejects %s with 400", async (_label, patch) => {
    const res = await post(sup, ttn, { ...gs1, ...patch });
    expect(res.status).toBe(400);
  });

  it("allows only superusers to write, and only for their own vessel", async () => {
    expect((await post(admin, ttn, gs1)).status).toBe(403);
    expect((await request(app).get(url(ttn)).set("Authorization", ramAdmin)).status).toBe(403);
    expect((await post(ramAdmin, ttn, gs1)).status).toBe(403);
  });

  it("returns 404 for an unknown project", async () => {
    const res = await request(app).get("/api/projects/99999/streamer-types").set("Authorization", sup);
    expect(res.status).toBe(404);
  });

  it("updates a type and deletes an unused one", async () => {
    const created = await post(sup, ttn, gs1);
    const put = await request(app).put(url(ttn, `/${created.body.id}`)).set("Authorization", sup).send({ ...gs1, sectionLength: 80 });
    expect(put.status).toBe(200);
    expect(put.body.sectionLength).toBe(80);

    const del = await request(app).delete(url(ttn, `/${created.body.id}`)).set("Authorization", sup);
    expect(del.status).toBe(200);
    const list = await request(app).get(url(ttn)).set("Authorization", sup);
    expect(list.body).toEqual([]);
  });

  it("refuses to rename onto an existing name", async () => {
    await post(sup, ttn, gs1);
    const b = await post(sup, ttn, gs2);
    const res = await request(app).put(url(ttn, `/${b.body.id}`)).set("Authorization", sup).send({ ...gs2, name: "GS1" });
    expect(res.status).toBe(409);
  });

  it("refuses to delete a type in use and names the streamers", async () => {
    const t = await createStreamerType(ttn, { ...gs1, color: PALETTE[0] });
    for (const sid of [3, 4]) {
      await runAsync("INSERT INTO streamer_deployments (project_id, streamer_id, streamer_type_id) VALUES (?, ?, ?)", [ttn.id, sid, t.id]);
    }
    const res = await request(app).delete(url(ttn, `/${t.id}`)).set("Authorization", sup);
    expect(res.status).toBe(409);
    expect(res.body.error).toContain("3, 4");
    const list = await request(app).get(url(ttn)).set("Authorization", sup);
    expect(list.body).toHaveLength(1);
  });

  it("removes a project's types when the project is deleted", async () => {
    await createStreamerType(ttn, { ...gs1, color: PALETTE[0] });
    const del = await request(app).delete(`/api/projects/${ttn.id}`).set("Authorization", sup);
    expect(del.status).toBe(200);
    const row = await getAsync("SELECT COUNT(*) AS c FROM streamer_types WHERE project_id = ?", [ttn.id]);
    expect(row.c).toBe(0);
  });
});

describe("project moduleFirstAfter", () => {
  let sup;
  beforeEach(async () => {
    await resetDb();
    sup = await login("ttnsuper");
  });

  it("defaults to 1 and round-trips a stored value", async () => {
    const created = await request(app).post("/api/projects").set("Authorization", sup).send({ projectNumber: "P-1" });
    expect(created.status).toBe(200);
    expect(created.body.moduleFirstAfter).toBe(1);

    const put = await request(app).put(`/api/projects/${created.body.id}`).set("Authorization", sup).send({ moduleFirstAfter: 2 });
    expect(put.status).toBe(200);
    expect(put.body.moduleFirstAfter).toBe(2);

    const created2 = await request(app).post("/api/projects").set("Authorization", sup).send({ projectNumber: "P-2", moduleFirstAfter: 3 });
    expect(created2.body.moduleFirstAfter).toBe(3);
  });

  it("keeps the stored value when a save omits it", async () => {
    const created = await request(app).post("/api/projects").set("Authorization", sup).send({ projectNumber: "P-1", moduleFirstAfter: 2 });
    const put = await request(app).put(`/api/projects/${created.body.id}`).set("Authorization", sup).send({ projectName: "x" });
    expect(put.body.moduleFirstAfter).toBe(2);
  });

  it("rejects values below 1", async () => {
    const bad = await request(app).post("/api/projects").set("Authorization", sup).send({ projectNumber: "P-1", moduleFirstAfter: 0 });
    expect(bad.status).toBe(400);
    const created = await request(app).post("/api/projects").set("Authorization", sup).send({ projectNumber: "P-2" });
    const put = await request(app).put(`/api/projects/${created.body.id}`).set("Authorization", sup).send({ moduleFirstAfter: 0 });
    expect(put.status).toBe(400);
  });
});
