# Streamer Types (GS1 / GS2) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A project can define streamer types (section length, EB spacing, first-EB position, channels per section, colour); each streamer picks a type and may override the front eBird; every screen, stat and the PDF reads the streamer's own values.

**Architecture:** The EB rule stays in one helper per runtime (`getModuleLayout`), which gains a `firstAfter` input. The backend resolves a per-streamer `streamerGeometry` map (like `sectionsPerCableMap`) and sends it in `/api/config`; the frontend reads that map instead of project-wide values. New rows: table `streamer_types`, columns `streamer_deployments.streamer_type_id` / `eb_front`, `projects.module_first_after`.

**Tech Stack:** Node/Express + SQLite (CommonJS, Jest + supertest); browser ES modules under `public/` (Jest `.mjs` tests under `tests/frontend`).

**Spec:** `docs/superpowers/specs/2026-11-30-streamer-types-design.md`

## Global Constraints

- Work on `dev`; never open a PR against `main`. `public/app.js` and `backend/schema.sql` keep CRLF line endings.
- Setting `module_first_after` is 1-based and stored/displayed that way (GS1 = 1, GS2 = 2); the helper's `firstAfter` is 0-based (`module_first_after - 1`).
- Project defaults: `section_length` 75, `module_frequency` 4, `module_first_after` 1, `channels_per_section` 6; a streamer with no type uses the project's own values.
- GS1 reference: 134 sections, 75 m, 6 channels, EB every 4 first after 1 → 35 EBs after sections 1, 5 … 133, 134. GS2 reference: 100 sections, 100 m, 8 channels, EB every 3 first after 2 → 34 EBs after sections 2, 5 … 98, 100.
- Type name 1–20 chars, unique per project; length, spacing, first-after, channels ≥ 1. A type in use cannot be deleted (409). Types are managed by superuser and above (same as `streamer-deployments`).
- Type colours come from the fixed palette `["#1d4ed8","#be185d","#15803d","#b45309","#7c3aed","#0e7490","#b91c1c","#4d7c0f"]` (each ≥ 4.5:1 against white text).
- Streamer header cells show only `S<n>`; the type name appears only in the header's hover tooltip.
- Tail, lead-in, adaptors, GIA, M/TMU, birds, retrievers are out of scope; no `.xlsx` import; no copy-types-between-projects; no presets.
- Existing tests must keep passing unchanged (they pin today's EB output).
- Test commands: `npm test -- <path>`; full suite `npm test`.

## Review Focus

- Type deleted while streamers use it → 409 naming the streamers, nothing changes (Task 2).
- Short streamer where `firstAfter` is past the last section → one closing EB, no EB beyond the cable (Task 1).
- GS2 section 1–2 sit in front of EB01 → EB label "EB01", no crash (Task 1, Task 7).
- Type edited while in use → distance and EB counts follow immediately (Task 5).
- Project front-eBird tick on, one streamer set to "No" → that streamer has no front EB anywhere (Tasks 3, 4, 8).
- Every streamer on one non-default type → one left channel column labelled with the type, no empty default column (Task 6).
- Event-log rows of a non-active project fall back to that project's default geometry (same limitation as the sections override today); do not claim more.

---

## File Structure

- `backend/utils/eb.js` — rule gets `firstAfter` (Task 1).
- `backend/utils/streamerTypes.js` (new) — palette, input validation, colour default (Task 2).
- `backend/routes/streamerTypes.js` (new) — CRUD routes (Task 2); mounted in `backend/server.js`.
- `backend/schema.sql`, `backend/db.js` — table and columns (Task 2).
- `backend/routes/projects.js`, `backend/routes/config.js` — `module_first_after`, deployments API, `/api/config` fields (Tasks 2–3).
- `backend/utils/effectiveConfig.js` — `buildStreamerGeometryMap`, geometry in effective config (Task 3).
- `backend/routes/stats.js`, `backend/routes/ebCleanings.js`, `backend/routes/overview.js` — per-streamer EB and distance (Tasks 4–5).
- `public/js/heatmap-layout.js` — rule mirror, channel columns, layout grouping (Task 6).
- `public/js/streamer-utils.js`, `public/js/api.js`, `public/js/streamer-tooltip.js` — geometry lookups (Task 7).
- `public/app.js`, `public/planning-page.js`, `public/pdf-generator.js`, `public/styles.css` — rendering (Tasks 8–10).
- `public/config.html`, `public/js/projects.js`, `public/js/streamer-types.js` (new), `public/js/auth.js`, `public/config-page.js` — config UI (Task 11).
- Tests: `backend/tests/*.test.js`, `tests/frontend/*.test.mjs`; helpers in `backend/tests/helpers/app.js`.

---

### Task 1: EB rule gets `firstAfter` (backend)

**Files:**
- Modify: `backend/utils/eb.js`
- Test: `backend/tests/ebFirstAfter.test.js` (new)

**Interfaces:**
- Produces: `getModuleLayout(sectionCount, moduleFreq, ebFront = false, firstAfter = 0)`; `calculateEBRange(start, end, config)` where `config.moduleFirstAfter` is the **1-based** setting (default 1); `countEBModules(sectionsPerCable, moduleFrequency, ebFront = false, firstAfter = 0)` (0-based, like the layout).

- [ ] **Step 1: Write failing tests** in `backend/tests/ebFirstAfter.test.js`:
  - `GS1 134/4/first 0` → `getModuleLayout(134,4,false,0).map(m=>m.afterSection+1)` equals `[1,5,…,133,134]` (34 regular + 134), length 35.
  - `GS2 100/3/first 1` → positions equal `[2,5,…,98,100]`, length 34.
  - `firstAfter 0 equals the 3-argument call` for sections 1..60, freq 1..7, flag on/off (`toEqual`).
  - `front eBird with GS2` → `layout[0]` is `{num:1, afterSection:-1, kind:"front"}`, `layout[1]` is `{num:2, afterSection:1, kind:"first"}`, length 35.
  - `closing equal to a regular position gives one EB`: `getModuleLayout(10,3,false,0)` length 4.
  - `firstAfter past the last section is clamped`: `getModuleLayout(3,4,false,10)` → one module `{afterSection:2}`.
  - `calculateEBRange` with `{sectionsPerCable:100, moduleFrequency:3, moduleFirstAfter:2, ebFront:false}`: `(0,1)` → `"EB01"`, `(0,2)` → `"EB02 - EB01"`, `(2,3)` → `"EB02 - EB01"`.
  - `countEBModules(100,3,false,1)` is 34.
- [ ] **Step 2: Run** `npm test -- backend/tests/ebFirstAfter.test.js` → FAIL.
- [ ] **Step 3: Implement** in `backend/utils/eb.js`: clamp `firstAfter` to `0..sections-1`; first EB at `firstAfter`, regular ones every `freq` sections after it, closing EB on the last section when missing (front EB handling unchanged). In `calculateEBRange` read `Math.max(0, (config.moduleFirstAfter ?? 1) - 1)`; when no module lies at or before the start (spans in front of the first EB), use the first module as `before`.
- [ ] **Step 4: Run** the new file plus `npm test -- backend/tests/eb.test.js backend/tests/ebFront.test.js backend/tests/ebCleanings.test.js` → all PASS.
- [ ] **Step 5: Commit** `feat: firstAfter input for the EB layout rule`.

---

### Task 2: Schema, types table, types API, project `module_first_after`

**Files:**
- Modify: `backend/schema.sql`, `backend/db.js` (`COLUMN_MIGRATIONS`), `backend/server.js`, `backend/routes/projects.js`, `backend/tests/helpers/app.js`
- Create: `backend/utils/streamerTypes.js`, `backend/routes/streamerTypes.js`
- Test: `backend/tests/streamerTypes.test.js` (new)

**Interfaces:**
- Produces: table `streamer_types(id, project_id → projects.id ON DELETE CASCADE, name, section_length, module_frequency, module_first_after, channels_per_section, color, created_at, UNIQUE(project_id, name))`; migrations `projects.module_first_after INTEGER DEFAULT 1`, `streamer_deployments.streamer_type_id INTEGER`, `streamer_deployments.eb_front INTEGER`.
- Produces: `TYPE_COLORS: string[]`; `validateStreamerTypeInput(body: object) -> { ok: true, value: {name, sectionLength, moduleFrequency, moduleFirstAfter, channelsPerSection, color|null} } | { ok: false, message: string }`; `pickDefaultColor(usedColors: string[]) -> string`.
- Produces routes (camelCase JSON `{id, name, sectionLength, moduleFrequency, moduleFirstAfter, channelsPerSection, color}`): `GET/POST /api/projects/:id/streamer-types`, `PUT/DELETE /api/projects/:id/streamer-types/:typeId`; write routes superuser only; vessel scope enforced like deployments (403 for another vessel's project).
- Produces test helpers: `createStreamerType(project, {name, sectionLength, moduleFrequency, moduleFirstAfter, channelsPerSection, color}) -> {id, ...}` (direct insert) and add `"streamer_types"` to the `resetDb` table list between `streamer_deployments` and `vessel_context`.

- [ ] **Step 1: Write failing tests** in `streamerTypes.test.js` (pattern: `ebCleanings.test.js`, users `ttnsuper`, `ttnadmin`, `ramadmin`):
  - create GS1 and GS2 via POST → 200, body matches input, default colours are the first two palette entries and differ.
  - a duplicate name → 409; invalid input (name `""`, 21 chars, `sectionLength 0`, `moduleFirstAfter 0`, `channelsPerSection 0`, colour not in palette) → 400.
  - `ttnadmin` POST → 403; `ramadmin` GET for a TTN project → 403.
  - PUT changes a field; DELETE of an unused type → 200.
  - `DELETE of a type in use → 409`, message contains the streamer numbers (e.g. "3, 4"), type still listed (insert deployments rows directly with `streamer_type_id`).
  - deleting the project removes its types (`SELECT COUNT(*)` is 0).
  - palette contrast: every `TYPE_COLORS` entry has contrast ≥ 4.5 against `#ffffff` (inline WCAG formula as in `tests/frontend/ui-contrast.test.mjs`).
  - `POST/PUT /api/projects` round-trip `moduleFirstAfter` (default 1; value 2 stored and returned; 0 → 400).
- [ ] **Step 2: Run** `npm test -- backend/tests/streamerTypes.test.js` → FAIL.
- [ ] **Step 3: Implement** schema + the three migrations; `streamerTypes.js` util; router `createStreamerTypesRouter(authMiddleware, superUserOnly)` mounted next to `projectsRouter` in `server.js`; `projects.js` create/update read `module_first_after` (`toInt`, reject < 1 with 400) and include it in INSERT/UPDATE.
- [ ] **Step 4: Run** the new file and `npm test -- backend/tests/users.test.js backend/tests/effectiveConfig.test.js` → PASS (helper change must not break them).
- [ ] **Step 5: Commit** `feat: streamer types table, API and project first-EB setting`.

---

### Task 3: Deployments API, geometry map, `/api/config`

**Files:**
- Modify: `backend/routes/projects.js` (GET/PUT `streamer-deployments`), `backend/utils/effectiveConfig.js`, `backend/routes/config.js`, `backend/tests/helpers/app.js`
- Test: `backend/tests/streamerGeometry.test.js` (new)

**Interfaces:**
- Consumes: Task 2 table and columns.
- Produces: deployments GET/PUT carry `streamerTypeId: number|null` and `ebFront: true|false|null` per streamer (PUT: type must belong to the project else 400; `ebFront` null clears the override).
- Produces: `buildStreamerGeometryMap(projectRow, numCables, sectionsPerCableMap) -> Promise<Object<number, Geometry>>` with `Geometry = { typeId, typeName, color, ebFront, sectionLength, moduleFrequency, moduleFirstAfter, channelsPerSection, sectionsPerCable }` (type values when a type is set, else the project's own; `ebFront` = streamer override else project tick; `typeId/typeName/color` null without type).
- Produces: `resolveEffectiveConfig` additionally returns project-level `moduleFrequency`, `channelsPerSection`, `moduleFirstAfter` and `streamerGeometry`; `GET/PUT /api/config` additionally return `moduleFirstAfter`, `streamerGeometry` and `streamerTypes` (the project's types list) — computed through one shared helper in `config.js`, not copied per response branch.
- Produces test helper `setDeployment(project, streamerId, {streamerTypeId, ebFront, sectionsPerCable})` (direct insert/upsert).

- [ ] **Step 1: Write failing tests** (`streamerGeometry.test.js`):
  - project (75 m, freq 4, first 1, 6 ch) with GS2 (100/3/2/8) assigned to streamer 2: `streamerGeometry[1]` equals the project values with `typeId: null`; `streamerGeometry[2]` has `typeName: "GS2"`, `sectionLength: 100`, `moduleFrequency: 3`, `moduleFirstAfter: 2`, `channelsPerSection: 8`, `sectionsPerCable` from the override map.
  - project `eb_front = 1`: streamer with `ebFront: false` override → `false`; streamer with no override → `true`; project tick off and override `true` → `true`.
  - `GET /api/config` returns `streamerGeometry`, `streamerTypes`, `moduleFirstAfter`; `PUT /api/config` response also does.
  - deployments PUT with a type from another project → 400; PUT with `streamerTypeId: null` clears; GET returns `ebFront: null` when unset.
  - a project with no types and no deployments: geometry for every streamer equals the project default (regression guard).
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** as specified; extend the `ON CONFLICT DO UPDATE` in the deployments PUT with the two new columns.
- [ ] **Step 4: Run** `npm test -- backend/tests/streamerGeometry.test.js backend/tests/config.test.js backend/tests/effectiveConfig.test.js` → PASS.
- [ ] **Step 5: Commit** `feat: per-streamer geometry in effective config and deployments`.

---

### Task 4: Per-streamer EB range and EB cleaning validation

**Files:**
- Modify: `backend/routes/stats.js` (`GET /api/eb-range`), `backend/routes/ebCleanings.js`
- Test: `backend/tests/ebStreamerGeometry.test.js` (new)

**Interfaces:**
- Consumes: `resolveEffectiveConfig(...).streamerGeometry`, `calculateEBRange`, `countEBModules` (Task 1).
- Produces: `GET /api/eb-range?start&end&streamerId` (optional `streamerId`; without it, project default geometry as today).

- [ ] **Step 1: Write failing tests:**
  - `GS2` streamer (100 sections, 3, first 2): `/api/eb-range?start=0&end=1&streamerId=3` → `{ebRange:"EB01"}`; `start=4&end=6` → `"EB03 - EB02"`; same query for a GS1 streamer 4 → computed with spacing 4.
  - without `streamerId` the answer equals today's project-default answer.
  - `POST /api/eb-cleanings`: GS2 streamer (100 sections) accepts `ebNumber 34`, rejects 35 (400); GS1 streamer with 134 sections accepts 35, rejects 36.
  - project tick on, streamer override `false`: max EB for that streamer is one lower than a streamer without override.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** (replace the ad-hoc `streamer_deployments` lookup in `ebCleanings.js` by the geometry map). **Step 4: Run** the new file and `npm test -- backend/tests/ebCleanings.test.js backend/tests/ebFront.test.js` → PASS. **Step 5: Commit** `feat: EB range and EB cleaning limits follow the streamer's type`.

---

### Task 5: Per-streamer distance (stats and fleet overview)

**Files:**
- Modify: `backend/routes/stats.js` (`/api/stats` and `/api/stats/filter`), `backend/routes/overview.js` (`METERS_SQL` and every query that uses it)
- Test: `backend/tests/streamerTypeDistance.test.js` (new)

**Interfaces:**
- Consumes: `streamerGeometry[streamerId].sectionLength`.
- Produces: distances sum `sections × that streamer's section length`; `byMethod` in `/api/stats/filter` too. Overview SQL: `COALESCE(st.section_length, p.section_length, 75)` with `LEFT JOIN streamer_deployments sd ON sd.project_id = p.id AND sd.streamer_id = e.streamer_id LEFT JOIN streamer_types st ON st.id = sd.streamer_type_id`, kept in one shared constant used by every query.

- [ ] **Step 1: Write failing tests:** project 75 m, streamer 1 GS1 (none), streamer 2 GS2 (100 m); events: 4 sections on streamer 1, 3 on streamer 2 → `/api/stats` `totalDistance` is `4*75 + 3*100 = 600`; `/api/stats/filter` same total and `byMethod` per-method sums; overview window totals/daily distance use the same lengths (follow `overviewCleaning.test.js` setup); editing GS2 to 120 m changes the numbers on the next request; existing `overviewCleaning.test.js` and `overviewNoiseRoute.test.js` unchanged and passing.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** the new file and `npm test -- backend/tests/overviewCleaning.test.js backend/tests/overviewNoiseRoute.test.js backend/tests/sectionCleanCounts.test.js` → PASS. **Step 5: Commit** `feat: distance uses each streamer's section length`.

---

### Task 6: Frontend layout helpers

**Files:**
- Modify: `public/js/heatmap-layout.js`
- Test: `tests/frontend/heatmap-layout.test.mjs` (extend), `tests/frontend/channel-columns.test.mjs` (new)

**Interfaces:**
- Produces (all in `heatmap-layout.js`):
  - `getModuleLayout(sectionCount, moduleFreq, ebFront = false, firstAfter = 0)` — identical output to the backend function.
  - `shouldInsertModuleAfterSection(sectionNumber, sectionCount, moduleFreq, firstAfter = 0) -> boolean`, defined through `getModuleLayout` (no second copy of the rule).
  - `countHeatmapColumnRows(sectionCount, moduleFreq, tailSections, ebFront = false, firstAfter = 0)`.
  - `buildPdfModulePositions({moduleFreq, maxSections, totalSections, ebFront = false, firstAfter = 0})`.
  - `layoutKey(g: Geometry) -> string` (`channelsPerSection|moduleFrequency|moduleFirstAfter|ebFront`).
  - `groupLayouts(entries: Array<{streamerId:number, geometry:Geometry}>, defaultGeometry: Geometry) -> Array<{key, label, geometry, sectionCount, streamerIds}>`: one entry per distinct layout among the streamers, the project-default layout first when present; `sectionCount` = the largest `geometry.sectionsPerCable` among its streamers; `label` is `"CH"` for the default layout, else `"CH <typeName>"` (`"CH default"` when the streamer has no type), with `" (front eBird)"` / `" (no front eBird)"` appended when only the front setting differs from the project default.
  - `buildChannelRefRows({sectionCount, moduleFreq, firstAfter, ebFront, channelsPerSection, tailSections}) -> Array<{kind:"front"|"module"|"section"|"tail", text, title}>` in cable order (section: `text "17-24"`, `title "Channels 17–24"`; module/front: `text "—"`; tail: `text "---"`, `title "Tail Section (no channels)"`).

- [ ] **Step 1: Write failing tests:**
  - extend `pdf-modules.test.mjs`: `buildPdfModulePositions({moduleFreq:3, maxSections:100, totalSections:100, firstAfter:1})` → `modulesBySection[1]` is 1, `[4]` is 2, `[99]` is 34, exactly 34 entries non-null.
  - extend `heatmap-layout.test.mjs`: frontend `getModuleLayout` deep-equals `require("../../backend/utils/eb.js").getModuleLayout` for sections 1..40, freq 1..6, flag on/off, `firstAfter` 0..3; `countHeatmapColumnRows(134,4,0)` is 134+35=169, `(100,3,0,false,1)` is 134; the existing legacy-pin tests stay green.
  - `channel-columns.test.mjs`: `buildChannelRefRows` for GS2 (`sectionCount 100`, freq 3, firstAfter 1, 8 channels, 0 tail): row 0 is section `"1-8"`, row 1 `"9-16"`, row 2 `{kind:"module"}`, row 3 `"17-24"`; length 134; with `ebFront` the first row is `{kind:"front"}`; with `tailSections 5` the last five rows are `tail`.
  - `groupLayouts`: GS1 + GS2 streamers → two entries, default first, labels `"CH"` and `"CH GS2"`; streamers 1–3 GS2 and no default streamer → exactly one entry labelled `"CH GS2"`; GS2 with and without front eBird on a project whose tick is off → labels `"CH GS2"` and `"CH GS2 (front eBird)"`; no types → one entry `"CH"`.
- [ ] **Step 2: Run** `npm test -- tests/frontend/heatmap-layout.test.mjs tests/frontend/channel-columns.test.mjs` → FAIL. **Step 3: Implement.** **Step 4: Run** these plus `npm test -- tests/frontend/pdf-modules.test.mjs` → PASS. **Step 5: Commit** `feat: layout helpers for per-streamer EB and channel columns`.

---

### Task 7: Frontend geometry lookups and consumers

**Files:**
- Modify: `public/js/streamer-utils.js`, `public/js/api.js`, `public/js/streamer-tooltip.js`
- Test: `tests/frontend/streamer-geometry.test.mjs` (new); extend `tests/frontend/eb-range.test.mjs`

**Interfaces:**
- Produces in `streamer-utils.js`:
  - `getStreamerGeometry(streamerId, cfg = config) -> Geometry` — `cfg.streamerGeometry?.[streamerId]`, else the default geometry built from `cfg` (`sectionLength`, `moduleFrequency`, `moduleFirstAfter ?? 1`, `channelsPerSection`, `ebFront`, `sectionsPerCable` via `getEffectiveSectionsPerCable`, type fields null).
  - `eventDistance(evt)` uses `getStreamerGeometry(evt.streamerId).sectionLength` (event's project config when not active, via `getConfigForProject`).
  - `getChannelRange(sectionIndex, streamerId = null)`, `getChannelRangeForSectionRange(start, end, cfg, streamerId = null)`, `getEBRangeForSectionRange(start, end, cfg, streamerId = null)`, `getEBRangeForEvent(evt, cfg)` — all read that streamer's geometry; EB range uses the same "no module before the span → first module" rule as Task 1.
  - `getConfigForProject` also carries `moduleFirstAfter` for the project.
- Produces `api.js`: `getEBRange(startSection, endSection, streamerId)` (adds `&streamerId=`), `fetchStreamerTypes(projectId)`, `createStreamerType(projectId, body)`, `updateStreamerType(projectId, typeId, body)`, `deleteStreamerType(projectId, typeId)`.
- Produces `computeStreamerTooltipData(streamerId, {deployments, lastCleaned, streamerEvents, geometry})` additionally returning `typeName: string|null`.

- [ ] **Step 1: Write failing tests** (pattern: `eb-range.test.mjs`, `setConfig`/`setProjects` from `state.js`):
  - config with GS2 streamer 2: `getChannelRangeForSectionRange(2,2,cfg,2)` is `"Ch 17–24"`, for streamer 1 `"Ch 13–18"`; `getChannelRange(2,2)` is `"Ch 17–24"`.
  - `eventDistance({streamerId:2, sectionIndexStart:0, sectionIndexEnd:2})` is 300, streamer 1 is 225.
  - `getEBRangeForSectionRange(0,1,cfg,2)` is `"EB01"` and `(4,6,cfg,2)` is `"EB03 - EB02"`; for a streamer without type the output equals today's (existing legacy-pin tests unchanged).
  - override `ebFront:false` on one streamer under a project with the tick on → `getStreamerGeometry` returns `ebFront:false` and the EB label has no front EB.
  - `computeStreamerTooltipData(..., {geometry:{typeName:"GS2"}})` returns `typeName "GS2"`; without geometry `null`.
- [ ] **Step 2: Run** `npm test -- tests/frontend` → new tests FAIL. **Step 3: Implement.** **Step 4: Run** `npm test -- tests/frontend` → PASS. **Step 5: Commit** `feat: streamer-aware EB, channel and distance helpers in the frontend`.

---

### Task 8: Main heatmap (vertical and horizontal)

**Files:**
- Modify: `public/app.js`, `public/styles.css`
- Test: `tests/frontend/heatmap-layout.test.mjs` (already covers helpers); manual check in Task 12

**Interfaces:**
- Consumes: `getStreamerGeometry`, `groupLayouts`, `buildChannelRefRows`, `shouldInsertModuleAfterSection(…, firstAfter)`, `countHeatmapColumnRows(…, ebFront, firstAfter)`, `computeStreamerTooltipData(…, geometry)`.

- [ ] **Step 1: In `renderHeatmap` (around `app.js:1308-1620`)** replace the project-wide `moduleFreq` / `ebFront` / `channelsPerSection` and the `modulesCount` formula with per-streamer geometry: `totalRows` = the largest `countHeatmapColumnRows(...)` over the streamers; every streamer column and every horizontal row uses its own geometry for EB insertion, EB numbering start (`ebFront` ? 2 : 1), row counts and the front EB cell.
- [ ] **Step 2: Channel columns:** build `groupLayouts(...)` once; the first layout renders as today's left channel column (vertical) / top CH row (horizontal) using `buildChannelRefRows` (vertical) or the row factory with that layout's geometry (horizontal), labelled with the layout `label`; every further layout renders the same way on the right (vertical) / below the streamer rows (horizontal). With a single default layout the output is identical to today.
- [ ] **Step 3: Header cells:** set the header's background to `geometry.color` and text to white when the streamer has a type (no type: untouched); the label text stays `S<n>`. Pass `geometry` to `computeStreamerTooltipData` and add a `🧩 Type: <name>` row to the header tooltip when `typeName` is set. Add a `.hm-header` rule or inline style only; no change to cell text.
- [ ] **Step 4: Other `app.js` spots:** cleaning modal channel range/distance (`~1940-1943`, replace `config.sectionLength` and `getChannelRange(min)` with the streamer-aware calls), `getEBRange` API call with `streamerId`, and the drag range summary.
- [ ] **Step 5: Verify:** `npm test` passes; start the app (`npm run start:test`), open the dev app with a project that has GS1 and GS2 streamers and check: GS2 column EB cells appear after sections 2, 5, 8 … 98, 100, GS1 after 1, 5 … 133, 134; left `CH` and right `CH GS2` columns show 6- and 8-channel ranges; header colours differ, header text unchanged, tooltip shows the type; a project without types looks identical to before (compare screenshots).
- [ ] **Step 6: Commit** `feat: main heatmap renders each streamer with its own type`.

---

### Task 9: Planning page heatmap

**Files:**
- Modify: `public/planning-page.js` (`~957-1210` heatmap, `~573-650` range summary)

- [ ] **Step 1:** Apply exactly the Task 8 steps 1–3 to the planning heatmap (same helpers, same labels and colours), and make the range summary (`~642-643`) use `getEBRangeForSectionRange(..., streamerId)` and `getChannelRangeForSectionRange(..., streamerId)`; the `cfg` objects built at `~812-833` and `~957` also carry `moduleFirstAfter`, `streamerGeometry`.
- [ ] **Step 2: Verify** as in Task 8 step 5 on the planning page; `npm test` passes.
- [ ] **Step 3: Commit** `feat: planning heatmap renders each streamer with its own type`.

---

### Task 10: PDF export

**Files:**
- Modify: `public/pdf-generator.js` (`addHeatmapPage` ~401-600, `addNoiseHeatmapPage` ~610-760)

**Interfaces:**
- Consumes: `groupLayouts`, `buildPdfModulePositions({..., firstAfter})` (Task 6, tested there; this task is drawing code verified by generating a PDF).

- [ ] **Step 1:** In both page builders compute `groupLayouts(...)`; the default layout keeps today's right-hand EB strip and bold separator lines; every other layout adds a label-only strip further right (x offset `+18` mm per strip) headed by `layout.label` without `"CH "` prefix (e.g. `GS2`), using that layout's `sectionCount`, `moduleFreq`, `firstAfter`, `ebFront`. Streamer labels `S<n>` get no colour change in the PDF.
- [ ] **Step 2: Verify:** generate a PDF from the dev app with mixed types; EB numbers in each strip match the heatmap; a project with no types produces the same PDF as before.
- [ ] **Step 3: Commit** `feat: PDF heatmaps show EB labels per streamer layout`.

---

### Task 11: Config UI (types card, first-EB setting, deployment cards)

**Files:**
- Modify: `public/config.html`, `public/js/projects.js`, `public/js/auth.js` (`:286` disabled-field list), `public/config-page.js`
- Create: `public/js/streamer-types.js`
- Test: `tests/frontend/streamer-types.test.mjs` (new, for the pure helpers only)

**Interfaces:**
- Consumes: Task 7 API functions; Task 3 deployments fields.
- Produces in `streamer-types.js`: `renderStreamerTypes() -> Promise<void>` (card in `config.html` under the project settings: table of name, length, channels, EB every N, first EB after, colour swatch; add/edit/delete; superuser only for edits; 409 messages shown as toast), and pure `describeTypeChange(prev, next, hasEvents) -> string|null` returning the warning text ("Changing this streamer's type or front eBird recalculates its past distance, EB labels and channel ranges.") only when something changed and `hasEvents`.

- [ ] **Step 1: Write failing test** for `describeTypeChange` (null when nothing changed or no events; text when type or `ebFront` changed and events exist).
- [ ] **Step 2: Implement** `streamer-types.js` and the card markup; new project setting `#cfg-moduleFirstAfter` (label "First eBird after section", `min=1`, default 1) read/written next to `moduleFrequency` in `projects.js` (`:40-60`, `:270-280`) and added to the gated field list in `auth.js`.
- [ ] **Step 3: Deployment cards** (`renderStreamerDeploymentGrid`, `saveStreamerDeployments`): add a "Type" select (Project default / each type, value = type id) and a "Front eBird" select (Project setting / Yes / No) per streamer; save them as `streamerTypeId` (int|null) and `ebFront` (true|false|null). Before saving, if either changed for a streamer that has events in the active project, confirm with `describeTypeChange` text using the app's existing confirm dialog (see `clearStreamerDeployment`); after saving call `loadConfig()` then the heatmap refresh callback. `renderStreamerTypes()` is called wherever `renderStreamerDeploymentGrid()` is called (`config-page.js:298`, `projects.js:168,205,297,636,772`), before it.
- [ ] **Step 4: Verify** `npm test` passes; in the dev app: add GS1 (75/4/1/6) and GS2 (100/3/2/8), assign streamer 3 to GS2, delete GS2 while assigned → refused with streamer numbers, reload page → values persist, main heatmap shows the changes; a viewer sees the card read-only.
- [ ] **Step 5: Commit** `feat: config UI for streamer types and per-streamer front eBird`.

---

### Task 12: Docs and acceptance check

**Files:**
- Modify: `API.md`, `README.md` (Section Length / eBird Frequency rows + streamer types), `CHANGELOG.md`, `public/help.html` (one short paragraph)

- [ ] **Step 1:** Document the new endpoints, deployment fields, `/api/eb-range?streamerId`, `/api/config` fields, `module_first_after`, and the rule that types are per project and start empty.
- [ ] **Step 2: Acceptance on `dev`** with the two reference structures: a project with 6 GS1 streamers (134 sections) and 6 GS2 streamers (100 sections): EB positions equal the two Streamer View files (35 and 34 EBs); an EB range label, an EB cleaning limit (35 / 34) and a distance figure (sections × 75 / × 100) are correct; the front-eBird tick plus one "No" override behaves as in Review Focus; a project with no types is visually and numerically unchanged.
- [ ] **Step 3: Run** `npm test` (all green) and commit `docs: streamer types`.
