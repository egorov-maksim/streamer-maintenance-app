const fs = require("fs");
const os = require("os");
const path = require("path");
const { computeBuildId } = require("../utils/buildId");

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
    const before = computeBuildId(dir, "1.0.0");
    fs.writeFileSync(path.join(dir, "app.js"), "console.log(12345);");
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
