# Fleet overview: more data — design

Date: 2026-12-25 · Base: `dev` · Extends `2026-11-20-supervisor-fleet-overview-design.md`

## Intent
A supervisor should see at a glance which vessel needs attention, then why. Today the page shows one vessel at a time and leaves out data the app already records. Approved by the user on 2026-12-25 as items 1–6 below.

## Goals
1. **Fleet table** at the top: one row per vessel (project, coverage, overdue, last clean, distance, noise, last upload), most overdue first, vessels without an active project last. Clicking a row opens that vessel below.
2. **Overdue tile and streamer list**: never cleaned and past the limit counted separately; the five streamers with the most overdue sections.
3. **Cleaning methods**: distance per method in the period.
4. **SCUE**: runs, average speed and its trend, runs without a finish time. Hidden if the vessel has no SCUE runs.
5. **eBirds**: number cleaned in the period, days since the last one.
6. **Water speed** beside each noise reading.
7. **Section heatmap** (added at the user's request after items 1–6): days since last cleaning per section of the active project. Compact: one row per streamer, no numbers or eBird cells, same colours as the Planning page. A switch recolours it by RMS noise, starting with the latest upload and with a picker for earlier ones of the active project; without uploads it stays on cleaning age.

## Non-goals
Alerts, PDF export, per-person figures, new data entry, changes to `/stats`.

## Constraints
- Read-only; supervisors stay default-deny (one new allowed route).
- Figures shared with `/stats`, and between the table and the vessel detail, must match.
- Works at phone width; colour is never the only signal.

## Approaches
- **Separate `GET /api/overview/fleet` + extended `GET /api/overview` (chosen).** The table loads and fails independently of the vessel detail; both use the same helpers.
- *One response for everything:* recomputes the whole fleet every time a vessel is picked.
- *Browser calls the vessel endpoint once per vessel:* no new route, but loads all noise history for every vessel.

## Author's calls
- "Most overdue" sorts by section count, then by share of active sections, then vessel tag.
- Distance per method, SCUE and eBird figures cover all the vessel's projects in the period, like distance; coverage, overdue and noise use the active project.
- The SCUE trend compares average speed with the previous period, like the other tiles. SCUE speed uses each project's own geometry and the `/stats` run rules.
- With SCUE runs on record but none in the period, the section stays and says so.
- The fleet table loads only the two noise uploads it compares.
- Water speed is shown in a table of the five newest readings and in the noise chart's tooltip, not as a second chart axis.
