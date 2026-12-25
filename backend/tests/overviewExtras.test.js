const { request, app, resetDb, login, createProject, createStreamerType, setDeployment, activateProject } = require("./helpers/app");
const { runAsync, getAsync } = require("../db");
const { summarizeSectionCoverage } = require("../utils/cleanedSections");

const NOW = new Date("2024-03-15T10:00:00.000Z");
// days=30: start 2024-02-15T00:00Z, end 2024-03-16T00:00Z, prevStart 2024-01-16T00:00Z
const get = (path, token) => request(app).get(path).set("Authorization", token);

async function addEvent(project, { start = 0, end = 3, at, streamer = 1, type = "active", method = "rope", finishedAt = null, scue = null }) {
  await runAsync(
    `INSERT INTO cleaning_events
       (streamer_id, section_index_start, section_index_end, cleaning_method, cleaned_at, project_number, vessel_tag, section_type, finished_at, scue_serial)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [streamer, start, end, method, at, project.projectNumber, project.vesselTag, type, finishedAt, scue]
  );
}

async function addEb(project, at, eb = 1) {
  await runAsync(
    "INSERT INTO eb_cleaning_events (streamer_id, eb_number, cleaned_at, project_number, vessel_tag) VALUES (1, ?, ?, ?, ?)",
    [eb, at, project.projectNumber, project.vesselTag]
  );
}

async function addUpload(project, recordedAt, rms, speeds = [null, null]) {
  const { lastID } = await runAsync(
    "INSERT INTO noise_uploads (project_number, vessel_tag, recorded_at, water_speed_start, water_speed_end) VALUES (?, ?, ?, ?, ?)",
    [project.projectNumber, project.vesselTag, recordedAt, ...speeds]
  );
  await runAsync("INSERT INTO noise_data (upload_id, cable_number, section_number, rms_value) VALUES (?, 1, 1, ?)", [lastID, rms]);
}

describe("summarizeSectionCoverage overdue split", () => {
  it("separates never cleaned from past the threshold, per streamer, ignoring tails", () => {
    const config = { numCables: 2, sectionsPerCable: 10, sectionsPerCableMap: { 1: 10, 2: 6 }, useRopeForTail: false };
    const ev = (streamerId, a, b, cleanedAt, sectionType = "active") => ({
      streamerId, sectionIndexStart: a, sectionIndexEnd: b, cleanedAt, sectionType,
    });
    const s = summarizeSectionCoverage(
      [
        ev(1, 0, 2, "2024-03-14T00:00:00.000Z"), // 3 fresh
        ev(1, 3, 6, "2024-02-01T00:00:00.000Z"), // 4 past the limit
        ev(2, 0, 4, "2024-03-14T00:00:00.000Z", "tail"),
      ],
      config,
      { windowStart: "2024-02-15T00:00:00.000Z", now: NOW.toISOString(), thresholdDays: 10 }
    );
    expect(s.overdueSections).toBe(13);
    expect(s.neverCleanedSections).toBe(9);
    expect(s.overdueByStreamer).toEqual([
      { streamerId: 1, overdue: 7, neverCleaned: 3, totalSections: 10 },
      { streamerId: 2, overdue: 6, neverCleaned: 6, totalSections: 6 },
    ]);
  });
});

describe("overview extras", () => {
  let sup;
  beforeEach(async () => {
    jest.useFakeTimers({ doNotFake: ["nextTick", "setImmediate", "setTimeout", "setInterval", "clearTimeout", "clearInterval", "queueMicrotask"] });
    jest.setSystemTime(NOW);
    await resetDb();
    sup = await login("sup");
  });
  afterEach(() => jest.useRealTimers());

  describe("GET /api/overview", () => {
    const load = async (days = 30) => (await get(`/api/overview?vessel=TTN&days=${days}`, sup)).body;

    it("lists the five streamers with the most overdue sections", async () => {
      const a = await createProject({ projectNumber: "A", numCables: 7, sectionsPerCable: 4 });
      await activateProject(a);
      await addEvent(a, { streamer: 1, at: "2024-03-14T10:00:00.000Z" }); // fully fresh
      await addEvent(a, { streamer: 2, end: 1, at: "2024-03-14T10:00:00.000Z" }); // 2 overdue
      await addEvent(a, { streamer: 3, at: "2024-01-14T10:00:00.000Z" }); // 4 past the limit
      const od = (await load()).cleaning.overdueSections;
      expect(od).toMatchObject({ count: 22, neverCleaned: 18, pastThreshold: 4, thresholdDays: 10, totalActiveSections: 28 });
      expect(od.worstStreamers.map((s) => s.streamerId)).toEqual([3, 4, 5, 6, 7]);
      expect(od.worstStreamers[0]).toEqual({ streamerId: 3, overdue: 4, neverCleaned: 0, totalSections: 4 });
    });

    it("omits streamers with nothing overdue", async () => {
      const a = await createProject({ projectNumber: "A", numCables: 1, sectionsPerCable: 4 });
      await activateProject(a);
      await addEvent(a, { at: "2024-03-14T10:00:00.000Z" });
      expect((await load()).cleaning.overdueSections.worstStreamers).toEqual([]);
    });

    it("splits the period's distance by method, longest first", async () => {
      const a = await createProject({ projectNumber: "A" });
      const b = await createProject({ projectNumber: "B" });
      await runAsync("UPDATE projects SET section_length = 100 WHERE project_number = 'B'");
      await addEvent(a, { at: "2024-03-10T10:00:00.000Z", method: "rope" });
      await addEvent(b, { at: "2024-03-10T10:00:00.000Z", method: "scue" });
      await addEvent(a, { at: "2024-03-11T10:00:00.000Z", method: "scue" });
      await addEvent(a, { at: "2024-01-20T10:00:00.000Z", method: "knife" }); // previous period
      const { cleaning } = await load();
      expect(cleaning.methods).toEqual([
        { method: "scue", km: 0.7, events: 2 },
        { method: "rope", km: 0.3, events: 1 },
      ]);
      expect(cleaning.methods.reduce((s, m) => s + m.km, 0)).toBeCloseTo(cleaning.distanceKm.value);
    });

    it("scue is null without any runs, and zero runs when they are all older", async () => {
      const a = await createProject({ projectNumber: "A" });
      expect((await load()).scue).toBeNull();
      await addEvent(a, { at: "2023-01-01T10:00:00.000Z", method: "scue" });
      expect((await load()).scue).toEqual({
        runs: { value: 0, previous: 0, deltaPct: null },
        avgSpeedMPerMin: { value: null, previous: null, deltaPct: null },
        runsMissingFinish: 0,
      });
    });

    it("scue runs use each project's lengths, join tail rows and match the stats page", async () => {
      const a = await createProject({ projectNumber: "A", useRopeForTail: 0 });
      const b = await createProject({ projectNumber: "B" });
      const gs2 = await createStreamerType(b, { name: "GS2", sectionLength: 100, moduleFrequency: 3, channelsPerSection: 8, color: "#112233" });
      await setDeployment(b, 1, { streamerTypeId: gs2.id });
      const run = { method: "scue", scue: "99", at: "2024-03-10T10:00:00.000Z", finishedAt: "2024-03-10T10:10:00.000Z" };
      await addEvent(a, { ...run, start: 105, end: 106 });
      await addEvent(a, { ...run, start: 0, end: 1, type: "tail" }); // same run: 4 * 75 m in 10 min
      await addEvent(b, { ...run, at: "2024-03-11T10:00:00.000Z", finishedAt: "2024-03-11T10:10:00.000Z" }); // 400 m in 10 min
      await addEvent(b, { ...run, at: "2024-03-12T10:00:00.000Z", finishedAt: null });
      await addEvent(a, { ...run, at: "2024-02-01T10:00:00.000Z", finishedAt: "2024-02-01T10:10:00.000Z" }); // previous: 30 m/min
      const { scue } = await load();
      expect(scue.runs).toEqual({ value: 3, previous: 1, deltaPct: 200 });
      expect(scue.avgSpeedMPerMin).toEqual({ value: 35, previous: 30, deltaPct: 16.7 });
      expect(scue.runsMissingFinish).toBe(1);

      const stats = (
        await get("/api/stats/scue-performance?project=B&start=2024-02-15T00:00:00.000Z", await login("grand"))
      ).body.units[0];
      expect(stats).toMatchObject({ runs: 2, avgSpeedMPerMin: 40, runsMissingFinish: 1 });
    });

    it("counts eBird cleanings of all the vessel's projects", async () => {
      const a = await createProject({ projectNumber: "A" });
      const b = await createProject({ projectNumber: "B" });
      const other = await createProject({ projectNumber: "C", vesselTag: "RAM" });
      expect((await load()).ebirds).toEqual({
        cleaned: { value: 0, previous: 0, deltaPct: null }, lastCleanedAt: null, daysSinceLast: null,
      });
      await addEb(a, "2024-03-10T10:00:00.000Z");
      await addEb(b, "2024-03-12T10:00:00.000Z", 2);
      await addEb(a, "2024-02-01T10:00:00.000Z");
      await addEb(other, "2024-03-15T10:00:00.000Z");
      expect((await load()).ebirds).toEqual({
        cleaned: { value: 2, previous: 1, deltaPct: 100 }, lastCleanedAt: "2024-03-12T10:00:00.000Z", daysSinceLast: 3,
      });
    });

    it("heatmap matches the last-cleaned data of the other heatmaps", async () => {
      const a = await createProject({ projectNumber: "A", numCables: 2, sectionsPerCable: 6, useRopeForTail: 0 });
      const b = await createProject({ projectNumber: "B" });
      const gs2 = await createStreamerType(a, { name: "GS2", sectionLength: 100, moduleFrequency: 3, channelsPerSection: 8, color: "#112233" });
      await setDeployment(a, 2, { streamerTypeId: gs2.id, sectionsPerCable: 4 });
      expect((await load()).cleaning.heatmap).toBeNull(); // no active project
      await activateProject(a);
      await addEvent(a, { start: 0, end: 2, at: "2024-03-10T10:00:00.000Z" });
      await addEvent(a, { start: 2, end: 3, at: "2024-03-01T10:00:00.000Z" }); // older: section 2 keeps the newer date
      await addEvent(a, { streamer: 2, start: 1, end: 9, at: "2024-03-05T10:00:00.000Z" }); // past the end
      await addEvent(a, { streamer: 2, start: 4, end: 4, type: "tail", at: "2024-03-06T10:00:00.000Z" });
      await addEvent(b, { start: 5, end: 5, at: "2024-03-14T10:00:00.000Z" });
      const { heatmap } = (await load()).cleaning;
      const [n, o] = ["2024-03-10T10:00:00.000Z", "2024-03-01T10:00:00.000Z"];
      expect(heatmap[0]).toEqual({
        streamerId: 1, sectionLength: 75, active: [n, n, n, o, null, null], tail: [null, null, null, null, null],
      });
      expect(heatmap[1]).toMatchObject({ streamerId: 2, sectionLength: 100 });
      expect(heatmap[1].active).toHaveLength(4);
      const { lastCleaned } = (await get("/api/last-cleaned?project=A", await login("grand"))).body;
      for (const s of heatmap) expect([...s.active, ...s.tail]).toEqual(lastCleaned[s.streamerId]);
    });

    it("returns the latest reading per section, matching the noise endpoint", async () => {
      const a = await createProject({ projectNumber: "A", numCables: 2, sectionsPerCable: 3 });
      await activateProject(a);
      expect((await load()).noise.latestSectionRms).toBeNull();
      await addUpload(a, "2024-03-01T00:00:00.000Z", 9);
      await addUpload(a, "2024-03-12T00:00:00.000Z", 4.25);
      const { id } = await getAsync("SELECT MAX(id) AS id FROM noise_uploads");
      const add = (cable, section, rms) =>
        runAsync("INSERT INTO noise_data (upload_id, cable_number, section_number, rms_value) VALUES (?, ?, ?, ?)", [id, cable, section, rms]);
      await add(2, 3, 7);
      await add(2, 4, 8); // past the end of the streamer
      await add(3, 1, 8); // streamer not in the project
      const { latestSectionRms } = (await load()).noise;
      expect(latestSectionRms).toEqual({ 1: [4.25, null, null], 2: [null, null, 7] });
      const { noiseData } = (await get("/api/noise-data?project=A", await login("grand"))).body;
      expect(noiseData[1][0]).toBe(latestSectionRms[1][0]);
      expect(noiseData[2][2]).toBe(latestSectionRms[2][2]);
    });

    it("returns water speed with each noise reading", async () => {
      const a = await createProject({ projectNumber: "A", numCables: 1, sectionsPerCable: 3 });
      await activateProject(a);
      await addUpload(a, "2024-03-01T00:00:00.000Z", 5, [4.2, 4.6]);
      await addUpload(a, "2024-03-12T00:00:00.000Z", 4);
      expect((await load()).noise.rmsHistory).toMatchObject([
        { avgRms: 5, waterSpeedStart: 4.2, waterSpeedEnd: 4.6 },
        { avgRms: 4, waterSpeedStart: null, waterSpeedEnd: null },
      ]);
    });
  });

  describe("GET /api/overview/noise-sections", () => {
    const url = (vessel, upload) => `/api/overview/noise-sections?vessel=${vessel}&upload=${upload}`;

    it("returns the readings of the chosen upload of the active project", async () => {
      const a = await createProject({ projectNumber: "A", numCables: 1, sectionsPerCable: 2 });
      await activateProject(a);
      await addUpload(a, "2024-03-01T00:00:00.000Z", 9);
      await addUpload(a, "2024-03-12T00:00:00.000Z", 4);
      const d = (await get("/api/overview?vessel=TTN", sup)).body.noise;
      const [older, latest] = d.rmsHistory;
      expect(older.label).toBeNull();
      expect((await get(url("TTN", older.uploadId), sup)).body).toEqual({
        uploadId: older.uploadId, measuredAt: "2024-03-01T00:00:00.000Z", sectionRms: { 1: [9, null] },
      });
      expect((await get(url("TTN", latest.uploadId), sup)).body.sectionRms).toEqual(d.latestSectionRms);
      expect((await get(url("TTN", older.uploadId), await login("ttnadmin"))).status).toBe(403);
    });

    it("refuses bad ids and uploads of another vessel or project", async () => {
      const a = await createProject({ projectNumber: "A" });
      const old = await createProject({ projectNumber: "OLD" });
      const other = await createProject({ projectNumber: "R", vesselTag: "RAM" });
      await activateProject(a);
      await activateProject(other);
      const lastId = async () => (await getAsync("SELECT MAX(id) AS id FROM noise_uploads")).id;
      await addUpload(old, "2024-03-01T00:00:00.000Z", 9);
      expect((await get(url("TTN", await lastId()), sup)).status).toBe(404);
      await addUpload(other, "2024-03-01T00:00:00.000Z", 9);
      expect((await get(url("TTN", await lastId()), sup)).status).toBe(404);
      expect((await get(url("RAM", await lastId()), sup)).status).toBe(200);
      expect((await get(url("NOPE", 1), sup)).status).toBe(404);
      for (const bad of ["", "abc", "1.5", "-1"]) expect((await get(url("TTN", bad), sup)).status).toBe(400);
      expect((await get("/api/overview/noise-sections?upload=1", sup)).status).toBe(400);
    });
  });

  describe("GET /api/overview/fleet", () => {
    it("checks role and period", async () => {
      expect((await get("/api/overview/fleet", await login("ttnadmin"))).status).toBe(403);
      expect((await get("/api/overview/fleet?days=14", sup)).status).toBe(400);
      expect((await get("/api/overview/fleet", await login("grand"))).body).toMatchObject({ days: 30, vessels: [] });
    });

    it("sorts by overdue sections and puts vessels without an active project last", async () => {
      const small = await createProject({ projectNumber: "S", vesselTag: "VIC", numCables: 1, sectionsPerCable: 5 });
      const big = await createProject({ projectNumber: "B", vesselTag: "VAN", numCables: 2, sectionsPerCable: 5 });
      const idle = await createProject({ projectNumber: "I", vesselTag: "ATS" });
      await activateProject(small);
      await activateProject(big);
      await addEvent(idle, { at: "2024-03-10T10:00:00.000Z" });
      const { vessels } = (await get("/api/overview/fleet", sup)).body;
      expect(vessels.map((v) => v.vessel)).toEqual(["VAN", "VIC", "ATS"]);
      expect(vessels[2]).toEqual({
        vessel: "ATS",
        project: null,
        coverage: null,
        overdueSections: null,
        daysSinceLastCleaning: 5,
        distanceKm: { value: 0.3, previous: 0, deltaPct: null },
        noise: null,
        daysSinceLastNoiseUpload: null,
      });
    });

    it("shows the same figures as the vessel detail", async () => {
      const a = await createProject({ projectNumber: "A", numCables: 2, sectionsPerCable: 6 });
      await activateProject(a);
      await addEvent(a, { at: "2024-03-10T10:00:00.000Z" });
      await addEvent(a, { at: "2024-01-20T10:00:00.000Z", streamer: 2 });
      await addUpload(a, "2024-01-01T00:00:00.000Z", 9);
      await addUpload(a, "2024-02-01T00:00:00.000Z", 8);
      await addUpload(a, "2024-02-20T00:00:00.000Z", 7);
      await addUpload(a, "2024-03-12T00:00:00.000Z", 6);
      for (const days of [7, 30, 90]) {
        const [row] = (await get(`/api/overview/fleet?days=${days}`, sup)).body.vessels;
        const d = (await get(`/api/overview?vessel=TTN&days=${days}`, sup)).body;
        const od = d.cleaning.overdueSections;
        expect(row).toEqual({
          vessel: "TTN",
          project: d.project,
          coverage: d.cleaning.coverage,
          overdueSections: { count: od.count, thresholdDays: od.thresholdDays, totalActiveSections: od.totalActiveSections },
          daysSinceLastCleaning: d.freshness.daysSinceLastCleaning,
          distanceKm: d.cleaning.distanceKm,
          noise: { latestAvgRms: d.noise.latestAvgRms, previousAvgRms: d.noise.previousAvgRms, deltaPct: d.noise.deltaPct },
          daysSinceLastNoiseUpload: d.freshness.daysSinceLastNoiseUpload,
        });
      }
    });
  });
});
