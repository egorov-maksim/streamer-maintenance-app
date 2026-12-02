import { createVersionWatcher } from "../../public/js/version-check.js";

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
