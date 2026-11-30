const fs = require("fs");
const path = require("path");
const { VESSEL_TAGS, normalizeVesselTag } = require("../vessels");
const { app, request, resetDb, login } = require("./helpers/app");

describe("vessel tag list", () => {
  it("is the same on the server and in the browser", () => {
    const src = fs.readFileSync(path.join(__dirname, "../../public/js/vessels.js"), "utf8");
    const m = src.match(/VESSEL_TAGS = Object\.freeze\((\[[^\]]*\])\)/);
    expect(JSON.parse(m[1])).toEqual(VESSEL_TAGS);
  });

  it("normalizes case and spaces, rejects everything else", () => {
    expect(normalizeVesselTag(" tet ")).toBe("TET");
    expect(normalizeVesselTag("RAM")).toBeNull();
    expect(normalizeVesselTag("ttn")).toBe("TTN");
    expect(normalizeVesselTag(undefined)).toBeNull();
    expect(normalizeVesselTag(7)).toBeNull();
  });
});

describe("project vessel tags", () => {
  let grand;
  beforeEach(async () => {
    await resetDb();
    grand = await login("grand");
  });
  const post = (body) => request(app).post("/api/projects").set("Authorization", grand).send(body);

  it("creates a project only with a listed vessel tag", async () => {
    expect((await post({ projectNumber: "P-1", vesselTag: "RAM" })).status).toBe(400);
    expect((await post({ projectNumber: "P-1" })).status).toBe(400);
    expect((await post({ projectNumber: "P-1", vesselTag: "sov" })).status).toBe(200);
    const rows = (await request(app).get("/api/projects").set("Authorization", grand)).body;
    expect(rows.find((p) => p.projectNumber === "P-1").vesselTag).toBe("SOV");
  });
});
