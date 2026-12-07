// Detects that a newer build was deployed while this page stayed open and offers a reload.

const BANNER_TEXT = "A new version of the app is available.";

/**
 * Pure watcher. The first successful check records the build id; a later different id
 * triggers onNewVersion exactly once. Fetch errors and invalid ids are ignored.
 */
export function createVersionWatcher({ fetchBuild, onNewVersion }) {
  let initial = null;
  let notified = false;
  return {
    async check() {
      let id;
      try {
        id = await fetchBuild();
      } catch (_err) {
        return;
      }
      if (typeof id !== "string" || !id || id === "unknown") return;
      if (initial === null) {
        initial = id;
        return;
      }
      if (id !== initial && !notified) {
        notified = true;
        onNewVersion(id);
      }
    },
  };
}

function showBanner() {
  if (document.getElementById("version-banner")) return;
  const banner = document.createElement("div");
  banner.id = "version-banner";
  banner.className = "version-banner";
  banner.setAttribute("role", "status");
  const text = document.createElement("span");
  text.textContent = BANNER_TEXT;
  const button = document.createElement("button");
  button.type = "button";
  button.className = "version-banner-btn";
  button.textContent = "Reload";
  button.addEventListener("click", () => location.reload());
  banner.append(text, button);
  document.body.insertBefore(banner, document.body.firstChild);
  // Sticky page headers sit below the banner (styles.css reads --version-banner-h)
  const syncHeight = () => document.documentElement.style.setProperty("--version-banner-h", `${banner.offsetHeight}px`);
  syncHeight();
  window.addEventListener("resize", syncHeight);
}

async function fetchBuild() {
  const res = await fetch("/api/version", { cache: "no-store" });
  if (!res.ok) throw new Error(`version ${res.status}`);
  const data = await res.json();
  return data && data.build;
}

let active = null;

/** Wiring with injectable environment (exported for tests). */
export function _startWith({ document: doc, setInterval: setIv, clearInterval: clearIv, fetchBuild: fetcher, showBanner: show, intervalMs }) {
  let timer = null;
  let onVisible = null;
  const stop = () => {
    if (timer !== null) clearIv(timer);
    timer = null;
    if (onVisible) doc.removeEventListener("visibilitychange", onVisible);
    onVisible = null;
  };
  const watcher = createVersionWatcher({
    fetchBuild: fetcher,
    onNewVersion: (id) => {
      stop(); // nothing more to learn once the banner is up
      show(id);
    },
  });
  const run = () => watcher.check().catch(() => {});
  onVisible = () => {
    if (doc.visibilityState === "visible") return run();
  };
  run();
  timer = setIv(run, intervalMs);
  doc.addEventListener("visibilitychange", onVisible);
  return { watcher, stop };
}

/** Starts polling /api/version; shows a non-blocking banner when the build changes. Idempotent. */
export function startVersionCheck({ intervalMs = 60000 } = {}) {
  if (typeof document === "undefined" || typeof window === "undefined") return null;
  if (active) return active;
  const handle = _startWith({
    document, setInterval, clearInterval, fetchBuild, showBanner, intervalMs,
  });
  active = { ...handle, stop: () => { handle.stop(); active = null; } };
  return active;
}
