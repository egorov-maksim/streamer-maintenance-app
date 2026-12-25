import { formatDelta, deltaTone, formatKm, formatDays, formatOverdue, formatWaterSpeed, formatUpload } from "../../public/js/overview-format.js";

describe("formatDelta", () => {
  it("shows an arrow, sign and unit", () => {
    expect(formatDelta(12, "pct")).toBe("▲ +12%");
    expect(formatDelta(-3, "pct")).toBe("▼ -3%");
    expect(formatDelta(5, "pts")).toBe("▲ +5 pts");
    expect(formatDelta(-2.5, "pts")).toBe("▼ -2.5 pts");
  });
  it("handles zero and missing values", () => {
    expect(formatDelta(0, "pct")).toBe("= 0%");
    expect(formatDelta(0, "pts")).toBe("= 0 pts");
    expect(formatDelta(null, "pct")).toBe("—");
    expect(formatDelta(undefined, "pts")).toBe("—");
    expect(formatDelta(NaN, "pct")).toBe("—");
  });
});

describe("deltaTone", () => {
  it("treats higher as good for coverage-like keys", () => {
    for (const k of ["coverage", "distance", "improvement", "events"]) {
      expect(deltaTone(k, 5)).toBe("good");
      expect(deltaTone(k, -5)).toBe("bad");
    }
  });
  it("treats higher as bad for noise, overdue and days since cleaning", () => {
    for (const k of ["noise", "overdue", "daysSinceCleaning"]) {
      expect(deltaTone(k, 8)).toBe("bad");
      expect(deltaTone(k, -8)).toBe("good");
    }
  });
  it("is neutral for zero, null and unknown keys", () => {
    expect(deltaTone("coverage", 0)).toBe("neutral");
    expect(deltaTone("noise", 0)).toBe("neutral");
    expect(deltaTone("x", null)).toBe("neutral");
    expect(deltaTone("x", 4)).toBe("neutral");
  });
});

describe("formatKm", () => {
  it("uses one decimal and thousands separators", () => {
    expect(formatKm(12.345)).toBe("12.3");
    expect(formatKm(0)).toBe("0.0");
    expect(formatKm(1234.56)).toBe("1,234.6");
  });
  it("shows a dash for missing values", () => {
    expect(formatKm(null)).toBe("—");
    expect(formatKm(NaN)).toBe("—");
  });
});

describe("formatDays", () => {
  it("formats day counts", () => {
    expect(formatDays(0)).toBe("today");
    expect(formatDays(1)).toBe("1 d");
    expect(formatDays(4)).toBe("4 d");
  });
  it("says no data for null", () => {
    expect(formatDays(null)).toBe("no data");
    expect(formatDays(undefined)).toBe("no data");
  });
});

describe("formatOverdue", () => {
  it("shows the count with its share of active sections", () => {
    expect(formatOverdue({ count: 212, totalActiveSections: 1284 })).toBe("212 (17%)");
    expect(formatOverdue({ count: 0, totalActiveSections: 100 })).toBe("0 (0%)");
  });
  it("never rounds a non-zero share down to 0% or a partial one up to 100%", () => {
    expect(formatOverdue({ count: 1, totalActiveSections: 1284 })).toBe("1 (<1%)");
    expect(formatOverdue({ count: 1283, totalActiveSections: 1284 })).toBe("1283 (>99%)");
  });
  it("handles missing data", () => {
    expect(formatOverdue(null)).toBe("—");
    expect(formatOverdue({ count: 0, totalActiveSections: 0 })).toBe("0");
  });
});

describe("formatWaterSpeed", () => {
  it("shows start and end, one value when equal or alone, and a dash when unknown", () => {
    expect(formatWaterSpeed(4.2, 4.6)).toBe("4.2 → 4.6 kts");
    expect(formatWaterSpeed(4.2, 4.2)).toBe("4.2 kts");
    expect(formatWaterSpeed(4.2, null)).toBe("4.2 kts");
    expect(formatWaterSpeed(null, 4.6)).toBe("4.6 kts");
    expect(formatWaterSpeed(4.199999, 4.44)).toBe("4.2 → 4.4 kts");
    expect(formatWaterSpeed(0, 0)).toBe("0 kts");
    expect(formatWaterSpeed(null, null)).toBe("—");
    expect(formatWaterSpeed(undefined, undefined)).toBe("—");
  });
});

it("treats higher SCUE speed as good", () => {
  expect(deltaTone("scueSpeed", 5)).toBe("good");
  expect(deltaTone("scueSpeed", -5)).toBe("bad");
});

it("names a noise upload by time and label", () => {
  expect(formatUpload({ measuredAt: "2026-12-21T08:17:38.000Z", label: "Seq 12" })).toBe("2026-12-21 08:17 UTC — Seq 12");
  expect(formatUpload({ measuredAt: "2026-12-21T08:17:38.000Z", label: null })).toBe("2026-12-21 08:17 UTC");
  expect(formatUpload({ measuredAt: null, label: "x" })).toBe("Unknown time — x");
});
