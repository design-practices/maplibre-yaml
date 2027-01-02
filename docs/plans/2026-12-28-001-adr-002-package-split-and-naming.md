---
title: "ADR-002: Split core into a document package and a browser runtime, with formats and effects as standalone plugins, and rename the framework"
type: adr
date: 2026-12-06
revised: 2026-12-31
status: accepted
---

# ADR-002: Split `core` into a document package and a browser runtime, with formats and effects as standalone plugins, and rename the framework

- **Status:** Accepted (maintainer, 2027-01-02). The design questions are decided; the items still open at the end are tracked work, not open design. The next release carries the rename.
- **Dates:** drafted 2026-12-06; revised 2026-12-23 (effects as a standalone plugin); revised 2026-12-28 (facts re-measured on `main` at `fce47ca6`, structural decisions sharpened, naming reopened, Python deferred); revised 2026-12-31 (section 4 rewritten against `@maplibre-yaml/effects` 0.2.0 and core 0.12.0 as shipped).
- **Deciders:** Mario.
- **Applies after:** 0.12 (shipped). The next release is the rename release. The 0.12 effects work (`docs/plans/2026-12-24-001-feat-effects-gallery-sun-shadows-plan.md`, `docs/plans/2026-12-27-001-feat-unified-effects-contract-plan.md`) ships first and is not reshaped by this record.
- **Companions:** `docs/plans/2026-12-28-002-package-map-and-upstream.md` (package map and upstream list). ADR-001 (`docs/brainstorms/2026-07-15-tangram-style-replication.md`) remains the governing rule for *what goes where*: the erasability test (sugar compiles away; deviations ship runtime JavaScript; products need a server). This record decides *how the packages are cut and named* along that line.

## Why this matters

The point of the project has not changed and this split serves it, not the other way round:

- **Better DX.** Sources, layers, data loading, legends, popups and stories in one declarative file instead of imperative boilerplate; schema-checked so editors, CI and LLMs can write and fix it; drop to the MapLibre API or the emitted `style.json` at any point.
- **Easy map authoring.** A student, planner, journalist or researcher gets a working map from one text file, with errors in plain language pointing at the line, no build step, and free static hosting.
- **Useful shorthand for cool maps, and for learning.** `classify:` with an automatic legend, cloud-native data straight from a static host, named effects that turn a building layer into a hatched drawing or a blueprint, a story in a few chapters. Each is a short thing to write that teaches a real cartographic idea.

Two further aims shape the cut:

- **Contribute to the wider ecosystem where we can.** Anything useful to any MapLibre app should be usable without this framework, published under a name the ecosystem recognizes, and offered upstream first where an upstream exists.
- **Let the novel parts stand on their own.** The document format and compiler, the effects contract and the static-host cloud readers are each distinctive. Today they share one package name that reads as a MapLibre sub-project, so none of them is visible.

## Context

maplibre-yaml started as a way to write a MapLibre style in YAML. It is now a map-authoring framework. One document holds sources, layers, data loading, popups, legends, `classify:`, story chapters, live data, lighting and effects. `<ml-map>` renders that document; `mlym emit` lowers it to a plain `style.json`.

The model already draws the line this record formalizes. Every document has a **style half**, which `emitter/project.ts` copies into a spec-valid `style.json`, and a **runtime half**, which never reaches emit output. The packages do not follow that line yet.

### Measured on `main` at `fce47ca6` (2026-12-28)

| Package | Version | Non-test lines | Note |
|---|---|---|---|
| `@maplibre-yaml/core` | 0.11.0 | ~77k | one package name over three concerns |
| `@maplibre-yaml/effects` | 0.1.3 | ~13.7k | four backends, see below |
| `@maplibre-yaml/astro` | 0.8.1 | | |
| `@maplibre-yaml/cli` | 0.8.0 | | bins `maplibre-yaml` and `mlym` |
| `maplibre-yaml` (npx wrapper) | 0.2.3 | | runs the CLI without install |

`core/src` by concern (non-test `.ts` lines, approximate):

| Concern | Directories | Lines |
|---|---|---|
| Document format and compiler | parser, schemas, model, classify (compile side), emitter, convert, export, extensions, i18n, types, sun, part of utils | ~27k |
| Browser runtime | renderer, components, data, scrollytelling, interactions, ui | ~30k |
| Data formats | formats (pmtiles, flatgeobuf, hyparquet, geotiff, proj4 adapters; COG with reprojection, GeoParquet, FlatGeobuf, STAC, grid and flow fields, CRS and EPSG tables, HTTP range handling) | ~18k |

The 2026-12-06 draft measured formats at ~12k and effects at ~3.5k. Reprojection, STAC, grid and flow sources, and three new effect backends landed in between. Numbers in this record are for proportion, not for planning.

### What changed since the first draft, and changes the design

1. **Effects is no longer an extrusions-only package.** It has `extrusions`, `fills` and `lines` backends plus `screen` passes (bloom, grain, vignette, palette, edges, pixelate) declared under `runtime.screen` in the document (v1: `screen:`). The 0.12 plans add gallery looks, sun position and cast shadows, and a unified contract across geometry kinds and projections. The effects section below describes the package as it stands and defers specifics to those plans.
2. **Light now lives on both sides of the line.** `core/src/sun` and `emitter/lower-light.ts` compute sun position and lower `light.sun` to a spec-valid `light` on emit. `runtime.lighting` (v1 root `lighting:`) declares ground shadows that the effects package draws and emit drops. So the document package owns *light as a style concept* and the effects plugin owns *how shadows are drawn*. The rule "the document package knows nothing of effects" needs that sharper statement.
3. **The parser already does I/O.** Six parser files import from `formats`, including the lazy decoder seam (`formats/decoders.ts`). Validation reads PMTiles and COG headers when a document names an extension, `validate --resolve` walks STAC catalogs, and `emit` always resolves STAC. The first draft's dependency diagram gave the document package no dependencies; that was not true then and is not true now. Decision 1 below resolves it.
4. **MapLibre is growing a second engine.** The unified-contract plan records Navara, MapLibre's own 3D globe engine with declarative `3d-tiles` and `terrain` layers and an effect API. Vocabulary follows MapLibre first and Navara second, and nothing here may rule out a document rendering on Navara later. This strengthens the case for a renderer-free document package.

### Problems that follow

1. **Positioning.** The name, npm scope and domain read as a MapLibre sub-project, while most of the code is an authoring layer MapLibre does not attempt. The MapLibre name belongs on the two things that really are MapLibre plugins, and nowhere else.
2. **Reuse.** Tools that only validate or emit documents (the CLI, editor integrations, CI checks, LLM tooling) pull in a browser runtime.
3. **Format code is tied to the framework.** The cloud-format readers would be useful to any MapLibre app but import framework host interfaces (twelve files import types from `renderer/*-host`).

## Prior art

Two ecosystems have already worked out this separation. Both keep a general low-level engine, add an authored layer that compiles down to it, and put data formats in their own reusable package.

| Role | D3 lineage | vis.gl stack | This project |
|---|---|---|---|
| Rendering engine | D3 | deck.gl (on luma.gl) | maplibre-gl (later perhaps Navara) |
| Data formats | small D3 modules (d3-dsv, d3-fetch) | loaders.gl | formats plugin |
| Authored spec and compiler | Vega-Lite → Vega | kepler.gl saved-map schema (`@kepler.gl/schemas`) | document package |
| Embedding runtime | vega-embed | kepler.gl React app | runtime / `<ml-map>` |
| Other-language bindings | Altair; Vega-Lite bindings for Julia, R, Rust | keplergl (Jupyter) | Python, deferred |

**Vega-Lite over Vega over D3** is the model for the document package. The compiler is public, as a JavaScript API and as command-line tools (ours: `mlym emit`). The spec is the contract, so Altair and other bindings target the spec and never the renderer. Observable Plot shows the API route to the same relief, and the escape hatch we also keep: the output is ordinary MapLibre.

**loaders.gl and kepler.gl's schema manager** are the models for the formats plugin and the saved document. loaders.gl is framework-independent, so Foursquare's GeoArrow, GeoParquet, PMTiles and FlatGeobuf work benefited the whole ecosystem. kepler's schema is versioned so older saved maps keep loading, and ships as its own package. We differ in that our document is hand-written first, framework-agnostic, and compiles to the format the ecosystem already uses.

**Tangram** is the closest relative for effects: a YAML scene file with sources, layers, lights and shader blocks. We reverse its three weak points: the document names an effect and validated params and never carries GLSL; the static layer is the fallback by construction; rendering stays inside MapLibre. deck.gl's `LightingEffect` and `PostProcessEffect`, Mapbox GL v3 lighting, and MapLibre's own 3D-model examples are references for lighting and shadow work, now in flight for 0.12.

**Lessons adopted**

1. Document versions are a promise. The document package owns migrations so older documents keep loading after the split and the rename.
2. The compiler and the formats are products, not internals: public APIs, their own docs, their own semver.
3. Bindings target the document package and its JSON Schemas, never the runtime.
4. Always keep the escape hatch: anything authored lowers to plain MapLibre and can be edited from there.

## Decision

Split `core` into a **document package** and a **runtime package** along the existing style/runtime boundary. Extract the data formats into a **standalone MapLibre plugin**. Recognize **effects** as a second standalone plugin, which it already is in code. Keep `astro` and `cli` as packages. Rename the framework. Working names below are `document`, `runtime`, `formats`, `effects`; the published names are decided under Naming.

### 1. The document package

Parse YAML, JSON and TOML. Validate against the schemas with plain-language diagnostics. Publish JSON Schemas for editors. Normalize sugar into the model. Compile `classify:` to MapLibre expressions. Lower `light.sun` to `light`. Emit `style.json`. Convert between formats. Own document versions and their migrations.

- No DOM, no `maplibre-gl` import; runs in Node and the browser.
- Owns the student-facing messages (today `components/student-messages.ts` and `formats/wording/*`) and `i18n`, because diagnostics are part of the format.
- **Does no I/O of its own.** Where validation or emit must read a remote file (cloud headers, STAC resolution, column selection), the document package declares a small *reader* interface and the caller supplies one: the CLI and the runtime pass a reader backed by the formats plugin; editors and CI can pass none and get the offline subset of checks. This replaces the first draft's untenable "no dependencies" claim with a stated seam.
- Hosts **one generic, versioned plugin slot** (`globalThis[Symbol.for(...)]` with an integer protocol version) that every plugin registers into. Today there are two ad-hoc slots, one for effects and one keyed on the core version for lazy format chunks; a third would come with a models backend. One mechanism, documented in this package, versioned once.
- Owns the *shape* of plugin-facing document keys (`effect:`, `runtime.screen`, `runtime.lighting`, `format:`) and delegates *param* validation to the registered plugin. For editors, each plugin also publishes JSON Schema fragments for its params, and the schema command merges the fragments of installed plugins. Without that, editor completion stops at `effect: { type: ... }`.
- "MapLibre style as YAML" is the style-half subset of this package. Documented as a use case, not shipped as a separate product.

### 2. The runtime package

`<ml-map>`, `<ml-scrollytelling>` and the story element; the renderer and layer manager; interactions, controls and the loading UI; data fetching, polling, streaming and merging; the classify runtime and legends; live documents (`update()`, state); the React entry as a subpath.

- Depends on the document package; `maplibre-gl` is a peer.
- Supplies the reader to the document package and loads format protocols on demand.
- Attaches registered effects through the plugin slot.
- The React entry stays a subpath until a second framework entry (Vue, Svelte) exists; then each becomes its own package.

### 3. Data formats, as a standalone MapLibre plugin

`formats/` holds no home-grown parsers. It wraps maintained libraries (`pmtiles`, `flatgeobuf`, `hyparquet` and its decompressors, `geotiff`, `proj4`, and code adapted from `@geomatico/maplibre-cog-protocol`), each loaded on demand. What sits around them splits three ways.

**Moves to the plugin (works without a document):**
- protocol registration for `pmtiles://` and `cog://`
- COG header preflight, tile reading, and warping of COGs that are not in Web Mercator (lon/lat in closed form; projected CRSs through a proj4 mesh)
- reprojection with the bundled, generated EPSG table
- GeoParquet and FlatGeobuf readers that produce GeoJSON (footer prefetch, compression codecs)
- the shared cloud reader and the HTTP range helpers that work around static-host quirks (Fastly's 416 on oversized suffix ranges; GitHub Pages hiding `Content-Range` cross-origin)
- CRS checks, the STAC resolver (catalog → collection → item → asset), grid and flow-field decoders (PNG-encoded fields, grib2json, GeoTIFF bands)

**Moves to the document package (needs the document):**
- format detection from URL scheme, extension or `format:`
- GeoParquet column selection, which reads the document's expressions, popups, legends, `classify:` and story actions
- the Protomaps basemap shorthand, which lowers `mapStyle: { pmtiles, flavor }` to a full style (used by both the renderer and `emit`)
- large-data limits and hints, and the plain-language error catalogue

**Stays in the runtime:** the on-demand chunk seam (`decoders.ts`) and the host link, as loading machinery. The *reader interface* the document package declares is what the runtime implements with these.

**Rules**
- Imports neither the document package nor the runtime, so any MapLibre app can use it. Readers accept options (columns, limits, callbacks) instead of reading a document; the host interfaces that today live in `renderer/*-host` are inverted and defined by the plugin.
- One package with subpath exports per format, not one package per format. The loaders.gl model exists for forty loaders and a core; we have six formats and already load each as its own chunk.
- Its name uses "maplibre-" in the descriptive way the plugin ecosystem does, because it really is a MapLibre plugin.
- **Upstream first.** Offer COG reprojection to `@geomatico/maplibre-cog-protocol` before publishing a competing protocol. Offer the range-request workarounds to `pmtiles`, `flatgeobuf` and `hyparquet` where they belong. What remains after upstreaming is the plugin, and it is smaller and more clearly ours.

### 4. Effects, as a standalone rendering plugin

Named, parameterized shaders that enhance an ordinary static layer or the whole frame. `effect: { type: blueprint, grid: 4 }` on a `fill-extrusion`, `fill`, `line` or `3d-tiles` layer; `runtime.screen: [{ type: grain }]` for the frame; `runtime.lighting: { shadows: {} }` for ground shadows under the document's light.

**As shipped (`@maplibre-yaml/effects` 0.2.0 with core 0.12.0, 2026-12-31):**

- *The contract.* `registerEffect({ type, params, uniforms, fragment, fallback, backend? })`: params as zod, the shader as one `effect_color(EffectInput)` fragment in GLSL ES 3.0, plus the shared helpers (`hash`, `noise`, `tonal`, `edge_px`, `outline`, `frame`, `luma`, `bayer`, `glow`, `tonal_cell`). One effect is written once and applied anywhere: `backend:` is optional and the layer type picks the backend; an input a geometry kind lacks reads a neutral value. The `i.*` inputs are `uv`, `faceSize`, `normal`, `diffuse`, `height`, `isRoof`, `screen`, `time`, `world`, `sun`, `lit`, `feature`, `camera`, `edge`, `along`, `across`, `width`, `block`, `color`, `frameUv`, `frameSize`, `attr`, `has`. Registration warns on anything outside the portable subset (`#extension`, `#version`, precision qualifiers, `gl_*`, fields or helpers the contract does not name), so a second shader target stays possible. Any number param can be a zoom expression, re-read every frame.
- *Backends.* Five: extrusions (`fill-extrusion`), fills (`fill`), lines (`line`), screen (the frame), tiles (`3d-tiles`, which hands the assembled GLSL to the `@maplibre-yaml/3d-tiles` mesh and carries no three.js). Each is a lazy chunk.
- *Built-ins.* `tonal-hatch` and `blueprint` for the layer kinds; `bloom`, `grain`, `vignette`, `palette`, `edges`, `pixelate` as screen passes. No gallery "look" is a built-in; the looks are documents.
- *Requirements and the matrix.* Peer `maplibre-gl ^5.0.0 || ^6.4.1` and WebGL2; below maplibre-gl 5 or without WebGL2 every kind refuses with one reason. Mercator is built for every kind from 5.0; the globe is built for every kind from 5.24 (ground shadows on the globe draw only where MapLibre renders flat); terrain is pending for every kind, with a 6.23 floor. The committed matrix (`contract-matrix.json`) is read by one shared guard, which also suspends an effect while terrain is on. Where a kind is not drawn, the static layer renders with one warning naming the reason.
- *Document keys.* `effect:` on a layer (v2: `runtime.effect`), `screen:` as an array of at most 8 passes with at most 3 distinct `before:` layers (v2: `runtime.screen`), `lighting.shadows: { color, opacity, layers }` (v2: `runtime.lighting`), all validated through the host slot when a host is present and left open with one `unimplemented` warning when it is not. `light.sun: { date, time, timezone, at, azimuth, altitude }` belongs to the document package: NOAA's solar position, resolved by the live map and by `emit` alike to `light: { anchor: map, position: [1.15, azimuth, 90 − altitude] }`, exact under `--strict`. The effects package derives `i.sun` and `i.lit` from the map's light; the 3D Tiles mesh is lit by the same sun.
- *On export.* An `effect:` layer emits through `fallback()` (or as authored when no host is loaded, which is always the case under `mlym emit`), as one `exports-with-fallback` loss; `runtime.screen` and `runtime.lighting` have no `style.json` form and are dropped as `no-export` losses. `--strict` refuses both.
- *The slot today.* `globalThis[Symbol.for("@maplibre-yaml/effects-host")]`, `apiVersion: 1`, with `types()`, `validate(effect, layerType)`, `attach(map, layers, { refuseUrl })`, `lower(effect, layer)` and the additive `validateScene(scene)` and `attachScene(map, scene)`. The 3D Tiles host is a line-for-line copy under its own key. The version is a literal nobody checks and the interface is declared twice; the RFC (`2026-12-28-003`) replaces both slots with the generic plugin slot.

**Rules**
- Imports neither the document package nor the runtime. The plugin slot protocol is the contract: defined and versioned in the document package, mirrored in the plugin, checked at registration.
- Publishes JSON Schema fragments for its params so editors can complete them (decision 1).
- A layer with an effect is always a complete static layer. Without the plugin, below the matrix's floors, with WebGL1, or on export, the static layer renders as authored and `emit` uses `fallback()`.
- Light is split by ADR-001's test: `light` and `light.sun` compile away and belong to the document package; shadows and screen passes ship runtime code and belong here.
- The contract matrix is data the plugin commits to; a kind moves from pending to built in the plugin's own release, never by a change in the framework.
- Carries a descriptive "maplibre-" name for the same reason as formats, and belongs under awesome-maplibre's rendering plugins.

**Known drift to fix in the plugin's own docs, not here:** the effects README and four backend docstrings still say "mercator only" and frame effects as `fill-extrusion` only; both predate 0.2.0.

### Unchanged

- `astro`: depends on the document package (build-time loaders) and the runtime (components).
- `cli`: depends on the document package **and the formats plugin** (for the reader; `prepare`, `bake`, `emit` with STAC all read files). Preview may load the runtime.
- The npx wrapper: renamed or deprecated along with the rest.

### Dependency rules

```
formats   →  (nothing in this repo; maplibre-gl peer)
effects   →  (nothing in this repo; maplibre-gl peer)
document  →  (nothing in this repo; declares the reader interface and the plugin slot)
runtime   →  document        (+ formats on demand, + maplibre-gl peer; implements the reader, attaches effects)
astro     →  document, runtime
cli       →  document, formats  (+ runtime for preview)
```

Enforce with a lint rule (`eslint-plugin-boundaries` or `no-restricted-imports`) in warn mode before moving any files, then error mode, so the split is checked rather than hoped for.

### Versioning and repository

- The framework packages (document, runtime, astro, cli) version in lockstep below 1.0 (a changesets fixed group).
- The two plugins version **independently from day one**. Independence is their point, and effects is experimental 0.x. The plugin slot's integer protocol version is the only coupling.
- Everything stays in this monorepo for now; see "Ecosystem structure" for the spin-out triggers and the docs rule.
- Python bindings are **deferred** and out of this record's scope. They would depend on the document package and its JSON Schemas only. Settle the names before Python ships so it is named once.

## Ecosystem structure: repositories and docs

Decided 2026-12-29, after looking at how Vega, vis.gl, Astro, MapLibre, D3 and PMTiles draw the same lines.

**What the examples do.** Vega keeps one repository and one docs site per product (vega, vega-lite, vega-embed, altair). vis.gl keeps one repository per framework, each a monorepo of its modules including the mapbox, maplibre and google-maps integrations, and one docs site per framework (deck.gl, luma.gl and loaders.gl are three sites). Astro keeps core and sixteen official integrations in one monorepo with docs in a separate repo. MapLibre keeps the engine in one repository and each plugin in its own, documented by a README and an example page, with community plugins found through awesome-maplibre. D3 is fifty-four repositories and one site. PMTiles keeps the spec and every implementation in one repository.

**The rules that fall out.** The repository boundary follows release cadence and reviewers: things that version together and are reviewed by the same people share a repository, and integrations live with the framework they break with. The docs boundary follows audience: a thing with its own audience gets its own site or README, even inside one organization. MapLibre plugins are README-documented by convention.

**Applied here.**
- The framework (`document`, `runtime`, `astro`, `cli`, bare `nolli`) is one monorepo with one documentation site at `docs.nolli.dev`; the `nolli.dev` root is the landing page (maintainer, 2026-12-29, reaffirmed 2027-01-01). The Astro package is an integration and lives with the framework, as deck.gl's maplibre module does.
- Both plugins, and the 3D Tiles adapter, stay in the monorepo for now. Their demos run in the framework's e2e harness, the 0.12 work cuts across core schemas and the effects package in single PRs, and there is one maintainer. Independent versioning (changesets outside the fixed group) is already decided. **Spin-out triggers**, any one of which starts the extraction: a contributor from outside sends a plugin PR; the plugin's tests stop needing the framework harness; plugin issues start getting lost among framework issues. History survives extraction (`git filter-repo`), so waiting costs nothing.
- The plugins do **not** share the framework's docs, even while they share its repository. Each plugin has a complete README in its package folder and example pages published at a neutral URL that is not under `nolli.dev` (the repository's GitHub Pages until a spin-out gives each plugin its own). The "Writing effects" guide and the contract matrix move to the effects package's own docs folder. The framework docs gain an Ecosystem page that links out, as deck.gl and Vega do.
- Issues inside the one repository carry package labels so plugin issues are findable; beads already carry the package in their titles.
- Python, when it returns, is a separate repository with its own docs, following Vega and Altair: its own community, package index and cadence.

## Prerequisite: cut the current import knots

Measured 2026-12-28 by hand; re-measured 2026-12-31 by the boundary lint rule (`pnpm lint:boundaries`, 106 warnings on `main` at `0857a8f0`). The live list, the order the families are cut in, and the draft style/runtime-block seam inside the document package are in `docs/plans/2026-12-28-004-import-graph-baseline.md`.

- **Host interfaces.** Twelve files in `formats/` and `data/` import types from `renderer/cloud-host`, `renderer/grid-host`, `renderer/stac-host`. Invert: the plugin defines its options and callback types; the runtime implements them.
- **Parser → formats.** `parser/source-refs.ts`, `cog-checks.ts`, `format-messages.ts`, `format-checks.ts`, `extension-needs.ts`, `document-text.ts` import detection, column selection, the Protomaps constants, `FormatError` and `getDecoder`. Detection, columns, Protomaps shorthand and the error catalogue move into the document package; `getDecoder` becomes the reader seam.
- **Student messages.** Mostly cut already; one import remains in `formats/wording/http.ts`. Messages move to the document package.
- **Type-only strays.** `utils/swapped-center.ts` imports `Bounds` from `interactions`; `schemas/scrollytelling.schema.ts` imports `STORY_MAP_KEYS` from `scrollytelling`. Move the shared types and constants down into the document package.
- **Light.** `emitter/lower-light.ts` and `sun/` are already on the document side; confirm nothing in them reaches for the renderer after 0.12 lands.

## Migration sketch

The file-level package map, where the in-flight work lands, and the upstream list are in the companion `docs/plans/2026-12-28-002-package-map-and-upstream.md`.

**Sequencing decision (maintainer, 2026-12-28):** everything in this record that touches the tree waits for 0.12 to finish. The only work that starts now is the upstream list, because it does not move files here and because the geomatico answer decides how large the formats plugin is.

**Now, alongside 0.12**
1. Open the COG reprojection conversation with `@geomatico/maplibre-cog-protocol`. File the four maplibre-gl bugs already beaded with reproductions. Draft the range-workaround offers to `pmtiles` and `flatgeobuf`.
2. Keep the name reserved (`@nolli` on npm) and verify the remaining handles while logged in. No renaming in code, docs or beads yet.

**After 0.12 ships**
3. Rewrite the effects section of this record against what landed. Done 2026-12-31.
4. Add the boundary lint rule in warn mode with the package map as its rule set. Cut the knots until it passes in error mode.
5. Define the generic plugin slot and the reader interface inside `core`; move effects and the lazy format chunks onto them.
6. Subpath entries inside `core` that match the future packages, so the split is tested before any rename.
7. Extract the packages and rename **in the same release**, so users see one churn, not two. Timing against the course: the 0.12 epic (ml-zob) records that the term *starts* in January 2027 with students authoring in YAML. A rename mid-term churns them; the choice is to rename after the term ends, or to decide before 0.12 ships that the course teaches the new name from day one. Open question 9 carries this. `npm deprecate` the old `@maplibre-yaml/*` packages with pointers. Permanent redirect from the old docs domain. Treat `$schema` URLs as identifiers that keep resolving.
8. The new tags are `<map-doc>` and `<map-story>` (open question 4). Keep `<ml-map>` and `<ml-scrollytelling>` registered as aliases for a long, stated period, and `mlym` as a bin alias. The element tag is the costliest rename.
9. Rename and document version stay separate events. No `version: 3` and no v1 retirement ride along.
10. Outreach (awesome-maplibre entries, posts) after this release, not before.

## Naming and positioning

**Decided in principle:** the framework gets a name of its own, with "built on MapLibre" in the tagline and npm keywords and no MapLibre logo. The two plugins carry descriptive "maplibre-" names because they are MapLibre plugins and work without the framework. The document package should not be called `spec`: in the MapLibre world that word means `@maplibre/maplibre-gl-style-spec`.

**Decided (maintainer, 2026-12-28): the framework is `nolli`.** The `@nolli` npm scope is reserved. The docs site, the CLI binary and the element-tag prefix follow the name. Package names under the scope, the plugin names and the element tag are still open (questions 2 to 4 below). The directions below are kept as the record of how the choice was made.

**Open:** which name, and how much of the Calvino scheme to use. Four directions are on the table; they can be combined.

**Package names decided (maintainer, 2026-12-29).** The rule that settled them: *does it work without a nolli document?* If yes it is ecosystem, gets a bare name and may not depend on anything in the scope; if it only means something inside a document it is nolli and gets the scope. **Second clause (maintainer, 2027-01-01):** a piece that works without a document but duplicates an established ecosystem option is not published as a competing plugin; its genuine differences are offered upstream to that option, and only the nolli adapter stays, under the scope. Publishing a near-duplicate confuses the ecosystem we want to contribute to.

| Piece | Name | Why |
|---|---|---|
| Document package | `@nolli/document` | the document's grammar is nolli's; `mapspec` was set aside because it would be a second coined word for students and because "spec" means the style spec in this ecosystem |
| Runtime, Astro, CLI | `@nolli/runtime`, `@nolli/astro`, `@nolli/cli`; bin `nolli`, alias `mlym`; bare `nolli` for npx | framework pieces, scope + plain word |
| Effects plugin | `maplibre-gl-effects` (bare) | the most MapLibre-coupled piece in the repo: custom layers over MapLibre's tile selection and tile bytes, maplibre-gl 5 and WebGL2. `mapfx` was considered and set aside on 2026-12-29 as inconsistent with the coupling rule; the "other renderer" in the unified contract is Navara, MapLibre's own engine, so a `maplibre-` name still covers it. `mapfx` stays in reserve for a renderer-neutral contract if one ever exists on its own |
| Formats plugin | `maplibre-gl-*` (for example `maplibre-gl-cloud-sources`), chosen after geomatico answers | MapLibre-coupled through `addProtocol` and sources; same prefix shape as effects; the convention does the discovery work |
| Element tags | `<map-doc>`, `<map-story>` | see question 4 |
| 3D Tiles renderer | `@nolli/3d-tiles`, the framework adapter | decided 2027-01-01 under the second clause. Three integrations already draw 3D Tiles in MapLibre on the same renderer (3DTilesRendererJS): `maplibre-gl-three`, which MapLibre's own docs example is built on; `maplibre-gl-3d-tiles` by opengeos, a UI control; and deck.gl's `Tile3DLayer`. A fourth standalone plugin, under a name one hyphen away from an existing one, would add confusion, not value. What ours does that they do not (drawing through the globe transition and on the sphere, geoid-free grounding at the root bounding volume, Google terms, keys, sessions and attribution, device-class budgets) is offered upstream to `maplibre-gl-three` (bead under ml-0vdf). The document vocabulary, the fallback, the lossy emit, the plugin-slot host and the effects hook are nolli's and stay in the adapter, which shrinks to depend on upstream once upstream has what it needs. |

**The style block is the one honest edge case, and the seam is made real without a spin-out.** A v2 document is a `style:` block that lowers to plain `style.json` and a `runtime:` block that only a renderer of nolli's vocabulary can act on. The style block is general to MapLibre and could stand alone; the runtime block never can. Inside `@nolli/document` the style side gets its own directory and subpath (`@nolli/document/style`), imports nothing from the runtime side (lint-enforced, like every other boundary here), and keeps its messages in a separable catalogue. It is spun out as its own package only when a consumer outside nolli exists (Python bindings, a text-authoring editor, a second renderer); by the coupling rule that package would carry a descriptive `maplibre-` name, with `mapspec` as the brandable alternative. Until then students learn one word: they write a nolli document, and "MapLibre style as YAML" is documented as a use case.

### Direction A: one Calvino city as the brand, descriptive package names under it

Pick one city from *Invisible Cities* as the umbrella: the docs site, the npm scope, the element-tag prefix and the CLI. Packages under it are plain words: `document` (or `spec`-free equivalents below), `runtime`, `astro`, `cli`. Other cities are reserved for things with personality: release codenames, gallery looks, effect built-ins. This is how Vega, Altair and kepler.gl work: an evocative umbrella and plain module names.

Candidates checked on 2026-12-28:

- **Tamara** set aside for practical reasons: a well-known Gulf fintech of that name, a common given name, poor searchability, despite the apt "city of signs" reading.
- **Valdrada** set aside: `github.com/mkturkcan/valdrada` is an active, well-starred real-time digital twin of New York City in JavaScript. Same field, same city as our demos.
- **Andria** still viable. Built to mirror the sky; every change in the city changes the sky, and the inhabitants act with that care. Free on npm and PyPI; the bare GitHub handle is a dormant user account; `andria.dev` and `andria.org` are registered. Weakness: three syllables, a real city in Puglia and a given name, and the meaning is invisible unless you know the book.

The general weakness of the Calvino scheme as a *brand* is that the names are long and carry no meaning to someone who has not read the book. They work better as codenames for things that already have a descriptive name: release trains, gallery looks, effect built-ins.

### Direction D: a cartographic eponym, `nolli`

Giambattista Nolli's 1748 *Pianta Grande di Roma* is the figure-ground map: buildings in black, streets and the public interiors of churches and courtyards left open as one continuous white. It is the canonical teaching map of architecture and urban design, which is the audience the `design-practices` organization already names, and it is a map that makes an argument with two tones, which is the kind of shorthand this project is for.

- Two syllables, pronounceable, memorable without the back-story; with the back-story it signals the audience exactly.
- A natural signature look: a built-in figure-ground effect called `nolli` would be the screenshot.
- A good CLI name (`nolli emit`, `nolli preview`) and element prefix (`<nolli-map>`), both shorter than any Calvino option.
- Availability on 2026-12-28: `nolli`, `nolli-map` and `nollimap` free on npm; `nolli` free on PyPI; `nolli.dev` unregistered; `nolli.org`, `nolli.app` and `nolli.io` registered; the bare GitHub handle `nolli` is a dormant user account with no repositories, while `nolli-maps` and `nollimap` are free. npm scope ownership could not be checked unauthenticated.
- Collisions: "Nolli map" is a generic term in the field, so search results lead with the 1748 map and the University of Oregon's Nolli Map Website; that is shared attention, not a conflict. `dabreegster/nolli` is a small, undescribed repository dormant since 2022. The skateboarding "nollie" adds noise on GitHub only. No trademark concern is known for a historical surname used descriptively.
- Risk: the name says "figure-ground" to the people who know it, which is narrower than the product; the tagline has to carry "maps from one text file".

### Direction B: publish under the existing GitHub organization, `design-practices`

The repository already lives at `github.com/design-practices/maplibre-yaml`. Publishing as `@design-practices/<package>` needs no new organization, and the scope says who maintains it. Precedents: `@vercel/*`, `@kepler.gl/*`. The weakness is that an organization is not a product: the docs site, the element tag and the CLI still need a word people can say, so this direction decides the scope but not the name.

### Direction C: descriptive coined names that explain the split

`mapspec` for the document package and compiler, and `mapfx` for the effects plugin, were free as bare npm names on 2026-12-28 (`mapdoc` too). They explain themselves and separate the two most distinctive pieces at a glance. Risks: `mapspec` sits close to "style spec" and could be read as a competing standard rather than an authoring format; `mapfx` has the opposite virtue of being unmistakable. These work as *package* names under either A or B, or as the names of the two standalone pieces while the authoring experience carries a brand.

### Concept names considered and set aside

- **Palimpsest** (a surface written over and over, the older layers showing through). Apt for a map as accumulated layers, but niche, four syllables, hard to spell, and taken on npm and PyPI; `palimpsest.dev` and `.org` are registered.
- **Strata** (layers). Vague, and crowded: the npm package exists, PyPI exists, a GitHub organization holds the handle, and the name is shared by a 70k-star AI inference project, a Linux file manager and an OpenGamma analytics library; `strata.dev`, `.org` and `.app` are registered.

### Wider field checked before settling (2026-12-28)

Four families were swept so the choice is not between Nolli and nothing: cartographer and planner eponyms, map-craft vocabulary, architecture-studio vocabulary, and notation words. Availability is npm bare name, PyPI, GitHub handle, `.dev` domain.

| Name | Family | Story | Status | Why not the brand |
|---|---|---|---|---|
| Turgot | eponym | 1739 bird's-eye axonometric plan of Paris | npm, PyPI, `.dev` free; GitHub handle dormant; two hobby `turgot-maplibre` repos | the credible challenger; reads as "the 3D view" where Nolli reads as "the plan"; the silent final *t* makes it mispronounced |
| Sitte | eponym | Camillo Sitte, the art of the public square | all free; GitHub handle dormant | English readers say "sit"; the figure is less known than Nolli outside planning |
| Geddes | eponym | "survey before plan", civics as learning | npm and PyPI taken | taken |
| Minard, Imhof, Bertin | eponym | flow maps, relief shading, the visual variables | npm taken | taken; excellent codenames for effects and the classify grammar |
| Blaeu, Ortelius, Strabo | eponym | atlas makers, the first geographer | npm taken or an active unrelated org; `program--/blaeu` is a MapLibre framework for R | taken or colliding in the same field |
| Veduta | vocabulary | the Italian view painting; the map as a view | npm and PyPI free; `.dev` registered; a 32-star personal-agent repo and a graphics-projection repo | three syllables, meaning invisible outside Italian and art history |
| Pianta | vocabulary | Italian for plan or map, as in Nolli's *Pianta Grande* | npm and PyPI free; `.dev` registered | also means "plant"; no meaning for an English audience |
| Poché | studio | the blackened wall mass in a plan, the black of a Nolli map | npm free; PyPI taken; `.dev` free | insider-only; accent lost; "poche" was a read-later app |
| Hachure, Tessera, Cartouche, Graticule, Rhumb, Maquette, Cadastre | vocabulary | relief strokes, a mosaic tile, the title frame, the grid, a bearing line, a model, a parcel register | npm taken | taken; *hachure* would have suited the tonal-hatch effect |
| Portolan | vocabulary | the medieval harbour chart | taken, and already the name of the course data platform this project reads STAC from | a neighbour's name |
| Lynch | eponym | Kevin Lynch, legibility and the image of the city | unusable bare | the word's other meaning in English |
| Steno, Tabula, Isoline | notation, vocabulary | shorthand; a tablet or map; a contour | npm or PyPI taken | taken or generic |

The sweep confirms Nolli rather than displacing it. The only name that clears availability and carries a story a designer recognizes at once is Turgot, and it tells the renderer's story rather than the document's. Since the product framing is authoring, the plan wins over the view.

**Codenames.** The eponyms and the Calvino cities are too good to drop: cartographers for effects and looks (an `imhof` relief shade, a `minard` flow look, a `turgot` isometric look) and Calvino cities for release trains, if the maintainer wants names there at all.

### A combination to evaluate (not a decision)

- Brand and scope: one short name (`nolli` is the leading candidate; Andria the Calvino fallback), for the docs site, element-tag prefix, CLI name and npm scope.
- Packages: `@<brand>/document` or `@<brand>/mapspec`, `@<brand>/runtime`, `@<brand>/astro`, `@<brand>/cli`.
- Plugins, bare and descriptive so the ecosystem recognizes them: `maplibre-<something>-formats` for the readers and `mapfx` or `maplibre-fx` for effects.
- Calvino cities as codenames for gallery looks and release trains, where a story adds flavour without costing discoverability.
- Aliases kept: `<ml-map>` tag, `mlym` bin.

The test for any name set: a newcomer reading an awesome-maplibre entry knows which package to install; a student reading an error message knows what to search for; the novel pieces are findable on their own.

### Two pitches

- **Authors (students, planners, journalists, researchers):** one text file holds data, style, legend and story; errors in plain language pointing to the line; no build step and free hosting; large cloud formats from a static host; effects for drawing-quality and lit output; export to plain `style.json` with no lock-in. The alternatives are ArcGIS StoryMaps, Felt, Datawrapper and Flourish.
- **Developers:** a declarative file in place of `addSource`/`addLayer`, event wiring and legend code; schema-checked so editors and LLMs can write and fix it; drop to the MapLibre API or the emitted style at any point. The relief Vega-Lite and Plot give over raw D3.

Effects lead the visuals, not the product framing. A hatched or blueprint Lower Manhattan is the screenshot; the product pitch stays authoring.

## Consequences

**Positive**
- A small, portable document package that the CLI, editors, CI and LLM tooling can use without a browser, and that a second renderer could target.
- The browser bundle drops parser-only and convert-only paths beyond what the lazy chunks already save.
- The formats and effects plugins are useful to the wider MapLibre ecosystem and are natural first awesome-maplibre entries; upstreaming shrinks what we maintain.
- One plugin slot, one reader seam, one place that owns document versions.
- The naming question resolves cleanly: only actual MapLibre plugins carry the MapLibre name.

**Negative**
- More packages to version, document and release; two versioning groups to explain.
- Two public contracts between packages (plugin slot, reader interface) that need version discipline.
- One-time churn for existing users, mostly students and course material, at the rename; mitigated by aliases and a single release.
- Moving code across directories rewrites git blame.
- The effects section will be stale again when 0.12 lands and must be rewritten then.

## References

- Vega-Lite, [Compiling Vega-Lite to Vega](https://vega.github.io/vega-lite/usage/compile)
- UW Interactive Data Lab, [Introducing Vega-Lite](https://medium.com/@uwdata/438f9215f09e)
- Observable, [Why Plot?](https://observablehq.com/plot/why-plot)
- loaders.gl, [docs overview](https://github.com/visgl/loaders.gl/blob/3.3-release/docs/README.md)
- Foursquare, [An Inside Look at Cloud-Native Geospatial Formats](https://foursquare.com/resources/blog/capabilities/an-inside-look-at-cloud-native-geospatial-formats/)
- kepler.gl, [Saving and Loading Maps with Schema Manager](https://docs.kepler.gl/docs/api-reference/advanced-usages/saving-loading-w-schema)
- Tangram, [documentation](https://tangrams.readthedocs.io/) and [Shaders syntax](https://tangrams.readthedocs.io/en/main/Syntax-Reference/shaders/)
- deck.gl, [Using Effects](https://deck.gl/docs/developer-guide/using-effects)
- Mapbox, [style spec: light](https://docs.mapbox.com/style-spec/reference/light/)
- MapLibre, [Add a 3D model with shadow using three.js](https://maplibre.org/maplibre-gl-js/docs/examples/add-a-3d-model-with-shadow-using-threejs/)
- MapLibre, [Newsletter, August 2026](https://maplibre.org/news/2026-09-02-maplibre-newsletter-august-2026/)
- This repo: ADR-001 (`docs/brainstorms/2026-07-15-tangram-style-replication.md`); schema versioning RFC (`docs/plans/rfc-schema-versioning.md`); 0.12 effects plans (`docs/plans/2026-12-24-001-feat-effects-gallery-sun-shadows-plan.md`, `docs/plans/2026-12-27-001-feat-unified-effects-contract-plan.md`).

## Open questions

1. ~~The framework name.~~ Decided 2026-12-28: `nolli`, scope `@nolli` (reserved). The repository stays under `design-practices` and is renamed at the release (companion §9).
2. ~~The document package's name.~~ Decided 2026-12-29: `@nolli/document`, with a lint-enforced style/runtime seam and a `/style` subpath; a future spin-out of the style block is a named option with its trigger (see Naming).
3. ~~Plugin names.~~ Decided 2026-12-29: both plugins take the `maplibre-gl-` prefix, the ecosystem's most common shape and the precise one (MapLibre GL JS, not Native). Effects is `maplibre-gl-effects`; the formats plugin's full name follows the geomatico answer.
4. ~~The element tag.~~ Decided 2026-12-29: **`<map-doc>`** for the map element and **`<map-story>`** for the scrollytelling element. The reasoning: a bare `<map>` is impossible (custom elements must contain a hyphen, and `<map>` is HTML's image-map element); `<nolli-map>` was set aside because "a Nolli map" already names a specific historical artefact, so the tag would misdescribe every map it draws; short prefixes (`n-`, `nl-`) collide with nmap and with country or newline readings. `map-doc` says what the element is, a map document being shown, and ties to the document package by name. `<story-doc>` was considered and rejected as too generic. Astro and React keep `<Map />` and the story components, since components are not custom elements. `<ml-map>` and `<ml-scrollytelling>` stay registered as aliases for a stated period. Known cost: an unprefixed tag is global to the page, so another library defining `map-doc` would throw on the second definition; a GitHub code search on 2026-12-29 found no definition of either name, and the risk was accepted for readability.
5. ~~The reader interface's exact shape, and which checks run offline when no reader is supplied.~~ Resolved by the RFC `docs/plans/2026-12-28-003-rfc-plugin-slot-and-reader.md`, accepted 2026-12-28.
6. ~~The plugin slot protocol: shape, versioning, and whether a plugin can declare which document version range it understands.~~ Resolved by the same RFC: one slot, integer protocol per kind, a list per kind, and a declared document version range.
7. **JSON Schema fragments from plugins**: published by each plugin, or generated into the document package's schema from a registry.
8. **Upstreaming**: whether `@geomatico/maplibre-cog-protocol` accepts the reprojection work, and what remains for the plugin if it does.
9. ~~Timing.~~ Decided 2027-01-02: **the next release carries the split and the rename.** No course-term constraint is applied; students stay on the pinned 0.12 line and the alias period covers them. The pending version PR under the old scope (#346, "0.13.0") is superseded by the rename release and should not publish as-is.
10. **MapLibre trademark policy**: confirm what descriptive use the policy allows before leaning on positioning as the argument.
11. **Python**: deferred; revisit once the names are settled.
