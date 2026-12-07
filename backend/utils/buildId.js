const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

/** Lists `relativePath:size:mtimeMs` for every regular file under dir (skips dotfiles and top-level libs/). */
function listFiles(dir, rel = "") {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    const relPath = rel ? `${rel}/${entry.name}` : entry.name;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!rel && entry.name === "libs") continue;
      out.push(...listFiles(full, relPath));
    } else if (entry.isFile()) {
      const st = fs.statSync(full);
      out.push(`${relPath}:${st.size}:${st.mtimeMs}`);
    }
  }
  return out;
}

/** 12-hex-char id of the package version plus the size and mtime of every app file under rootDir. */
function computeBuildId(rootDir, packageVersion) {
  const lines = listFiles(rootDir).sort();
  return crypto
    .createHash("sha1")
    .update(String(packageVersion) + "\n" + lines.join("\n"))
    .digest("hex")
    .slice(0, 12);
}

/** Memoized wrapper: recomputes at most every ttlMs; never throws (falls back to the last id or "unknown"). */
function createBuildIdProvider(rootDir, packageVersion, ttlMs = 30000) {
  let cached = "unknown";
  let computedAt = 0;
  return function getBuildId() {
    const now = Date.now();
    if (computedAt && now - computedAt < ttlMs) return cached;
    try {
      cached = computeBuildId(rootDir, packageVersion);
    } catch (_err) {
      // keep the previous id
    }
    computedAt = now;
    return cached;
  };
}

module.exports = { computeBuildId, createBuildIdProvider };
