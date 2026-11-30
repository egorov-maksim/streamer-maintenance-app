const { request, app, resetDb, login, createProject, activateProject, createStreamerType, setDeployment } = require("./helpers/app");
const { runAsync } = require("../db");

const NOW = new Date("2024-03-15T10:00:00.000Z");

async function addEvent(project, { streamer, start = 0, end, method = "rope", at }) {
  await runAsync(
    `INSERT INTO cleaning_events
       (streamer_id, section_index_start, section_index_end, cleaning_method, cleaned_at, project_number, vessel_tag, section_type)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'active')`,
    [streamer, start, end, method, at, project.projectNumber, project.vesselTag]
  );
}

const get = (path, token) => request(app).get(path).set("Authorization", token);

describe("distance uses each streamer's section length", () => {
  let project;
  let gs2;
  let grand;
  beforeEach(async () => {
    jest.useFakeTimers({ doNotFake: ["nextTick", "setImmediate", "setTimeout", "setInterval", "clearTimeout", "clearInterval", "queueMicrotask"] });
    jest.setSystemTime(NOW);
    await resetDb();
    grand = await login("grand");
    project = await createProject({ projectNumber: "A", vesselTag: "TTN" });
    await activateProject(project);
    await runAsync("UPDATE projects SET section_length = 75 WHERE project_number = 'A'");
    gs2 = await createStreamerType(project, { name: "GS2", sectionLength: 100, moduleFrequency: 8, channelsPerSection: 4, color: "#ff0000" });
    await setDeployment(project, 2, { streamerTypeId: gs2.id });
    await addEvent(project, { streamer: 1, end: 3, method: "rope", at: "2024-03-10T10:00:00.000Z" }); // 4 x 75
    await addEvent(project, { streamer: 2, end: 2, method: "brush", at: "2024-03-10T11:00:00.000Z" }); // 3 x 100
  });
  afterEach(() => jest.useRealTimers());

  it("/api/stats sums sections times each streamer's length", async () => {
    const res = await get("/api/stats?project=A", grand);
    expect(res.status).toBe(200);
    expect(res.body.totalSections).toBe(7);
    expect(res.body.totalDistance).toBe(600);
  });

  it("/api/stats/filter totals and byMethod use each streamer's length", async () => {
    const res = await get("/api/stats/filter?project=A", grand);
    expect(res.status).toBe(200);
    expect(res.body.totalDistance).toBe(600);
    expect(res.body.byMethod).toEqual(expect.objectContaining({ rope: 300, brush: 300 }));
  });

  it("overview window totals and daily distance use the same lengths", async () => {
    const res = await get("/api/overview?vessel=TTN&days=30", await login("sup"));
    expect(res.status).toBe(200);
    expect(res.body.cleaning.distanceKm.value).toBe(0.6);
    expect(res.body.cleaning.dailyDistanceKm.filter((d) => d.km > 0)).toEqual([{ date: "2024-03-10", km: 0.6 }]);
  });

  it("editing the type's length changes the next request", async () => {
    await runAsync("UPDATE streamer_types SET section_length = 120 WHERE id = ?", [gs2.id]);
    expect((await get("/api/stats?project=A", grand)).body.totalDistance).toBe(660);
    expect((await get("/api/stats/filter?project=A", grand)).body.totalDistance).toBe(660);
    expect((await get("/api/overview?vessel=TTN&days=30", await login("sup"))).body.cleaning.distanceKm.value).toBe(0.66);
  });
});
