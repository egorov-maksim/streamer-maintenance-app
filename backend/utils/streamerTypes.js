// utils/streamerTypes.js
const { isSafeText } = require("./validation");

/** Colours a type can take, in the order they are handed out; all readable (4.5:1) on white. */
const TYPE_COLORS = ["#1d4ed8", "#be185d", "#15803d", "#b45309", "#7c3aed", "#0e7490", "#b91c1c", "#4d7c0f"];

const NAME_MAX_LENGTH = 20;

/**
 * First palette colour no other type of the project uses; once all are taken it cycles.
 * @param {string[]} usedColors
 * @returns {string}
 */
function pickDefaultColor(usedColors) {
  const free = TYPE_COLORS.find((c) => !usedColors.includes(c));
  return free || TYPE_COLORS[usedColors.length % TYPE_COLORS.length];
}

function positiveInt(value) {
  if (typeof value === "string" && !/^\d+$/.test(value.trim())) return null;
  const n = typeof value === "string" ? Number.parseInt(value, 10) : value;
  return Number.isInteger(n) && n >= 1 ? n : null;
}

/**
 * Validates a streamer type request body (camelCase).
 * @param {object} body
 * @returns {{ ok: true, value: { name: string, sectionLength: number, moduleFrequency: number,
 *   moduleFirstAfter: number, channelsPerSection: number, color: string|null } } | { ok: false, message: string }}
 */
function validateStreamerTypeInput(body) {
  const b = body && typeof body === "object" ? body : {};
  const name = typeof b.name === "string" ? b.name.trim() : "";
  if (!isSafeText(name, { maxLength: NAME_MAX_LENGTH })) {
    return { ok: false, message: `Name is required (up to ${NAME_MAX_LENGTH} characters, no < or >)` };
  }
  const fields = [
    ["sectionLength", "Section length"],
    ["moduleFrequency", "EB spacing"],
    ["channelsPerSection", "Channels per section"],
  ];
  const value = { name };
  for (const [key, label] of fields) {
    const n = positiveInt(b[key]);
    if (n === null) return { ok: false, message: `${label} must be a whole number of at least 1` };
    value[key] = n;
  }
  const firstAfter = b.moduleFirstAfter == null ? 1 : positiveInt(b.moduleFirstAfter);
  if (firstAfter === null) return { ok: false, message: "First EB position must be a whole number of at least 1" };
  value.moduleFirstAfter = firstAfter;
  if (b.color == null || b.color === "") {
    value.color = null;
  } else if (TYPE_COLORS.includes(b.color)) {
    value.color = b.color;
  } else {
    return { ok: false, message: "Colour must be one of the palette colours" };
  }
  return { ok: true, value: { name, sectionLength: value.sectionLength, moduleFrequency: value.moduleFrequency,
    moduleFirstAfter: value.moduleFirstAfter, channelsPerSection: value.channelsPerSection, color: value.color } };
}

module.exports = { TYPE_COLORS, pickDefaultColor, validateStreamerTypeInput };
