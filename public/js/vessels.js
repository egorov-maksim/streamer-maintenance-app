/**
 * The vessel tags people may pick when creating projects or user accounts.
 * Keep in sync with backend/vessels.js (backend/tests/vessels.test.js checks this).
 */
export const VESSEL_TAGS = Object.freeze(["VIC", "HYP", "VAN", "ATS", "TAN", "SOV", "TET", "TTN"]);

/**
 * Fill a <select> with the vessel tags.
 * A tag outside the list (already stored on an old record) is added so it stays visible instead of silently blanking.
 * @param {HTMLSelectElement|null} select
 * @param {{ placeholder?: string, current?: string|null }} [opts] placeholder: text of the empty option
 */
export function fillVesselSelect(select, { placeholder = "Select vessel…", current = null } = {}) {
  if (!select) return;
  select.innerHTML = "";
  const empty = document.createElement("option");
  empty.value = "";
  empty.textContent = placeholder;
  select.appendChild(empty);
  const tags = current && !VESSEL_TAGS.includes(current) ? [...VESSEL_TAGS, current] : VESSEL_TAGS;
  for (const tag of tags) {
    const opt = document.createElement("option");
    opt.value = tag;
    opt.textContent = tag;
    select.appendChild(opt);
  }
  select.value = current || "";
}
