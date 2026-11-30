const { getModuleLayout, calculateEBRange, countEBModules } = require("../utils/eb");

const positions = (layout) => layout.map((m) => m.afterSection + 1);

describe("EB layout firstAfter", () => {
  test("GS1 134/4/first 0", () => {
    const layout = getModuleLayout(134, 4, false, 0);
    const expected = [];
    for (let p = 1; p < 134; p += 4) expected.push(p);
    expected.push(134);
    expect(positions(layout)).toEqual(expected);
    expect(layout).toHaveLength(35);
  });

  test("GS2 100/3/first 1", () => {
    const layout = getModuleLayout(100, 3, false, 1);
    const expected = [];
    for (let p = 2; p < 100; p += 3) expected.push(p);
    expected.push(100);
    expect(positions(layout)).toEqual(expected);
    expect(layout).toHaveLength(34);
  });

  test("firstAfter 0 equals the 3-argument call", () => {
    for (let s = 1; s <= 60; s++) {
      for (let f = 1; f <= 7; f++) {
        for (const flag of [false, true]) {
          expect(getModuleLayout(s, f, flag, 0)).toEqual(getModuleLayout(s, f, flag));
        }
      }
    }
  });

  test("front eBird with GS2", () => {
    const layout = getModuleLayout(100, 3, true, 1);
    expect(layout[0]).toEqual({ num: 1, afterSection: -1, kind: "front" });
    expect(layout[1]).toEqual({ num: 2, afterSection: 1, kind: "first" });
    expect(layout).toHaveLength(35);
  });

  test("closing equal to a regular position gives one EB", () => {
    expect(getModuleLayout(10, 3, false, 0)).toHaveLength(4);
  });

  test("firstAfter past the last section is clamped", () => {
    const layout = getModuleLayout(3, 4, false, 10);
    expect(layout).toHaveLength(1);
    expect(layout[0].afterSection).toBe(2);
  });

  test("calculateEBRange with moduleFirstAfter 2", () => {
    const config = { sectionsPerCable: 100, moduleFrequency: 3, moduleFirstAfter: 2, ebFront: false };
    expect(calculateEBRange(0, 1, config)).toBe("EB01");
    expect(calculateEBRange(0, 2, config)).toBe("EB02 - EB01");
    expect(calculateEBRange(2, 3, config)).toBe("EB02 - EB01");
  });

  test("countEBModules with firstAfter", () => {
    expect(countEBModules(100, 3, false, 1)).toBe(34);
  });
});
