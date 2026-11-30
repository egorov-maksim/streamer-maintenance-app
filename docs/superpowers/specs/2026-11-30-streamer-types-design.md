# Streamer types (GS1 / GS2) — design

Date: 2026-11-30 · Branch: `dev` · Status: draft, awaiting approval

## Intent and why

A vessel is moving to a new streamer build. During the current project it runs both
builds side by side in one project, and the next project will start soon. The two builds
differ in section length and in where the eBirds (EB) sit along the cable. The app only
knows one section length and one EB rule per project, so mixed streamers get wrong EB
positions, wrong EB labels on cleaning events, and wrong distance and coverage numbers.

Reference structures (user-supplied Streamer View files, A and E rows only):

| | GS1 (file "S01") | GS2 (file "S05") |
|---|---|---|
| Active sections | 134 | 100 |
| Section length | 75 m | 100 m |
| First EB sits after section | 1 | 2 |
| EB spacing (sections) | 4 | 3 |
| Closing EB | after the last section | after the last section |
| EB count | 35 (after 1, 5, 9 … 133, 134) | 34 (after 2, 5, 8 … 98, 100) |

Tail, lead-in and adaptor rows are identical in both builds. GIA, M/TMU, birds and
retrievers are out of scope.

A trap worth stating: GS2 with only "spacing 3" gives the right EB *count* (34) but puts
33 of 34 EBs one section early. Nothing would error. The new "first EB after" setting
exists to prevent that.

## Goals

- A project can define streamer types. Each streamer picks one. Types carry section
  length, EB spacing and the section after which the first EB sits.
- Everything that depends on those three values reads them per streamer: heatmaps
  (main and planning), EB labels on cleaning events, EB cleaning validation, distance and
  coverage stats, fleet overview distance, PDF export.
- The EB placement rule exists once per runtime instead of six hand-copied times.
- Existing projects, streamers and data behave exactly as today with no action.

## Non-goals

- Importing the Streamer View `.xlsx` or reading EB positions from it.
- GIA, M/TMU, birds, retrievers.
- Per-type channels per section (assumed 6 for both; see Open items).
- Physical alignment of GS1 and GS2 columns on the heatmap (75 m and 100 m cells are the
  same height).
- Copying types between projects (see Open items).

## Anti-goals (a failure even if it technically works)

- Any EB landing one section off without an error.
- Old data changing meaning because the migration ran.
- A new type forcing edits to the six places that today hold the EB rule.

## Constraints

- All work goes to `dev`. No PR to `main`.
- SQLite, schema in `backend/schema.sql`, column additions via `COLUMN_MIGRATIONS` in
  `backend/db.js`. CRLF line endings stay in `app.js` and `schema.sql`.
- `public/` is ESM and importable by Jest (`public/package.json` is `"type":"module"`);
  backend is CommonJS.
- Per-streamer overrides already exist for section count (`streamer_deployments`,
  surfaced as `sectionsPerCableMap` / `sectionsPerCableOverrides`). Types follow that
  pattern.

## Approaches considered

- **A. Named types per project (chosen).** A project holds a list of types; each
  streamer picks one. The three numbers stay consistent, and crews can say "GS2".
- B. Three per-streamer overrides. Smallest change, but easy to mix a 100 m length with
  spacing 4, and no shared name. Rejected.
- C. Read EB positions from the structure file. Most exact, but needs a parser and the
  file lacks section length. Rejected as far larger.

The user chose A and named the types **GS1** and **GS2**.

## Design

### Data

- New table `streamer_types(id, project_id → projects.id ON DELETE CASCADE, name,
  section_length, module_frequency, module_first_after, UNIQUE(project_id, name))`.
- New column `streamer_deployments.streamer_type_id` (nullable, FK
  `streamer_types.id` ON DELETE SET NULL).
- New column `projects.module_first_after INTEGER DEFAULT 1`. The project's own
  `section_length`, `module_frequency` and this column are the **project default type**:
  a streamer with no type uses them. With `module_first_after = 1` the current behaviour
  is reproduced exactly.
- Validation: name 1–20 chars, unique per project; length ≥ 1; spacing ≥ 1;
  first-after ≥ 1. A type cannot be deleted while a streamer uses it (409 with the
  streamer numbers). The user must reassign those streamers first.

### The EB rule (single definition)

An EB sits after section number `n` (1-based) of a streamer with `count` sections when:

```
n == firstAfter                                  (first EB)
or (n > firstAfter and (n - firstAfter) % freq == 0)   (regular)
or n == count                                    (closing EB)
```

`firstAfter = 1` equals today's rule. EB numbers are 1-based in order of position. One
pure function returns the list of section numbers carrying an EB; counting, EB-range
labels, heatmap insertion and PDF markers all derive from it. One implementation under
`backend/utils/` and one under `public/js/`, both covered by the same test vectors
(below). `heatmap-layout.js` keeps its exports but delegates to the rule.

Test vectors that must pass in both runtimes:
- count 134, freq 4, firstAfter 1 → 35 EBs, positions 1, 5, 9 … 133, 134.
- count 100, freq 3, firstAfter 2 → 34 EBs, positions 2, 5, 8 … 98, 100.
- count 107, freq 4, firstAfter 1 → identical to the current `countEBModules` and
  `calculateEBRange` outputs (regression guard for every existing project).
- closing section equal to a regular position → one EB, not two.

### Effective config

`resolveEffectiveConfig` gains a per-streamer geometry map
`streamerGeometry[streamerId] = { typeName, sectionLength, moduleFrequency,
moduleFirstAfter, sectionsPerCable }`, built like `sectionsPerCableMap` (project default,
overridden by the streamer's type). `/api/config` returns it as well as the types list and
each streamer's `streamerTypeId`, so the frontend needs no extra call.

### Backend consumers

- `calculateEBRange`, `countEBModules`: take the streamer's geometry.
- `GET /api/eb-range`: new `streamerId` query param. When absent, behaves as today
  (project default), so old clients keep working.
- `POST /api/eb-cleanings`: max EB number from the streamer's geometry.
- `stats.js` (distance at the two `section_length` uses and the per-event length):
  per streamer.
- `overview.js` `METERS_SQL`: length from the event's streamer type, falling back to
  `projects.section_length`, then 75 — via a join on `streamer_deployments` and
  `streamer_types`.
- Routes to manage types: list/create/update/delete under `/api/projects/:id/streamer-types`,
  same roles as `streamer-deployments` today (superuser and above). Assigning a type
  rides on the existing `PUT .../streamer-deployments`.

### Frontend

- **Config page:** a "Streamer types" card under the project settings: a table of
  types (name, section length, EB every N, first EB after section), add/edit/delete, and
  one-click "Add GS1" / "Add GS2" presets (GS1 = 75 m, every 4, first after 1;
  GS2 = 100 m, every 3, first after 2). The project settings gain "First eBird after
  section" (default 1).
- **Streamer deployment cards:** a "Type" dropdown (Project default / each type) beside the
  existing sections override. Changing the type of a streamer that already has cleaning
  events shows a warning: its past distance and EB labels are recalculated.
- **Heatmaps (main and planning), vertical and horizontal:** each streamer column uses its
  own geometry for EB insertion and row count; the grid's maximum length is the maximum
  over streamers, not the project default. The header shows the type, e.g. `S3 · GS2`.
- **Shared channel column:** keeps the project default layout. GS2 columns have EBs on
  different rows, so the row-aligned channel labels do not apply to them; GS2 channel
  ranges are shown in the hover tooltip (already computed per section). *(My call —
  see below.)*
- **Other places that read the rule or section length:** `streamer-utils.js`
  (`getEBRangeForSectionRange` gains a streamer argument), cleaning modal distance
  (`app.js` ~1933), `pdf-generator.js` (two copies of the rule), tooltips.

### Compatibility and migration

- Additive only: new table, new nullable column, one new column with default 1. No data
  is rewritten. A project with no types and no assignments behaves exactly as before.
- Changing a streamer's type later recalculates its history (distance, EB labels). EB
  cleaning entries store only the EB number, so after a type change they point at the
  EB with that number in the new layout. This is documented in the UI warning, not
  prevented.

## Testing

- Jest (backend): rule vectors; `effectiveConfig` with mixed types; `/api/eb-range` with
  and without `streamerId`; EB cleaning max-EB per streamer; stats distance with mixed
  types; overview distance with mixed types; types CRUD, validation and role checks;
  migration on an old database leaves behaviour unchanged.
- Jest (public ESM): the same rule vectors against the frontend implementation, and
  `countHeatmapColumnRows` for GS1 and GS2.
- Manual on `dev`: one project, streamers of both types, check heatmap EB cells against
  the two structure files, an EB range label, and a distance figure.

## What's left to the builder

- Exact table/column names and UI wording, within the above.
- Whether the frontend rule is a copy of the backend one or a single dual-format file.
- Layout details of the types card and the dropdown.

## Open items for the user

1. **Channels per section for GS2.** Assumed 6, same as GS1. The structure files do not
   say. If GS2 differs, channel labels and channel ranges need a per-type value.
2. **Next project.** Types belong to a project, so the new project starts with none; the
   presets make re-adding two types a few clicks. Say if you want "copy types from the
   previous project" instead.
3. **Calls made without asking:** the shared channel column keeps the project default
   layout; deleting a type in use is refused; the project default type is the project's
   own settings (streamers with no type use them); changing a streamer's type warns
   but does not block.
