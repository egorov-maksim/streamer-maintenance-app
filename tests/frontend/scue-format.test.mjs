import {
  formatScueTag,
  splitScueUnits,
  defaultSerial,
  buildSerialOptions,
  localInputsToIso,
  runSpeed,
  formatDuration,
  formatSpeed,
  scueUnitLabel,
  describeScueTrend,
  dateInputsToRange,
} from "../../public/js/scue-format.js";

const units = [
  { id: 1, kind: "scue", serial: "99", isDefault: true },
  { id: 2, kind: "scue", serial: "102", isDefault: false },
  { id: 3, kind: "tracker", serial: "515", isDefault: true },
  { id: 4, kind: "boat", serial: "x", isDefault: false },
];

describe("formatScueTag", () => {
  it("gives the short serial tag for SCUE events only", () => {
    expect(formatScueTag({ cleaningMethod: "scue", scueSerial: "99", trackerSerial: "515" })).toBe("SCUE 99 · TRACK 515");
    expect(formatScueTag({ cleaningMethod: "scue", scueSerial: "99", trackerSerial: null })).toBe("SCUE 99");
    expect(formatScueTag({ cleaningMethod: "scue" })).toBe("");
    expect(formatScueTag({ cleaningMethod: "rope", scueSerial: "99" })).toBe("");
    expect(formatScueTag(null)).toBe("");
  });
});

describe("serial lists", () => {
  it("splits by kind and finds the default", () => {
    const lists = splitScueUnits(units);
    expect(lists.scue.map((u) => u.serial)).toEqual(["99", "102"]);
    expect(lists.tracker.map((u) => u.serial)).toEqual(["515"]);
    expect(defaultSerial(lists.scue)).toBe("99");
    expect(defaultSerial([])).toBeNull();
  });

  it("selects the default for a new run and keeps a stored serial that was removed", () => {
    const { scue } = splitScueUnits(units);
    const fresh = buildSerialOptions(scue, undefined);
    expect(fresh.find((o) => o.selected).value).toBe("99");
    expect(fresh[1].label).toBe("99 (default)");
    const stored = buildSerialOptions(scue, "77");
    expect(stored.at(-1)).toEqual({ value: "77", label: "77 (removed from list)", selected: true });
    const none = buildSerialOptions(scue, null);
    expect(none.find((o) => o.selected).value).toBe("");
    expect(buildSerialOptions([], undefined)).toEqual([{ value: "", label: "Not recorded", selected: true }]);
  });
});

describe("run time and speed", () => {
  it("works out speed from local inputs", () => {
    const start = localInputsToIso("2026-12-12", "08:10");
    const finish = localInputsToIso("2026-12-12", "09:50");
    expect(runSpeed(start, finish, 3000)).toEqual({ durationMin: 100, speedMPerMin: 30 });
    expect(runSpeed(start, null, 3000)).toBeNull();
    expect(runSpeed(finish, start, 3000)).toEqual({ error: "Finish must be after start" });
    expect(localInputsToIso("2026-12-12", "")).toBeNull();
  });

  it("formats durations and speeds", () => {
    expect(formatDuration(100)).toBe("1 h 40 min");
    expect(formatDuration(45.4)).toBe("45 min");
    expect(formatDuration(null)).toBe("—");
    expect(formatSpeed(29.96)).toBe("30.0 m/min");
    expect(formatSpeed(null)).toBe("—");
  });

  it("turns date inputs into an inclusive range", () => {
    const { start, end } = dateInputsToRange("2026-12-01", "2026-12-02");
    expect(new Date(start).getDate()).toBe(1);
    expect(new Date(end).getHours()).toBe(23);
    expect(dateInputsToRange("", "")).toEqual({ start: null, end: null });
  });
});

describe("describeScueTrend", () => {
  const base = { serial: "99", timedRuns: 9, avgSpeedMPerMin: 29.2 };
  it("describes slowing, speeding up, steady and untimed units", () => {
    expect(describeScueTrend({ ...base, trend: { recentAvg: 26.6, earlierAvg: 31, changePct: -14.2 } }))
      .toBe("SCUE 99 is getting slower: last 5 runs average 26.6 m/min, 14% below the 31.0 m/min before.");
    expect(describeScueTrend({ ...base, trend: { recentAvg: 33, earlierAvg: 30, changePct: 10 } })).toMatch(/getting faster.*10% above/);
    expect(describeScueTrend({ ...base, trend: { recentAvg: 30.2, earlierAvg: 30, changePct: 0.7 } })).toMatch(/holding steady/);
    expect(describeScueTrend({ ...base, trend: null })).toBe("SCUE 99 averages 29.2 m/min over 9 timed runs.");
    expect(describeScueTrend({ serial: null, timedRuns: 0 })).toMatch(/^Serial not recorded: no runs/);
    expect(scueUnitLabel("102")).toBe("SCUE 102");
  });
});
