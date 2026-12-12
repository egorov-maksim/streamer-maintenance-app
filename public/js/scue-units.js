/**
 * SCUE Equipment card on the Config page: the active project's SCUE unit and tracker serials,
 * offered in the cleaning modal when SCUE is the method. The ticked serial of each list is
 * pre-selected there. Removing a serial only hides it from new events.
 */

import { projects } from "./state.js";
import * as API from "./api.js";
import { safeGet, showErrorToast, showSuccessToast } from "./ui.js";
import { isSuperUser } from "./auth.js";
import { confirmStreamerTypes } from "./streamer-types.js";
import { splitScueUnits } from "./scue-format.js";

const KINDS = [
  { kind: "scue", label: "SCUE unit" },
  { kind: "tracker", label: "tracker" },
];

let bound = false;
let loadFailedOnce = false;

const activeProject = () => projects.find((p) => p.isActive);

function emptyItem(text) {
  const li = document.createElement("li");
  li.className = "scue-unit-empty text-muted";
  li.textContent = text;
  return li;
}

function unitItem(unit, label, canEdit) {
  const li = document.createElement("li");
  li.className = "scue-unit-item" + (unit.isDefault ? " is-default" : "");

  const tick = document.createElement("button");
  tick.type = "button";
  tick.className = "scue-unit-tick";
  tick.setAttribute("aria-pressed", String(unit.isDefault));
  tick.setAttribute("aria-label", unit.isDefault ? `${unit.serial} is the default ${label}` : `Make ${unit.serial} the default ${label}`);
  tick.title = unit.isDefault ? "Default" : "Make default";
  tick.textContent = unit.isDefault ? "✓" : "";
  tick.disabled = !canEdit || unit.isDefault;
  tick.addEventListener("click", () => setDefault(unit));

  const serial = document.createElement("span");
  serial.className = "scue-unit-serial";
  serial.textContent = unit.serial;

  const note = document.createElement("span");
  note.className = "scue-unit-note";
  note.textContent = unit.isDefault ? "Default" : "";

  li.append(tick, serial, note);
  if (canEdit) {
    const del = document.createElement("button");
    del.type = "button";
    del.className = "btn btn-outline btn-sm btn-outline-danger scue-unit-remove";
    del.textContent = "Remove";
    del.setAttribute("aria-label", `Remove ${label} ${unit.serial}`);
    del.addEventListener("click", () => removeUnit(unit, label));
    li.appendChild(del);
  }
  return li;
}

export async function renderScueUnits() {
  const section = safeGet("scue-units-section");
  if (!section) return;
  bindOnce();
  const project = activeProject();
  if (!project) {
    section.style.display = "none";
    return;
  }
  section.style.display = "block";
  const label = safeGet("scue-units-project-label");
  if (label) label.textContent = `for ${project.projectNumber}`;

  let units = [];
  let failed = false;
  try {
    units = await API.fetchScueUnits(project.id);
    loadFailedOnce = false;
  } catch (err) {
    console.error("Failed to load SCUE equipment", err);
    if (!loadFailedOnce) showErrorToast("SCUE Equipment", "Failed to load SCUE serial numbers.");
    loadFailedOnce = true;
    failed = true;
  }
  const lists = splitScueUnits(units);
  const canEdit = isSuperUser();
  for (const { kind, label: kindLabel } of KINDS) {
    const ul = safeGet(`scue-units-${kind}`);
    if (!ul) continue;
    ul.replaceChildren();
    if (failed) ul.appendChild(emptyItem("Could not load serial numbers."));
    else if (lists[kind].length === 0) ul.appendChild(emptyItem("No serial numbers yet."));
    else for (const unit of lists[kind]) ul.appendChild(unitItem(unit, kindLabel, canEdit));
    const form = safeGet(`scue-units-add-${kind}`);
    if (form) form.classList.toggle("hidden", !canEdit);
  }
}

async function addUnit(kind) {
  const project = activeProject();
  const input = safeGet(`scue-units-new-${kind}`);
  if (!project || !input || !isSuperUser()) return;
  const serial = input.value.trim();
  if (!serial) {
    input.focus();
    return;
  }
  try {
    await API.createScueUnit(project.id, { kind, serial });
    input.value = "";
    showSuccessToast("Serial Added", `${kind === "scue" ? "SCUE" : "Tracker"} ${serial} added.`);
    await renderScueUnits();
    input.focus();
  } catch (err) {
    console.error(err);
    if (err.message !== "Forbidden") showErrorToast("Add Failed", err.message || "Could not add the serial number.");
  }
}

async function setDefault(unit) {
  const project = activeProject();
  if (!project || !isSuperUser()) return;
  try {
    await API.setDefaultScueUnit(project.id, unit.id);
    await renderScueUnits();
  } catch (err) {
    console.error(err);
    if (err.message !== "Forbidden") showErrorToast("Save Failed", err.message || "Could not change the default.");
  }
}

async function removeUnit(unit, label) {
  const project = activeProject();
  if (!project || !isSuperUser()) return;
  const ok = await confirmStreamerTypes({
    title: "Remove Serial Number",
    message: `Remove ${label} ${unit.serial} from the list?`,
    detail: "It will no longer be offered for new cleanings. Past cleanings keep the serial they were logged with.",
    confirmLabel: "Remove",
  });
  if (!ok) return;
  try {
    await API.deleteScueUnit(project.id, unit.id);
    showSuccessToast("Serial Removed", `${unit.serial} removed from the list.`);
    await renderScueUnits();
  } catch (err) {
    console.error(err);
    if (err.message !== "Forbidden") showErrorToast("Remove Failed", err.message || "Could not remove the serial number.");
  }
}

function bindOnce() {
  if (bound) return;
  bound = true;
  for (const { kind } of KINDS) {
    safeGet(`scue-units-add-${kind}`)?.addEventListener("submit", (e) => {
      e.preventDefault();
      addUnit(kind);
    });
  }
}
