const request = require("supertest");
const { app } = require("../server");

describe("GET /api/version", () => {
  test("is public and returns only a build id", async () => {
    const res = await request(app).get("/api/version");
    expect(res.status).toBe(200);
    expect(Object.keys(res.body)).toEqual(["build"]);
    expect(typeof res.body.build).toBe("string");
    expect(res.body.build.length).toBeGreaterThan(0);
  });
});

describe("static app files caching", () => {
  test.each(["/app.js", "/"])("%s is served with no-cache and an ETag", async (url) => {
    const res = await request(app).get(url);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toContain("no-cache");
    expect(res.headers.etag).toBeTruthy();
  });

  test("a conditional request with the ETag answers 304", async () => {
    const first = await request(app).get("/app.js");
    const res = await request(app).get("/app.js").set("If-None-Match", first.headers.etag);
    expect(res.status).toBe(304);
  });
});

describe("clean-URL page routes caching", () => {
  test.each(["/config", "/stats", "/planning", "/overview", "/help", "/some/unknown/path"])(
    "%s is served with no-cache",
    async (url) => {
      const res = await request(app).get(url);
      expect(res.status).toBe(200);
      expect(res.headers["cache-control"]).toContain("no-cache");
      expect(res.headers["cache-control"]).not.toContain("max-age=0");
      expect(res.headers.etag).toBeTruthy();
    }
  );
});
