# Fleet Overview: More Data Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans (native, inline).

**Goal:** Add a fleet table and overdue, method, SCUE, eBird and water-speed figures to `/overview`.
**Architecture:** New `GET /api/overview/fleet`; `GET /api/overview` gains fields. Pure logic in `backend/utils`, rendering in `public/overview-page.js`.
**Tech Stack:** Express, SQLite, plain ES modules, Jest/supertest.
**Spec:** `docs/superpowers/specs/2026-12-25-fleet-overview-more-data-design.md`

## Global Constraints
- Read-only; no per-person data; `/stats` unchanged; no new dependencies.

## Review Focus
- Table and detail disagree for the same vessel → test compares them.
- Vessel without active project → row present, nulls, sorted last.
- SCUE runs across projects with different section lengths → own length each.
- SCUE run crossing into the tail (two rows) → one run.
- Slow earlier response overwriting a newer selection → sequence guards.

### Task 1: Overdue split
- [ ] `summarizeSectionCoverage` also returns `neverCleanedSections` and `overdueByStreamer: [{streamerId, overdue, neverCleaned, totalSections}]` (all streamers); unit tests.

### Task 2: Vessel endpoint
- [ ] Tests in `backend/tests/overviewExtras.test.js`, then: `cleaning.overdueSections.{neverCleaned, pastThreshold, worstStreamers}`; `cleaning.methods: [{method, km, events}]`; `scue: {runs, avgSpeedMPerMin, runsMissingFinish}|null` (first two are KPI objects); `ebirds: {cleaned (KPI), lastCleanedAt, daysSinceLast}`; `noise.rmsHistory[].{waterSpeedStart, waterSpeedEnd}`.

### Task 3: Fleet endpoint
- [ ] `GET /api/overview/fleet?days=` → `{days, generatedAt, vessels: [{vessel, project, coverage, overdueSections, daysSinceLastCleaning, distanceKm, noise, daysSinceLastNoiseUpload}]}`; allowlist; 403 tests.

### Task 4: Page
- [ ] Formatting helpers with tests; fleet table, tile, lists, SCUE card; check in a browser at desktop and phone width.

### Task 5: Docs
- [ ] README, CHANGELOG; full test run; draft PR to `dev`.
