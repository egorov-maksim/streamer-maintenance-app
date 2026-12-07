import { createRequire } from "node:module";
import {
  getModuleLayout,
  countHeatmapColumnRows,
  shouldInsertModuleAfterSection,
  computeStretchFactors,
  buildStretchedTracks,
  stretchGeometryKey,
  groupStretchFactor,
  stretchedSpanUnits,
  stretchReferenceCoreRows,
  pdfStretchColumns,
  pdfCellBox,
  buildPdfModulePositions,
  pdfStripLabelY,
  pdfSeparatorY,
  pdfColumnSeparatorYs,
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

describe("stretchGeometryKey", () => {
  it("joins section length, EB spacing, first EB and front EB", () => {
    expect(stretchGeometryKey({ sectionLength: 75, moduleFrequency: 4, moduleFirstAfter: 1, ebFront: false, channelsPerSection: 6 }))
      .toBe("75|4|1|0");
    expect(stretchGeometryKey({ sectionLength: 100, moduleFrequency: 3, moduleFirstAfter: 2, ebFront: true })).toBe("100|3|2|1");
  });
});

describe("computeStretchFactors", () => {
  const GS1 = "75|4|1|0";
  const GS2 = "100|3|2|0";
  const gs1 = { id: 4, coreRows: 169, physicalLength: 134 * 75, geometryKey: GS1 };
  const gs2 = { id: 1, coreRows: 134, physicalLength: 100 * 100, geometryKey: GS2 };

  it("stretches GS2 (100 x 100 m) to the core length of GS1 (134 x 75 m)", () => {
    const factors = computeStretchFactors([gs1, gs2]);
    expect(factors.get(4)).toBe(1);
    expect(factors.get(1)).toBeCloseTo(169 / 134, 12);
  });

  it("keeps a much shorter streamer at factor 1", () => {
    const short = { id: 7, coreRows: 75, physicalLength: 60 * 75, geometryKey: GS1 };
    const shortOther = { id: 8, coreRows: 50, physicalLength: 40 * 100, geometryKey: GS2 };
    const factors = computeStretchFactors([gs2, gs1, short, shortOther]);
    expect(factors.get(7)).toBe(1);
    expect(factors.get(8)).toBe(1);
    expect(factors.get(1)).toBeCloseTo(169 / 134, 12);
    expect(factors.get(4)).toBe(1);
  });

  it("gives every streamer factor 1 when all are equal", () => {
    const columns = [1, 2, 3].map((id) => ({ id, coreRows: 169, physicalLength: 10050, geometryKey: GS1 }));
    const factors = computeStretchFactors(columns);
    expect([...factors.values()]).toEqual([1, 1, 1]);
  });

  it("never stretches streamers of the same geometry with a different section count", () => {
    const a = { id: 1, coreRows: 104 + 27, physicalLength: 104 * 75, geometryKey: GS1 };
    const b = { id: 2, coreRows: 107 + 28, physicalLength: 107 * 75, geometryKey: GS1 };
    const factors = computeStretchFactors([a, b]);
    expect(factors.get(1)).toBe(1);
    expect(factors.get(2)).toBe(1);
  });

  it("stretches only the differing geometry when same-type streamers differ in length", () => {
    const gs1Short = { id: 5, coreRows: 104 + 27, physicalLength: 104 * 75, geometryKey: GS1 };
    const factors = computeStretchFactors([gs1, gs1Short, gs2]);
    expect(factors.get(4)).toBe(1);
    expect(factors.get(5)).toBe(1);
    expect(factors.get(1)).toBeCloseTo(169 / 134, 12);
  });

  it("takes the streamer with the most core rows within tolerance of the longest as reference, so nothing shrinks", () => {
    const gs2Long = { id: 2, coreRows: 135, physicalLength: 101 * 100, geometryKey: GS2 };
    const factors = computeStretchFactors([gs2Long, gs1]);
    expect(factors.get(4)).toBe(1);
    expect(factors.get(2)).toBeCloseTo(169 / 135, 12);
    for (const f of factors.values()) expect(f).toBeGreaterThanOrEqual(1);
  });

  it("breaks a tie on core rows by input order", () => {
    const a = { id: 1, coreRows: 100, physicalLength: 1000, geometryKey: "a" };
    const b = { id: 2, coreRows: 100, physicalLength: 990, geometryKey: "b" };
    const c = { id: 3, coreRows: 80, physicalLength: 1000, geometryKey: "b" };
    const factors = computeStretchFactors([a, b, c]);
    expect(factors.get(1)).toBe(1);
    expect(factors.get(2)).toBe(1);
    expect(factors.get(3)).toBeCloseTo(100 / 80, 12);
  });

  it("treats exactly 5% shorter than the longest as comparable and 5.1% as not", () => {
    const ref = { id: 1, coreRows: 100, physicalLength: 1000, geometryKey: "ref" };
    const atLimit = { id: 2, coreRows: 80, physicalLength: 950, geometryKey: "other" };
    const beyond = { id: 3, coreRows: 80, physicalLength: 949, geometryKey: "other" };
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
      { id: 1, coreRows: 0, physicalLength: 0, geometryKey: "a" },
      { id: 2, coreRows: 10, physicalLength: 0, geometryKey: "b" },
    ]);
    expect(zeros.get(1)).toBe(1);
    expect(zeros.get(2)).toBe(1);
    const noRows = computeStretchFactors([
      { id: 1, coreRows: 10, physicalLength: 1000, geometryKey: "a" },
      { id: 2, coreRows: 0, physicalLength: 1000, geometryKey: "b" },
      { id: 3, coreRows: 8, physicalLength: NaN, geometryKey: "b" },
    ]);
    expect(noRows.get(2)).toBe(1);
    expect(noRows.get(3)).toBe(1);
  });
});

describe("stretchReferenceCoreRows", () => {
  it("is the most core rows among streamers within tolerance of the longest", () => {
    expect(stretchReferenceCoreRows([
      { coreRows: 135, physicalLength: 10100 },
      { coreRows: 169, physicalLength: 10050 },
      { coreRows: 200, physicalLength: 5000 },
    ])).toBe(169);
  });

  it("is 0 without valid columns", () => {
    expect(stretchReferenceCoreRows([])).toBe(0);
    expect(stretchReferenceCoreRows(null)).toBe(0);
    expect(stretchReferenceCoreRows([{ coreRows: 0, physicalLength: 0 }])).toBe(0);
  });
});

describe("groupStretchFactor", () => {
  const sections = { 1: 100, 2: 98, 3: 100, 4: 134, 7: 60 };
  const sectionsOf = (id) => sections[id];

  it("uses the streamer with the most sections as representative, scaled to the group's own core rows", () => {
    // Streamer 2 (98 sections) has another factor; the representative is 1 (100 sections, first of the tie).
    const factorById = new Map([[2, 1], [1, 169 / 134], [3, 169 / 134]]);
    const f = groupStretchFactor({ streamerIds: [2, 1, 3] }, { factorById, sectionsOf, groupCoreRows: 134, refCoreRows: 169 });
    expect(f).toBeCloseTo(169 / 134, 12);
    const unstretchedRep = new Map([[2, 1.3], [1, 1], [3, 1]]);
    expect(groupStretchFactor({ streamerIds: [2, 1, 3] }, { factorById: unstretchedRep, sectionsOf, groupCoreRows: 134, refCoreRows: 169 }))
      .toBe(1);
  });

  it("ends the channel column at the reference end even when its core rows differ from the representative's", () => {
    const factorById = new Map([[1, 169 / 134]]);
    const f = groupStretchFactor({ streamerIds: [1] }, { factorById, sectionsOf, groupCoreRows: 136, refCoreRows: 169 });
    expect(f * 136).toBeCloseTo(169, 12);
  });

  it("returns 1 when the representative is not stretched", () => {
    const factorById = new Map([[4, 1], [7, 1.2]]);
    expect(groupStretchFactor({ streamerIds: [7, 4] }, { factorById, sectionsOf, groupCoreRows: 169, refCoreRows: 169 })).toBe(1);
  });

  it("returns 1 for a group without streamers or without core rows", () => {
    const factorById = new Map([[1, 1.26]]);
    expect(groupStretchFactor({ streamerIds: [] }, { factorById, sectionsOf, groupCoreRows: 134, refCoreRows: 169 })).toBe(1);
    expect(groupStretchFactor({ streamerIds: [1] }, { factorById, sectionsOf, groupCoreRows: 0, refCoreRows: 169 })).toBe(1);
  });
});

describe("stretchedSpanUnits", () => {
  it("is the widest row in cell units: stretched core plus tails", () => {
    expect(stretchedSpanUnits([{ coreRows: 169, factor: 1 }, { coreRows: 134, factor: 169 / 134 }, { coreRows: 76, factor: 1 }], 5))
      .toBe(174);
  });

  it("equals the plain row count without stretch and is 0 for no rows", () => {
    expect(stretchedSpanUnits([{ coreRows: 135, factor: 1 }, { coreRows: 139, factor: 1 }], 0)).toBe(139);
    expect(stretchedSpanUnits([], 5)).toBe(0);
  });

  it("rounds away float noise so the cell width does not drop a pixel", () => {
    // 3 * (0.1 / 0.3 * 10) is 10.000000000000002 in floating point.
    expect(stretchedSpanUnits([{ coreRows: 3, factor: (0.1 / 0.3) * 10 }], 0)).toBe(10);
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

describe("PDF heatmap stretch", () => {
  const GS1 = { sectionLength: 75, moduleFrequency: 4, moduleFirstAfter: 1, ebFront: false };
  const GS2 = { sectionLength: 100, moduleFrequency: 3, moduleFirstAfter: 2, ebFront: false };

  describe("pdfStretchColumns", () => {
    it("uses sections-only core rows and sections x section length", () => {
      expect(pdfStretchColumns([{ id: 4, sections: 134, geometry: GS1 }])).toEqual([
        { id: 4, coreRows: 134, physicalLength: 134 * 75, geometryKey: "75|4|1|0" },
      ]);
    });

    it("gives GS1 134 factor 1 and GS2 100 factor 1.34", () => {
      const factors = computeStretchFactors(pdfStretchColumns([
        { id: 1, sections: 100, geometry: GS2 },
        { id: 4, sections: 134, geometry: GS1 },
      ]));
      expect(factors.get(4)).toBe(1);
      expect(factors.get(1)).toBeCloseTo(1.34, 12);
    });

    it("keeps same-geometry streamers of another section count at 1", () => {
      const factors = computeStretchFactors(pdfStretchColumns([
        { id: 1, sections: 134, geometry: GS1 },
        { id: 2, sections: 104, geometry: GS1 },
      ]));
      expect(factors.get(1)).toBe(1);
      expect(factors.get(2)).toBe(1);
    });

    it("keeps a 60-section streamer at 1 next to GS1 and GS2", () => {
      const factors = computeStretchFactors(pdfStretchColumns([
        { id: 1, sections: 100, geometry: GS2 },
        { id: 4, sections: 134, geometry: GS1 },
        { id: 7, sections: 60, geometry: GS1 },
      ]));
      expect(factors.get(7)).toBe(1);
      expect(factors.get(1)).toBeCloseTo(1.34, 12);
    });

    it("treats a missing section length as zero length", () => {
      const [column] = pdfStretchColumns([{ id: 1, sections: 10, geometry: {} }]);
      expect(column.physicalLength).toBe(0);
    });
  });

  describe("pdfCellBox", () => {
    const startY = 31.123;
    const cellHeight = 154.6 / 139;

    it("returns the old row formulas for factor 1", () => {
      for (const s of [0, 1, 59, 60, 133, 138]) {
        expect(pdfCellBox({ startY, cellHeight, sectionIndex: s, factor: 1, sections: 60 }))
          .toEqual({ y: startY + s * cellHeight, height: cellHeight });
      }
      expect(pdfCellBox({ startY, cellHeight, sectionIndex: 3 })).toEqual({ y: startY + 3 * cellHeight, height: cellHeight });
    });

    it("stretches cells so GS2 (100 sections) ends where GS1 (134) ends", () => {
      const factor = 134 / 100;
      const first = pdfCellBox({ startY, cellHeight, sectionIndex: 0, factor, sections: 100 });
      expect(first.y).toBe(startY);
      expect(first.height).toBeCloseTo(cellHeight * factor, 12);
      const last = pdfCellBox({ startY, cellHeight, sectionIndex: 99, factor, sections: 100 });
      const gs1Last = pdfCellBox({ startY, cellHeight, sectionIndex: 133, factor: 1, sections: 134 });
      expect(Math.abs(last.y + last.height - (gs1Last.y + gs1Last.height))).toBeLessThan(1e-9);
      expect(last.y + last.height).toBe(startY + 134 * cellHeight);
    });

    it("tiles stretched cells without gaps", () => {
      const factor = 134 / 100;
      for (let s = 0; s < 99; s++) {
        const a = pdfCellBox({ startY, cellHeight, sectionIndex: s, factor, sections: 100 });
        const b = pdfCellBox({ startY, cellHeight, sectionIndex: s + 1, factor, sections: 100 });
        expect(a.y + a.height).toBeCloseTo(b.y, 9);
      }
    });

    it("draws nothing for a stretched column's rows beyond its sections", () => {
      expect(pdfCellBox({ startY, cellHeight, sectionIndex: 100, factor: 1.34, sections: 100 })).toBeNull();
      expect(pdfCellBox({ startY, cellHeight, sectionIndex: 133, factor: 1.34, sections: 100 })).toBeNull();
    });
  });

  describe("pdfStripLabelY and pdfSeparatorY", () => {
    const startY = 31.123;
    const cellHeight = 154.6 / 139;

    it("match the old formulas for factor 1", () => {
      for (const a of [0, 3, 132, 133]) {
        const rowY = startY + a * cellHeight;
        expect(pdfStripLabelY({ startY, cellHeight, afterSection: a, factor: 1 })).toBe(rowY + cellHeight / 2 + 1);
        expect(pdfStripLabelY({ startY, cellHeight, afterSection: a })).toBe(rowY + cellHeight / 2 + 1);
        expect(pdfSeparatorY({ startY, cellHeight, afterSection: a, factor: 1 })).toBe(startY + (a + 1) * cellHeight);
      }
    });

    it("sit at the centre and bottom of the stretched cell", () => {
      const f = 1.34;
      const box = pdfCellBox({ startY, cellHeight, sectionIndex: 40, factor: f, sections: 100 });
      expect(pdfStripLabelY({ startY, cellHeight, afterSection: 40, factor: f })).toBeCloseTo(box.y + box.height / 2 + 1, 9);
      expect(pdfSeparatorY({ startY, cellHeight, afterSection: 40, factor: f })).toBeCloseTo(box.y + box.height, 9);
    });

    it("puts the closing EB of GS2 (100 sections) level with that of GS1 (134 sections)", () => {
      const gs2 = pdfStripLabelY({ startY, cellHeight, afterSection: 99, factor: 1.34 });
      const gs1 = pdfStripLabelY({ startY, cellHeight, afterSection: 133, factor: 1 });
      expect(Math.abs(gs2 - gs1)).toBeLessThan(cellHeight * 0.34 / 2 + 1e-9);
    });
  });

  describe("pdfColumnSeparatorYs", () => {
    const startY = 30;
    const cellHeight = 2;
    const gs1 = { moduleFrequency: 4, moduleFirstAfter: 1, ebFront: false };
    const gs2 = { moduleFrequency: 4, moduleFirstAfter: 1, ebFront: false };

    it("matches the page-wide separators of buildPdfModulePositions for an unstretched column", () => {
      const { separatorRows } = buildPdfModulePositions({ moduleFreq: 4, maxSections: 134, totalSections: 139 });
      const ys = pdfColumnSeparatorYs({ startY, cellHeight, geometry: gs1, sections: 134 });
      expect(ys).toEqual(separatorRows.map((a) => pdfSeparatorY({ startY, cellHeight, afterSection: a })));
    });

    it("puts a stretched GS2 column's lines on its own stretched cell boundaries", () => {
      const ys = pdfColumnSeparatorYs({ startY, cellHeight, geometry: gs2, sections: 100, factor: 1.34 });
      // EB02 follows AS05 (index 4): bottom of the fifth stretched cell.
      const box = pdfCellBox({ startY, cellHeight, sectionIndex: 4, factor: 1.34, sections: 100 });
      expect(ys[0]).toBeCloseTo(box.y + box.height, 9);
      for (const y of ys) expect(y).toBeLessThanOrEqual(startY + 134 * cellHeight + 1e-9);
    });

    it("follows the column's own EB spacing and front eBird", () => {
      const ys = pdfColumnSeparatorYs({ startY, cellHeight, geometry: { moduleFrequency: 3, moduleFirstAfter: 1, ebFront: true }, sections: 20 });
      const { separatorRows } = buildPdfModulePositions({ moduleFreq: 3, maxSections: 20, totalSections: 20, ebFront: true });
      expect(ys).toEqual(separatorRows.map((a) => pdfSeparatorY({ startY, cellHeight, afterSection: a })));
    });
  });
});
