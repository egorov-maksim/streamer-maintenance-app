# Streamer types (GS1 / GS2) — design

Date: 2026-11-30 · Branch: `dev` · Status: draft, awaiting approval

Rebased on `dev` at 8e12080 (front-eBird work, 2026-11-27): the EB rule is already one
helper per runtime (`getModuleLayout`) and projects have an `eb_front` flag. This design
extends that helper rather than introducing one.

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
| Channels per section | 6 | 8 (confirmed by the user) |
| Closing EB | after the last section | after the last section |
| EB count | 35 (after 1, 5, 9 … 133, 134) | 34 (after 2, 5, 8 … 98, 100) |

Tail, lead-in and adaptor rows are the same in both builds and are not touched: the tail
keeps its existing rope / no-rope setting. This design only covers the section and EB
pattern (plus section length and channels). GIA, M/TMU, birds, retrievers, lead-in,
adaptors and the tail are out of scope.

A trap worth stating: GS2 with only "spacing 3" gives the right EB *count* (34) but puts
33 of 34 EBs one section early. Nothing would error. The new "first EB after" setting
exists to prevent that.

## Goals

- A project can define streamer types. Each streamer picks one. Types carry section
  length, EB spacing and the section after which the first EB sits.
- Everything that depends on those three values reads them per streamer: heatmaps
  (main and planning), EB labels on cleaning events, EB cleaning validation, distance and
  coverage stats, fleet overview distance, PDF export.
- The EB placement rule stays in the single `getModuleLayout` helper per runtime
  (already consolidated on `dev`); types add inputs to it, not a second rule.
- Existing projects, streamers and data behave exactly as today with no action.

## Non-goals

- Importing the Streamer View `.xlsx` or reading EB positions from it.
- GIA, M/TMU, birds, retrievers.
- Physical alignment of GS1 and GS2 columns on the heatmap (75 m and 100 m cells are the
  same height).
- Copying types between projects. A new project starts with no types; the user defines
  the ones it needs (decided by the user).
- One-click GS1/GS2 presets. Types are defined by hand; presets could be added later.

## Anti-goals (a failure even if it technically works)

- Any EB landing one section off without an error.
- Old data changing meaning because the migration ran.
- A second EB rule living next to `getModuleLayout`, or a consumer that keeps reading the
  project-wide frequency.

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
  section_length, module_frequency, module_first_after, channels_per_section,
  UNIQUE(project_id, name))`.
- `streamer_types` also has `color` (one of a small fixed palette of swatches, default
  assigned in order when a type is created).
- New column `streamer_deployments.streamer_type_id` (nullable, FK
  `streamer_types.id` ON DELETE SET NULL).
- New column `streamer_deployments.eb_front` (nullable INTEGER 0/1). NULL = follow the
  project's existing "extra eBird in front" tick (`projects.eb_front`); 0/1 overrides it
  for that streamer only.
- New column `projects.module_first_after INTEGER DEFAULT 1`. The project's own
  `section_length`, `module_frequency`, `channels_per_section` and this column are the
  **project default type**:
  a streamer with no type uses them. With `module_first_after = 1` the current behaviour
  is reproduced exactly.
- Validation: name 1–20 chars, unique per project; length ≥ 1; spacing ≥ 1;
  first-after ≥ 1; channels ≥ 1. A type cannot be deleted while a streamer uses it (409 with the
  streamer numbers). The user must reassign those streamers first.

### The EB rule (extend `getModuleLayout`)

*Numbering note:* the stored and displayed setting `module_first_after` is 1-based ("first EB
after section 1" = GS1, "after section 2" = GS2). The helper's `firstAfter` is 0-based, so
it receives `module_first_after - 1`.

`getModuleLayout(sectionCount, moduleFreq, ebFront)` (backend `utils/eb.js`, frontend
`public/js/heatmap-layout.js`) returns the EB modules in cable order with `afterSection`
(0-based index of the section the EB follows; -1 = in front of AS01). Today it places
the first EB at `afterSection 0`, then every `moduleFreq`, then a closing EB.

Change: add a `firstAfter` input (0-based `afterSection` of the first regular EB, default
0 — GS1 and every existing project). Placement becomes: first at `firstAfter`, then every
`moduleFreq` sections from there, closing EB on the last section if it has none. The
`ebFront` handling is unchanged: the front EB is added before all of this and shifts the
numbers by one. Signature gets an options object (`{ moduleFreq, firstAfter, ebFront }`)
or an extra argument — builder's call, but both runtimes must match, as today.

Everything downstream (`calculateEBRange`, `countEBModules`, `shouldInsertModuleAfterSection`,
`countHeatmapColumnRows`, `getEBRangeForSectionRange`, PDF module lists) already sits on the
helper, so each only needs to receive the streamer's geometry instead of the project's.

Test vectors that must pass in both runtimes (ebFront off unless stated):
- count 134, freq 4, firstAfter 0 → 35 EBs after sections 1, 5, 9 … 133, 134 (1-based).
- count 100, freq 3, firstAfter 1 → 34 EBs after sections 2, 5, 8 … 98, 100 (1-based).
- count 107, freq 4, firstAfter 0 → identical to current output (regression guard; the
  existing `eb`, `ebFront` and frontend tests must pass unchanged).
- closing section equal to a regular position → one EB, not two.
- GS2 geometry with ebFront on → front EB, then the GS2 layout, every number +1.

### Effective config

`resolveEffectiveConfig` gains a per-streamer geometry map
`streamerGeometry[streamerId] = { typeName, color, ebFront, sectionLength, moduleFrequency,
moduleFirstAfter, channelsPerSection, sectionsPerCable }` (plus `ebFront`: the streamer's own value, else the project tick, plus `color`), built like `sectionsPerCableMap` (project default,
overridden by the streamer's type). `/api/config` returns it as well as the types list and
each streamer's `streamerTypeId`, so the frontend needs no extra call.

### Backend consumers

- `calculateEBRange`, `countEBModules`: take the streamer's geometry, including its own
  `ebFront` (today they read the project's). EB cleaning validation and the event-log EB
  labels use the event's streamer, not just its project.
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
  types (name, section length, channels per section, EB every N, first EB after section),
  add/edit/delete. The user defines the types a project has (none by default). For
  reference: GS1 = 75 m, 6 channels, every 4, first after 1; GS2 = 100 m, 8 channels,
  every 3, first after 2. Each type has a colour swatch. The project settings gain "First
  eBird after section" (default 1); the existing "Extra eBird in front" tick stays as the
  project default.
- **Streamer deployment cards:** a "Type" dropdown (Project default / each type) and a
  "Front eBird" dropdown (Project setting / Yes / No) beside the existing sections
  override. Changing the type of a streamer that already has cleaning
  events shows a warning: its past distance and EB labels are recalculated. The same
  warning applies when its front-eBird setting changes.
- **Heatmaps (main and planning), vertical and horizontal:** each streamer column uses its
  own geometry for EB insertion and row count; the grid's maximum length is the maximum
  over streamers, not the project default. The streamer header cell keeps its label (S1, S2 …) and is coloured by the
  streamer's type colour. The type name is not written in the cell; it goes in the
  existing hover tooltip of the header cell (next to deployment date and coating), via
  `computeStreamerTooltipData` and the tooltip builder in `app.js`. The extra `CH GS2`
  column label doubles as a colour legend for that type. Streamers with no type keep
  today's header colour and show no type line in the tooltip.
- **Channel columns:** one channel column per distinct layout among the streamers on the
  spread. A layout is the combination of channels per section, EB spacing, first-EB
  position and front EB. The project-default layout keeps today's left column, labelled
  `CH`. When any streamer has another layout, an extra column on the opposite (right) side
  carries the other layout's channel numbers and EB rows, labelled with the type name
  (`CH GS2`, with "front eBird" added to the label when only the front setting differs). In
  horizontal mode the extra channel row goes at the bottom. With no streamer on another
  layout nothing changes. The cleaning modal and tooltips also show the streamer's own
  channel range (e.g. GS2 section 3 = channels 17–24). More than two layouts add further
  columns on the right; this is unexpected in practice. *(My call — see below.)*
- **Other places that read the rule, section length or channels:** `streamer-utils.js`
  (`getEBRangeForSectionRange`, `getChannelRange`, `getChannelRangeForSectionRange` gain a
  streamer argument), cleaning modal distance and channel range (`app.js`), the channel
  maths in the heatmap renderers (`app.js`, `planning-page.js`), `pdf-generator.js`,
  tooltips.

#### Heatmap column stretch

User feedback 2026-12-01: streamers of different types are about the same total length, so
a GS2 column (100 x 100 m) should end with its last eBird in line with the last eBird of a
GS1 column (134 x 75 m). Applies to the main and planning heatmaps, both orientations, and
the PDF heatmap pages (see PDF below). Helpers in `public/js/heatmap-layout.js`: `computeStretchFactors`,
`stretchReferenceCoreRows`, `groupStretchFactor`, `stretchedSpanUnits`, `buildStretchedTracks`.

1. A streamer's **core** is its section cells plus its EB cells (front EB included), i.e.
   everything but tails. Physical length = effective sections x the streamer's section length.
2. Streamers within 5% of the **longest** physical length are comparable. Among them the
   **reference** is the one with the most core rows (first on a tie); its core keeps the
   normal cell size (32px rows vertical, `--hm-cell-w` horizontal). So nothing ever shrinks.
3. A comparable streamer whose cell geometry (`stretchGeometryKey`: section length, EB
   spacing, first EB, front EB) differs from the reference's gets the factor
   `refCoreRows / coreRows` (>= 1) on all its core cells (on the cell pitch, gap included), so
   its last core cell ends at the reference's. Streamers of the reference's geometry (even
   with another section count), streamers outside the 5% and projects without types keep
   factor 1 and render exactly as before.
4. Tail cells are never stretched.
5. A channel column/row (`groupStretchFactor`) is stretched only when its representative (the
   group's streamer with the most sections) is; it then gets `refCoreRows / its own core rows`,
   so it ends exactly at the reference end. Headers and row labels are unchanged.
6. Horizontal: core cells are `cellWidth x factor` wide; the cell width is computed so the
   widest row (`stretchedSpanUnits`: stretched core + tails, in cell units) fits the container.

**PDF** (age and noise heatmap pages, `public/pdf-generator.js`). The PDF grid has no EB cells,
so core rows are the streamer's effective **sections only** (`pdfStretchColumns`), physical
length sections x section length; GS2 100 next to GS1 134 gets 134 / 100 = 1.34. The grid stays
one row per section index: a stretched column draws section s at `startY + s x cellHeight x f`,
`cellHeight x f` high, its last cell ending exactly at `startY + refSections x cellHeight`
(`pdfCellBox`), and draws no grey inactive cells; unstretched columns are drawn as before,
inactive cells included. Each EB strip uses its layout group's factor (`groupStretchFactor`,
sections-only core rows): labels sit at the centre of that layout's stretched cell
(`pdfStripLabelY`) and strip 0's bold separators under it (`pdfSeparatorY`); the front-EB label
stays above the first row. The left section labels keep the unstretched reference rows. Tails
are never stretched. Without stretched streamers the drawing calls are identical to before.
Separators are drawn per column (`pdfColumnSeparatorYs`): each streamer column gets lines at
its own layout's even EBs and its own factor; strip 0's lines continue only across its label strip.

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
  migration on an old database leaves behaviour unchanged; per-streamer `eb_front`
  (NULL follows the project, 0/1 overrides) in max-EB validation and EB labels.
- Jest (public ESM): the same rule vectors against the frontend implementation, and
  `countHeatmapColumnRows` and channel ranges for GS1 and GS2 (GS2 section 3 = 17–24).
- Manual on `dev`: one project, streamers of both types, check heatmap EB cells against
  the two structure files, an EB range label, and a distance figure.

## What's left to the builder

- Exact table/column names and UI wording, within the above.
- Whether the frontend rule is a copy of the backend one or a single dual-format file.
- Layout details of the types card and the dropdown.

## Decisions from the user

- GS2 has 8 channels per section (GS1 has 6); channels are part of the type.
- A new project starts with no types; the user defines them.
- The "extra eBird in front of the first section" setting must be settable per streamer,
  because only some streamers (e.g. a GS2 one) may have it. The project tick remains as the
  default. Normal GS1 has its first EB after section 1, normal GS2 after section 2; the
  first-after setting is part of the type.
- Streamer number cells in the heatmap are coloured by type; the type name appears only in
  the hover tooltip of the cell, not in the cell itself.
- A second channel column on the opposite side, labelled `CH GS2`, appears when a GS2
  streamer is on the spread.

## Calls made without asking (please check)

- The per-streamer front-eBird setting is available in every project, not only ones with
  types; it is NULL (follow the project tick) unless set.
- Extra channel columns are keyed by layout, not by type, so a type with and without a
  front eBird gets two columns.
- Type colours come from a fixed swatch palette rather than a free colour picker.
- Deleting a type that streamers use is refused.
- The project default type is the project's own settings (streamers with no type use them).
- Changing a streamer's type warns but does not block.
