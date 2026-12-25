# Changelog

## Unreleased

### New features
- Fleet overview: a table of all vessels, most overdue first, with each vessel's details one click away. The vessel details now also show a section heatmap (days since last cleaning, or noise of the latest upload), overdue sections split into never cleaned and past the limit, the streamers with the most overdue sections, distance per cleaning method, SCUE runs and speed, eBird cleanings, and the water speed of each noise reading.
- A "new version available" banner with a Reload button appears when the app is updated while a page is open, and the app files are now sent with `Cache-Control: no-cache` so browsers and proxies always revalidate them.
- Streamer types per project (for example GS1 and GS2), each with a section length, eBird spacing, first eBird after section, channels per section and a colour. Types start empty and a streamer without a type uses the project settings, so existing projects are unchanged.
- Per-streamer type assignment and an optional per-streamer front eBird override (Project default / Yes / No) in the streamer configuration.
- New project setting "First eBird after section" (default 1).
- Heatmap: streamer headers coloured by type, the type in the header tooltip, and an extra CH column per layout. PDF: an extra eBird strip per layout.
- Heatmap: columns of streamers of other types or section lengths are stretched so their last eBird lines up with the other streamers; streamers of the same type and much shorter streamers keep their size.
- PDF heatmaps (age and noise pages) stretch columns the same way: a stretched streamer's sections are drawn taller so its last section ends level with the longest comparable streamer, without grey filler cells, and its eBird strip labels follow the stretched rows. Tails keep their normal size; projects without types print exactly as before.
- Fix: PDF heatmaps draw the bold eBird separator lines per streamer column from that streamer's own layout, so a stretched GS2 column (100 m sections) is divided at its own eBirds instead of being cut mid-cell by the default layout's lines.
- Stats and overview distance is calculated per streamer from its section length; EB ranges and EB cleaning limits follow each streamer's own pattern. Changing a streamer's type recalculates its history.
- Optional per-project setting "Extra eBird in front of first section" (default off). When on, eBirds are renumbered by +1 so a streamer reads EB01, AS01, EB02, AS02..AS05, EB03 and so on; channels are unchanged. It applies to the heatmap, the planning page, EB ranges, the PDF export and eBird cleaning entry validation. Existing projects are unchanged.
- With the front eBird on, an EB range reads as the eBirds in front of and behind the span, so AS01 alone is "EB02 - EB01". Projects without it keep today's labels.
- With the front eBird on, the PDF heatmap labels EB01 above the first row.
- SCUE serials and speed: a new SCUE Equipment card on the Config page holds the project's SCUE unit and tracker serial numbers, with one ticked default per list. When SCUE is the method, the cleaning and edit dialogs ask for the SCUE and tracker serial (defaults pre-selected) and a start and optional finish time, and show the run time and average speed. The heatmap tooltip and the events log show the serials, for example "SCUE 99 · TRACK 515". SCUE runs are not offered for merging with a neighbouring run.
- Stats: new SCUE Performance section per SCUE unit, with speed per run in m/min (distance ÷ finish − start), average and best speed, distance, running time, the trend of the last 5 runs, speed per streamer, a comparison of units and the run list. Runs without a finish time are counted but left out of speed. Existing events are unchanged; their serials show as "not recorded".

### Changes and fixes
- Vessel tags are now picked from a fixed list (VIC, HYP, VAN, ATS, TAN, SOV, TET, TTN) instead of typed: dropdowns on the new-project form and the user form, and the server rejects any other tag when creating projects or accounts. Existing records keep their current tag. The old `TTN` fallback is gone: a record without a vessel tag now shows "—" (or stays empty) instead of silently becoming `TTN`, and the global config default is no vessel. The list lives in `backend/vessels.js` and `public/js/vessels.js`.
- PDF heatmap: the closing eBird on the last section now carries the same number as the heatmap (for 107 sections and a frequency of 4 it is EB28, not EB27). Previously it was one lower whenever the last section was not a regular eBird position, and an even closing eBird was left unlabelled. This changes the PDF of existing projects.

## v2.0 - 2026-11-20

Changes since the previous main (ec6ebba, v1.2.0 line): 59 commits, 107 files.

### New features
- Supervisor role with a fleet overview page: cleaning KPIs, noise and efficiency charts, days since cleaning, daily distance. Supervisors are confined to the overview endpoints and never carry a vessel tag. Role badge shown on the overview page.
- Overview API endpoint (backend/routes/overview.js), sharing stats calculations with the stats routes.
- User management on the Config page (create/edit users, roles).
- Planning heatmap: eBird cleaning dates and status, hover tooltip with full cleaning history, user-selectable number of recent cleanings, heatmap method toggles.
- Average RMS per section across selected sequences, with a dropdown sequence picker; averaged sequences apply only on "Show on heatmap".
- Per-section clean counts.
- Noise sequence time, plus a warning when a cleaning falls outside the upload period.

### Changes and fixes
- Role permissions aligned with the intended role model.
- Hardened backups, uploads, vessel scoping and date handling; startup backup now runs after migrations and user import finish.
- UTC timestamp parsing fixed; overview daily distance covers every day.
- UI fixes for phone navigation, heatmap, login and accessibility; access-level note removed from login page.
- "Most frequently cleaned sections" removed from the main page.
- Removed unreachable Tail Adaptor branches from the EB range calculation.
- CRLF line endings restored in app.js and schema.sql.

### Tests and tooling
- New Jest suite under backend/tests (users, roles, overview, supervisor lock-in, section clean counts, noise efficiency).
- Removed e2e scripts and the Playwright dependency.

### Docs
- README refreshed (bcrypt users, noise stats, API list, per-streamer sections override, production install); supervisor role and overview API documented; design and plan docs for the fleet overview; CLAUDE.md with the dev-first branch workflow.
