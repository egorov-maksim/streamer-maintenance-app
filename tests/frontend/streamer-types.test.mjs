import {
  describeTypeChange,
  pickTypeColor,
  validateTypeForm,
  streamersWithEvents,
  parseTypeSelectValue,
  parseEbFrontSelectValue,
  TYPE_PALETTE,
  TYPE_CHANGE_WARNING,
  buildTypeOptions,
  describeClearDeployment,
} from "../../public/js/streamer-types.js";

const WARNING = "Changing this streamer's type or front eBird recalculates its past distance, EB labels and channel ranges.";

describe("describeTypeChange", () => {
  it("returns null when the streamer has no events, even if something changed", () => {
    expect(describeTypeChange({ streamerTypeId: null, ebFront: null }, { streamerTypeId: 2, ebFront: true }, false)).toBeNull();
  });

  it("returns null when nothing changed", () => {
    expect(describeTypeChange({ streamerTypeId: 2, ebFront: false }, { streamerTypeId: 2, ebFront: false }, true)).toBeNull();
  });

  it("treats null and undefined as the same project default", () => {
    expect(describeTypeChange({}, { streamerTypeId: null, ebFront: null }, true)).toBeNull();
    expect(describeTypeChange(undefined, { streamerTypeId: undefined, ebFront: undefined }, true)).toBeNull();
  });

  it("returns the warning when the type changed and there are events", () => {
    expect(describeTypeChange({ streamerTypeId: null, ebFront: null }, { streamerTypeId: 3, ebFront: null }, true)).toBe(WARNING);
    expect(describeTypeChange({ streamerTypeId: 1 }, { streamerTypeId: 3 }, true)).toBe(WARNING);
  });

  it("returns the warning when only the front eBird setting changed", () => {
    expect(describeTypeChange({ streamerTypeId: 1, ebFront: null }, { streamerTypeId: 1, ebFront: false }, true)).toBe(WARNING);
    expect(describeTypeChange({ streamerTypeId: 1, ebFront: true }, { streamerTypeId: 1, ebFront: null }, true)).toBe(WARNING);
  });

  it("exports the warning text", () => {
    expect(TYPE_CHANGE_WARNING).toBe(WARNING);
  });
});

describe("pickTypeColor", () => {
  it("picks the first palette colour when there are no types", () => {
    expect(pickTypeColor([])).toBe(TYPE_PALETTE[0]);
  });

  it("skips colours used by other types", () => {
    expect(pickTypeColor([{ id: 1, color: TYPE_PALETTE[0] }, { id: 2, color: TYPE_PALETTE[2] }])).toBe(TYPE_PALETTE[1]);
  });

  it("ignores the type being edited", () => {
    expect(pickTypeColor([{ id: 1, color: TYPE_PALETTE[0] }], 1)).toBe(TYPE_PALETTE[0]);
  });

  it("falls back to the first colour when every colour is used", () => {
    const all = TYPE_PALETTE.map((color, i) => ({ id: i + 1, color }));
    expect(pickTypeColor(all)).toBe(TYPE_PALETTE[0]);
  });

  it("is the fixed server palette", () => {
    expect(TYPE_PALETTE).toEqual(["#1d4ed8", "#be185d", "#15803d", "#b45309", "#7c3aed", "#0e7490", "#b91c1c", "#4d7c0f"]);
  });
});

describe("validateTypeForm", () => {
  const good = { name: "GS1", sectionLength: "75", channelsPerSection: "6", moduleFrequency: "4", moduleFirstAfter: "1", color: "#1d4ed8" };

  it("accepts a valid form and returns numbers and a trimmed name", () => {
    const r = validateTypeForm({ ...good, name: "  GS1 " }, []);
    expect(r.ok).toBe(true);
    expect(r.value).toEqual({ name: "GS1", sectionLength: 75, channelsPerSection: 6, moduleFrequency: 4, moduleFirstAfter: 1, color: "#1d4ed8" });
  });

  it("rejects an empty or too long name", () => {
    expect(validateTypeForm({ ...good, name: "  " }, []).ok).toBe(false);
    expect(validateTypeForm({ ...good, name: "x".repeat(21) }, []).ok).toBe(false);
    expect(validateTypeForm({ ...good, name: "x".repeat(20) }, []).ok).toBe(true);
  });

  it("rejects < and > in the name like the server", () => {
    expect(validateTypeForm({ ...good, name: "<b>x</b>" }, []).ok).toBe(false);
  });

  it("rejects numbers below 1 or not whole", () => {
    for (const field of ["sectionLength", "channelsPerSection", "moduleFrequency", "moduleFirstAfter"]) {
      expect(validateTypeForm({ ...good, [field]: "0" }, []).ok).toBe(false);
      expect(validateTypeForm({ ...good, [field]: "2.5" }, []).ok).toBe(false);
      expect(validateTypeForm({ ...good, [field]: "" }, []).ok).toBe(false);
      expect(validateTypeForm({ ...good, [field]: "abc" }, []).ok).toBe(false);
    }
  });

  it("blocks a name equal to another type ignoring case", () => {
    const r = validateTypeForm({ ...good, name: "gs1" }, [{ id: 1, name: "GS1" }]);
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/GS1/);
  });

  it("allows keeping the name of the type being edited", () => {
    expect(validateTypeForm({ ...good, name: "gs1" }, [{ id: 1, name: "GS1" }], 1).ok).toBe(true);
  });

  it("rejects a colour outside the palette", () => {
    expect(validateTypeForm({ ...good, color: "#000000" }, []).ok).toBe(false);
  });
});

describe("streamersWithEvents", () => {
  it("collects streamer ids with events in the given project", () => {
    const events = [
      { projectNumber: "P1", streamerId: 3 },
      { projectNumber: "P1", streamerId: "5" },
      { projectNumber: "P2", streamerId: 7 },
      { projectNumber: null, streamerId: 8 },
    ];
    expect([...streamersWithEvents(events, "P1")].sort()).toEqual([3, 5]);
  });

  it("handles missing input", () => {
    expect(streamersWithEvents(null, "P1").size).toBe(0);
  });
});

describe("select value parsing", () => {
  it("parses the type select", () => {
    expect(parseTypeSelectValue("")).toBeNull();
    expect(parseTypeSelectValue("4")).toBe(4);
    expect(parseTypeSelectValue(undefined)).toBeNull();
  });

  it("parses the front eBird select", () => {
    expect(parseEbFrontSelectValue("")).toBeNull();
    expect(parseEbFrontSelectValue("true")).toBe(true);
    expect(parseEbFrontSelectValue("false")).toBe(false);
  });
});

describe("buildTypeOptions", () => {
  const types = [{ id: 1, name: "GS1" }, { id: 2, name: "GS2" }];

  it("lists project default then each type, selecting the stored id", () => {
    expect(buildTypeOptions(types, 2)).toEqual([
      { value: "", label: "Project default", selected: false },
      { value: "1", label: "GS1", selected: false },
      { value: "2", label: "GS2", selected: true },
    ]);
  });

  it("selects project default when no type is stored", () => {
    expect(buildTypeOptions(types, null)[0].selected).toBe(true);
    expect(buildTypeOptions(types, undefined).filter((o) => o.selected)).toHaveLength(1);
  });

  it("keeps an unknown stored id as a selected placeholder", () => {
    const opts = buildTypeOptions([], 7);
    expect(opts).toEqual([
      { value: "", label: "Project default", selected: false },
      { value: "7", label: "Type #7 (unavailable)", selected: true },
    ]);
  });
});

describe("describeClearDeployment", () => {
  it("warns when the streamer has a type or front eBird override and events", () => {
    expect(describeClearDeployment({ streamerTypeId: 2, ebFront: null }, true)).toBe(WARNING);
    expect(describeClearDeployment({ streamerTypeId: null, ebFront: false }, true)).toBe(WARNING);
  });

  it("says nothing without an override or without events", () => {
    expect(describeClearDeployment({ streamerTypeId: null, ebFront: null }, true)).toBeNull();
    expect(describeClearDeployment({ streamerTypeId: 2, ebFront: true }, false)).toBeNull();
    expect(describeClearDeployment(undefined, true)).toBeNull();
  });
});
