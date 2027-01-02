---
title: "Package map for the split, and the upstream list"
type: design
date: 2026-12-28
status: working draft (companion to ADR-002; nothing here is decided)
companion: 2026-12-28-001-adr-002-package-split-and-naming.md
measured_on: main at fce47ca6
---

# Package map for the split, and the upstream list

Companion to ADR-002. The ADR decides the cut and the rules; this document says where every file in the tree goes, where the work in flight lands, and what is offered upstream. Package names use the `@nolli` scope, reserved on npm on 2026-12-28. Name decisions of 2026-12-28 and 2026-12-29 are recorded in ADR-002 (Naming) and reflected below.

## 1. The packages

| Package | Working name | What it is | Depends on | Version group |
|---|---|---|---|---|
| Document | `@nolli/document` (decided 2026-12-29) | parse, validate, diagnose, normalize, compile, emit, convert; JSON Schemas; document versions and migrations; the plugin slot and the reader interface. Subpath `@nolli/document/style`: the style block alone (schema, sugar lowering, emitter), lint-separated from the runtime-block code so it can be spun out later | `yaml`, `zod`; `toml-eslint-parser` lazy; nothing in this repo | framework, lockstep |
| Runtime | `@nolli/runtime` (decided) | `<ml-map>`, `<ml-scrollytelling>`, renderer, interactions, data loading, live documents, legends, React entry | `@nolli/document`; `maplibre-gl` peer; formats plugin as an optional peer loaded on demand | framework, lockstep |
| Astro | `@nolli/astro` | `Map`, `FullPageMap`, `Scrollytelling`, `Chapter`; content-collection loaders | `@nolli/document`, `@nolli/runtime` | framework, lockstep |
| CLI | `@nolli/cli`, bin `nolli` (alias `mlym` kept) | validate, emit, convert, schema, init, breaks, prepare, bake, preview | `@nolli/document`, formats plugin; `@nolli/runtime` for preview | framework, lockstep |
| npx entry | `nolli` (bare; replaces the `maplibre-yaml` wrapper) | `npx nolli init` with no install | `@nolli/cli` | framework, lockstep |
| Formats plugin | `maplibre-gl-*`, see §6 | protocols, cloud readers, reprojection, STAC resolver, grid decoders; works on any MapLibre map and in Node | bundles `pmtiles`, `flatgeobuf`, `hyparquet` + compressors, `geotiff`, `proj4`; `maplibre-gl` optional peer (for `addProtocol` only) | independent |
| 3D Tiles renderer | `@nolli/3d-tiles` (decided 2027-01-01; private and unpublished today as `@maplibre-yaml/3d-tiles`) | the framework adapter: implements the `3d-tiles` document vocabulary through the plugin slot (`tiles` kind), the fallback notice, the Google attribution block and the effects hook, drawing with three.js and 3DTilesRendererJS in a MapLibre custom layer. Not an ecosystem plugin: three MapLibre 3D Tiles integrations already exist on the same renderer (ADR-002 Naming, second clause). Its renderer-level differences (globe through the transition, geoid-free grounding, Google sessions and attribution) are offered upstream to `maplibre-gl-three`, after which this package shrinks to the adapter | `@nolli/document`, `@nolli/runtime`; `three`, `3d-tiles-renderer`, `maplibre-gl` peers | framework, lockstep |
| Effects plugin | `maplibre-gl-effects` (bare; decided 2026-12-29) | the effect contract, backends, built-ins, `attachEffects` | `zod`; `maplibre-gl` peer | independent |

Not a package: `docs/` (the framework site at the new domain), `examples/`, `e2e/`. They stay in this monorepo, as do both plugins for now; ADR-002 "Ecosystem structure" gives the spin-out triggers and the rule that plugin docs stay out of the framework site. The Python package is deferred and will be its own repository.

## 2. Where every directory in `core/src` goes

Legend: **D** document, **R** runtime, **F** formats plugin, **E** effects plugin (already outside core). "Split" means the directory is divided; the file list says how.

| Today | Goes to | Notes |
|---|---|---|
| `parser/` | D | whole. `extension-needs.ts` and `document-text.ts` stop importing `formats/decoders` and call the reader interface instead |
| `schemas/` | D | whole. `scrollytelling.schema.ts` takes `STORY_MAP_KEYS` from a D-side `story/keys.ts` |
| `model/` | D | whole; owns `read-v2.ts`, `to-model.ts`, the version fork and future migrations |
| `classify/` | D, one file split | whole, including `breaks.ts` (pure computation over values; the CLI `breaks` command uses it). **Split:** `extension.ts` re-exports `ClassifyRuntime` from the renderer; the lazy chunk becomes two, one per side |
| `emitter/` | D | whole, including `lower-light.ts`, `lower-effects.ts`, `lower-formats.ts`, `lower-grid.ts`. Emit calls `fallback()` through the plugin slot |
| `convert/` | D | whole |
| `export/` | D | the eject-class registry |
| `extensions/` | D | becomes the generic plugin slot (§4) |
| `i18n/` | D | whole |
| `sun/` | D | solar math, `light.sun` checks, time templating of the sun. Erases to spec `light` on emit |
| `types/` | D | whole |
| `utils/` | D, mostly | `attribution.ts` (sanitizer, pure), `bounds.ts`, `html.ts`, `suggest.ts`, `document-base.ts`, `image-refs.ts`, `tile-url.ts`, `config-resolver.ts`, `console-text.ts`, `fit-padding.ts` (the emitter's `lower-fit-to` uses it) → D. `swapped-center.ts` takes `Bounds` from D. `event-emitter.ts` → R |
| `components/` | R, except one file | `student-messages.ts` → D (diagnostics are part of the format). Everything else (elements, error card, loading indicator, chunk cards, author hints, ingest) → R |
| `renderer/` | R, two files split | whole, including `update/` (live documents), `scene-3d.ts`, `classify-runtime.ts`, `legend-builder.ts`, `playback-control.ts`, `flow-layers.ts`. The `*-host.ts` files become R's implementations of interfaces that F defines. **Split:** `time-sources.ts` (`templateKeys`, `fillTemplates`, `timeParameters` → D; `timeSources()` → R) and `map-options.ts` (`stateDefault` → D; the runtime-version shaping → R) |
| `data/` | R, except three files | fetcher, polling, streaming, live, merge, cache, retry → R. `property-names.ts` (used by `classify/breaks.ts`) and `stac-sites.ts` (a document scan that needs no resolver) → D. `resolve-stac.ts`: the resolver → F; the document-aware asset choice (`type:`, `asset:`, `version:`) → D as a rule that produces resolver options |
| `interactions/` | R, except two files | `geometry-bounds.ts` and `feature-ids.ts` are pure helpers the emitter uses (`lower-fit-to.ts`, `project.ts`) → D. The rest → R |
| `scrollytelling/` | R | the DOM-free engine stays R (Astro depends on R anyway); `keys.ts` → D |
| `ui/` | R | whole |
| `formats/` | split, see below | |
| `effects-host.ts`, `tiles-host.ts`, `capabilities.ts` | D | `effects-host.ts` and `tiles-host.ts` (added in 0.12, a line-for-line copy of the effects slot for 3D Tiles) fold into the plugin slot as the `effects` and `tiles` kinds (RFC); `capabilities.ts` stays policy |
| `tiles-words.ts`, `emitter/lower-3d-tiles.ts`, `parser/tiles-checks.ts`, `schemas/sources/3d-tiles.ts` | D | the `3d-tiles` source and layer's schema, checks, wording and emit lowering (0.12) |
| `renderer/tiles-layers.ts` | R | attaches the 3D Tiles host to the live map |
| `extension-slots.ts`, `extensions-eager.ts` | split | the `classify`, `source-checks`, `sun` slots → D; the `extras`, `messages` slots → R |
| `react.ts`, `register*.ts`, `maplibre.ts`, `index.ts` | R | entries |

### `formats/` file by file

| File(s) | Goes to | Why |
|---|---|---|
| `http.ts`, `lib/cloud-reader.ts` | F | range requests and the static-host workarounds; no document knowledge |
| `pmtiles.ts`, `lib/pmtiles.ts` | F | protocol registration and header reads |
| `cog.ts`, `cog-header.ts`, `cog-protocol.ts`, `lib/cog.ts`, `lib/cog-first-block.ts`, `lib/cog-reader.ts`, `lib/cog-warp.ts`, `lib/cog-render.ts` | F | protocol, preflight, tile reading, warping, band rendering. `cog-render` takes a colour ramp as an option; today it reaches into classify palettes |
| `cog-spec.ts` | D | constants the parser's `cog-checks.ts` validates against |
| `cog-runtime.ts` | R | wiring between the renderer and the protocol |
| `lib/proj.ts`, `lib/epsg-table.ts`, `crs.ts` | F | reprojection and the generated EPSG table; `crs.ts` stays F if it needs the table, otherwise the check moves to D. Verify |
| `flatgeobuf.ts`, `lib/flatgeobuf.ts`, `geoparquet.ts`, `lib/geoparquet.ts`, `lib/geoparquet-brotli.ts`, `hyparquet-compressors.d.ts`, `zstd-unavailable.ts`, `lib/decode-worker.ts` | F | readers to GeoJSON with size limits and callbacks as options |
| `columns.ts` | D | GeoParquet column selection reads expressions, popups, legends, `classify:` and story actions. Produces the `columns` option F accepts |
| `detect.ts`, `errors.ts`, `large-data.ts`, `wording/*`, `describe-failure.ts` (the wording half) | D | detection from scheme, extension or `format:`; limits and hints; the plain-language catalogue. F returns structured error codes; D owns the words |
| `lib/stac.ts` | F | catalog → collection → item → asset with caps, options in |
| `grid.ts`, `lib/grid.ts`, `lib/png.ts`, `lib/geotiff-bands.ts` | F | grid decoders (PNG-encoded fields, grib2json, GeoTIFF bands) |
| `lib/flow/*` | R, lazy chunk | the WebGL particle and scalar-field layers are rendering code, not a format. ADR-001 class: deviation. The 2026-11-14 decision keeps them in the framework behind a lazy module, not in effects; revisit if they grow a fallback story |
| `lib/geojson-split.ts`, `lib/geojson-tiler*.ts` | R, lazy chunk | large-GeoJSON tiling in a worker is loading machinery (the 2026-12-24 large-vector plan) |
| `protomaps-style.ts` | D | the `mapStyle: { pmtiles, flavor }` shorthand lowers to a style; used by emit and the renderer; bundles `@protomaps/basemaps` |
| `protomaps-basemap.ts` | R | applies the basemap to a live map: imports `maplibre-gl` types, the runtime version probe and the protocol registration |
| `decoders.ts`, `host-link.ts` | split / R | **Split:** `decoders.ts` becomes two loader tables, D's for `toml`, `convert`, `classify`, `sun`, `source-checks` and R's for the reader chunks, `story`, `extras`, `messages`, `update`, `live`, `flow`. `host-link.ts` → D (PR #354): it is a leaf of contract strings (the registry key, the error name, the foreign-chunk detail) that the document-side seam reads; the CDN-build mechanism itself is `scripts/host-link.ts`, outside the package |
| `build-flags.d.ts`, `worker-source.d.ts`, `proj4-lib.d.ts` | with their users | build typings |

### Outside core

| Today | Goes to |
|---|---|
| `packages/effects/*` | E, as is. Its `host.ts` is rewritten against the generic slot |
| `packages/astro/*` | `@nolli/astro`; `utils/loader.ts`, `collections*.ts`, `feature-ref-*.ts`, `zod-bridge.ts` import D; components import R |
| `packages/cli/commands/{validate,emit,convert,schema,init,breaks}` | CLI on D, with a Node reader from F for cloud checks and STAC |
| `packages/cli/commands/{prepare,bake}`, `lib/{cog-refs,stac,data-loader,rasterize,bake}` | CLI on D and F; `bake` keeps `sharp` |
| `packages/cli/commands/preview`, `preview/*` | CLI on R through Vite |
| `packages/maplibre-yaml` | retired; bare `nolli` takes its role |

Corrections of 2026-12-28 from the import-graph baseline (`2026-12-28-004-import-graph-baseline.md`) are folded in above: five pure helpers moved to D, `protomaps-basemap.ts` to R, and five files marked **Split** because each holds code from both sides.

## 3. New seams that must exist before the move

1. **The plugin slot** (D). One realm-global registry, `globalThis[Symbol.for("nolli/plugins")]`, with an integer protocol version and kinds: `effects`, `reader`, later `models`. Replaces the effects slot, the version-keyed format host link, and `extension-slots.ts`. A plugin registers `{ kind, protocol, impl, paramSchemas?, jsonSchemaFragments? }`. D validates params through it at parse time and calls `fallback()` on emit; R attaches at render time.
2. **The reader interface** (D declares, F implements, R and CLI supply). Capabilities rather than bytes: `probe(url, hint) → { format, header, crs, columns, size }`, `readFeatures(url, { columns, limits, callbacks })`, `resolveStac(ref, options)`, `decodeGrid(...)`. Validation without a reader runs the offline subset and says so.
3. **Error codes, not words, across the boundary.** F throws `FormatError { code, detail }`; D maps codes to the student-facing catalogue and i18n. `describe-failure.ts` splits along that line.
4. **Boundary lint.** `eslint-plugin-boundaries` or `no-restricted-imports` with the ADR's dependency rules, warn first, error before extraction. Add the subpath entries `core/document`, `core/runtime`, `core/formats` so the rules can be checked before any package exists.
5. **The style/runtime seam inside the document package.** The style block's schema, sugar lowering and emitter live in their own directory with the subpath `@nolli/document/style` and import nothing from the runtime-block code (chapters, popups, legends, live, effects params, state). Its student messages and i18n keys sit in a separable catalogue. The import-graph script gains this edge class (ml-0vdf.5). This keeps the spin-out of a standalone style-authoring package a week of extraction rather than a redesign, and it is triggered only by a consumer outside nolli.

**The entries, and how seams 4 and 5 are tested before extraction (2027-01-02, ml-0vdf.23).** `packages/core/entries/` holds one internal entry per future package: `document.ts`, `document/style.ts`, `runtime.ts`, `formats.ts`. Each re-exports the root entry's exports whose source module §2 sends to that package (runtime adds the `components` and `scrollytelling` subpaths; formats adds the reader plugin and its registration). They sit outside `src/` on purpose, so the boundary lint's file map gains no unmapped files, and no `package.json` export names them; `tsc -p entries` typechecks them as part of `typecheck`. Two checks read them:

- `node scripts/adr-002-entry-graphs.mjs` walks each entry's *transitive* import graph (static, type-only and dynamic, classified as the lint classifies them, with the lint's table from `scripts/lib/adr-002-package-map.mjs`) and lists every edge that leaves the package: document stays in D; style stays in D and off the runtime-block side; runtime stays in R and D, reaching F only through `import()`; formats stays in F. `packages/core/tests/build/adr-002-entries.test.ts` asserts the list against `entries/allowlist.json` in both directions, so a new knot fails and a cut knot must be removed from the list (`--write`): a ratchet. On 2027-01-02: document 9 crossings, style 30, runtime 29, formats 32 (type-only included).
- `pnpm --filter @maplibre-yaml/core build:entries` builds each entry alone with tsup, every file outside its package, `maplibre-gl`, npm dependencies and dynamic imports external, into `node_modules/.cache/adr-002-entries/` (not published, in no size record), and prints minified and gzip -9 sizes plus the foreign files a *value* still reaches after tree shaking. On 2027-01-02: document 161.9 KB, style 67.4 KB, runtime 83.0 KB (46 document files imported, allowed), formats 9.5 KB.

When an entry becomes a published subpath, it moves into `src/`, gains a `FILE_RULES` line, and its allowlist must be empty.

## 4. Where the work in flight lands

| Plan or unit | Lands in |
|---|---|
| 0.12 looks (ml-3mwb U1), shared GLSL helpers (U2), `i.sun`/`i.lit` (U4), attributes and `i.camera`/`blend`/`i.edge` (U5), ground shadows (U7), screen backend (U8), line backend (U9), fill backend and shared pipeline (U10) | E |
| `light.sun` schema, solar function, erasure (U3) | D (`sun/`, `schemas/`, `emitter/lower-light.ts`) |
| Time-templated sun, `setSun`, chapter `setGlobalStateProperty` (U6) | D for the schema and chapter action; R for `setSun` and state |
| Binding profiles and docs (U11) | docs |
| Unified effects contract (U1–U8): contract inputs as data, audit, committed matrix, one `i.*` assembly, write-once registration, one guard, demo pages, the guide | E for code and the matrix; docs and `e2e/` for pages and tests |
| Flow and field layers and a time dimension | D for the layer and `type: time` schemas and checks; R for `flow-layers.ts`, `time-sources.ts`, `playback-control.ts` and the lazy flow chunk; F for grid decoding |
| Large vector data off the main thread | R, lazy chunk; one upstream filing (§5) |
| Spikes S1–S2 | inputs to the 0.12 plan; no package of their own |
| JSON Schema and agent affordances | D |
| Schema versioning RFC (dual-version parsing, shims) | D, `model/` |

Rule for the agents on those plans: keep landing in `core` and `effects` as today. The lint rule, once in warn mode, tells each unit which future package its files belong to; nothing needs to move early.

## 5. Upstream

Three lists, because "contribute to the ecosystem" means three different things.

### 5a. Offer: code of ours that belongs upstream

| What | To | What stays with us afterwards |
|---|---|---|
| Non-Mercator COG warping: EPSG:4326 in closed form, projected CRSs through a proj4 mesh (`lib/cog-warp.ts`, `lib/proj.ts`); COG header preflight; an optional `geotiff` `Pool` (bead ml-cnv.12) | `@geomatico/maplibre-cog-protocol` | the palette and ramp options, STAC glue, and the document-side checks. If accepted, F wraps upstream for COG instead of carrying its own protocol |
| 3D Tiles renderer improvements: drawing through the globe transition and on MapLibre's sphere (the spike's `geo.js` sphere path, within 1 px), grounding at the root bounding volume instead of an EGM96 geoid grid (their default 15-arcminute grid is 1.19 MiB, the optional 5-arcminute one 6.25 MiB; the datum can be disabled), Google Photorealistic sessions and the live copyright line, device-class tile and cache budgets (`packages/3d-tiles`, `docs/brainstorms/2026-12-29-3d-tiles-spike.md`) | `maplibre-gl-three` (MIT; what MapLibre's own 3D Tiles example is built on; our spike already credits its camera decomposition). Ask before PR, as with geomatico. Cesium's ecosystem grants fund 3D Tiles implementation work and are worth naming in the conversation | the nolli adapter (`@nolli/3d-tiles`): document vocabulary, fallback, emit, slot host, effects hook |
| Static-host range workarounds: Fastly's 416 on oversized suffix ranges, GitHub Pages hiding `Content-Range` cross-origin (`http.ts`, `lib/cloud-reader.ts`) | `pmtiles` (JS), `flatgeobuf` (JS) where each does its own fetching | our shared reader keeps the strategy for formats that do not |
| GeoParquet to GeoJSON: geo metadata, WKB decode, footer and bbox-column prefetch, codec loading including the brotli and zstd paths | the `hyparquet` ecosystem, as a sibling reader package or examples | the document-driven column selection (D) |
| The bundled EPSG definitions table and its generator (`lib/epsg-table.ts`) | `proj4js` as an optional definitions bundle, if nothing equivalent exists; check `epsg-index` first | a thin loader |
| Four maplibre-gl bugs already beaded: pattern flash at integer zoom (ml-aot.140), overzoom `latestRawTileData` drift (ml-lzu), globe `queryRenderedFeatures` miss on a zoom-0 extrusion (ml-6dv), worker not posting URL data back, #9280 (ml-07fu) | `maplibre-gl` issues, with our reproductions | the workarounds until the fixes ship in our supported range |
| A `CustomLayerInterface` tile-access API: the effects backends reuse MapLibre's tile selection and tile bytes by reaching past the public API. ADR-001 names this as MapLibre's gap. The effects package is the evidence for a feature request, and the 0.12 terrain work (`renderToTerrainTile`, ml-3mwb.7.8) adds to it | `maplibre-gl` design discussion | the backends, now on a public API |
| The `by-view GeoParquet` profile ask already drafted in the large-data plan | `tylertoo` | the `prepare` recipes |

Order: COG first, because it decides how big the formats plugin is; then the range workarounds; the maplibre-gl bugs any time, since they cost nothing but a reproduction; the tile-access API after the unified contract lands, when the need is documented.

### 5b. Adopt: code of ours that an upstream already does

| Ours | Upstream to evaluate | Condition |
|---|---|---|
| `lib/stac.ts`, the static-catalog resolver | `stac-js` | keeps our caps (document and fetch limits) and runs in the browser without a build step |
| `lib/geojson-tiler*.ts` | `@maplibre/geojson-vt` worker path, already bundled | the large-vector plan's numbers decide (bead ml-07fu) |
| `protomaps-style.ts` layers lowering | `@protomaps/basemaps`, already bundled | nothing to do beyond staying current |

### 5c. Announce: entries and docs

- awesome-maplibre: one entry each for the formats plugin and `maplibre-gl-effects`, under data and rendering; one entry for the framework under "built with". After the rename, not before.
- The "Writing effects" guide and the contract matrix are the public face of the effects plugin; the plugin's README points at them.
- The docs gallery that reproduces MapLibre's examples in a document is the clearest demonstration of the authoring pitch; keep it, link it from the framework entry.

### What we keep because it is the point

The document format and compiler with plain-language diagnostics; `classify:` with its legend; stories and live documents; the effect contract with fallback by construction; document-aware cloud reads from a static host; `prepare`'s large-data guidance. None of this has an upstream, and none of it should be made to look like one.

## 6. Naming the formats plugin

Descriptive and bare, so any MapLibre user finds it without knowing the framework. The right name depends on what survives §5a. If geomatico takes the COG work, the plugin is mostly readers and a resolver, and a name like `maplibre-gl-cloud-sources` or `maplibre-gl-static-sources` fits ("sources" is MapLibre's own word for where data comes from). If the COG protocol stays with us, `maplibre-gl-cloud-formats` covers protocols and readers both. Both plugins share the `maplibre-gl-` prefix (decided 2026-12-29). Decide after the upstream answer, not before.

## 7. Order of work

Maintainer decision, 2026-12-28: only §5 starts before 0.12 ships. Nothing in §2, §3 or §4 moves until then; the agents on the 0.12 plans keep landing in `core` and `effects` as today.

**Now**
1. Open the COG conversation with geomatico (§5a, first row). Its answer decides §6.
2. File the four maplibre-gl bugs with reproductions (ml-aot.140, ml-lzu, ml-6dv, ml-07fu).
3. Draft the range-workaround offers to `pmtiles` and `flatgeobuf`; check `epsg-index` before offering the EPSG table.

**After 0.12**
4. Boundary lint in warn mode with the §2 mapping as its rule set.
5. Cut the knots: host interfaces inverted, parser off `formats/decoders`, messages to D, type strays to D.
6. Build the plugin slot and the reader interface inside `core`; move effects and the lazy format chunks onto them.
7. Subpath entries `core/document`, `core/runtime`, `core/formats`; lint to error mode.
8. Extract the packages and rename in one release, timed against the course term that starts January 2027 (see ADR-002 open question 9); deprecate the old names; redirect the domain; keep `<ml-map>` and `mlym` as aliases.
9. awesome-maplibre entries and posts.

## 8. Two workstreams

Maintainer direction, 2026-12-28: run the upstream offers and the refactor as separate agent workstreams. The class stays on 0.12. Neither workstream touches files the 0.12 effects agent or the docs-triage agent owns.

### Why they separate cleanly

- **Different trees.** Upstream work happens in forks of other repositories and in drafts; the refactor happens in `packages/`. Nothing overlaps.
- **Different clocks.** Upstream is now, and its pace is set by other maintainers. The refactor waits for the 0.12 tag and then moves fast.
- **Different authority.** Upstream posts under the maintainer's GitHub identity and is outward-facing; the refactor is internal until the release.
- **Students are insulated by the pin.** Course pages load `@maplibre-yaml/core@0.12` by minor from unpkg or esm.sh. Nothing on `main` after 0.12 reaches them. Class-critical fixes go on a `release/0.12.x` branch cut at the 0.12.0 tag, as `release/0.6.x` was, and publish as 0.12.x patches. Check the release workflow concurrency bug (ml-tfd.9) before relying on that branch to publish.

### Definition of done for every workstream (maintainer, 2027-01-01)

No unit of work in any ADR-002 stream is complete when its gate passes. Each one follows the compound-engineering flow, in this order, before its PR is opened or un-drafted:

1. **Work.** Implement against the unit's brief and file-ownership line. `pnpm presubmit` exit 0, captured to a file with `$?` checked directly.
2. **Review.** Run `ce-code-review` on the branch diff and apply every confirmed finding. Then `ce-simplify-code` on the changed files with behaviour preserved, and presubmit again.
3. **Compound.** If the unit solved a non-obvious problem (a build or chunk-splitting surprise, a CSS layering interaction, a test-spy retargeting, a matrix flake), record it with `ce-compound` under `docs/solutions/` so the next agent does not rediscover it.
4. **Report.** The PR body says what the review found, what was fixed, and what was left for the maintainer, with the unit's numbers (dist diff, lint count, entry size, presubmit). Ready-for-review requires the full CI matrix green, including the browser-verification legs; presubmit alone is not ready.

Agents never merge and never apply the `ready-for-agent` label. Stacks of PRs stay at most two deep. The maintainer merges green PRs in one batch per visit.

**Size budgets during the refactor (maintainer, 2027-01-01; amended 2027-01-02).** Get the code right first; size is audited once the split settles. **From 2027-01-02 the size gates report and do not fail** (`enforce: false` in `size-baseline.json` and `size-budgets.json`, PR #371): an over-budget entry, story page, chunk, closure or declarations total prints a warning line and the PR stays green; bookkeeping checks (a new chunk without a record) still fail. A PR that grows a record still raises it to the measured value with the note, so the audit has the data; the story page now carries the entry's 3,072-byte allowance as well. The audit bead (ml-0vdf.21) flips `enforce` back to true. No unit changes its design, drops a part, or reshapes an API to fit a budget in `size-baseline.json`. When a correct unit exceeds a budget, it raises that baseline to the measured value in the same PR and records, in the PR body and the bead, which budget, the old and new numbers, and what the bytes are. Tidying that makes the code better is welcome; contortion is not. One bead (ml-0vdf.21) holds the size audit that follows the split: re-baseline, find what the slot, the seams and the reader cost, and claw back with the lazy-loading plan's tools rather than by bending the design.

Two mechanics learned on 2027-01-01, binding from now on:
- **A retargeted PR gets no CI until a new push.** The CI workflow runs on pull-request events against `main`; changing a stacked PR's base to `main` after its parent merges does not fire one. After every retarget, merge `main` into the branch and push, then wait for the matrix.
- **A green matrix on a stale base is not green.** If `main` moved under a PR after its matrix ran (#359 broke against #352 this way, by 2 px), merge `main` in and let the matrix run again before marking it ready.

**Standing file-ownership table while the current streams run** (2027-01-01):

| Stream | Owns | Must not touch |
|---|---|---|
| Decoders split (ml-0vdf.13) | `formats/decoders.ts`, `formats/seam.ts`, the new document-side seam file, `tsup.config.ts` `SEAMS`, `tests/lazy-chunks`, `tests/build/strip-describe`, `parser/document-text.ts`, `parser/document-value.ts`, `convert/`, the seam's spy tests; one `FILE_RULES` line next to the seam rule | `formats/errors.ts`, `formats/describe-failure.ts`, `formats/wording/*`, chrome files, `packages/tokens`, `docs/src/` |
| Chrome design system (ml-djax) | `renderer/legend-builder.ts`, `renderer/params-builder.ts`, `renderer/playback-control.ts` (style parts), `renderer/chrome-*`, `components/styles.ts`, `scrollytelling/styles.ts`, `scrollytelling/story-legend.ts` (style parts), `ui/`, `packages/tokens`, chrome tests and docs pages | `formats/`, `parser/`, `convert/`, `tsup.config.ts`, the package-map script, `docs/plans/2026-12-28-*` |
| Reader interface (ml-0vdf.9) | the new reader types and codes module(s), additive lines in `plugins.ts`, the RFC document; one `FILE_RULES` line at the end of the array | `formats/decoders.ts`, `formats/seam.ts`, `tsup.config.ts`, the parser and convert files above, chrome files; `formats/errors.ts` only additively |
| Record keeping (this session) | ADR-002, the companion, the baseline, beads under ml-0vdf | package source |

### Workstream A: upstream offers (now)

**Home.** Forks of the upstream repositories under a separate directory, not this repo. Drafts and reproductions in this repo under `docs/upstream/<target>/` on their own worktree, if kept in the repo at all. No file under `packages/` changes.

**Order and form.**
1. **geomatico, ask before PR.** Open one issue: what we built (EPSG:4326 in closed form, projected CRSs through a proj4 mesh at under half a pixel, header preflight, optional `geotiff` pool), a standalone demo page that shows a projected COG drawn by their protocol and by ours side by side, the plan that describes the approach (`docs/plans/2026-12-05-001-feat-reprojection-plan.md`), and the question of whether they want it. A PR follows a yes. The repo is small and MIT; a large unannounced PR would be the wrong first contact.
2. **maplibre-gl, four issues with minimal reproductions.** Use the maplibre-gl CDN in a jsfiddle or codepen, one per bead (ml-aot.140, ml-lzu, ml-6dv, ml-07fu), following their issue template. Search existing issues first; two of these may already have threads to join rather than open.
3. **pmtiles and flatgeobuf, issues with a reproducing host.** A file on GitHub Pages and a file behind Fastly, the request that fails, the fallback we use. Check whether the JS libraries already handle either case before filing.
4. **hyparquet (`hyparam/hyparquet`), lowest priority.** Ask whether a GeoParquet reader belongs as an example or sibling package before writing one.
5. **The CustomLayer tile-access proposal waits** until the unified effects contract lands and the need is documented; MapLibre takes features through design proposals, not issues.

**Authority line.** The agent drafts issue bodies, reproductions and fork branches, and prepares the exact `gh issue create` or PR command. The maintainer files, or says "file it" per item. Nothing is posted to another project without that.

**Beads.** ml-0vdf.1, ml-0vdf.2, and the four maplibre-gl beads. `ready-for-agent` stays human-applied.

### Workstream B: the refactor (prep now, tree after 0.12)

**Home.** This worktree (`library-shuffle`, branch `mariogiampieri/library-shuffle`). Until the 0.12 tag exists, only `docs/plans/` changes here.

**Before the 0.12 tag, docs and analysis only.**
1. Merge the two ADR documents to `main` as plan prose, so the 0.12 and docs-triage agents can read them from `main`.
2. Write the plugin slot and reader interface as an RFC: shapes, protocol version, the offline subset of checks, error codes. This is the design most likely to be wrong on the first try, so it should be argued on paper first.
3. Draft the boundary lint configuration as a file in `docs/plans/`, not yet wired, using §2 as its rule set.
4. Write a read-only import-graph check that reports every import crossing the §2 boundaries, run it against `main` as 0.12 units land, and keep the knot list current. Do not fix anything it finds.
5. Write the rename checklist: domain and redirect, `$schema` URLs, `npm deprecate` text, the element-tag aliases, the template repository's import map, the awesome-maplibre entries, the README and docs front page.

**After the 0.12 tag, small PRs on `main`, never one long branch.** Lint in warn mode; knots cut one directory at a time; the slot and reader; subpath entries; lint to error. Each PR passes `pnpm presubmit` and changes no behaviour, so they can merge while docs triage and bug fixes continue. The extraction and rename are the one large release PR at the end, timed against the course term (ADR-002 open question 9). A long-lived refactor branch would rot against every other PR and is the main failure mode to avoid.

**File ownership while 0.12 is open.** The 0.12 effects agent owns `packages/effects/`, `core/src/effects-host.ts`, `core/src/emitter/lower-light.ts`, `core/src/sun/`, `core/src/schemas/map*.schema.ts` and the docs gallery. The docs-triage agent owns `docs/src/content/docs/`. Workstream A owns `docs/upstream/` and external forks. Workstream B owns `docs/plans/2026-12-28-*` and, after the tag, the `core` package structure, the ESLint configuration and `scripts/`.

**Beads.** ml-0vdf is the epic. Prep tasks can start now; tree tasks are deferred in beads until 0.12 ships.

## 9. A `nolli` branch as v2, or a live changeover

Maintainer question, 2026-12-28: prepare the rename as a v2 on a `nolli` branch, or change over live in the existing tree.

**Recommendation: both, in sequence, and neither for long.**

- **Everything behaviour-neutral goes to `main` as small PRs** after the 0.12 tag: the lint rule, the knots, the plugin slot and reader (RFC in `2026-12-28-003-rfc-plugin-slot-and-reader.md`), the subpath entries. These are invisible to users, they are what docs triage and bug fixes have to rebase over, and parking them on a side branch is the rot scenario. They also keep publishing as `@maplibre-yaml/*` patches, which costs nothing.
- **The extraction, the rename and the docs re-skin go on one short-lived integration branch**, because they cannot land as a sequence of invisible PRs: the day the packages change name, the docs site, the README, the examples, the templates and the element tag all change together. That branch publishes **prereleases** through changesets pre mode (`pnpm changeset pre enter nolli`, giving `0.13.0-nolli.N` or `1.0.0-alpha.N`) so the new packages can be installed and the new docs site previewed under the new domain before anyone is pointed at it. It should live weeks, not months, and merge as the release.
- **The class never sees either.** Course pages pin the minor on unpkg and esm.sh. Cut `release/0.12.x` at the 0.12.0 tag for class-critical fixes; the release workflow already publishes from `release/**` with a non-`latest` dist-tag.

**Two mechanics to know before cutting the branch.**
- The release workflow triggers only on `main` and `release/**`. A branch called `nolli` publishes nothing unless the workflow adds it or the branch is named `release/nolli`. The second is the smaller change and reads correctly: it is a release line in preparation.
- `.changeset/config.json` has an empty `fixed` group. Lockstep for the framework packages needs the group added, with the two plugins left out of it, in the same PR that creates the new package names.

**Rename the repository, do not create a new one.** GitHub redirects the old repository URL, clone URL and links after a rename, so `design-practices/maplibre-yaml` becoming `design-practices/nolli` keeps the stars, issues, history, the Cloudflare Pages project and the beads sync ref (`refs/dolt/data`) intact. A fresh repository would lose all of that and break every link in the vault and the ledger. Do the rename at the release, from the integration branch's merge, in the same hour as `npm deprecate`.

## 10. Rename checklist

Maintainer agreed with every recommendation on 2026-12-29. Counts are files on `main` at the time of the inventory (2026-12-29). Items marked **(maintainer)** need an account only the maintainer has; nothing below is done by an agent without that.

### Before the integration branch is cut

- [ ] **(maintainer)** Register `nolli.dev` (unregistered 2026-12-28). Keep the old domain registered for years.
- [ ] **(maintainer)** Reserve `nolli` on PyPI with a placeholder (free 2026-12-28; names there cannot be recovered).
- [ ] **(maintainer)** Verify the GitHub handle plan: repository stays `design-practices/…` and is renamed at release; no new organization.
- [ ] Read the MapLibre trademark policy once; confirm "built on MapLibre" in the tagline, no logo, and the `maplibre-*` plugin name is descriptive use.
- [ ] Decide the formats plugin name after geomatico answers (ml-0vdf.1).

### First tree PR after the 0.12 cut: brand indirection (behaviour-neutral, before the lint rule)

Route every brand-bearing contract surface through one place each, so release day changes constants rather than 400 files: one brand constant (console prefix, sentences), one docs base URL, one i18n prefix that accepts both spellings on read, one event dispatcher that emits both names, one metadata-key table that writes new and reads both, one config-file list. Rows 3, 3b–3e, 6 and 7b above. Lives in the runtime, the emitter and the CLI loader. Bead ml-0vdf.8.

### In the integration branch (`release/nolli`, publishes prereleases)

| # | Surface | Today | Change | Count |
|---|---|---|---|---|
| 1 | npm package names | `@maplibre-yaml/core`, `astro`, `cli`, `effects`; `maplibre-yaml` wrapper | `@nolli/document`, `@nolli/runtime`, `@nolli/astro`, `@nolli/cli`, bare `nolli`, `maplibre-gl-effects`, `maplibre-gl-*` formats; changesets `fixed` group for the four framework packages, plugins outside it | 853 files |
| 2 | Element tags | `<ml-map>`, `<ml-scrollytelling>` | `<map-doc>`, `<map-story>`; old tags registered as aliases | 441 / 120 |
| 3 | DOM events | twenty distinct `ml-map:*` and `ml-scrollytelling:*` events (`error`, `load`, `update-applied`, `layer-click`, `source-loaded`, …); docs, examples and map-party listen to eight of them | one dispatcher emits both the old and the new name during the alias period | 20 names |
| 3b | i18n string keys | authors write `maplibre-yaml.Legend.Title: …` in `locale:` tables; ten docs pages teach it | new prefix on write; **accept both prefixes on read** for the alias period (a document-format compatibility item, not just UI) | 1 constant, 10 docs pages |
| 3c | style.json metadata keys | `maplibre-yaml:classify`, `grid-sources`, `3d-tiles-sources`, `description`, `dev-reload`, written into exported styles and read back by the runtime and parser | one key table: write the new prefix, read both | 5 keys in 5 files |
| 3d | Config file names | the CLI loader reads `maplibre-yaml.config.{json,yml,yaml,js,mjs}` | add `nolli.config.*` first in the list, keep the old names | 1 list |
| 3e | CLI identity | citty command name, SARIF tool `name` and `informationUri` | `nolli`, new repository URL | 2 files |
| 4 | CSS classes | five distinct `ml-*` classes in core, mentioned on three docs pages | **deliberately unchanged** for the rename (students' stylesheets keep working); cheap to revisit inside the chrome design-system work, which owns these classes | 5 classes |
| 5 | CLI | bins `maplibre-yaml`, `mlym`; `npx maplibre-yaml` in docs | bin `nolli`, `mlym` kept as alias; `npx nolli` in docs | 302 / 42 |
| 6 | Console prefix and student-facing sentences | `[maplibre-yaml]` at 105 sites; about ten notice and chunk-card sentences name the library as the actor | one brand constant for both | 105 + ~10 |
| 7 | Internal keys | effects-host symbol, host-link key, story-impl symbol | per the RFC: plugin-slot key with one-minor fallback; host link follows the version; story-impl follows the slot pattern | 78 files |
| 7b | Docs links in source | six hard-coded links to the current domain inside hints and notices | one docs base-URL constant | 6 |
| 8 | `$schema` URLs | `docs.maplibre-yaml.org/schema/...` | new documents get `docs.nolli.dev/schema/...`; **serve the schema files at both domains**, not just a redirect; old URLs valid indefinitely | 27 + 10 docs |
| 9 | Docs site and landing | `docs.maplibre-yaml.org`, title "maplibre-yaml" | **`nolli.dev` root is the landing page** (PR #326, maintainer 2026-12-29 and 2027-01-01); **`docs.nolli.dev` is the framework documentation**, with an Ecosystem page linking the plugins; path-for-path 301 from the old docs domain to `docs.nolli.dev`; title, README, front page, social cards | 256 |
| 9b | Plugin docs | effects guide, contract matrix and gallery pages inside the framework docs | each plugin gets a complete README in its package folder and example pages at a neutral URL (repository GitHub Pages, not under `nolli.dev`); the "Writing effects" guide and contract matrix move to the effects package's docs folder (ADR-002, Ecosystem structure) | |
| 10 | CDN pins in docs and examples | `unpkg.com/@maplibre-yaml/core@0.11` | new scope and version; the student template repository the same day | 36 |
| 11 | Repository references | `design-practices/maplibre-yaml` | updated after the rename: `.changeset/config.json` repo, `scripts/release.sh` dist-tag probe, 13 workflow lines, badges, CLAUDE.md | 42 |
| 12 | map-party | scope and tags | one scope and one tag per file; coordinate with that repo's owner | 63 |
| 13 | Beads | `ml-` prefix | **unchanged** |  |
| 14 | Vault | compiled pages name both | one raw note linking old and new names for the nightly ingest |  |

### Release day, in order

1. Publish the final versions from the integration branch (prereleases smoked first).
2. `npm deprecate` every `@maplibre-yaml/*` package and the `maplibre-yaml` wrapper, each message naming its replacement. Deprecate only; no shim release.
3. Rename the repository on GitHub (redirects clones, links and the beads sync ref). Update the references in item 11.
4. Switch DNS: `nolli.dev` (landing) and `docs.nolli.dev` (docs) live, old docs domain redirecting path-for-path to `docs.nolli.dev`, schema files served at both.
5. Deploy docs; update the student template repository and map-party.
6. Announce; awesome-maplibre entries for `maplibre-gl-effects`, the formats plugin and the framework.

Rollback is cheap at every step before the announcement: old packages and the old domain keep working throughout.

### Alias period

At least through 2027 and never removed mid-term, stated in the upgrade guide. Covers `<ml-map>`, `<ml-scrollytelling>`, the old event name, the `mlym` bin, the old plugin-slot key (one minor only, per the RFC) and the old `$schema` URLs (indefinitely).

### Deliberately not renamed

Beads prefix; CSS classes; git history; the document `version:`; the `maplibre-` names on the formats plugin; every existing `$schema` URL.
