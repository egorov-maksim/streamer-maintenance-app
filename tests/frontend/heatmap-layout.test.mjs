import { createRequire } from "node:module";
import {
  getModuleLayout,
  countHeatmapColumnRows,
  shouldInsertModuleAfterSection,
  computeStretchFactors,
  buildStretchedTracks,
} from "../../public/js/heatmap-layout.js";

const require = createRequire(import.meta.url);
const { getModuleLayout: backendGetModuleLayout } = require("../../backend/utils/eb.js");

// Frozen copy of countHeatmapColumnRows as of commit d9e0c5d (before front eBird).
// Deliberate pin: the flag-off result must never drift from today's values.
function legacyCountHeatmapColumnRows(sectionCount, moduleFreq, tailSections) {
  const shouldInsert = (sectionNumber) => {
    if (sectionNumber === 1) return true;
    if (sectionNumber === sectionCount) return true;
    return sectionNumber > 1 && (sectionNumber - 1) % moduleFreq === 0;
  };
  let count = 0;
  for (let s = 0; s < sectionCount; s++) {
    count++;
    if (shouldInsert(s + 1)) count++;
  }
  count += tailSections;
  return count;
}

describe("getModuleLayout", () => {
  it("deep-equals the backend layout for sections 1..40, freq 1..6, flag on and off", () => {
    for (let sections = 1; sections <= 40; sections++) {
      for (let freq = 1; freq <= 6; freq++) {
        for (const flag of [false, true]) {
          expect(getModuleLayout(sections, freq, flag)).toEqual(backendGetModuleLayout(sections, freq, flag));
        }
      }
    }
  });

  it("deep-equals the backend with firstAfter 0..3 (sections 1..40, freq 1..6, flag on and off)", () => {
    for (let sections = 1; sections <= 40; sections++) {
      for (let freq = 1; freq <= 6; freq++) {
        for (const flag of [false, true]) {
          for (let firstAfter = 0; firstAfter <= 3; firstAfter++) {
            expect(getModuleLayout(sections, freq, flag, firstAfter)).toEqual(
              backendGetModuleLayout(sections, freq, flag, firstAfter)
            );
          }
        }
      }
    }
  });

  it("matches the backend for out-of-range and odd firstAfter", () => {
    for (const firstAfter of [-5, 99, 1.7, NaN, undefined, "2"]) {
      expect(getModuleLayout(10, 3, false, firstAfter)).toEqual(backendGetModuleLayout(10, 3, false, firstAfter));
    }
  });

  it("matches the backend for degenerate input", () => {
    for (const sections of [0, -3, NaN, undefined, "x"]) {
      expect(getModuleLayout(sections, 4, true)).toEqual(backendGetModuleLayout(sections, 4, true));
    }
    for (const freq of [0, -1, 2.5, undefined, null, NaN]) {
      expect(getModuleLayout(10, freq)).toEqual(backendGetModuleLayout(10, freq));
    }
  });

  it("places the front EB directly before AS01 when the flag is on", () => {
    const layout = getModuleLayout(10, 4, true);
    expect(layout[0]).toEqual({ num: 1, afterSection: -1, kind: "front" });
    expect(layout[1]).toEqual({ num: 2, afterSection: 0, kind: "first" });
  });

  it("matches the sequential renderer numbering", () => {
    for (let count = 1; count <= 40; count++) {
      for (let freq = 1; freq <= 6; freq++) {
        for (const flag of [false, true]) {
          const nums = [];
          let n = flag ? 1 : 0;
          if (flag) nums.push(1);
          for (let s = 0; s < count; s++) {
            if (shouldInsertModuleAfterSection(s + 1, count, freq)) nums.push(++n);
          }
          expect(getModuleLayout(count, freq, flag).map((m) => m.num)).toEqual(nums);
        }
      }
    }
  });
});

describe("shouldInsertModuleAfterSection with firstAfter", () => {
  it("follows the layout for every input", () => {
    for (let count = 1; count <= 20; count++) {
      for (let freq = 1; freq <= 5; freq++) {
        for (let firstAfter = 0; firstAfter <= 3; firstAfter++) {
          const afters = new Set(getModuleLayout(count, freq, false, firstAfter).map((m) => m.afterSection));
          for (let n = 1; n <= count; n++) {
            expect(shouldInsertModuleAfterSection(n, count, freq, firstAfter)).toBe(afters.has(n - 1));
          }
        }
      }
    }
  });

  it("with firstAfter 0 equals the frozen legacy rule", () => {
    for (let count = 1; count <= 40; count++) {
      for (let freq = 1; freq <= 6; freq++) {
        for (let n = 1; n <= count; n++) {
          const legacy = n === 1 || n === count || (n > 1 && (n - 1) % freq === 0);
          expect(shouldInsertModuleAfterSection(n, count, freq)).toBe(legacy);
        }
      }
    }
  });
});

describe("countHeatmapColumnRows", () => {
  it("counts GS1 and GS2 style layouts", () => {
    expect(countHeatmapColumnRows(134, 4, 0)).toBe(134 + 35);
    expect(countHeatmapColumnRows(100, 3, 0, false, 1)).toBe(134);
  });

  it("keeps today's value for 107 sections, freq 4", () => {
    expect(countHeatmapColumnRows(107, 4, 0)).toBe(legacyCountHeatmapColumnRows(107, 4, 0));
    expect(countHeatmapColumnRows(107, 4, 0, true)).toBe(countHeatmapColumnRows(107, 4, 0) + 1);
  });

  it("equals the frozen implementation with the flag off and is one more with it on", () => {
    for (let count = 1; count <= 40; count++) {
      for (let freq = 1; freq <= 6; freq++) {
        for (const tail of [0, 5]) {
          const legacy = legacyCountHeatmapColumnRows(count, freq, tail);
          expect(countHeatmapColumnRows(count, freq, tail)).toBe(legacy);
          expect(countHeatmapColumnRows(count, freq, tail, false)).toBe(legacy);
          expect(countHeatmapColumnRows(count, freq, tail, true)).toBe(legacy + 1);
        }
      }
    }
  });
});

describe("computeStretchFactors", () => {
  const gs1 = { id: 4, coreRows: 169, physicalLength: 134 * 75 };
  const gs2 = { id: 1, coreRows: 134, physicalLength: 100 * 100 };

  it("stretches GS2 (100 x 100 m) to the core length of GS1 (134 x 75 m)", () => {
    const factors = computeStretchFactors([gs1, gs2]);
    expect(factors.get(4)).toBe(1);
    expect(factors.get(1)).toBeCloseTo(169 / 134, 12);
  });

  it("keeps a much shorter streamer at factor 1", () => {
    const short = { id: 7, coreRows: 75, physicalLength: 60 * 75 };
    const factors = computeStretchFactors([gs2, gs1, short]);
    expect(factors.get(7)).toBe(1);
    expect(factors.get(1)).toBeCloseTo(169 / 134, 12);
    expect(factors.get(4)).toBe(1);
  });

  it("gives every streamer factor 1 when all are equal", () => {
    const columns = [1, 2, 3].map((id) => ({ id, coreRows: 169, physicalLength: 10050 }));
    const factors = computeStretchFactors(columns);
    expect([...factors.values()]).toEqual([1, 1, 1]);
  });

  it("chooses the reference by physical length even when it has fewer rows", () => {
    const longer = { id: 2, coreRows: 135, physicalLength: 101 * 100 };
    const factors = computeStretchFactors([gs1, longer]);
    expect(factors.get(2)).toBe(1);
    expect(factors.get(4)).toBeCloseTo(135 / 169, 12);
  });

  it("treats exactly 5% shorter as comparable and 5.1% as not", () => {
    const ref = { id: 1, coreRows: 100, physicalLength: 1000 };
    const atLimit = { id: 2, coreRows: 80, physicalLength: 950 };
    const beyond = { id: 3, coreRows: 80, physicalLength: 949 };
    const factors = computeStretchFactors([ref, atLimit, beyond]);
    expect(factors.get(2)).toBeCloseTo(100 / 80, 12);
    expect(factors.get(3)).toBe(1);
  });

  it("honours a custom tolerance", () => {
    const factors = computeStretchFactors([gs1, gs2], 0);
    expect(factors.get(1)).toBe(1);
  });

  it("returns factor 1 for degenerate input", () => {
    expect(computeStretchFactors([]).size).toBe(0);
    expect(computeStretchFactors(null).size).toBe(0);
    const zeros = computeStretchFactors([
      { id: 1, coreRows: 0, physicalLength: 0 },
      { id: 2, coreRows: 10, physicalLength: 0 },
    ]);
    expect(zeros.get(1)).toBe(1);
    expect(zeros.get(2)).toBe(1);
    const noRows = computeStretchFactors([
      { id: 1, coreRows: 10, physicalLength: 1000 },
      { id: 2, coreRows: 0, physicalLength: 1000 },
      { id: 3, coreRows: 8, physicalLength: NaN },
    ]);
    expect(noRows.get(2)).toBe(1);
    expect(noRows.get(3)).toBe(1);
  });
});

describe("buildStretchedTracks", () => {
  const parse = (template) => {
    // Expands "repeat(n, Xpx)" and plain "Xpx" tokens into an array of numbers.
    const sizes = [];
    const re = /repeat\((\d+),\s*([\d.]+)px\)|([\d.]+)px/g;
    let m;
    while ((m = re.exec(template))) {
      if (m[1]) for (let i = 0; i < Number(m[1]); i++) sizes.push(Number(m[2]));
      else sizes.push(Number(m[3]));
    }
    return sizes;
  };

  it("returns today's template unchanged for factor 1", () => {
    expect(buildStretchedTracks({ coreRows: 164, tailRows: 5, factor: 1, cell: "32px", cellPx: 32, gap: 4 }))
      .toBe("repeat(169, 32px)");
    expect(buildStretchedTracks({ coreRows: 100, tailRows: 0, factor: 1, cell: "32px", cellPx: 32, gap: 4, minRows: 169 }))
      .toBe("repeat(169, 32px)");
  });

  it("ends the stretched core exactly where the reference core ends, tails at normal size", () => {
    const template = buildStretchedTracks({ coreRows: 134, tailRows: 5, factor: 169 / 134, cell: "32px", cellPx: 32, gap: 4 });
    const sizes = parse(template);
    expect(sizes).toHaveLength(139);
    const core = sizes.slice(0, 134);
    const coreSpan = core.reduce((a, b) => a + b, 0) + 133 * 4;
    expect(coreSpan).toBeCloseTo(169 * 32 + 168 * 4, 6);
    expect(sizes.slice(134)).toEqual([32, 32, 32, 32, 32]);
    for (const size of core) expect(size).toBeGreaterThan(40);
    for (const size of core) expect(size).toBeLessThan(42);
    // Track sizes are whole 1/64 px so the browser does not round them.
    for (const size of core) expect(Number.isInteger(size * 64)).toBe(true);
  });

  it("keeps a non-px tail token for the horizontal layout", () => {
    const template = buildStretchedTracks({ coreRows: 10, tailRows: 2, factor: 1.5, cell: "var(--hm-cell-w, 52px)", cellPx: 6, gap: 1 });
    expect(template.endsWith("repeat(2, var(--hm-cell-w, 52px))")).toBe(true);
    const sizes = parse(template.replace(/repeat\(2, var\(--hm-cell-w, 52px\)\)/, ""));
    const span = sizes.reduce((a, b) => a + b, 0) + 9 * 1;
    expect(span).toBeCloseTo(15 * 6 + 14 * 1, 6);
  });
});
