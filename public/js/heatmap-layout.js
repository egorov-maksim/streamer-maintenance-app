/**
 * Shared helpers for computing per-streamer heatmap grid dimensions.
 * Centralises the "how many grid cells does this streamer column/row need?" logic
 * so vertical, horizontal and planning heatmaps all stay in sync when streamer
 * lengths differ via sectionsPerCableOverrides.
 */

/**
 * Counts the total number of grid rows (or columns in horizontal mode) that a
 * single streamer occupies: one cell per active section, plus one cell per EB
 * module insertion, plus one cell per tail section.
 * Used to set gridTemplateRows / gridTemplateColumns per streamer so shorter
 * streamers do not carry silent inactive-placeholder rows before their tails.
 *
 * @param {number} sectionCount  - active sections for this streamer
 * @param {number} moduleFreq    - EB module insertion frequency
 * @param {number} tailSections  - number of tail sections (0 when useRopeForTail)
 * @param {boolean} [ebFront=false] - project has an extra EB in front of the first section
 * @param {number} [firstAfter=0] - 0-based section the first regular EB follows
 * @returns {number}
 */
export function countHeatmapColumnRows(sectionCount, moduleFreq, tailSections, ebFront = false, firstAfter = 0) {
  const modules = getModuleLayout(sectionCount, moduleFreq, ebFront, firstAfter).length;
  return Math.max(0, Number(sectionCount) || 0) + modules + tailSections;
}

/**
 * Decides whether an EB module cell follows a given section, through the one rule in getModuleLayout.
 *
 * @param {number} sectionNumber - 1-based section position within this streamer
 * @param {number} sectionCount  - total active sections for this streamer
 * @param {number} moduleFreq    - sections between regular EB placements (e.g. 4)
 * @param {number} [firstAfter=0] - 0-based section the first regular EB follows
 * @returns {boolean}
 */
export function shouldInsertModuleAfterSection(sectionNumber, sectionCount, moduleFreq, firstAfter = 0) {
  return getModuleLayout(sectionCount, moduleFreq, false, firstAfter).some(
    (module) => module.afterSection === sectionNumber - 1
  );
}

/**
 * The one EB placement rule, ported from backend/utils/eb.js (the two must return equal output).
 * Returns the EB modules of a streamer in cable order, numbered from 1. Flag off: one at AS01
 * (afterSection 0), one every moduleFreq sections, and a closing one on the last section when it
 * has none. Flag on: an extra EB01 directly in front of AS01 (afterSection -1), everything else
 * one number higher.
 *
 * @param {number} sectionCount - active sections on this streamer
 * @param {number} moduleFreq - sections between regular EB placements (4 when not a positive integer)
 * @param {boolean} [ebFront=false] - project has an EB in front of AS01
 * @param {number} [firstAfter=0] - 0-based section the first regular EB follows (clamped to 0..sections-1)
 * @returns {Array<{num: number, afterSection: number, kind: "front"|"first"|"regular"|"closing"}>}
 */
export function getModuleLayout(sectionCount, moduleFreq, ebFront = false, firstAfter = 0) {
  const sections = Number(sectionCount);
  if (!Number.isFinite(sections) || sections < 1) return [];
  const freq = Number.isInteger(moduleFreq) && moduleFreq > 0 ? moduleFreq : 4;

  const rawFirst = Number.isFinite(Number(firstAfter)) ? Math.floor(Number(firstAfter)) : 0;
  const first = Math.max(0, Math.min(rawFirst, sections - 1));

  const placed = [];
  if (ebFront) placed.push({ afterSection: -1, kind: "front" });
  placed.push({ afterSection: first, kind: "first" });
  for (let section = first + freq; section < sections; section += freq) {
    placed.push({ afterSection: section, kind: "regular" });
  }
  if (placed[placed.length - 1].afterSection !== sections - 1) {
    placed.push({ afterSection: sections - 1, kind: "closing" });
  }
  return placed.map((module, index) => ({ num: index + 1, ...module }));
}

/**
 * EB numbers and separator rows for the PDF heatmaps (right-hand EB labels and bold lines).
 * Numbers and positions come from getModuleLayout, so the closing EB carries the same number as on
 * the heatmap (before the fix the PDF used floor((maxSections - 1) / moduleFreq) + 1 for it, which
 * was one lower whenever the last section is not a regular EB position). The front EB has no row of
 * its own; its number is returned as frontModuleNum so the PDF can label it above the first row.
 *
 * @param {Object} opts
 * @param {number} opts.moduleFreq - sections between regular EB placements
 * @param {number} opts.maxSections - largest active section count over all streamers
 * @param {number} opts.totalSections - rows on the page (max sections plus tails)
 * @param {boolean} [opts.ebFront=false] - project has an EB in front of AS01
 * @param {number} [opts.firstAfter=0] - 0-based section the first regular EB follows
 * @returns {{modulesBySection: Array<number|null>, separatorRows: number[], frontModuleNum: number|null}}
 */
export function buildPdfModulePositions({ moduleFreq, maxSections, totalSections, ebFront = false, firstAfter = 0 }) {
  const modulesBySection = Array.from({ length: totalSections }, () => null);
  const separatorRows = [];
  let frontModuleNum = null;

  for (const module of getModuleLayout(maxSections, moduleFreq, ebFront, firstAfter)) {
    if (module.afterSection < 0) {
      frontModuleNum = module.num;
      continue;
    }
    if (module.afterSection < totalSections) modulesBySection[module.afterSection] = module.num;
    if (module.num % 2 === 0 && module.kind !== "closing") separatorRows.push(module.afterSection);
  }
  return { modulesBySection, separatorRows, frontModuleNum };
}

/**
 * Key identifying a streamer's cable layout (channel columns plus EB placement).
 * moduleFirstAfter is the 1-based value from the geometry.
 *
 * @param {Object} g - streamer geometry from /api/config streamerGeometry
 * @returns {string}
 */
export function layoutKey(g) {
  return `${g.channelsPerSection}|${g.moduleFrequency}|${g.moduleFirstAfter}|${Boolean(g.ebFront)}`;
}

/**
 * Groups streamers by distinct layout for the channel reference columns. The project-default layout
 * comes first when any streamer uses it.
 *
 * @param {Array<{streamerId: number, geometry: Object}>} entries
 * @param {Object} defaultGeometry - geometry of the project defaults
 * @returns {Array<{key: string, label: string, geometry: Object, sectionCount: number, streamerIds: number[]}>}
 */
export function groupLayouts(entries, defaultGeometry) {
  const defaultKey = layoutKey(defaultGeometry);
  const groups = new Map();
  for (const { streamerId, geometry } of entries) {
    const key = layoutKey(geometry);
    let group = groups.get(key);
    if (!group) {
      let label = "CH";
      if (key !== defaultKey) {
        label = `CH ${geometry.typeName || "default"}`;
        if (Boolean(geometry.ebFront) !== Boolean(defaultGeometry.ebFront)) {
          label += geometry.ebFront ? " (front eBird)" : " (no front eBird)";
        }
      }
      group = { key, label, geometry, sectionCount: 0, streamerIds: [] };
      groups.set(key, group);
    }
    group.sectionCount = Math.max(group.sectionCount, Number(geometry.sectionsPerCable) || 0);
    group.streamerIds.push(streamerId);
  }
  const list = [...groups.values()];
  const defaultIndex = list.findIndex((group) => group.key === defaultKey);
  if (defaultIndex > 0) list.unshift(...list.splice(defaultIndex, 1));
  return list;
}

/**
 * Stretch factors that line up the end of each streamer's core cells (sections and EBs, no tails)
 * on the heatmap. The reference is the streamer with the greatest physical length; its core keeps
 * the normal cell size. A streamer whose physical length is within `tolerance` of the reference's
 * (e.g. a GS2 of 100 x 100 m next to a GS1 of 134 x 75 m) gets refCoreRows / coreRows, so its last
 * EB ends where the reference's does. Every other streamer (a much shorter override) keeps 1.
 *
 * @param {Array<{id: *, coreRows: number, physicalLength: number}>} columns
 * @param {number} [tolerance=0.05] - largest relative length difference still stretched
 * @returns {Map<*, number>} factor per id (1 for the reference, non-comparable or degenerate input)
 */
export function computeStretchFactors(columns, tolerance = 0.05) {
  const factors = new Map();
  const list = Array.isArray(columns) ? columns : [];
  for (const column of list) factors.set(column.id, 1);

  const valid = list.filter(
    (c) => Number.isFinite(c.coreRows) && c.coreRows > 0 && Number.isFinite(c.physicalLength) && c.physicalLength > 0
  );
  if (valid.length === 0) return factors;

  const ref = valid.reduce((best, c) => (c.physicalLength > best.physicalLength ? c : best));
  for (const column of valid) {
    // Small epsilon so a difference of exactly `tolerance` counts despite float rounding.
    const diff = Math.abs(column.physicalLength - ref.physicalLength) / ref.physicalLength;
    if (diff <= tolerance + 1e-9) factors.set(column.id, ref.coreRows / column.coreRows);
  }
  return factors;
}

/**
 * Grid track list for one heatmap column (vertical) or row (horizontal): the core tracks
 * stretched by `factor`, then the tail tracks at the normal size. The stretch applies to the
 * cell pitch (cell + gap), so the stretched core spans exactly factor x the normal core. Core
 * tracks are whole 1/64 px (the browser's layout unit) and the last one takes the remainder, so
 * the closing EB ends at the same pixel as the reference's.
 * With factor 1 the result is today's `repeat(n, cell)`, padded to `minRows` tracks.
 *
 * @param {Object} opts
 * @param {number} opts.coreRows - section + EB tracks
 * @param {number} opts.tailRows - tail tracks (never stretched)
 * @param {number} opts.factor - stretch factor from computeStretchFactors
 * @param {string} opts.cell - normal track size as CSS, e.g. "32px" or "var(--hm-cell-w, 52px)"
 * @param {number} opts.cellPx - normal track size in px
 * @param {number} opts.gap - gap between tracks in px
 * @param {number} [opts.minRows=0] - pad an unstretched list to this many tracks
 * @returns {string}
 */
export function buildStretchedTracks({ coreRows, tailRows, factor, cell, cellPx, gap, minRows = 0 }) {
  if (!(coreRows > 0) || !Number.isFinite(factor) || factor <= 0 || factor === 1) {
    return `repeat(${Math.max(Math.max(0, coreRows) + tailRows, minRows)}, ${cell})`;
  }
  const toUnit = (px) => Math.round(px * 64) / 64;
  const pitch = cellPx + gap;
  const coreSpan = factor * coreRows * pitch - gap;
  const size = Math.max(0, toUnit(factor * pitch - gap));
  const last = toUnit(coreSpan - (coreRows - 1) * (size + gap));
  const parts = [];
  if (coreRows > 1) parts.push(`repeat(${coreRows - 1}, ${size}px)`);
  parts.push(`${last}px`);
  if (tailRows > 0) parts.push(`repeat(${tailRows}, ${cell})`);
  return parts.join(" ");
}

/** Width in mm of one EB label strip on the PDF heatmap pages. */
export const PDF_EB_STRIP_WIDTH = 18;

/**
 * EB label strips for the PDF heatmap pages, one per layout group (see groupLayouts). The first strip
 * is the one drawn with bold separators; every further strip is label-only and sits one
 * PDF_EB_STRIP_WIDTH further right, headed by the group's type name (label without the "CH " prefix).
 *
 * @param {Array<{label: string, geometry: Object, sectionCount: number}>} groups
 * @param {number} totalSections - rows of the PDF grid (sections + tails)
 * @returns {Array<{header: string, offsetX: number, modulesBySection: Array<number|null>, separatorRows: number[], frontModuleNum: number|null}>}
 */
export function buildPdfLayoutStrips(groups, totalSections) {
  return groups.map((group, index) => {
    const g = group.geometry;
    return {
      header: String(group.label || "").replace(/^CH\s*/, ""),
      offsetX: index * PDF_EB_STRIP_WIDTH,
      ...buildPdfModulePositions({
        moduleFreq: g.moduleFrequency || 4,
        maxSections: group.sectionCount,
        totalSections,
        ebFront: Boolean(g.ebFront),
        firstAfter: (g.moduleFirstAfter ?? 1) - 1,
      }),
    };
  });
}

/**
 * Rows of the channel reference column in cable order.
 * firstAfter is 0-based.
 *
 * @param {Object} opts
 * @returns {Array<{kind: "front"|"module"|"section"|"tail", text: string, title: string}>}
 */
export function buildChannelRefRows({ sectionCount, moduleFreq, firstAfter = 0, ebFront = false, channelsPerSection, tailSections = 0 }) {
  const rows = [];
  const afters = new Set();
  for (const module of getModuleLayout(sectionCount, moduleFreq, ebFront, firstAfter)) {
    if (module.afterSection < 0) rows.push({ kind: "front", text: "\u2014", title: "eBird" });
    else afters.add(module.afterSection);
  }
  for (let s = 0; s < sectionCount; s++) {
    const from = s * channelsPerSection + 1;
    const to = (s + 1) * channelsPerSection;
    rows.push({ kind: "section", text: `${from}-${to}`, title: `Channels ${from}\u2013${to}` });
    if (afters.has(s)) rows.push({ kind: "module", text: "\u2014", title: "eBird" });
  }
  for (let t = 0; t < tailSections; t++) {
    rows.push({ kind: "tail", text: "---", title: "Tail Section (no channels)" });
  }
  return rows;
}
