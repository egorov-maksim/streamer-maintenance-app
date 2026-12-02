const fs = require("fs");
const os = require("os");
const path = require("path");
const { computeBuildId, createBuildIdProvider } = require("../utils/buildId");

let dir;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "buildid-"));
  fs.writeFileSync(path.join(dir, "app.js"), "console.log(1);");
  fs.writeFileSync(path.join(dir, "index.html"), "<html></html>");
  fs.mkdirSync(path.join(dir, "js"));
  fs.writeFileSync(path.join(dir, "js", "a.js"), "export {};");
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("computeBuildId", () => {
  test("returns a 12-char hex string", () => {
    expect(computeBuildId(dir, "1.0.0")).toMatch(/^[0-9a-f]{12}$/);
  });

  test("is stable across calls", () => {
    expect(computeBuildId(dir, "1.0.0")).toBe(computeBuildId(dir, "1.0.0"));
  });

  test("changes when a file's size changes", () => {
    const file = path.join(dir, "app.js");
    const { atime, mtime } = fs.statSync(file);
    const before = computeBuildId(dir, "1.0.0");
    fs.writeFileSync(file, "console.log(12345);");
    fs.utimesSync(file, atime, mtime); // same mtime, different size
    expect(computeBuildId(dir, "1.0.0")).not.toBe(before);
  });

  test("changes when only mtime changes", () => {
    const before = computeBuildId(dir, "1.0.0");
    const t = new Date(Date.now() + 60000);
    fs.utimesSync(path.join(dir, "js", "a.js"), t, t);
    expect(computeBuildId(dir, "1.0.0")).not.toBe(before);
  });

  test("changes when a file is added", () => {
    const before = computeBuildId(dir, "1.0.0");
    fs.writeFileSync(path.join(dir, "new.css"), "a{}");
    expect(computeBuildId(dir, "1.0.0")).not.toBe(before);
  });

  test("ignores libs/ and dotfiles", () => {
    const before = computeBuildId(dir, "1.0.0");
    fs.mkdirSync(path.join(dir, "libs"));
    fs.writeFileSync(path.join(dir, "libs", "x.min.js"), "x");
    fs.writeFileSync(path.join(dir, ".hidden"), "x");
    fs.mkdirSync(path.join(dir, ".cache"));
    fs.writeFileSync(path.join(dir, ".cache", "y"), "y");
    expect(computeBuildId(dir, "1.0.0")).toBe(before);
  });

  test("changes when the package version changes", () => {
    expect(computeBuildId(dir, "1.0.0")).not.toBe(computeBuildId(dir, "1.0.1"));
  });
});

describe("createBuildIdProvider", () => {
  test("memoizes for the ttl and recomputes afterwards", () => {
    let now = 1000;
    const spy = jest.spyOn(Date, "now").mockImplementation(() => now);
    try {
      const get = createBuildIdProvider(dir, "1.0.0", 30000);
      const first = get();
      fs.writeFileSync(path.join(dir, "new.css"), "a{}");
      now += 29000;
      expect(get()).toBe(first);
      now += 2000;
      expect(get()).not.toBe(first);
    } finally {
      spy.mockRestore();
    }
  });

  test("returns unknown when the first computation fails, and never throws", () => {
    const get = createBuildIdProvider(path.join(dir, "missing"), "1.0.0", 0);
    expect(get()).toBe("unknown");
  });

  test("keeps the previous id when a later computation fails", () => {
    const get = createBuildIdProvider(dir, "1.0.0", 0);
    const first = get();
    fs.rmSync(dir, { recursive: true, force: true });
    expect(get()).toBe(first);
  });
});
