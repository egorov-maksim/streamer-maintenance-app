/**
 * Streamer types card on the config page: named per-project layouts (section length,
 * channels per section, EB spacing, first EB, colour) with add / edit / delete.
 * Also holds the pure helpers the deployment cards use (type-change warning, select parsing).
 *
 * Call setOnTypesChanged(fn) once (projects.js does) so a type change reloads config,
 * re-renders the deployment grid and refreshes the heatmap.
 */

import { projects } from "./state.js";
import * as API from "./api.js";
import { safeGet, showErrorToast, showSuccessToast } from "./ui.js";
import { isSuperUser } from "./auth.js";
import { openModal, closeModal } from "./modals.js";

/** Fixed colour palette; must match the server's list (backend/utils/streamerTypes.js). */
export const TYPE_PALETTE = ["#1d4ed8", "#be185d", "#15803d", "#b45309", "#7c3aed", "#0e7490", "#b91c1c", "#4d7c0f"];

export const TYPE_CHANGE_WARNING =
  "Changing this streamer's type or front eBird recalculates its past distance, EB labels and channel ranges.";

const NAME_MAX = 20;
const NUMBER_FIELDS = [
  ["sectionLength", "Section length"],
  ["channelsPerSection", "Channels per section"],
  ["moduleFrequency", "EB every N sections"],
  ["moduleFirstAfter", "First EB after section"],
];
const NEW_TYPE_DEFAULTS = { sectionLength: 75, channelsPerSection: 6, moduleFrequency: 4, moduleFirstAfter: 1 };

// --- Pure helpers ---

const norm = (v) => (v === undefined ? null : v);

/**
 * Warning text when a streamer's type or front-eBird setting changes and it already has events.
 * @param {{streamerTypeId?: number|null, ebFront?: boolean|null}|undefined} prev
 * @param {{streamerTypeId?: number|null, ebFront?: boolean|null}|undefined} next
 * @param {boolean} hasEvents
 * @returns {string|null}
 */
export function describeTypeChange(prev, next, hasEvents) {
  if (!hasEvents) return null;
  const p = prev || {};
  const n = next || {};
  const changed = norm(p.streamerTypeId) !== norm(n.streamerTypeId) || norm(p.ebFront) !== norm(n.ebFront);
  return changed ? TYPE_CHANGE_WARNING : null;
}

/**
 * Warning text before "Clear" deletes a streamer's deployment row, which also drops its type and
 * front-eBird override (back to the project layout).
 * @param {{streamerTypeId?: number|null, ebFront?: boolean|null}|undefined} stored - values the card loaded
 * @param {boolean} hasEvents
 * @returns {string|null}
 */
export function describeClearDeployment(stored, hasEvents) {
  return describeTypeChange(stored, { streamerTypeId: null, ebFront: null }, hasEvents);
}

/**
 * Options of a streamer's Type select. A stored id that is not in the list (deleted type, or the
 * list failed to load) stays selected as a placeholder so saving re-sends it instead of clearing it.
 * Labels are plain text; escape them before putting them in markup.
 * @param {Array<{id: number, name: string}>} types
 * @param {number|null|undefined} selectedId
 * @returns {Array<{value: string, label: string, selected: boolean}>}
 */
export function buildTypeOptions(types, selectedId) {
  const selected = selectedId == null ? "" : String(selectedId);
  const options = [{ value: "", label: "Project default", selected: selected === "" }];
  for (const t of types || []) options.push({ value: String(t.id), label: t.name, selected: String(t.id) === selected });
  if (selected !== "" && !options.some((o) => o.selected)) {
    options.push({ value: selected, label: `Type #${selected} (unavailable)`, selected: true });
  }
  return options;
}

/**
 * First palette colour not used by another type (the edited one is ignored); the first colour when all are used.
 * @param {Array<{id: number, color: string}>} types
 * @param {number|null} [ignoreId]
 * @returns {string}
 */
export function pickTypeColor(types, ignoreId = null) {
  const used = new Set((types || []).filter((t) => t.id !== ignoreId).map((t) => t.color));
  return TYPE_PALETTE.find((c) => !used.has(c)) || TYPE_PALETTE[0];
}

/**
 * Client-side check of the type form, mirroring the server and also refusing a name that
 * differs from another type's only in letter case.
 * @param {{name: string, sectionLength: string|number, channelsPerSection: string|number, moduleFrequency: string|number, moduleFirstAfter: string|number, color: string}} form
 * @param {Array<{id: number, name: string}>} existing
 * @param {number|null} [editingId]
 * @returns {{ok: true, value: Object} | {ok: false, message: string}}
 */
export function validateTypeForm(form, existing, editingId = null) {
  const name = String(form?.name ?? "").trim();
  if (!name) return { ok: false, message: "Enter a name." };
  if (name.length > NAME_MAX) return { ok: false, message: `Name must be at most ${NAME_MAX} characters.` };
  if (/[<>]/.test(name)) return { ok: false, message: "Name cannot contain < or >." };
  const clash = (existing || []).find((t) => t.id !== editingId && String(t.name).toLowerCase() === name.toLowerCase());
  if (clash) return { ok: false, message: `A type named "${clash.name}" already exists.` };
  const value = { name };
  for (const [key, label] of NUMBER_FIELDS) {
    const raw = String(form?.[key] ?? "").trim();
    const num = Number(raw);
    if (!raw || !Number.isInteger(num) || num < 1) return { ok: false, message: `${label} must be a whole number of at least 1.` };
    value[key] = num;
  }
  if (!TYPE_PALETTE.includes(form?.color)) return { ok: false, message: "Pick a colour." };
  value.color = form.color;
  return { ok: true, value };
}

/**
 * Streamer numbers that have cleaning events in a project.
 * @param {Array<{projectNumber: string|null, streamerId: number|string}>} events
 * @param {string} projectNumber
 * @returns {Set<number>}
 */
export function streamersWithEvents(events, projectNumber) {
  const out = new Set();
  for (const e of events || []) {
    if (e && e.projectNumber != null && String(e.projectNumber) === String(projectNumber)) out.add(Number(e.streamerId));
  }
  return out;
}

/** "" → null, "4" → 4 */
export function parseTypeSelectValue(value) {
  const n = parseInt(value, 10);
  return Number.isInteger(n) ? n : null;
}

/** "" → null, "true" → true, "false" → false */
export function parseEbFrontSelectValue(value) {
  return value === "true" ? true : value === "false" ? false : null;
}

// --- Card state ---

let currentTypes = [];
let editingTypeId = null;
let selectedColor = TYPE_PALETTE[0];
let onTypesChanged = null;
let bound = false;
let typesLoadFailed = false; // toast a failed load once, not on every re-render

/** Types of the active project as last loaded by renderStreamerTypes(). */
export function getStreamerTypes() {
  return currentTypes;
}

/** Registers what runs after a type is added, edited or deleted. */
export function setOnTypesChanged(fn) {
  onTypesChanged = fn;
}

const activeProject = () => projects.find((p) => p.isActive);

function cell(text) {
  const td = document.createElement("td");
  td.textContent = text;
  return td;
}

function swatch(color, label) {
  const span = document.createElement("span");
  span.className = "streamer-type-swatch";
  span.style.background = color;
  span.title = label;
  span.setAttribute("aria-label", label);
  return span;
}

export async function renderStreamerTypes() {
  const section = safeGet("streamer-types-section");
  const body = safeGet("streamer-types-body");
  if (!section || !body) return;
  bindOnce();
  const project = activeProject();
  if (!project) {
    section.style.display = "none";
    currentTypes = [];
    return;
  }
  section.style.display = "block";
  const label = safeGet("streamer-types-project-label");
  if (label) label.textContent = `for ${project.projectNumber}`;
  let loadFailed = false;
  try {
    currentTypes = await API.fetchStreamerTypes(project.id);
    typesLoadFailed = false;
  } catch (err) {
    console.error("Failed to load streamer types", err);
    if (!typesLoadFailed) showErrorToast("Streamer Types", "Failed to load streamer types. Streamers keep their saved type.");
    currentTypes = [];
    loadFailed = true;
    typesLoadFailed = true;
  }
  const canEdit = isSuperUser();
  const addBtn = safeGet("btn-add-streamer-type");
  if (addBtn) addBtn.classList.toggle("hidden", !canEdit);
  body.replaceChildren();
  if (currentTypes.length === 0) {
    const tr = document.createElement("tr");
    const td = cell(loadFailed ? "Could not load streamer types." : "No types yet. Every streamer uses the project settings above.");
    td.colSpan = 7;
    td.className = "text-muted";
    tr.appendChild(td);
    body.appendChild(tr);
    return;
  }
  for (const t of currentTypes) {
    const tr = document.createElement("tr");
    const swatchTd = document.createElement("td");
    swatchTd.appendChild(swatch(t.color, `Colour ${t.color}`));
    tr.appendChild(swatchTd);
    const nameTd = cell(t.name);
    nameTd.className = "streamer-type-name";
    tr.appendChild(nameTd);
    tr.appendChild(cell(`${t.sectionLength} m`));
    tr.appendChild(cell(String(t.channelsPerSection)));
    tr.appendChild(cell(String(t.moduleFrequency)));
    tr.appendChild(cell(String(t.moduleFirstAfter)));
    const actions = document.createElement("td");
    actions.className = "streamer-type-actions";
    if (canEdit) {
      const edit = document.createElement("button");
      edit.type = "button";
      edit.className = "btn btn-outline btn-sm";
      edit.textContent = "✏️ Edit";
      edit.setAttribute("aria-label", `Edit type ${t.name}`);
      edit.addEventListener("click", () => openTypeForm(t));
      const del = document.createElement("button");
      del.type = "button";
      del.className = "btn btn-outline btn-sm btn-outline-danger";
      del.textContent = "🗑️ Delete";
      del.setAttribute("aria-label", `Delete type ${t.name}`);
      del.addEventListener("click", () => deleteType(t));
      actions.append(edit, del);
    } else {
      actions.textContent = "—";
    }
    tr.appendChild(actions);
    body.appendChild(tr);
  }
}

// --- Add / edit form ---

function renderSwatchPicker() {
  const box = safeGet("streamer-type-swatches");
  if (!box) return;
  box.replaceChildren();
  for (const color of TYPE_PALETTE) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "streamer-type-swatch streamer-type-swatch-btn";
    btn.style.background = color;
    btn.dataset.color = color;
    const taken = currentTypes.find((t) => t.id !== editingTypeId && t.color === color);
    const label = taken ? `Colour ${color} (used by ${taken.name})` : `Colour ${color}`;
    btn.title = label;
    btn.setAttribute("aria-label", label);
    btn.setAttribute("aria-pressed", String(color === selectedColor));
    btn.classList.toggle("selected", color === selectedColor);
    btn.addEventListener("click", () => {
      selectedColor = color;
      renderSwatchPicker();
    });
    box.appendChild(btn);
  }
}

function setFormError(msg) {
  const el = safeGet("streamer-type-form-error");
  if (el) el.textContent = msg || "";
}

export function openTypeForm(type = null) {
  if (!isSuperUser()) return;
  editingTypeId = type ? type.id : null;
  const values = type || { name: "", ...NEW_TYPE_DEFAULTS };
  safeGet("streamer-type-modal-title").textContent = type ? "Edit Streamer Type" : "Add Streamer Type";
  safeGet("btn-streamer-type-save").textContent = type ? "Save Type" : "Add Type";
  safeGet("streamer-type-name").value = values.name;
  for (const [key] of NUMBER_FIELDS) safeGet(`streamer-type-${key}`).value = values[key];
  selectedColor = type ? type.color : pickTypeColor(currentTypes);
  renderSwatchPicker();
  setFormError("");
  openModal("streamer-type-modal");
  safeGet("streamer-type-name").focus();
}

async function saveTypeForm() {
  const project = activeProject();
  if (!project || !isSuperUser()) return;
  const form = { name: safeGet("streamer-type-name").value, color: selectedColor };
  for (const [key] of NUMBER_FIELDS) form[key] = safeGet(`streamer-type-${key}`).value;
  const result = validateTypeForm(form, currentTypes, editingTypeId);
  if (!result.ok) {
    setFormError(result.message);
    return;
  }
  const saveBtn = safeGet("btn-streamer-type-save");
  saveBtn.disabled = true;
  try {
    if (editingTypeId == null) {
      await API.createStreamerType(project.id, result.value);
      showSuccessToast("Type Added", `Streamer type ${result.value.name} added.`);
    } else {
      await API.updateStreamerType(project.id, editingTypeId, result.value);
      showSuccessToast("Type Saved", `Streamer type ${result.value.name} updated.`);
    }
    closeModal("streamer-type-modal");
    await typesChanged();
  } catch (err) {
    console.error(err);
    if (err.message !== "Forbidden") showErrorToast("Save Failed", err.message || "Could not save the streamer type.");
  } finally {
    saveBtn.disabled = false;
  }
}

async function deleteType(type) {
  const project = activeProject();
  if (!project || !isSuperUser()) return;
  const ok = await confirmStreamerTypes({
    title: "🗑️ Delete Streamer Type",
    message: `Delete streamer type "${type.name}"?`,
    detail: "A type that streamers still use cannot be deleted; set those streamers to another type first.",
    confirmLabel: "Delete",
  });
  if (!ok) return;
  try {
    await API.deleteStreamerType(project.id, type.id);
    showSuccessToast("Type Deleted", `Streamer type ${type.name} deleted.`);
    await typesChanged();
  } catch (err) {
    console.error(err);
    if (err.message !== "Forbidden") showErrorToast("Delete Refused", err.message || "Could not delete the streamer type.");
  }
}

async function typesChanged() {
  if (onTypesChanged) await onTypesChanged();
  else await renderStreamerTypes();
}

// --- Confirmation dialog (shared with the deployment cards) ---

let confirmResolve = null;

function settleConfirm(value) {
  const resolve = confirmResolve;
  confirmResolve = null;
  if (resolve) resolve(value);
}

/**
 * Shows the streamer-types confirmation modal.
 * @param {{title: string, message: string, detail?: string, confirmLabel?: string}} opts
 * @returns {Promise<boolean>} true when confirmed; false on cancel, close or Escape
 */
export function confirmStreamerTypes({ title, message, detail = "", confirmLabel = "Confirm" }) {
  bindOnce();
  settleConfirm(false);
  safeGet("streamer-types-confirm-title").textContent = title;
  safeGet("streamer-types-confirm-message").textContent = message;
  safeGet("streamer-types-confirm-detail").textContent = detail;
  safeGet("btn-streamer-types-confirm-ok").textContent = confirmLabel;
  return new Promise((resolve) => {
    confirmResolve = resolve;
    openModal("streamer-types-confirm-modal");
  });
}

function bindOnce() {
  if (bound) return;
  bound = true;
  safeGet("btn-add-streamer-type")?.addEventListener("click", () => openTypeForm(null));
  safeGet("btn-streamer-type-save")?.addEventListener("click", saveTypeForm);
  safeGet("streamer-type-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    saveTypeForm();
  });
  for (const id of ["btn-streamer-type-cancel", "btn-streamer-type-close"]) {
    safeGet(id)?.addEventListener("click", () => closeModal("streamer-type-modal"));
  }
  safeGet("btn-streamer-types-confirm-ok")?.addEventListener("click", () => {
    settleConfirm(true);
    closeModal("streamer-types-confirm-modal");
  });
  for (const id of ["btn-streamer-types-confirm-cancel", "btn-streamer-types-confirm-close"]) {
    safeGet(id)?.addEventListener("click", () => closeModal("streamer-types-confirm-modal"));
  }
  // Closing the dialog any other way (Escape, Cancel, ×) counts as cancel.
  const confirmModal = safeGet("streamer-types-confirm-modal");
  if (confirmModal && typeof MutationObserver !== "undefined") {
    new MutationObserver(() => {
      if (!confirmModal.classList.contains("show")) settleConfirm(false);
    }).observe(confirmModal, { attributes: true, attributeFilter: ["class"] });
  }
}
