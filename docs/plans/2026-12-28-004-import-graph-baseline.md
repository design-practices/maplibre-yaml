---
title: "ADR-002 import-graph baseline: what crosses the future package boundaries today"
type: analysis
date: 2026-12-28
updated: 2026-12-31
status: baseline (bead ml-0vdf.5); re-run as knot PRs land
measured_on: main at 0857a8f0 (core 0.12.0 released)
script: docs/plans/assets/adr-002-import-graph.mjs
---

# ADR-002 import-graph baseline

A read-only check that maps every non-test file under `packages/core/src` to the package it goes to after the split (document, runtime, formats plugin) using the rules in the package map §2, then lists every import that crosses a boundary ADR-002 forbids. It changes nothing. Run it with:

```bash
node docs/plans/assets/adr-002-import-graph.mjs          # this report
node docs/plans/assets/adr-002-import-graph.mjs --json   # for tooling
pnpm lint:boundaries                                     # the same count, from ESLint
```

Allowed edges: within a package; runtime → document; runtime → formats only through a dynamic `import()` (the on-demand rule). Type-only imports are counted separately: they still cross in the type graph but erase at build time and are cheap to move.

A second class, reported at the end and not linted yet, is seam 5 of the companion §3: inside the document package, the style side (the style block's schema, sugar lowering and emitter) importing the runtime-block side (chapters, popups, legends, live, effects params, state).

## The lint rule (ml-0vdf.4, 2026-12-31)

The same rules run in `pnpm lint` as the warning-mode rule `adr-002/boundaries` (a local plugin, `scripts/lib/eslint-plugin-adr-002.mjs`, in `eslint.config.mjs`). The destination table, the seam 5 sides and the import classifier live in one module, `scripts/lib/adr-002-package-map.mjs`, which both the rule and this script import, so the two cannot drift. `pnpm lint:boundaries` prints the count per crossing (`--list` for every warning, `--json` for tooling). It is also a ratchet (2027-01-02): it exits 1 when any crossing's static, type-only or dynamic count rises above `scripts/boundaries-baseline.json`, naming the new edges, and `pnpm lint:boundaries --update-baseline` records a lower count in the PR that lowers it. It runs in `presubmit:raw` and in the CI `typecheck` job; the ESLint rule itself stays in warn mode until the knots are cut (companion §7 step 7).

**Count on `main` at `0857a8f0` (core 0.12.0): 106 warnings.** The script reports the same 106. The first baseline (2026-12-28, `main` at `5d1f4001`) said 92 because the script then matched imports with a regular expression; it now uses the repo's TypeScript parser, which finds 14 edges the regex missed: ten `typeof import("…")` type references inside `formats/decoders.ts` (the runtime-side loader table naming formats chunks; one of the five Split files), three multi-line import clauses (`components/student-messages.ts` → `components/first-line.ts` twice, `renderer/cloud-sources.ts` → `formats/http.ts`, `formats/lib/grid.ts` → `renderer/grid-host.ts`), and the two `extension-slots.ts` edges to `renderer/extras.ts` and `components/messages.ts`, which are `typeof import()` type references, now counted as type-only rather than dynamic. None of the 14 is new code; the knot list was undercounted. Between the two measurements the 0.12 units landed (3D Tiles, `light.sun`, flow and field layers, the effects contract) and added five document files and three runtime files without adding a knot.

## What the first run taught us

The ADR's hand-made knot list named four knots. The script finds the same four and about twenty more, in three families:

1. **The plugin currently throws words, not codes.** Two thirds of the formats → document crossings are reader code importing `formats/wording/*`, `formats/errors.ts`, `utils/suggest.ts` and `utils/console-text.ts`. This is exactly the split the RFC makes (`FormatFailure { code }` in the plugin, wording in the document package), and the count here is the size of that job: 12 files.
2. **Several "runtime" files are really pure document helpers the emitter needs.** `interactions/geometry-bounds.ts` and `feature-ids.ts` (bounds and generated ids, used by `emitter/project.ts` and `lower-fit-to.ts`), `utils/fit-padding.ts`, `data/property-names.ts` (used by `classify/breaks.ts`), and `data/stac-sites.ts` (a document scan that needs no resolver). The package map §2 now moves these to the document package, as the script's rules do.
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

## Corrections to the package map §2

Applied in the companion on 2026-12-28 (its §2 closing note records them): `interactions/geometry-bounds.ts`, `interactions/feature-ids.ts`, `utils/fit-padding.ts`, `data/property-names.ts`, `data/stac-sites.ts` → document; `formats/protomaps-basemap.ts` → runtime; the split-files table above added to the prerequisite list.

## The order the knots are cut (companion §7 step 5)

One family per PR, behaviour-neutral, each lowering the count above:

1. **Host interfaces inverted** (14 formats → runtime type edges). The `CloudHost`, `CogHost`, `PmtilesHost`, `GridHost`, `GridLoadHost` and `StacHost` interfaces and their option and callback types move to the formats side; `renderer/*-host.ts` stay as type-only re-exports because `index.ts`, the components and three renderer files import them.
2. **Parser off `formats/decoders`** (5 document → runtime edges: `parser/document-text.ts`, `document-value.ts`, `extension-needs.ts`, `convert/index.ts`, `formats/protomaps-style.ts`). A document-side loader table for `toml`, `convert`, `classify`, `sun`, `source-checks`; the runtime table stays.
3. **Type-only strays** (`utils/swapped-center.ts` → `Bounds`; `schemas/scrollytelling.schema.ts` → `STORY_MAP_KEYS`). Neither appears above today because the package map already places `scrollytelling/keys.ts` and the bounds helper on the document side; the move makes the files match the map.
4. **Words → codes** (35 formats → document edges across 12 files) and the five Split files: after the three above are reviewed; the RFC §4b defines the codes.

## Knot PRs and their counts

| PR | Family | Before | After | What moved |
|---|---|---|---|---|
| #340 `split-knot-host-interfaces` | host interfaces inverted | 106 | 103 | `CloudHost`, `CogHost`, `PmtilesHost`, `GridHost`, `GridLoadHost`, `StacHost` and their option, callback and field types to `formats/{cloud,grid,stac}-host.ts`; `renderer/*-host.ts` are type-only re-exports. formats → runtime type edges 14 → 6 (the six left are `Decoders` from `formats/decoders.ts` and `WholeFileTooLarge` from `renderer/cloud-sources.ts`); formats → document type edges +4 (the hosts' `FormatError`, `FormatFailure`, `LoadMode`: the words → codes family); runtime → formats type +1 (the shims) |
| #341 `split-knot-type-strays` | type-only stray | 103 | 103 | `utils/swapped-center.ts` takes `CornerBounds` from `utils/bounds.ts` instead of `Bounds` from `interactions/` (already document → document in the map) |
| #345 `split-map-new-files` | package map | 103 | 110 | `brand.ts`, `plugins.ts`, `plugin-messages.ts` (new in #338/#339) mapped document-side; the rule reports unmapped files. +7: reader chunks import `brand.ts` for console wording, kept as knots (words → codes) |
| #348 `split-knot-story-keys` | type-only stray | 110 | 110 | `STORY_MAP_KEYS` to `schemas/story-map-keys.ts` (already document-side in the map) |
| #350 `split-knot-whole-file` | host interfaces, remainder | 110 | 108 | `WholeFileTooLarge` to `formats/whole-file.ts`; formats → runtime type edges 6 → 2 (both `Decoders`) |

## The decoders split: design note (ml-0vdf.13, 2027-01-01)

**Status: all four steps cut (#353, #354, #360, `split-seam-slots`); the delegation in `formats/decoders.ts` goes one release later.** The split does not fit one behaviour-neutral PR. This section records why, what was measured, and the four smaller PRs that replace it.

### What the seam is today

`formats/decoders.ts` is two tables and one loader. `LOADERS` holds the format libraries plus `update`, `toml`, `convert`, `live`, `grid`, `flow`, `proj`, `stac` and `geojson-tiler`. `CORE_LOADERS` holds `story`, `classify`, `source-checks`, `extras`, `messages`, `sun`, `protomaps-basemap` and `3d-tiles`. The loader is `getDecoder`, which does much more than look a name up: a per-page cache, the `?retry=<n>` re-download after a failed import, the `chunk` `FormatError` that names the file, the foreign-chunk notice for a `chunks/` folder from another version (`HOST_LINK_ERROR`, `WORDED_READERS`), and failure-wording registration from reader chunks.

21 of the 110 warnings on `main` at `2264194c` involve the file: 5 document → runtime (`parser/document-text.ts`, `parser/document-value.ts`, `parser/extension-needs.ts`, `convert/index.ts`, `formats/protomaps-style.ts`), 6 formats → runtime (`data/resolve-stac.ts`, `formats/cog-protocol.ts`, `grid.ts`, `pmtiles.ts` static; `cloud-host.ts`, `grid-host.ts` type-only), and 10 runtime → formats `typeof import()` type references inside the seam itself.

### The three couplings that make it more than a move

1. **The build finds the seam by path and by regex.** `tsup.config.ts` reads `SEAM = "src/formats/decoders.ts"` with two regexes: every `name: () => import("spec")` line, and the `const CORE_LOADERS = { … } satisfies` block, which marks the host-linked chunks. It resolves each spec relative to `src/formats`, and `seamChunksExternal` rewrites an `import()` to `./chunks/<name>.js` only when `resolve(args.importer) === resolve(SEAM)`. `tests/lazy-chunks.test.ts` reads the same file with the same regexes, and `tests/build/strip-describe.test.ts` names it too. A second seam file works only if all four readers accept a list. To keep `entryFor` and the spec strings meaning the same thing, the second file must also live in `src/formats/` (classified document-side by a file rule).
2. **The parser's slot loader serves the runtime too.** `parser/extension-needs.ts` `loadExtensions` loads every extension slot through `getDecoder`, and that includes the runtime-side `extras` and `messages`. `renderer/map-renderer.ts` and `scrollytelling/story-legend.ts` call it for `extras`, and `components/ml-map.ts` and `components/document-ingest.ts` prefetch through it. A parser that reaches only a document-side table cannot load those two. The ways out are rewiring the runtime callers to a runtime loader (two of them are in `components/**`), or having the runtime table register its loaders into a document-side hook at module init. The second fails silently for a consumer who imports the DOM-free story engine without the renderer. This is the `extension-slots.ts` / `extensions-eager.ts` Split file, and it needs its own PR.
3. **The tests encode the chunk-failure contract through `decoders.getDecoder`.** Six test files (`parser/toml`, `parser/document-value`, `parser/document-text`, `lazy-chunks`, `components/ml-scrollytelling`, `components/ml-map-update`) spy on `getDecoder` from `formats/decoders` to assert which name loads and what notice a failed TOML or convert chunk produces; 23 more reference it for runtime names. Moving `toml` and `convert` moves those assertions, so the same PR would change both the code and the tests that prove it unchanged.

### The sequence that replaces it

Each step is behaviour-neutral, keeps `dist/` and the chunk names identical, and is checked by diffing `find dist -type f | sort` against `main`:

1. **Seam list, no move.** `tsup.config.ts`, `tests/lazy-chunks.test.ts` and `tests/build/strip-describe.test.ts` read `SEAMS = ["src/formats/decoders.ts"]` (a list of one). `seamChunksExternal` accepts any importer in the list, and the chunk map is keyed by name, not by spec string, so two files may use the same relative spec. Pure build refactor, with a `dist/` diff of zero. This also checks that `scripts/host-link.ts` needs no change: it takes its chunks from `coreChunkEntries` and fingerprints the linked modules' source, so it covers any chunk whichever seam file declares it.
2. **The loader machinery moves document-side.** `formats/seam.ts` (document) exports `createSeam(loaders, { worded })`, returning `getDecoder`, `prefetchDecoder`, `chunkFailure` and `foreignChunk` over its own cache. `FOREIGN_CHUNK_DETAIL` and `HOST_LINK_ERROR` move into it, and `formats/host-link.ts` re-exports them. `decoders.ts` becomes `createSeam(LOADERS)` plus its tables, so its exports and every spy stay where they are. Count: −0 (the machinery's own imports are already document-side).
3. **`toml` and `convert` to `formats/document-loaders.ts`** (document, a second seam file, non-host-linked). `parser/document-text.ts`, `parser/document-value.ts` and `convert/index.ts` import from it, and the six tests above retarget their spy, with the same assertions on a different module. `decoders.getDecoder` delegates those two names for one release so runtime callers don't change. Count: −3. **Done** (`split-seam-document`, stacked on #354): `formats/document-loaders.ts` is `createSeam({ toml, convert })` plus `isDocumentDecoder(name)`; `SEAMS` lists both files, as do `tests/lazy-chunks.test.ts` and `tests/build/strip-describe.test.ts`, and the package map classifies the new file document-side. `decoders.ts` drops the two loaders from `LOADERS` and its four exports (`getDecoder`, `prefetchDecoder`, `chunkFailure`, `foreignChunk`) become wrappers that route a document-side name to the new seam, so `components/document-ingest.ts` (runtime, prefetches the reader for a `.toml` URL) and the `Decoders` type are unchanged for callers. The two component tests (`ml-map-update`, `ml-scrollytelling`) mock both seams: the TOML reader is held or failed through the document one, `classify` through the runtime one. Chunk names and files unchanged (`chunks/toml.js`, `chunks/convert.js`).
4. **The slots (`classify`, `source-checks`, `sun`) and the `extension-slots` Split**, together: the document-side slots load from the document table, and the runtime callers of `extras`/`messages` move to a runtime `loadRuntimeExtensions` (needs `components/ml-map.ts` and `components/document-ingest.ts`). Count: −1 (`extension-needs.ts`), plus whatever the Split file itself carries. **Done** (`split-seam-slots`, stacked on #360): `formats/document-loaders.ts` gains a `CORE_LOADERS` block with `classify`, `source-checks` and `sun` (still host-linked: tsup reads that block in every seam file, so no new seam file and no change to `SEAMS`). `parser/extension-needs.ts` loads from it only: `loadExtensions`/`prefetchExtensions` take the document slot names (`DocumentExtensionName`, declared with `RuntimeExtensionName` and `isDocumentExtension` in `extension-slots.ts`), and a parse waiting on a runtime slot is rethrown rather than loaded (`pendingDocumentSlots`; no parse ever needs one). The load body is one `createSlotLoader(getDecoder)` that the new `runtime-extensions.ts` (runtime, one `FILE_RULES` line) reuses over `formats/decoders.ts` for `loadRuntimeExtensions`/`prefetchRuntimeExtensions`; the `extras` loads in `renderer/map-renderer.ts`, `scrollytelling/story-legend.ts`, `components/ml-map.ts` and `components/document-ingest.ts` moved to it (their `sun`, `source-checks` and `classify` loads stay on the parser's, runtime → document being allowed). `extensions-eager.ts` keeps the document slots and the reader wording; `runtime-extensions-eager.ts` registers `extras` and `messages`, imported by `index.ts` beside it. `formats/decoders.ts` still answers the three names by delegating. Count: 107 → 104 (`extension-needs.ts` → decoders, and `extensions-eager.ts`'s two static imports). **Left:** `extension-slots.ts`'s two type-only imports of `renderer/extras.ts` and `components/messages.ts`: the registry stays one key space because `plugins.ts` reads the `messages` slot through it, and the plugin slot replaces the module (RFC 003, ml-0vdf.9).

Two edges stay after all four, on purpose:
- **`formats/protomaps-style.ts` → the `protomaps-basemap` chunk.** The chunk is runtime code that applies a basemap to a live map, so the document-side style lowering needs its generator split off first.
- **The reader modules' static imports of the seam** (`cog-protocol`, `grid`, `pmtiles`, `resolve-stac`). They go away when the reader kind registers through the plugin slot (ml-0vdf.9).

## The report (main at 0857a8f0, before the knot PRs)

Files by destination: document 145, runtime 119, formats 30; edges 1203; knots 106

| Crossing | static | type-only | dynamic | files involved |
|---|---|---|---|---|
| formats → document | 24 | 11 | 0 | 12 |
| runtime → formats | 14 | 19 | 0 | 10 |
| formats → runtime | 5 | 14 | 0 | 11 |
| document → runtime | 14 | 3 | 0 | 12 |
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
- `formats/decoders.ts` → `formats/cog-header.ts (type)`, `formats/lib/cog-first-block.ts (type)`, `formats/lib/cog-reader.ts (type)`, `formats/lib/geotiff-bands.ts (type)`
- `formats/protomaps-basemap.ts` → `formats/pmtiles.ts`
- `index.ts` → `formats/cog-header.ts`, `formats/cog-header.ts (type)`, `formats/grid.ts`, `data/resolve-stac.ts`, `data/resolve-stac.ts (type)`, `formats/lib/stac.ts (type)`
- `renderer/cloud-host.ts` → `formats/flatgeobuf.ts (type)`, `formats/http.ts (type)`
- `renderer/cloud-protocols.ts` → `formats/pmtiles.ts`, `formats/cog-protocol.ts`
- `renderer/cloud-sources.ts` → `formats/flatgeobuf.ts`, `formats/geoparquet.ts`, `formats/http.ts`, `formats/lib/cloud-reader.ts (type)`, `formats/lib/flatgeobuf.ts (type)`, `formats/lib/geoparquet.ts (type)`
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
- `formats/lib/grid.ts` → `renderer/grid-host.ts (type)`
- `formats/lib/pmtiles.ts` → `renderer/cloud-host.ts (type)`
- `formats/lib/stac.ts` → `renderer/stac-host.ts (type)`
- `formats/pmtiles.ts` → `renderer/cloud-host.ts (type)`, `formats/decoders.ts`

### document → runtime

- `classify/extension.ts` → `renderer/classify-runtime.ts`
- `components/student-messages.ts` → `components/first-line.ts`
- `convert/index.ts` → `formats/decoders.ts`
- `emitter/modes.ts` → `renderer/time-sources.ts`, `renderer/map-options.ts`
- `extension-slots.ts` → `renderer/extras.ts (type)`, `components/messages.ts (type)`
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

## Seam 5: style → runtime-block inside the document package (draft classification)

Companion §3 seam 5 says the style block's schema, sugar lowering and emitter must import nothing from the runtime-block code, so a standalone style-authoring package stays a week of extraction. The script now classifies every document-side file as **style**, **runtime-block** or **neutral** (`STYLE_RULES`, `RUNTIME_BLOCK_RULES` in the shared table) and reports style → runtime-block edges. This is a **draft classification**, deliberately conservative:

- *Style* (48 files): the base, layer, source, basemap, GeoJSON and classify schemas and `schemas/sources/*`; `model/sugar.ts`, `parser/expand-sugar.ts`, `parser/reserved-prefix.ts`; the emitter except `lower-effects.ts`, `lower-markers.ts`, `lower-fit-to.ts` and `modes.ts`; `classify/*`; `sun/*`; `formats/protomaps-style.ts`, `formats/cog-spec.ts`; `utils/tile-url.ts`, `image-refs.ts`, `attribution.ts`.
- *Runtime block* (16 files): `schemas/content.schema.ts`, `schemas/scrollytelling.schema.ts`, `scrollytelling/keys.ts`; `emitter/lower-effects.ts`, `emitter/modes.ts`; `parser/effect-checks.ts`, `parser/time-checks.ts`; `effects-host.ts`, `extension-slots.ts`, `extensions-eager.ts`; `components/student-messages.ts`; `i18n/*`; `interactions/feature-ids.ts`; `formats/columns.ts`.
- *Neutral* (81 files): everything else on the document side (the document front door and checks, the whole-document schemas `map.schema.ts` and `map-v2.schema.ts`, the model, convert, export, extensions, wording, utils). A neutral file may import either side; the classification is refined when the style directory is actually drawn.

Document files by side: neutral 81, style 48, runtime-block 16; style → runtime-block edges 11 (static 10, type-only 1, dynamic 0; files involved 7)

- `classify/compile.ts` → `i18n/number-format.ts`, `i18n/strings.ts`
- `classify/record.ts` → `i18n/number-format.ts (type)`
- `emitter/index.ts` → `emitter/modes.ts`
- `emitter/project.ts` → `emitter/lower-effects.ts`, `emitter/modes.ts`, `interactions/feature-ids.ts`
- `formats/cog-spec.ts` → `extension-slots.ts`
- `schemas/classify.schema.ts` → `i18n/number-format.ts`
- `schemas/layer.schema.ts` → `extension-slots.ts`, `effects-host.ts`

What the eleven say: the layer schema validates `effect:` and `classify:` through the two slots, so the style schema is bound to the plugin mechanism (the RFC's generic slot in the document package fixes the home, not the edge; the seam then needs the slot *read* to sit on the neutral side); `emitter/project.ts` is one function that projects both halves, so the style projection and the runtime-block lowering (`lower-effects`, `modes`, feature ids) need separating; `classify:` produces legend entries and formatted labels, which is where it reaches `i18n`. None of this is urgent: the seam is triggered only by a consumer outside the framework.
