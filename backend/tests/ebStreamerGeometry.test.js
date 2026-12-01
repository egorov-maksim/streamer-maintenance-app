const { app, request, resetDb, login, createProject, createStreamerType, setDeployment, activateProject } = require("./helpers/app");
const { countEBModules } = require("../utils/eb");

describe("EB range and EB cleaning limits follow the streamer's type", () => {
  let auth;
  let project;
  beforeEach(async () => {
    await resetDb();
    project = await createProject({ projectNumber: "TTN-1", vesselTag: "TTN", numCables: 12 });
    await activateProject(project);
    auth = await login("ttnadmin");
    const gs2 = await createStreamerType(project, { name: "GS2", sectionLength: 12.5, moduleFrequency: 3, moduleFirstAfter: 2, channelsPerSection: 8, color: "#0a0" });
    const gs1 = await createStreamerType(project, { name: "GS1", sectionLength: 12.5, moduleFrequency: 4, moduleFirstAfter: 1, channelsPerSection: 8, color: "#00a" });
    await setDeployment(project, 3, { streamerTypeId: gs2.id, sectionsPerCable: 100 });
    await setDeployment(project, 4, { streamerTypeId: gs1.id, sectionsPerCable: 134 });
  });

  const range = (query) => request(app).get(`/api/eb-range?${query}`).set("Authorization", auth);
  const clean = (streamerId, ebNumber) =>
    request(app).post("/api/eb-cleanings").set("Authorization", auth)
      .send({ streamerId, ebNumber, cleanedAt: "2024-03-10T10:00:00.000Z" });

  it("computes the EB range with the GS2 geometry", async () => {
    expect((await range("start=0&end=1&streamerId=3")).body).toEqual({ ebRange: "EB01" });
    expect((await range("start=4&end=6&streamerId=3")).body).toEqual({ ebRange: "EB03 - EB02" });
  });

  it("computes the EB range with the GS1 spacing", async () => {
    // GS1 (every 4, first after section 1): EBs after sections 1, 5, 9 -> AS08-AS09 sits between EB02 and EB03.
    const gs1 = await range("start=7&end=8&streamerId=4");
    expect(gs1.body).toEqual({ ebRange: "EB03 - EB02" });
    // GS2 (every 3, first after section 2): EBs after sections 2, 5, 8, 11 -> EB03 - EB04.
    const gs2 = await range("start=7&end=8&streamerId=3");
    expect(gs2.body).toEqual({ ebRange: "EB04 - EB03" });
    expect(gs1.body.ebRange).not.toBe(gs2.body.ebRange);
  });

  it("uses the project default without or with an unknown streamerId", async () => {
    const base = await range("start=5&end=9");
    expect(base.body).toEqual({ ebRange: "EB04 - EB02" });
    expect((await range("start=5&end=9&streamerId=99")).body).toEqual(base.body);
    // Default spacing 4: span 11-12 differs from GS2 (spacing 3).
    const def = await range("start=11&end=12");
    const gs2 = await range("start=11&end=12&streamerId=3");
    expect(def.body.ebRange).not.toBe(gs2.body.ebRange);
  });

  it("treats a span past the streamer's own length as tail", async () => {
    expect((await range("start=100&end=101&streamerId=3")).body).toEqual({ ebRange: "—" });
  });

  it("limits EB cleanings to the streamer's EB count", async () => {
    expect((await clean(3, 34)).status).toBe(200);
    expect((await clean(3, 35)).status).toBe(400);
    expect((await clean(4, 35)).status).toBe(200);
    expect((await clean(4, 36)).status).toBe(400);
  });

  it("gives a streamer with an EB-front override of false one EB less than the project tick", async () => {
    const tick = await createProject({ projectNumber: "TTN-2", vesselTag: "TTN", numCables: 12, ebFront: 1 });
    await activateProject(tick);
    await setDeployment(tick, 5, { ebFront: false });
    const max = countEBModules(107, 4, true);
    expect((await clean(6, max)).status).toBe(200);
    expect((await clean(6, max + 1)).status).toBe(400);
    expect((await clean(5, max - 1)).status).toBe(200);
    expect((await clean(5, max)).status).toBe(400);
  });
});
