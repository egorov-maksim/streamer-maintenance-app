import { DEFAULT_PREFS, rmsToColor, scrapingAgeStyle } from "../../public/js/heatmap-legend.js";
import { daysSince, rowWidths, sectionTip, cellColor } from "../../public/js/overview-heatmap.js";

const NOW = Date.parse("2024-03-15T10:00:00.000Z");

it("counts whole elapsed days, like the Planning heatmap", () => {
  expect(daysSince("2024-03-14T10:00:00.000Z", NOW)).toBe(1);
  expect(daysSince("2024-03-14T10:00:01.000Z", NOW)).toBe(0);
  expect(daysSince("2024-03-16T10:00:00.000Z", NOW)).toBe(0); // future date
  expect(daysSince(null, NOW)).toBeNull();
  expect(daysSince("not a date", NOW)).toBeNull();
});

it("scales rows by physical length, not section count", () => {
  const s = (n, sectionLength, tail = 0) => ({ sectionLength, active: Array(n).fill(null), tail: Array(tail).fill(null) });
  expect(rowWidths([s(100, 75), s(75, 100), s(50, 75)])).toEqual([100, 100, 50]);
  expect(rowWidths([s(95, 75, 5), s(50, 75)])).toEqual([100, 50]);
  expect(rowWidths([])).toEqual([]);
});

it("describes a section", () => {
  expect(sectionTip({ streamerId: 3, index: 5, isTail: false, days: 12 })).toEqual(["Streamer 3, AS06", "Last cleaned 12 days ago"]);
  expect(sectionTip({ streamerId: 3, index: 0, isTail: true, days: 1 })).toEqual(["Streamer 3, Tail 1", "Last cleaned 1 day ago"]);
  expect(sectionTip({ streamerId: 1, index: 0, isTail: false, days: 0 })[1]).toBe("Cleaned less than a day ago");
  expect(sectionTip({ streamerId: 1, index: 0, isTail: false, days: null })[1]).toBe("Never cleaned");
});

it("adds the RMS to the description only when there is a reading", () => {
  const base = { streamerId: 1, index: 0, isTail: false, days: 2 };
  expect(sectionTip({ ...base, rms: 4.256 })[2]).toBe("RMS noise 4.26");
  expect(sectionTip({ ...base, rms: 4.256, rmsDate: "2024-03-12" })[2]).toBe("RMS noise 4.26 (2024-03-12)");
  expect(sectionTip({ ...base, rms: null })).toHaveLength(2);
  expect(sectionTip({ ...base, rms: 0 })).toHaveLength(2);
});

it("colours by age or noise with the Planning colours, grey without a reading", () => {
  const cell = { days: 12, rms: 9 };
  expect(cellColor("age", cell, DEFAULT_PREFS)).toBe(scrapingAgeStyle(12, DEFAULT_PREFS).backgroundColor);
  expect(cellColor("noise", cell, DEFAULT_PREFS)).toBe(rmsToColor(9, DEFAULT_PREFS));
  expect(cellColor("noise", { days: 1, rms: null }, DEFAULT_PREFS)).toBe("#9ca3af");
  expect(cellColor("noise", { days: 1, rms: 0 }, DEFAULT_PREFS)).toBe("#9ca3af");
});
