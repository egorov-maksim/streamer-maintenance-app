See [README.md](README.md) for overview and its [Running the Tests](README.md#running-the-tests) section for test setup.

Project and config JSON include the boolean `ebFront` (default `false`, stored as `eb_front`): when `true` the streamer has an extra eBird in front of the first section and all eBirds are numbered one higher. It is set with the other project fields (`moduleFrequency`, `useRopeForTail`) on `POST /api/projects` and `PUT /api/projects/:id`. `PUT /api/config` sets it on the active project for vessel-scoped users only; a global user's `PUT /api/config` ignores it. Omitting `ebFront` (or sending `null`) on a PUT keeps the stored value. The request key is written `ebFront`; the routes convert camelCase and snake_case request bodies.

## Streamer types

A streamer type is a named layout that belongs to one project: section length, EB spacing, first EB position, channels per section and a colour. A project starts with no types; a streamer without a type uses the project's own settings.

- `GET /api/projects/:id/streamer-types` - list the project's types (any signed-in user, vessel-scoped users only for their own vessel). Each item: `{ id, name, sectionLength, moduleFrequency, moduleFirstAfter, channelsPerSection, color }`.
- `POST /api/projects/:id/streamer-types` - create a type (SuperUser+). Returns the new type.
- `PUT /api/projects/:id/streamer-types/:typeId` - replace a type's fields (SuperUser+). Omitting `color` keeps the stored colour.
- `DELETE /api/projects/:id/streamer-types/:typeId` - delete a type (SuperUser+). Returns `{ "success": true }`.

Request fields: `name` (1-20 characters, no `<` or `>`, unique per project), `sectionLength`, `moduleFrequency` (EB spacing) and `channelsPerSection` (whole numbers, at least 1), `moduleFirstAfter` (whole number, at least 1, default 1; the number of active sections before the first eBird), `color` (optional, one of `#1d4ed8`, `#be185d`, `#15803d`, `#b45309`, `#7c3aed`, `#0e7490`, `#b91c1c`, `#4d7c0f`; when omitted on create, the first palette colour not used by the project is picked).

Errors: 400 for an invalid body, 404 for an unknown project or type, 403 for a project of another vessel, 409 for a duplicate name or when deleting a type that streamers still use (the message lists the streamer numbers).

## Streamer deployments

`GET /api/projects/:id/streamer-deployments` returns an object keyed by streamer number: `{ deploymentDate, isCoated, sectionsPerCable, streamerTypeId, ebFront }`. `streamerTypeId` is the id of the assigned type or `null`. `ebFront` is `true` or `false` for a per-streamer override of the project's front-eBird setting, or `null` to follow the project.

`PUT /api/projects/:id/streamer-deployments` (SuperUser+) takes the same shape. As before, `deploymentDate`, `isCoated` and `sectionsPerCable` are replaced by what the entry sends (omitted means cleared), so send them again when you only change a type. `streamerTypeId` and `ebFront` follow one rule: an omitted key keeps the stored value, `null` clears it, a value sets it. A type id from another project is rejected with 400, as is an `ebFront` that is not `true`, `false` or `null`.

## Other fields

- `GET /api/eb-range?start=&end=` accepts an optional `streamerId`. With it the range is calculated with that streamer's section count, EB spacing, first EB position and front-eBird setting; without it the project defaults apply.
- `POST /api/eb-cleanings` checks `ebNumber` against the number of eBirds of that streamer (its type, front-eBird setting and section count).
- Projects (`POST` and `PUT /api/projects`) carry `moduleFirstAfter`: whole number, at least 1, default 1, shown as "First eBird after section". Omitting it on a PUT keeps the stored value.
- `GET /api/config` and `PUT /api/config` additionally return `moduleFirstAfter` (the project value), `streamerGeometry` and `streamerTypes` (the project's types, same fields as above; empty without an active project). `streamerGeometry` is keyed by streamer number: `{ typeId, typeName, color, ebFront, sectionLength, moduleFrequency, moduleFirstAfter, channelsPerSection, sectionsPerCable }`. Streamers without a type carry `null` for `typeId`, `typeName` and `color` and the project's values for the rest. `ebFront` is the effective value (override or project).
- Distance in `/api/stats` and the overview endpoints uses each streamer's own `sectionLength`. Changing a streamer's type recalculates its history (distance and EB labels), because both are derived at read time.
