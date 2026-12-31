---
title: "ADR-002 import-graph baseline: what crosses the future package boundaries today"
type: analysis
date: 2026-12-28
status: baseline (bead ml-0vdf.5); re-run as 0.12 units land
measured_on: main at 5d1f4001 (after PR #311)
script: docs/plans/assets/adr-002-import-graph.mjs
---

# ADR-002 import-graph baseline

A read-only check that maps every non-test file under `packages/core/src` to the package it goes to after the split (document, runtime, formats plugin) using the rules in the package map §2, then lists every import that crosses a boundary ADR-002 forbids. It changes nothing. Run it with:

```bash
node docs/plans/assets/adr-002-import-graph.mjs          # this report
node docs/plans/assets/adr-002-import-graph.mjs --json   # for tooling
```

Allowed edges: within a package; runtime → document; runtime → formats only through a dynamic `import()` (the on-demand rule). Type-only imports are counted separately: they still cross in the type graph but erase at build time and are cheap to move.

## The lint rule (ml-0vdf.4, 2026-12-31)

The same rules run in `pnpm lint` as the warning-mode rule `adr-002/boundaries` (a local plugin, `scripts/lib/eslint-plugin-adr-002.mjs`, in `eslint.config.mjs`). The destination table and the import classifier live in one module, `scripts/lib/adr-002-package-map.mjs`, which both the rule and this script import, so the two cannot drift. `pnpm lint:boundaries` prints the count per crossing (`--list` for every warning, `--json` for tooling); it exits 0 until the rule goes to error mode (companion §7 step 7).

**Count on `main` at `0857a8f0` (core 0.12.0): 106 warnings.** The script reports the same 106. The first baseline below said 92 because the script then matched imports with a regular expression; it now uses the repo's TypeScript parser, which finds 14 edges the regex missed: ten `typeof import("…")` type references inside `formats/decoders.ts` (the runtime-side loader table naming formats chunks; one of the five Split files), three multi-line import clauses (`components/student-messages.ts` → `components/first-line.ts` twice, `renderer/cloud-sources.ts` → `formats/http.ts`, `formats/lib/grid.ts` → `renderer/grid-host.ts`), and the two `extension-slots.ts` edges to `renderer/extras.ts` and `components/messages.ts`, which are `typeof import()` type references, now counted as type-only rather than dynamic. None of the 14 is new code; the knot list was undercounted. The report below is still the 2026-12-28 run; the next run (ml-0vdf.5) replaces it.

## What the first run taught us

The ADR's hand-made knot list named four knots. The script finds the same four and about twenty more, in three families:

1. **The plugin currently throws words, not codes.** Two thirds of the formats → document crossings are reader code importing `formats/wording/*`, `formats/errors.ts`, `utils/suggest.ts` and `utils/console-text.ts`. This is exactly the split the RFC makes (`FormatFailure { code }` in the plugin, wording in the document package), and the count here is the size of that job: 12 files.
2. **Several "runtime" files are really pure document helpers the emitter needs.** `interactions/geometry-bounds.ts` and `feature-ids.ts` (bounds and generated ids, used by `emitter/project.ts` and `lower-fit-to.ts`), `utils/fit-padding.ts`, `data/property-names.ts` (used by `classify/breaks.ts`), and `data/stac-sites.ts` (a document scan that needs no resolver). The map in §2 of the companion should move these to the document package; the script's rules already do, which is why they no longer appear below.
3. **Five files straddle the line and must be split, not moved.** Listed in the next section. The ADR's prerequisite list did not have them.

Two more observations:

- `index.ts` re-exports formats functions (`readCogHeader`, the grid reader, `resolveStacSources`) as public API. After the split those come from the plugin, and the CLI imports them from there. This is a public-surface change and needs a changeset and a deprecation note when it happens.
- `formats/pmtiles.ts` and `formats/cog-protocol.ts` are not thin shims (about 200 lines each): protocol registration plus header logic. They stay with the plugin as the ADR says, and the runtime's static imports of them become `registerProtocols()` through the plugin slot.

## Files that must be split

| File | Document side | Runtime side |
|---|---|---|
| `renderer/time-sources.ts` | `templateKeys`, `fillTemplates`, `timeParameters` (used by `emitter/modes.ts`, `parser/time-checks.ts`) | `timeSources()` and the stepping |
| `renderer/map-options.ts` | `stateDefault` (used by emit) | the runtime-version shaping of map options |
| `classify/extension.ts` | everything it re-exports except one line | `ClassifyRuntime` from `renderer/classify-runtime.ts`; the lazy chunk becomes two |
| `formats/decoders.ts` | a loader table for `toml`, `convert`, `classify`, `sun`, `source-checks` | the reader chunks, `story`, `extras`, `messages`, `update`, `live`, `flow`; the host link stays here |
| `extension-slots.ts` and `extensions-eager.ts` | the `classify`, `source-checks`, `sun` slots | the `extras`, `messages` slots |

## Corrections to apply to the package map §2

Apply these to `2026-12-28-002-package-map-and-upstream.md` once PR #309 has merged (it edits the same file):

- `interactions/geometry-bounds.ts`, `interactions/feature-ids.ts` → document (the table said the `Bounds` type only).
- `utils/fit-padding.ts` → document (the table said runtime).
- `data/property-names.ts`, `data/stac-sites.ts` → document.
- `formats/protomaps-basemap.ts` → runtime (it applies a basemap to a live map and imports `maplibre-gl` types); `formats/protomaps-style.ts` stays document.
- Add the split-files table above to the prerequisite list.

## The report

Files by destination: document 140, runtime 116, formats 30; edges 1029; knots 92

| Crossing | static | type-only | dynamic | files involved |
|---|---|---|---|---|
| formats → document | 24 | 11 | 0 | 12 |
| runtime → formats | 13 | 9 | 0 | 9 |
| formats → runtime | 5 | 13 | 0 | 10 |
| document → runtime | 12 | 1 | 2 | 11 |
| document → formats | 1 | 1 | 0 | 2 |

### formats → document

- `data/resolve-stac.ts` → `formats/errors.ts`, `formats/cog-spec.ts`, `data/stac-sites.ts`, `capabilities.ts`
- `formats/cog-protocol.ts` → `utils/console-text.ts`, `formats/errors.ts`
- `formats/flatgeobuf.ts` → `formats/errors.ts`
- `formats/grid.ts` → `schemas/source.schema.ts (type)`
- `formats/lib/cloud-reader.ts` → `formats/wording/large-data.ts`, `formats/wording/large-data.ts (type)`, `formats/errors.ts (type)`, `formats/detect.ts (type)`, `formats/large-data.ts`
- `formats/lib/cog.ts` → `formats/wording/cog.ts`
- `formats/lib/flatgeobuf.ts` → `formats/errors.ts (type)`, `formats/detect.ts (type)`, `formats/wording/large-data.ts`
- `formats/lib/geoparquet.ts` → `formats/detect.ts (type)`, `formats/detect.ts`, `formats/large-data.ts`, `formats/wording/large-data.ts`
- `formats/lib/grid.ts` → `schemas/source.schema.ts (type)`, `formats/errors.ts (type)`, `formats/wording/grid.ts`
- `formats/lib/pmtiles.ts` → `formats/wording/reader.ts`
- `formats/lib/stac.ts` → `formats/detect.ts (type)`, `formats/errors.ts (type)`, `formats/detect.ts`, `utils/suggest.ts`, `formats/wording/stac.ts`
- `formats/pmtiles.ts` → `formats/errors.ts`, `formats/wording/mlt-docs.ts`

### runtime → formats

- `components/ml-map.ts` → `formats/cog.ts`, `formats/cog-protocol.ts`
- `formats/cog-runtime.ts` → `formats/cog-header.ts (type)`
- `formats/protomaps-basemap.ts` → `formats/pmtiles.ts`
- `index.ts` → `formats/cog-header.ts`, `formats/cog-header.ts (type)`, `formats/grid.ts`, `data/resolve-stac.ts`, `data/resolve-stac.ts (type)`, `formats/lib/stac.ts (type)`
- `renderer/cloud-host.ts` → `formats/flatgeobuf.ts (type)`, `formats/http.ts (type)`
- `renderer/cloud-protocols.ts` → `formats/pmtiles.ts`, `formats/cog-protocol.ts`
- `renderer/cloud-sources.ts` → `formats/flatgeobuf.ts`, `formats/geoparquet.ts`, `formats/lib/cloud-reader.ts (type)`, `formats/lib/flatgeobuf.ts (type)`, `formats/lib/geoparquet.ts (type)`
- `renderer/grid-sources.ts` → `formats/http.ts`
- `renderer/map-renderer.ts` → `formats/cog-protocol.ts`, `formats/pmtiles.ts`

### formats → runtime

- `data/resolve-stac.ts` → `renderer/stac-host.ts (type)`, `formats/decoders.ts`
- `formats/cog-protocol.ts` → `renderer/cloud-host.ts (type)`, `formats/decoders.ts`
- `formats/grid.ts` → `renderer/grid-host.ts (type)`, `formats/decoders.ts`, `renderer/grid-sources.ts`
- `formats/lib/cloud-reader.ts` → `renderer/cloud-host.ts (type)`, `renderer/cloud-sources.ts (type)`
- `formats/lib/cog-reader.ts` → `renderer/cloud-host.ts (type)`
- `formats/lib/flatgeobuf.ts` → `renderer/cloud-host.ts (type)`, `renderer/cloud-sources.ts (type)`
- `formats/lib/geoparquet.ts` → `renderer/cloud-host.ts (type)`, `renderer/cloud-sources.ts (type)`
- `formats/lib/pmtiles.ts` → `renderer/cloud-host.ts (type)`
- `formats/lib/stac.ts` → `renderer/stac-host.ts (type)`
- `formats/pmtiles.ts` → `renderer/cloud-host.ts (type)`, `formats/decoders.ts`

### document → runtime

- `classify/extension.ts` → `renderer/classify-runtime.ts`
- `convert/index.ts` → `formats/decoders.ts`
- `emitter/modes.ts` → `renderer/time-sources.ts`, `renderer/map-options.ts`
- `extension-slots.ts` → `renderer/extras.ts (dynamic)`, `components/messages.ts (dynamic)`
- `extensions-eager.ts` → `renderer/extras.ts`, `components/messages.ts`
- `formats/protomaps-style.ts` → `formats/decoders.ts`
- `parser/document-text.ts` → `formats/decoders.ts`
- `parser/document-value.ts` → `formats/decoders.ts`
- `parser/extension-needs.ts` → `formats/decoders.ts`
- `parser/time-checks.ts` → `renderer/time-sources.ts`
- `utils/index.ts` → `utils/event-emitter.ts`, `utils/event-emitter.ts (type)`

### document → formats

- `data/stac-sites.ts` → `formats/lib/stac.ts (type)`
- `parser/source-checks.ts` → `data/resolve-stac.ts`
