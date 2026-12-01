import { buildChannelRefRows, groupLayouts, layoutKey } from "../../public/js/heatmap-layout.js";

const geo = (over = {}) => ({
  typeId: null,
  typeName: null,
  color: null,
  ebFront: false,
  sectionLength: 100,
  moduleFrequency: 4,
  moduleFirstAfter: 1,
  channelsPerSection: 8,
  sectionsPerCable: 107,
  ...over,
});

describe("buildChannelRefRows", () => {
  const base = { sectionCount: 100, moduleFreq: 3, firstAfter: 1, ebFront: false, channelsPerSection: 8, tailSections: 0 };

  it("lists sections and modules in cable order", () => {
    const rows = buildChannelRefRows(base);
    expect(rows).toHaveLength(134);
    expect(rows[0]).toMatchObject({ kind: "section", text: "1-8", title: "Channels 1–8" });
    expect(rows[1]).toMatchObject({ kind: "section", text: "9-16" });
    expect(rows[2]).toMatchObject({ kind: "module", text: "—" });
    expect(rows[3]).toMatchObject({ kind: "section", text: "17-24" });
  });

  it("puts a front row first when ebFront is on", () => {
    const rows = buildChannelRefRows({ ...base, ebFront: true });
    expect(rows[0]).toMatchObject({ kind: "front", text: "—" });
    expect(rows).toHaveLength(135);
  });

  it("ends with tail rows", () => {
    const rows = buildChannelRefRows({ ...base, tailSections: 5 });
    expect(rows).toHaveLength(139);
    for (const row of rows.slice(-5)) {
      expect(row).toMatchObject({ kind: "tail", text: "---", title: "Tail Section (no channels)" });
    }
    expect(rows[rows.length - 6].kind).not.toBe("tail");
  });
});

describe("layoutKey", () => {
  it("joins channels, frequency, 1-based first-after and front flag", () => {
    expect(layoutKey(geo({ channelsPerSection: 8, moduleFrequency: 3, moduleFirstAfter: 2, ebFront: true }))).toBe("8|3|2|true");
  });
});

describe("groupLayouts", () => {
  const gs1 = geo({ typeName: "GS1" });
  const gs2 = geo({ typeId: 2, typeName: "GS2", moduleFrequency: 3, moduleFirstAfter: 2, sectionsPerCable: 100 });
  const def = geo();

  it("returns the default layout first, then others, with labels", () => {
    const groups = groupLayouts(
      [
        { streamerId: 1, geometry: gs2 },
        { streamerId: 2, geometry: def },
        { streamerId: 3, geometry: gs2 },
      ],
      def
    );
    expect(groups.map((g) => g.label)).toEqual(["CH", "CH GS2"]);
    expect(groups[0].streamerIds).toEqual([2]);
    expect(groups[1].streamerIds).toEqual([1, 3]);
  });

  it("yields one entry when only GS2 streamers exist", () => {
    const groups = groupLayouts(
      [1, 2, 3].map((streamerId) => ({ streamerId, geometry: gs2 })),
      def
    );
    expect(groups).toHaveLength(1);
    expect(groups[0].label).toBe("CH GS2");
  });

  it("uses the largest sectionsPerCable as sectionCount", () => {
    const groups = groupLayouts(
      [
        { streamerId: 1, geometry: geo({ sectionsPerCable: 90 }) },
        { streamerId: 2, geometry: geo({ sectionsPerCable: 107 }) },
      ],
      def
    );
    expect(groups).toHaveLength(1);
    expect(groups[0].sectionCount).toBe(107);
  });

  it("marks front eBird when only that differs from the project default", () => {
    const a = geo({ typeName: "GS2", moduleFrequency: 3, moduleFirstAfter: 2 });
    const b = { ...a, ebFront: true };
    const groups = groupLayouts(
      [
        { streamerId: 1, geometry: a },
        { streamerId: 2, geometry: b },
      ],
      def
    );
    expect(groups.map((g) => g.label).sort()).toEqual(["CH GS2", "CH GS2 (front eBird)"]);
  });

  it("marks no front eBird when the project default has it on", () => {
    const frontDef = geo({ ebFront: true });
    const typed = geo({ typeName: "GS2", ebFront: false });
    const groups = groupLayouts([{ streamerId: 1, geometry: typed }], frontDef);
    expect(groups[0].label).toBe("CH GS2 (no front eBird)");
  });

  it("falls back to CH default for untyped streamers with a different layout", () => {
    const odd = geo({ moduleFrequency: 5 });
    const groups = groupLayouts([{ streamerId: 1, geometry: odd }], def);
    expect(groups[0].label).toBe("CH default");
  });

  it("returns one CH entry when there are no types", () => {
    const groups = groupLayouts(
      [1, 2].map((streamerId) => ({ streamerId, geometry: def })),
      def
    );
    expect(groups).toHaveLength(1);
    expect(groups[0].label).toBe("CH");
  });
});
