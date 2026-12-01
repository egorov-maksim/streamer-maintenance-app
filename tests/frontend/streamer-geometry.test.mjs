import {
  getStreamerGeometry,
  getChannelRange,
  getChannelRangeForSectionRange,
  getEBRangeForSectionRange,
  getEBRangeForEvent,
  eventDistance,
  getConfigForProject,
} from "../../public/js/streamer-utils.js";
import { computeStreamerTooltipData } from "../../public/js/streamer-tooltip.js";
import { setConfig, setProjects } from "../../public/js/state.js";

const gs2 = {
  typeId: 1,
  typeName: "GS2",
  color: "#ff0000",
  ebFront: false,
  sectionLength: 100,
  moduleFrequency: 3,
  moduleFirstAfter: 2,
  channelsPerSection: 8,
  sectionsPerCable: 20,
};

function baseConfig(extra = {}) {
  return {
    activeProjectNumber: "A",
    numCables: 3,
    sectionsPerCable: 20,
    sectionLength: 75,
    moduleFrequency: 4,
    moduleFirstAfter: 1,
    channelsPerSection: 6,
    ebFront: false,
    streamerGeometry: { 2: gs2 },
    ...extra,
  };
}

describe("streamer geometry lookups", () => {
  beforeEach(() => {
    setConfig(baseConfig());
    setProjects([{ projectNumber: "A", numCables: 3, sectionsPerCable: 20, sectionLength: 75, moduleFrequency: 4, moduleFirstAfter: 1, channelsPerSection: 6 }]);
  });
  afterEach(() => {
    setConfig(null);
    setProjects([]);
  });

  it("returns the typed geometry and builds a default one otherwise", () => {
    expect(getStreamerGeometry(2).typeName).toBe("GS2");
    const def = getStreamerGeometry(1);
    expect(def).toMatchObject({
      typeId: null, typeName: null, color: null, ebFront: false, sectionLength: 75,
      moduleFrequency: 4, moduleFirstAfter: 1, channelsPerSection: 6, sectionsPerCable: 20,
    });
  });

  it("formats channel ranges per streamer", () => {
    const cfg = baseConfig();
    expect(getChannelRangeForSectionRange(2, 2, cfg, 2)).toBe("Ch 17–24");
    expect(getChannelRangeForSectionRange(2, 2, cfg, 1)).toBe("Ch 13–18");
    expect(getChannelRangeForSectionRange(2, 2, cfg)).toBe("Ch 13–18");
    expect(getChannelRange(2, 2)).toBe("Ch 17–24");
    expect(getChannelRange(2)).toBe("Ch 13–18");
  });

  it("uses the streamer's section length for distance", () => {
    expect(eventDistance({ streamerId: 2, sectionIndexStart: 0, sectionIndexEnd: 2, projectNumber: "A" })).toBe(300);
    expect(eventDistance({ streamerId: 1, sectionIndexStart: 0, sectionIndexEnd: 2, projectNumber: "A" })).toBe(225);
  });

  it("computes EB ranges from the streamer's geometry", () => {
    const cfg = baseConfig();
    expect(getEBRangeForSectionRange(0, 1, cfg, 2)).toBe("EB01");
    expect(getEBRangeForSectionRange(4, 6, cfg, 2)).toBe("EB03 – EB02");
    expect(getEBRangeForSectionRange(0, 5, cfg, 1)).toBe(getEBRangeForSectionRange(0, 5, cfg));
    expect(getEBRangeForEvent({ streamerId: 2, projectNumber: "A", sectionIndexStart: 4, sectionIndexEnd: 6 }, cfg)).toBe("EB03 – EB02");
  });

  it("honours a streamer-level ebFront override", () => {
    const cfg = baseConfig({
      ebFront: true,
      streamerGeometry: { 2: { ...gs2, ebFront: false, moduleFrequency: 4, moduleFirstAfter: 1 } },
    });
    expect(getStreamerGeometry(2, cfg).ebFront).toBe(false);
    expect(getEBRangeForSectionRange(0, 0, cfg, 2)).toBe("EB01");
    expect(getEBRangeForSectionRange(0, 0, cfg, 1)).toBe("EB02 – EB01");
  });

  it("getConfigForProject carries moduleFirstAfter and geometry for the active project only", () => {
    setProjects([
      { projectNumber: "A", numCables: 3, sectionsPerCable: 20, sectionLength: 75, moduleFrequency: 4, moduleFirstAfter: 3, channelsPerSection: 6 },
      { projectNumber: "B", numCables: 3, sectionsPerCable: 20, sectionLength: 50, moduleFrequency: 4, channelsPerSection: 6 },
    ]);
    expect(getConfigForProject("A").moduleFirstAfter).toBe(3);
    expect(getConfigForProject("A").streamerGeometry[2].typeName).toBe("GS2");
    expect(getConfigForProject("B").moduleFirstAfter).toBe(1);
    expect(getConfigForProject("B").streamerGeometry).toBeUndefined();
    expect(eventDistance({ streamerId: 2, sectionIndexStart: 0, sectionIndexEnd: 0, projectNumber: "B" })).toBe(50);
  });
});

describe("getEBRangeForEvent for an event of an inactive project", () => {
  afterEach(() => {
    setConfig(null);
    setProjects([]);
  });

  it("uses that project's own module spacing and first-after", () => {
    const cfg = baseConfig({ activeProjectNumber: "NEW", moduleFrequency: 3, moduleFirstAfter: 2, streamerGeometry: {} });
    setConfig(cfg);
    setProjects([
      { projectNumber: "NEW", numCables: 3, sectionsPerCable: 20, sectionLength: 75, moduleFrequency: 3, moduleFirstAfter: 2, channelsPerSection: 6 },
      { projectNumber: "OLD", numCables: 3, sectionsPerCable: 20, sectionLength: 75, moduleFrequency: 4, moduleFirstAfter: 1, channelsPerSection: 6 },
    ]);
    // AS08-AS09 under OLD (every 4, first after 1): EBs after sections 5 and 9.
    expect(getEBRangeForEvent({ streamerId: 1, projectNumber: "OLD", sectionIndexStart: 7, sectionIndexEnd: 8 }, cfg)).toBe("EB03 – EB02");
  });
});

describe("computeStreamerTooltipData typeName", () => {
  it("returns the geometry type name or null", () => {
    const opts = { deployments: {}, lastCleaned: {}, streamerEvents: [] };
    expect(computeStreamerTooltipData(1, { ...opts, geometry: { typeName: "GS2" } }).typeName).toBe("GS2");
    expect(computeStreamerTooltipData(1, opts).typeName).toBeNull();
  });
});
