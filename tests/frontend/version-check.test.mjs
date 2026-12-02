import { createVersionWatcher, startVersionCheck, _startWith } from "../../public/js/version-check.js";

function make(results) {
  const queue = [...results];
  const seen = [];
  const watcher = createVersionWatcher({
    fetchBuild: async () => {
      const next = queue.shift();
      if (next instanceof Error) throw next;
      return next;
    },
    onNewVersion: (id) => seen.push(id),
  });
  return { watcher, seen };
}

describe("createVersionWatcher", () => {
  test("first check records the id without calling back", async () => {
    const { watcher, seen } = make(["a"]);
    await watcher.check();
    expect(seen).toEqual([]);
  });

  test("same id again does not call back", async () => {
    const { watcher, seen } = make(["a", "a", "a"]);
    await watcher.check(); await watcher.check(); await watcher.check();
    expect(seen).toEqual([]);
  });

  test("changed id calls back once with the new id", async () => {
    const { watcher, seen } = make(["a", "b"]);
    await watcher.check(); await watcher.check();
    expect(seen).toEqual(["b"]);
  });

  test("further changes never call back a second time", async () => {
    const { watcher, seen } = make(["a", "b", "c", "b"]);
    for (let i = 0; i < 4; i++) await watcher.check();
    expect(seen).toEqual(["b"]);
  });

  test("errors and invalid values are ignored, later success still works", async () => {
    const { watcher, seen } = make(["a", new Error("net"), undefined, "", 42, "b"]);
    for (let i = 0; i < 6; i++) await watcher.check();
    expect(seen).toEqual(["b"]);
  });

  test("initial failure then success records the initial id on first success", async () => {
    const { watcher, seen } = make([new Error("net"), "a", "a", "b"]);
    for (let i = 0; i < 4; i++) await watcher.check();
    expect(seen).toEqual(["b"]);
  });
});

describe("unknown build id", () => {
  test("is neither recorded nor treated as a change", async () => {
    const { watcher, seen } = make(["unknown", "a", "unknown", "a", "b"]);
    for (let i = 0; i < 5; i++) await watcher.check();
    expect(seen).toEqual(["b"]);
  });
});

function fakeEnv() {
  const listeners = [];
  const timers = new Set();
  let nextId = 1;
  const doc = {
    visibilityState: "visible",
    addEventListener: (t, fn) => listeners.push([t, fn]),
    removeEventListener: (t, fn) => {
      const i = listeners.findIndex((l) => l[0] === t && l[1] === fn);
      if (i >= 0) listeners.splice(i, 1);
    },
  };
  return {
    doc, listeners, timers,
    setInterval: (fn) => { const id = nextId++; timers.add(id); return id; },
    clearInterval: (id) => timers.delete(id),
  };
}

describe("_startWith (wiring)", () => {
  const build = (env, extra = {}) => _startWith({
    document: env.doc, setInterval: env.setInterval, clearInterval: env.clearInterval,
    fetchBuild: async () => "a", showBanner: () => {}, intervalMs: 1000, ...extra,
  });

  test("registers one timer and one listener; stop removes both", () => {
    const env = fakeEnv();
    const handle = build(env);
    expect(env.timers.size).toBe(1);
    expect(env.listeners.length).toBe(1);
    handle.stop();
    expect(env.timers.size).toBe(0);
    expect(env.listeners.length).toBe(0);
  });

  test("stops polling once the banner has been shown", async () => {
    const env = fakeEnv();
    const ids = ["a", "b"];
    build(env, { fetchBuild: async () => ids.shift() ?? "b" });
    const [, onVisible] = env.listeners[0];
    await onVisible(); await onVisible();
    await new Promise((r) => setTimeout(r, 0));
    expect(env.timers.size).toBe(0);
    expect(env.listeners.length).toBe(0);
  });

  test("a throwing onNewVersion does not cause an unhandled rejection", async () => {
    const env = fakeEnv();
    const ids = ["a", "b"];
    build(env, { fetchBuild: async () => ids.shift() ?? "b", showBanner: () => { throw new Error("boom"); } });
    await new Promise((r) => setTimeout(r, 0));
    const [, onVisible] = env.listeners[0];
    await onVisible();
  });
});

describe("startVersionCheck", () => {
  test("returns null without a document (Node)", () => {
    expect(startVersionCheck()).toBeNull();
  });
});

describe("startVersionCheck idempotency", () => {
  test("second call returns the same handle; stop resets", () => {
    const env = fakeEnv();
    globalThis.document = env.doc;
    globalThis.window = {};
    globalThis.fetch = async () => ({ ok: true, json: async () => ({ build: "a" }) });
    try {
      const h1 = startVersionCheck({ intervalMs: 1000000 });
      const h2 = startVersionCheck({ intervalMs: 1000000 });
      expect(h2).toBe(h1);
      expect(env.listeners.length).toBe(1);
      h1.stop();
      expect(env.listeners.length).toBe(0);
      const h3 = startVersionCheck({ intervalMs: 1000000 });
      expect(h3).not.toBe(h1);
      h3.stop();
    } finally {
      delete globalThis.document; delete globalThis.window; delete globalThis.fetch;
    }
  });
});
