import { daysSince, rowWidths, sectionTip } from "../../public/js/overview-heatmap.js";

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
