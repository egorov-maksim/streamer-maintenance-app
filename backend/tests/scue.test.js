const { app, request, resetDb, login, createProject, activateProject, createStreamerType, setDeployment } = require("./helpers/app");
const {
  validateSerial,
  parseScueEventFields,
  buildScueRuns,
  summarizeRuns,
  recentSpeedTrend,
  buildScuePerformance,
} = require("../utils/scue");

const ev = (over) => ({
  id: 1,
  streamerId: 3,
  sectionIndexStart: 0,
  sectionIndexEnd: 39,
  sectionType: "active",
  cleaningMethod: "scue",
  cleanedAt: "2026-12-12T08:00:00.000Z",
  finishedAt: "2026-12-12T09:40:00.000Z",
  scueSerial: "99",
  trackerSerial: "515",
  ...over,
});

describe("SCUE helpers", () => {
  it("validates serials", () => {
    expect(validateSerial(" 99 ")).toEqual({ ok: true, value: "99" });
    expect(validateSerial(515)).toEqual({ ok: true, value: "515" });
    expect(validateSerial("").ok).toBe(false);
    expect(validateSerial("<b>").ok).toBe(false);
    expect(validateSerial("x".repeat(21)).ok).toBe(false);
  });

  it("clears SCUE fields for other methods", () => {
    const r = parseScueEventFields({ scue_serial: "99", finished_at: "2026-12-12T10:00:00Z" }, "rope", "2026-12-12T08:00:00Z");
    expect(r).toEqual({ ok: true, value: { scue_serial: null, tracker_serial: null, finished_at: null } });
  });

  it("leaves absent SCUE fields undefined and refuses a finish before the start", () => {
    expect(parseScueEventFields({}, "scue", "2026-12-12T08:00:00Z")).toEqual({ ok: true, value: {} });
    const bad = parseScueEventFields({ finished_at: "2026-12-12T07:00:00Z" }, "scue", "2026-12-12T08:00:00Z");
    expect(bad.ok).toBe(false);
    expect(parseScueEventFields({ finished_at: "nope" }, "scue", "2026-12-12T08:00:00Z").ok).toBe(false);
    const ok = parseScueEventFields({ scue_serial: "99", tracker_serial: "", finished_at: "2026-12-12T09:00:00Z" }, "scue", "2026-12-12T08:00:00Z");
    expect(ok.value).toEqual({ scue_serial: "99", tracker_serial: null, finished_at: "2026-12-12T09:00:00.000Z" });
  });

  it("works out distance, duration and speed per run, joining active and tail rows", () => {
    const runs = buildScueRuns(
      [
        ev({ id: 1 }),
        ev({ id: 2, sectionType: "tail", sectionIndexStart: 0, sectionIndexEnd: 3 }),
        ev({ id: 3, finishedAt: null, cleanedAt: "2026-12-13T08:00:00.000Z" }),
        ev({ id: 4, cleaningMethod: "rope" }),
      ],
      { 3: { sectionLength: 75 } },
      75
    );
    expect(runs).toHaveLength(2);
    const [open, timed] = runs; // newest first
    expect(open.speedMPerMin).toBeNull();
    expect(timed.sections).toBe(44);
    expect(timed.distanceM).toBe(3300);
    expect(timed.durationMin).toBe(100);
    expect(timed.speedMPerMin).toBe(33);
    expect(timed.hasTail).toBe(true);
    expect(timed.sectionEnd).toBe(39);
  });

  it("uses the streamer's own section length", () => {
    const [run] = buildScueRuns([ev({ streamerId: 2 })], { 2: { sectionLength: 100 } }, 75);
    expect(run.distanceM).toBe(4000);
  });

  it("summarises and compares recent runs", () => {
    const mk = (i, mins) => ({
      speedMPerMin: 3000 / mins,
      distanceM: 3000,
      durationMin: mins,
      startedAt: `2026-12-${String(20 - i).padStart(2, "0")}T08:00:00Z`,
    });
    const runs = [mk(0, 120), mk(1, 120), mk(2, 120), mk(3, 120), mk(4, 120), mk(5, 100), mk(6, 100)];
    runs.push({ speedMPerMin: null, distanceM: 3000, durationMin: null });
    const sum = summarizeRuns(runs);
    expect(sum.runs).toBe(8);
    expect(sum.runsMissingFinish).toBe(1);
    expect(sum.distanceM).toBe(24000);
    expect(sum.avgSpeedMPerMin).toBe(Math.round((21000 / 800) * 10) / 10);
    const trend = recentSpeedTrend(runs, 5);
    expect(trend.recentAvg).toBe(25);
    expect(trend.earlierAvg).toBe(30);
    expect(trend.changePct).toBeCloseTo(-16.7, 1);
    expect(recentSpeedTrend(runs.slice(0, 5), 5)).toBeNull();
  });

  it("groups by serial in natural order with unrecorded serials last", () => {
    const runs = buildScueRuns(
      [ev({ id: 1, scueSerial: "102" }), ev({ id: 2, scueSerial: "99", cleanedAt: "2026-12-11T08:00:00Z", finishedAt: "2026-12-11T09:00:00Z" }), ev({ id: 3, scueSerial: null })],
      {},
      75
    );
    const { units } = buildScuePerformance(runs);
    expect(units.map((u) => u.serial)).toEqual(["99", "102", null]);
  });
});

describe("SCUE equipment API", () => {
  let project;
  let superuser;
  let admin;
  beforeEach(async () => {
    await resetDb();
    project = await createProject({ projectNumber: "TTN-1", vesselTag: "TTN" });
    await createProject({ projectNumber: "RAM-1", vesselTag: "RAM" });
    await activateProject(project);
    superuser = await login("ttnsuper");
    admin = await login("ttnadmin");
  });

  const url = () => `/api/projects/${project.id}/scue-units`;

  it("adds serials, makes the first one the default and refuses duplicates", async () => {
    const a = await request(app).post(url()).set("Authorization", superuser).send({ kind: "scue", serial: "99" });
    expect(a.status).toBe(200);
    expect(a.body).toMatchObject({ kind: "scue", serial: "99", isDefault: true });
    const b = await request(app).post(url()).set("Authorization", superuser).send({ kind: "scue", serial: "102" });
    expect(b.body.isDefault).toBe(false);
    const t = await request(app).post(url()).set("Authorization", superuser).send({ kind: "tracker", serial: "515" });
    expect(t.body.isDefault).toBe(true);
    const dup = await request(app).post(url()).set("Authorization", superuser).send({ kind: "scue", serial: "99" });
    expect(dup.status).toBe(409);
    const bad = await request(app).post(url()).set("Authorization", superuser).send({ kind: "boat", serial: "1" });
    expect(bad.status).toBe(400);
  });

  it("lets admins read the list but only superusers change it", async () => {
    await request(app).post(url()).set("Authorization", superuser).send({ kind: "scue", serial: "99" });
    const list = await request(app).get(url()).set("Authorization", admin);
    expect(list.status).toBe(200);
    expect(list.body).toHaveLength(1);
    const add = await request(app).post(url()).set("Authorization", admin).send({ kind: "scue", serial: "7" });
    expect(add.status).toBe(403);
  });

  it("refuses another vessel's project", async () => {
    const ram = await request(app).get("/api/projects").set("Authorization", await login("grand"));
    const ramProject = ram.body.find((p) => p.projectNumber === "RAM-1");
    const res = await request(app).get(`/api/projects/${ramProject.id}/scue-units`).set("Authorization", admin);
    expect(res.status).toBe(403);
  });

  it("moves the default and keeps one after the default is removed", async () => {
    const a = await request(app).post(url()).set("Authorization", superuser).send({ kind: "scue", serial: "99" });
    const b = await request(app).post(url()).set("Authorization", superuser).send({ kind: "scue", serial: "102" });
    const set = await request(app).put(`${url()}/${b.body.id}/default`).set("Authorization", superuser);
    expect(set.body.isDefault).toBe(true);
    let list = (await request(app).get(url()).set("Authorization", admin)).body;
    expect(list.filter((u) => u.isDefault).map((u) => u.serial)).toEqual(["102"]);
    await request(app).delete(`${url()}/${b.body.id}`).set("Authorization", superuser).expect(200);
    list = (await request(app).get(url()).set("Authorization", admin)).body;
    expect(list).toEqual([expect.objectContaining({ id: a.body.id, isDefault: true })]);
  });
});

describe("SCUE fields on cleaning events and performance stats", () => {
  let admin;
  let project;
  const base = {
    streamerId: 3,
    sectionIndexStart: 0,
    sectionIndexEnd: 39,
    cleaningMethod: "scue",
    cleanedAt: "2026-12-12T08:00:00.000Z",
    projectNumber: "TTN-1",
  };

  beforeEach(async () => {
    await resetDb();
    project = await createProject({ projectNumber: "TTN-1", vesselTag: "TTN" });
    await activateProject(project);
    admin = await login("ttnadmin");
  });

  it("stores serials and finish time for a SCUE event", async () => {
    const res = await request(app)
      .post("/api/events")
      .set("Authorization", admin)
      .send({ ...base, scueSerial: "99", trackerSerial: "515", finishedAt: "2026-12-12T09:40:00.000Z" });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ scueSerial: "99", trackerSerial: "515", finishedAt: "2026-12-12T09:40:00.000Z" });
  });

  it("drops SCUE fields on other methods and refuses a finish before the start", async () => {
    const rope = await request(app)
      .post("/api/events")
      .set("Authorization", admin)
      .send({ ...base, cleaningMethod: "rope", scueSerial: "99", finishedAt: "2026-12-12T09:40:00.000Z" });
    expect(rope.body).toMatchObject({ scueSerial: null, finishedAt: null });
    const bad = await request(app)
      .post("/api/events")
      .set("Authorization", admin)
      .send({ ...base, finishedAt: "2026-12-12T07:00:00.000Z" });
    expect(bad.status).toBe(400);
  });

  it("keeps stored SCUE fields on an update that leaves them out, and clears them on a method change", async () => {
    const created = await request(app)
      .post("/api/events")
      .set("Authorization", admin)
      .send({ ...base, scueSerial: "99", trackerSerial: "515" });
    const id = created.body.id;
    const widened = await request(app)
      .put(`/api/events/${id}`)
      .set("Authorization", admin)
      .send({ ...base, sectionIndexEnd: 45 });
    expect(widened.body).toMatchObject({ scueSerial: "99", trackerSerial: "515", finishedAt: null });
    const finished = await request(app)
      .put(`/api/events/${id}`)
      .set("Authorization", admin)
      .send({ ...base, finishedAt: "2026-12-12T09:00:00.000Z" });
    expect(finished.body).toMatchObject({ scueSerial: "99", finishedAt: "2026-12-12T09:00:00.000Z" });
    const rope = await request(app)
      .put(`/api/events/${id}`)
      .set("Authorization", admin)
      .send({ ...base, cleaningMethod: "rope" });
    expect(rope.body).toMatchObject({ scueSerial: null, trackerSerial: null, finishedAt: null });
  });

  it("reports speed per SCUE serial using each streamer's section length", async () => {
    const gs2 = await createStreamerType(project, { name: "GS2", sectionLength: 100, moduleFrequency: 4, channelsPerSection: 6, color: "#be185d" });
    await setDeployment(project, 5, { streamerTypeId: gs2.id });
    const post = (body) => request(app).post("/api/events").set("Authorization", admin).send({ ...base, ...body });
    await post({ scueSerial: "99", trackerSerial: "515", finishedAt: "2026-12-12T09:40:00.000Z" }); // 3000 m / 100 min
    await post({ streamerId: 5, cleanedAt: "2026-12-13T08:00:00.000Z", scueSerial: "99", finishedAt: "2026-12-13T10:00:00.000Z" }); // 4000 m / 120 min
    await post({ cleanedAt: "2026-12-14T08:00:00.000Z", scueSerial: "102" }); // no finish
    await post({ cleaningMethod: "rope" });

    const res = await request(app).get("/api/stats/scue-performance?project=TTN-1").set("Authorization", admin);
    expect(res.status).toBe(200);
    const [u99, u102] = res.body.units;
    expect(u99).toMatchObject({ serial: "99", runs: 2, timedRuns: 2, distanceM: 7000, runningMin: 220, avgSpeedMPerMin: 31.8, bestSpeedMPerMin: 33.3 });
    expect(u99.byStreamer).toEqual([
      { streamerId: 3, runs: 1, avgSpeedMPerMin: 30 },
      { streamerId: 5, runs: 1, avgSpeedMPerMin: 33.3 },
    ]);
    expect(u99.runList[0]).toMatchObject({ streamerId: 5, trackerSerial: null, speedMPerMin: 33.3 });
    expect(u102).toMatchObject({ serial: "102", runs: 1, runsMissingFinish: 1, avgSpeedMPerMin: null });

    const period = await request(app)
      .get("/api/stats/scue-performance?project=TTN-1&start=2026-12-13T00:00:00Z")
      .set("Authorization", admin);
    expect(period.body.units.find((u) => u.serial === "99").runs).toBe(1);
  });

  it("requires a project and scopes it to the caller's vessel", async () => {
    await createProject({ projectNumber: "RAM-1", vesselTag: "RAM" });
    expect((await request(app).get("/api/stats/scue-performance").set("Authorization", admin)).status).toBe(400);
    expect((await request(app).get("/api/stats/scue-performance?project=RAM-1").set("Authorization", admin)).status).toBe(403);
  });
});
