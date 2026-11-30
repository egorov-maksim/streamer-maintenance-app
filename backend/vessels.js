// backend/vessels.js
// The only vessel tags the app accepts when a person types one in (new projects, user accounts).
// Keep in sync with public/js/vessels.js; backend/tests/vessels.test.js fails if they drift apart.
const VESSEL_TAGS = Object.freeze(["VIC", "HYP", "VAN", "ATS", "TAN", "SOV", "TET", "TTN"]);

/**
 * Match `value` to an allowed tag, ignoring case and surrounding spaces.
 * @param {unknown} value
 * @returns {string|null} the canonical tag, or null when it is not an allowed vessel tag
 */
function normalizeVesselTag(value) {
  if (typeof value !== "string") return null;
  const wanted = value.trim().toUpperCase();
  return VESSEL_TAGS.find((tag) => tag === wanted) || null;
}

const VESSEL_TAG_ERROR = `Vessel tag must be one of: ${VESSEL_TAGS.join(", ")}`;

module.exports = { VESSEL_TAGS, normalizeVesselTag, VESSEL_TAG_ERROR };
