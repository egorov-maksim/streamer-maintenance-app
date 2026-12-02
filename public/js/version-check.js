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
      if (typeof id !== "string" || !id) return;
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
  document.body.appendChild(banner);
}

async function fetchBuild() {
  const res = await fetch("/api/version", { cache: "no-store" });
  if (!res.ok) throw new Error(`version ${res.status}`);
  const data = await res.json();
  return data && data.build;
}

/** Starts polling /api/version; shows a non-blocking banner when the build changes. */
export function startVersionCheck({ intervalMs = 60000 } = {}) {
  if (typeof document === "undefined" || typeof window === "undefined") return null;
  const watcher = createVersionWatcher({ fetchBuild, onNewVersion: showBanner });
  watcher.check();
  const timer = setInterval(() => watcher.check(), intervalMs);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") watcher.check();
  });
  return { watcher, stop: () => clearInterval(timer) };
}
