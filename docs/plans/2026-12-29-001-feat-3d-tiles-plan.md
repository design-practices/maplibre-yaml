---
title: 3D Tiles as a document source and layer type - Plan
type: feat
date: 2026-12-29
topic: 3d-tiles
bead: ml-3mwb.7.17 (spike ml-u5np; contract plan 2026-12-27-001 R6, R8–R11, R20, AE1, AE5, KTD9)
release: 0.12
source: docs/brainstorms/2026-12-29-3d-tiles-spike.md
---

## Goal Capsule

- **Objective:** a document declares OGC 3D Tiles — any tileset by `url:`, or Google Photorealistic 3D Tiles by `provider: google` — as a `3d-tiles` source and a `3d-tiles` layer, in MapLibre's and Navara's vocabulary. A page that loads the 3D Tiles package draws the mesh in a lazy MapLibre custom layer sharing MapLibre's context and depth, on Mercator and the globe. A page without it, a runtime below the floor, and `mlym emit` all render the layer's declared `fallback:` instead, and say so once.
- **Proof:** a verification page per PR that is also its browser test. PR A: the fallback and its one notice when no host is registered, and a stub host proving core's hand-off, the key precedence and the Google attribution block's reserved slot. PR B: the spike's hermetic spec un-skipped on every CI leg ≥ 5.24 (skipped with a reason on 4.7.1). PR C: one effect registered once shades a fill, a line, an extrusion and a tiles mesh on one page (AE1 for the tiles cell). PR D: a docs guide with a live PLATEAU map.
- **Stop conditions:** stop and ask if core would need to import three.js or 3d-tiles-renderer (even as a type), if a main core entry grows more than ~150 B gzip for a document without `3d-tiles`, if the CDN entry's budget (`size-baseline.json`) would need raising, if Google's terms read differently from the spike's §3 when the provider is enabled with a real key, if the Google attribution block cannot keep its slot clear of every other control or chrome piece, or if any unit would draw Google content near a non-Google basemap.
- **Open blockers:** none. The spike (ml-u5np) answered renderer, chunk size, globe and terms; the maintainer resolved its eleven decisions below.

## Findings that shape the plan (from the spike)

1. **A lazy custom layer works.** 3DTilesRendererJS on three.js draws tilesets in MapLibre's context and depth buffer, under basemap labels and data layers, occluding and occluded by `fill-extrusion` correctly (spike §1). Its glue is about 4 KB gzip; with three as a peer the chunk is about 38 KB gzip.
2. **The globe's sphere path works.** The anchor frame mapped onto MapLibre's unit sphere matches `map.project()` within 1 px at the anchor at z6, z11 and z11.9. Two caveats: during the globe↔Mercator transition the mesh draws with the sphere matrix and slides slightly (three.js materials don't run MapLibre's `projectTile` blend), and a planet-spanning tileset (Google below about z6) needs per-tile anchors (spike §5 Globe).
3. **Google's terms are the constraint, not the renderer.** ToS 3.2.3(e) forbids Google Maps Core Services "with or near a non-Google Map"; the Map Tiles API has no exception. Google content must be the basemap, with our data on top (spike §3).
4. **Heights are ellipsoidal.** MapLibre's ground is 0, so tilesets float by geoid + terrain height. Grounding at the root bounding volume's lowest height (or a raycast) works without a EGM96 geoid grid (maplibre-gl-three's default is 1.19 MiB, its optional finer grid 6.25 MiB) (spike §1 Ground).
5. **maplibre-gl 4's custom-layer `render` gets a matrix, not render arguments**, so the camera can't be decomposed and LOD is wrong. The floor is 5.24, the effects globe floor (spike §2, contract KTD9).
6. **Textured city tilesets exceed phone budgets by default.** PLATEAU textured LOD2 moved 157 MB in 40 s and a 128 MB cache starved to the root tile (spike §4).
7. **The effect contract applies through `onBeforeCompile`.** An unmodified `blueprint` body shades the mesh; `uv` and `edge` read neutral (spike §5).
8. **No `--bundle` or offline mode exists in the CLI today.** `mlym emit` never fetches tile content (a tileset is a URL in the style's metadata). The spike's "`--bundle` refuses Google" is therefore a rule for any future bundling mode, held by a test that emit never reads a 3D Tiles URL.

## Key Technical Decisions

- **KTD1. Core owns the vocabulary, a package owns the renderer.** Core: the `3d-tiles` source and layer schemas, validation, the Google provider rules, key resolution, the renderer hand-off, the fallback and its notice, the Google attribution block, and emit's lossy report. The package `@maplibre-yaml/3d-tiles` (name provisional, below): the custom layer, three and 3d-tiles-renderer as peer dependencies. Core never imports three, not even as a type.
- **KTD2. A host slot like the effects host.** `registerTilesHost(host)` / `getTilesHost()` / `onTilesHost()` on a `Symbol.for("@maplibre-yaml/3d-tiles-host")` slot, `apiVersion: 1`. The host gets `addLayer(map, spec, context)` and returns a handle (`remove`, `setPaint`). The context carries `warn(message)`, `credits(lines)` (the Google copyright line), and `refuseUrl(url)` (the page's `allowedOrigins`). ADR-002's one generic plugin slot will subsume this slot and the effects slot together; until then it mirrors the effects slot exactly.
- **KTD3. The renderer glue is a lazy core chunk.** A `3d-tiles` layer reaches `LayerManager`, which imports the `3d-tiles` core chunk (`renderer/tiles-layers.ts`, through the host link) and hands it the layer. The chunk decides host or fallback, words the notice and mounts the Google block. A document without `3d-tiles` pays only the schema, a type check and the key attribute.
- **KTD4. The fallback is the layer's own id.** `fallback:` is a MapLibre layer body without `id`. Rendered, it takes the `3d-tiles` layer's id, so `before:`, ordering, visibility toggles, story chapters and live updates address one id whichever renders. It takes the `3d-tiles` layer's `before`, `minzoom`, `maxzoom` and `visible`.
- **KTD5. One notice per layer, never fatal.** No host: "The 3d-tiles layer "x" is not drawn: load @maplibre-yaml/3d-tiles to draw it; its fallback is shown." Below the floor: "… it needs maplibre-gl 5.24.0 or later (running v); …". Through `onLayerWarning`, the map's notice, as the flow layers do. Without a `fallback:` the text says nothing is drawn in its place.
- **KTD6. Keys follow the Protomaps model.** `<ml-map google-maps-key>`, `<ml-scrollytelling google-maps-key>` (handed to its map), Astro `googleMapsKey`, docs `LiveMap` from `PUBLIC_GOOGLE_MAPS_KEY`, `mlym preview --google-maps-key` / `GOOGLE_MAPS_KEY`. The page's key wins over the source's `key:`. The key is never written into a message. No warning for a literal key (Protomaps has none either); a Google source with no key on the page or in the document draws its fallback with a notice. `mlym emit` writes `YOUR_GOOGLE_MAPS_KEY` unless `--include-key`, which now covers every provider key.
- **KTD7. Google is the basemap.** `provider: google` with a basemap that draws anything (a style URL, a Protomaps basemap, an inline style with sources) is a validation error citing ToS 3.2.3(e). No basemap, or an inline style with no sources (a background colour), is valid. A document's own data layers on top are allowed (separate attribution).
- **KTD8. Attribution.** A non-Google tileset's `attribution:` goes to MapLibre's attribution control like any source's (PR B: the host registers it). Google content gets its own block: "Google Maps" text (DECISION 1) and the live sorted copyright line, mounted in the bottom-left chrome corner at rank -1, below the legend's 0 (passed by the chunk; `CHROME_RANK` is unchanged, for the entry's budget), so it hugs the corner's edge, is inset past MapLibre's own bottom-left controls (scale, logo), and every other chrome piece stacks above it rather than over it. The compact-attribution rule (`collapseCompactAttribution`) already keeps MapLibre's expanded attribution from covering an occupied bottom-left corner.
- **KTD9. Emit is lossy with the fallback.** The `3d-tiles` layer exports as its `fallback:` (under the layer's id), or is dropped without one; one `lossy` warning either way (construct `layer.3d-tiles`), so `--strict` refuses. A `3d-tiles` source is never a style source: its declaration rides root `metadata["maplibre-yaml:3d-tiles-sources"]` (the grid precedent), the Google key replaced by the placeholder unless `--include-key`. A Google source adds a contract warning: the emitted page must show the Google attribution and must not add a non-Google basemap.
- **KTD10. The floor is 5.24.** `TILES_RUNTIME_FLOOR = "5.24.0"`. Below it the fallback renders with its notice (absence), never an attempt.
- **KTD11. Paint is MapLibre-shaped, two keys.** `3d-tiles-opacity` (0–1) and `3d-tiles-color` (a colour multiplied into the mesh; Navara's `model.color`). The paint object is closed, as `flow`/`field` paint is.
- **KTD12. `ground: auto | <metres>`.** `auto` (default) grounds at the root bounding volume's lowest height; a number is the ellipsoidal height that sits at MapLibre's 0. No geoid. `terrain` is reserved for the terrain cell (DECISION 9) and refused for now with a worded error.

## Maintainer decisions

**Resolved 2026-12-29: all 11 approved as recommended.**

1. **Google logo:** "Google Maps" text attribution now; the official logo asset once its redistribution terms are checked (bead filed with PR B).
2. **Basemap rule:** `provider: google` with a non-Google basemap is a validation error (ToS 3.2.3(e)).
3. **Renderer:** 3DTilesRendererJS only. No deck.gl path.
4. **`uv` on tiles:** neutral in 0.12; a triplanar `uv` is a follow-up bead.
5. **Shading route:** effects shade through `onBeforeCompile` on three's own materials; the three version range is pinned, with a test.
6. **Mobile budget:** conservative default cache and `errorTarget` per device class; docs examples use moderate tilesets (PLATEAU `no_texture`).
7. **Ground:** `ground: auto | <metres>`, no geoid. Hiding a basemap's own buildings under a city tileset is left to the document (documented).
8. **Floor:** maplibre-gl 5.24; absence below.
9. **Terrain × tiles:** pending in 0.12 (absence plus a validation warning).
10. **Keys:** `google-maps-key` / `googleMapsKey` / `PUBLIC_GOOGLE_MAPS_KEY`; one `--include-key` covers every provider.
11. **Package:** a new package, `@maplibre-yaml/3d-tiles`. **The name is provisional:** the maintainer plans a larger refactoring (ADR-002, `docs/plans/2026-12-28-001-adr-002-package-split-and-naming.md`) that may rename it. Nothing in core spells the package name except the absence notice and the docs, so a rename is a string change.

**Globe scope (decided from the spike):** globe ships in **PR B**. The sphere path is the spike's code (`geo.js`, the sphere matrix), proven within 1 px; it costs no new mechanism. The transition slide is documented as cosmetic (fixable later with the `ShaderMaterial` route). Per-tile anchors for planet-scale tilesets (Google below about z6) are a later cell: below that zoom on the globe the layer draws from the view-centre anchor with the error the spike measured (a few px 100 km out), documented.

## Requirements

Tied to the contract plan (`docs/plans/2026-12-27-001-feat-unified-effects-contract-plan.md`):

- **R6 (kinds include 3D Tiles):** the `3d-tiles` layer is a kind the contract names; the tiles × Mercator and tiles × globe cells are built in PR C/B, tiles × terrain pending (R-T6 below).
- **R8 (3D Tiles is a document layer type):** R-T1, R-T2.
- **R9 (one sun, shadows):** the mesh is lit by `map.getLight()` in PR B; shadows stay with ml-3mwb.7.18 (pending).
- **R10 (key model):** R-T3.
- **R11 (Google terms):** R-T4, R-T5.
- **R20 (lossy export with fallback):** R-T7.

This plan's requirements:

- **R-T1.** `sources.<id>: { type: 3d-tiles, url | provider: google, key?, attribution? }`; exactly one of `url` and `provider`; `key` only with `provider`. Inline on a layer too. v1 and v2.
- **R-T2.** `layers[]: { type: 3d-tiles, source, ground?, paint?: { 3d-tiles-opacity, 3d-tiles-color }, visible?, before?, minzoom?, maxzoom?, label?, toggleable?, effect?, fallback? }`. No `filter`, `source-layer`, `interactive`, `legend`, `classify` (no features in 0.12). The source must be a `3d-tiles` source, and a `3d-tiles` source is drawn only by a `3d-tiles` layer. `fallback:` is a MapLibre layer body without `id`, not itself `3d-tiles`, `flow` or `field`.
- **R-T3.** Page key > document key. Never logged. No key anywhere: the fallback and a notice. Emit placeholder unless `--include-key`.
- **R-T4.** Google: no non-Google basemap (error); "Google Maps" plus the sorted copyright line in a block no chrome or control covers; the block names which part of the scene is Google's (the mesh).
- **R-T5.** Google: no caching beyond response headers, no prefetch, no export or extraction of tile content: the package uses the renderer's session handling (root refresh ≤ 3 h); emit never fetches tile content; any future bundling or offline mode refuses `provider: google`.
- **R-T6.** `terrain:` with a `3d-tiles` layer warns (Google: double ground; others: the mesh does not follow the DEM); at render the layer draws on the flat ground until the terrain cell is built.
- **R-T7.** Emit: lossy, fallback or drop, metadata declaration, Google contract warning.
- **R-T8.** Absence: no host, or maplibre-gl < 5.24 → the fallback and one notice; the rest of the document unaffected.

## Implementation Units

### U1. Schema, validation, hints (core; PR A)

- **Files:** new `packages/core/src/schemas/sources/3d-tiles.ts`; `schemas/source.schema.ts` (union, `isTilesSource`); `schemas/layer.schema.ts` (`TilesLayerSchema`, union); `schemas/map-v2.schema.ts` (v2 source and layer, `runtime.effect` kept); `schemas/index.ts`, `types/index.ts`; `parser/validation-utils.ts` (type lists); new `parser/tiles-checks.ts` in the `source-checks` chunk (`parser/source-checks.ts`), `parser/extension-needs.ts` (a `3d-tiles` source or layer loads the slot); `capabilities.ts` (`TILES_RUNTIME_FLOOR`). A Google document writes an inline background-only style as its basemap (`<ml-map>` refuses a map with none).
- **Rules:** exactly one of `url`/`provider`; `key` without `provider: google` is an error; a literal `key:` warns (the Protomaps wording); layer source not `3d-tiles` → error with the source's type; a `3d-tiles` source under any other layer type → error; Google + a drawing basemap → error citing 3.2.3(e); `terrain:` → warning; `ground: terrain` → worded error (pending); `fallback:` validated as a layer with the 3D Tiles layer's id (errors under `fallback.*`).
- **Tests:** `tests/schemas/3d-tiles.schema.test.ts` (v1, v2, closed paint, union), `tests/parser/tiles-checks.test.ts` (each rule, positions), the JSON-schema snapshot, the extension-parity corpus.
- **Docs:** `docs/src/content/docs/schema/sources-and-layers.mdx` gains the source row and a `3d-tiles` layer section; the typedoc reference regenerates from the JSDoc.

### U2. Keys and emit (core, cli, astro, docs component; PR A)

- **Files:** `components/ml-map.ts` (`google-maps-key` attribute and `googleMapsKey` property, observed, upgraded, a change rebuilds a map with a Google source), `components/ml-scrollytelling.ts` + `story-element.ts` (handed to the story's map), `renderer/map-renderer.ts` (`googleMapsKey` option to the layer manager), new `emitter/lower-3d-tiles.ts`, `emitter/project.ts`, `export/registrations.ts` (`layer.3d-tiles`, `source.3d-tiles`), `cli/src/commands/emit.ts` (`--include-key` covers both providers), `cli/src/commands/preview.ts` + `preview/server.ts` (`--google-maps-key` / `GOOGLE_MAPS_KEY`), `astro/src/components/{Map,FullPageMap,Scrollytelling}.astro` + `types.ts` (`googleMapsKey`), `docs/src/components/LiveMap.astro` (`googleMapsKey`).
- **Tests:** key precedence (`tests/renderer/tiles-key.test.ts`), the element attribute (`tests/components/ml-map-google-maps-key.test.ts`), emit (`tests/emitter/lower-3d-tiles.test.ts`, `cli/test/emit-3d-tiles.test.ts`: placeholder, `--include-key`, fallback, drop, strict refuses, no fetch), Astro render test.

### U3. Renderer hand-off, fallback, Google block (core; PR A)

- **Files:** new `tiles-host.ts` (the slot, exported from `index.ts`), new `renderer/tiles-layers.ts` (the `3d-tiles` core chunk: host or fallback, notice, Google block), `formats/decoders.ts` (`CORE_LOADERS["3d-tiles"]`), `renderer/layer-manager.ts` (a `3d-tiles` layer goes to the chunk; a `3d-tiles` named source never reaches MapLibre, nor a refused one's stand-in), `size-budgets.json` (the new chunk).
- **Demo:** `examples/verification/3d-tiles/core.html`: `?host=none` (default) shows the fallback extrusions and one notice; `?host=stub` registers a page-code stub host that draws nothing but records what core handed it, reports credits, and the Google block mounts bottom-left with the legend stacked above it.
- **Tests:** `tests/renderer/tiles-layers.test.ts` (host vs fallback, notice once, floor, key precedence into the spec, Google block rank), `e2e/3d-tiles-core.spec.ts` on every leg (4.7.1: floor notice + fallback; ≥ 5.24: no-host notice + fallback; stub host: hand-off, key, block).

### U4. The renderer package (PR B)

- New `packages/3d-tiles` (`@maplibre-yaml/3d-tiles`, provisional): the spike's `three-layer.js` + `geo.js` as TypeScript — anchor at the map centre per frame, `MapCameraSync`-style camera (MIT credit), Mercator and sphere matrices, `ground: auto` and raycast, `errorTarget` and LRU cache budget per device class (DECISION 6), `renderingMode: "3d"`, context-loss rebuild (the flow-layers precedent). Peers `three` (pinned range) and `3d-tiles-renderer`. `register` entry calls `registerTilesHost`. CDN import-map docs. The tileset `attribution:` reaches MapLibre's control.
- **Globe:** the sphere path (above). Matrix cell tiles × globe built for city-scale tilesets.

### U5. Google (PR B)

- `GoogleCloudAuthPlugin` with `autoRefreshToken`; the sorted, de-duplicated `asset.copyright` feed into `context.credits()`; no cache headers overridden. Bead: the official logo asset (DECISION 1). The maintainer checks once with a real key (the spike could not).

### U6. Effects `tiles` kind (PR C)

- `@maplibre-yaml/effects`: a `tiles` descriptor for the shared assembly (normals or `dFdx/dFdy` facets, the world anchor, a stable feature hash from a property); `contract-inputs-doc.ts` cells built; matrix rows tiles × Mercator and tiles × globe built, tiles × terrain pending (ml-3mwb.7.17 follow-up). The 3d-tiles package's materials apply it through `onBeforeCompile`; a test pins three's chunk names (DECISION 5). `uv` neutral (DECISION 4; triplanar bead). Core's `ml-map` then attaches an `effect:` on a `3d-tiles` layer through the tiles host.
- **AE1 page:** one effect on a fill, a line, an extrusion and a tiles mesh.

### U7. Hermetic e2e (PR B)

- `e2e/spike-3d-tiles.spec.ts` becomes `e2e/3d-tiles.spec.ts`: three and 3d-tiles-renderer vendored from the package's devDependencies through `e2e/server.mjs`, so it runs on every leg ≥ 5.24 and skips with a reason on 4.7.1.

### U8. Docs (PR D)

- A guide, "3D Tiles": PLATEAU `no_texture` example (CC BY 4.0, credit line), ground, the fallback, the Google section in plain words (Google is the basemap; key restrictions; no caching or export), the CDN import map. Gallery row `add-3d-tiles-using-threejs` re-badged from X to YAML (`docs/src/data/gallery.mjs`). Release checklist rows point at the live example.

## As built (PR A, 2026-12-29)

What PR A changed from the units above, and why:

- **No `layout:` on the layer.** `visible:` is its visibility, as on `flow` and `field` layers; a `layout` object cost the CDN entry ~60 B gzip it did not have. A written `layout:` warns as an unknown key.
- **v2 uses the plain layer extension.** `runtime.interactive` and `runtime.legend` on a v2 `3d-tiles` layer parse, and `parser/tiles-checks.ts` warns that a mesh has no features for them (a dedicated v2 extension cost ~25 B of entry).
- **No literal-key warning** (KTD6): the Protomaps key has none to mirror.
- **`--bundle`:** the CLI has no bundling or offline mode. `mlym emit` never requests a tileset (asserted in `packages/cli/test/emit-3d-tiles.test.ts`); a future bundling mode must refuse `provider: google` (R-T5).
- **Live updates.** A live update that changes a `3d-tiles` source is not applied in place (the source is never on the map, and the update engine's source setters don't know it); the layer is rebuilt when the layer itself changes. Follow-up bead with PR B.
- **`effect:` on a `3d-tiles` layer** reaches the effects package by layer id, as any layer's does: today it shades whichever layer is drawn under that id (the fallback's own kind). On a host's custom layer the effects package's absence path applies until PR C wires the tiles kind.
- **Notices don't retract.** When a late host replaces the fallback, the no-host notice stays on the map (notices are not withdrawn anywhere in core).
- **Sizes (gzip -9).** CDN entry `register.browser.js` +288 B (150,055 → 150,343; budget 150,372, 29 B to spare) for the schemas, the type lists, the `google-maps-key` attribute, the layer manager's one dispatch line and the source skip. New `chunks/3d-tiles.js` 2,146 B. `chunks/source-checks.js` +1,244 B (8,767 → 10,011) for the tiles checks: its recorded size is raised in `size-budgets.json` as a **proposal pending the maintainer's approval** (the alternative, a slot of its own, costs the entry ~100 B).
- **Chunk names may start with a digit.** `tsup.config.ts` and `tests/lazy-chunks.test.ts` read seam keys with `[a-z0-9]`, for `"3d-tiles"`.

## As built (PR B, 2026-12-29)

What PR B changed from U4, U5 and U7, and why:

- **The package speaks the host slot directly** (`slot.ts`), as the effects package does: no runtime import of core, so it works with whichever core bundle the page loaded, in either order. `register` installs the host; `index` exports `createTilesHost` / `installTilesHost` (options: `deviceClass`, `budget`, `dracoDecoderPath`, `ktx2TranscoderPath`), the budget table and the frame math.
- **Two entries and a lazy scene.** `addLayer` must add the custom layer synchronously, so the register entry (CDN closure 4,059 B gzip; npm 5,505) adds a thin layer whose first `onAdd` imports `scene.js` (4,216 B gzip CDN): the only module that imports three and 3d-tiles-renderer. A page that registers the package and draws no tileset never fetches three (asserted in `tests/size-budgets.test.ts`, and in the browser on 4.7.1). Peers stay bare specifiers: `three`, `three/addons/`, `3d-tiles-renderer`, `3d-tiles-renderer/plugins`.
- **Mercator without importing maplibre-gl:** `mercatorAt` computes `MercatorCoordinate` and its metre scale (tested against maplibre-gl's own).
- **Ground.** `auto` takes the root bounding box's lowest corner height; for a root wider than 2,000 km (Google's) it takes the lowest hit of five rays down within 150 m of the centre, again after the centre moves 10 km (a single centre ray lands on roofs).
- **Budget (DECISION 6).** Desktop: 3DTilesRendererJS's defaults (errorTarget 16, cache 300/400 MB) and 2,000 tiles. Mobile (a coarse pointer under 1,024 px on the short side, or `deviceMemory` ≤ 4): errorTarget 24, cache 96/160 MB, 600 tiles. Google: the larger of the budget's errorTarget and Google's recommended 20.
- **Attribution of a non-Google tileset:** an empty GeoJSON source carrying `attribution:` and an invisible `fill` layer (`<id>:3d-tiles-attribution`) beside the custom layer, following its visibility and zoom range: MapLibre's control lists only the sources of visible layers, and a custom layer has none.
- **Paint** applies per material (base colour × `3d-tiles-color`, opacity × `3d-tiles-opacity`, transparent below 1); no fade plugin (it fights the opacity and slows tests). Core never calls the handle's `setPaint` or `remove` (it ignores the handle): the custom layer cleans up in `onRemove`, and a live paint change rebuilds the layer (bead ml-d6hh).
- **Context loss.** maplibre-gl 6 destroys the style (calling custom layers' `onRemove`) before it fires `webglcontextlost`, so the layer's place is tracked on every `styledata`, `onRemove` releases the host's extras only when a style remains, and `webglcontextrestored` puts a new layer back before its old neighbour. On 5.24 MapLibre keeps the layer and three.js restores itself. The browser test covers both.
- **Google (U5).** `GoogleCloudAuthPlugin({ apiToken, autoRefreshToken: true, useRecommendedSettings: true })`; the credits are read from the plugin's per-visible-tile tally 500 ms after visibility changes, split on `;`, trimmed and de-duplicated, and handed to `context.credits`. The root failing is one notice with `key=`/`session=` redacted. A refusal plugin first in the chain asks `context.refuseUrl` before every request. Not exercised with a real key: the maintainer checks `package.html?doc=google` (stop condition: the terms with a real key).
- **The late-host notice (PR A's open item):** core's `3d-tiles` chunk takes the "not drawn" line off the notice when a late host swaps the fallback, through the element's own `withdrawNotices("layer:<id>")`, reached from the map container. A renderer event would have cost the CDN entry ~40 B gzip with 9 B of budget left; this costs the entry nothing (chunk +~80 B).
- **U7.** `e2e/server.mjs` serves `/vendor/three/` and `/vendor/3d-tiles-renderer/` from packages/3d-tiles' devDependencies; the spike page's import map points there too. `e2e/spike-3d-tiles.spec.ts` is retired into `e2e/3d-tiles.spec.ts` (its two spike-page checks kept), which adds fixtures (`tileset-high.json`, `tileset-large.json`, a `google/` stand-in) and runs on every leg ≥ 5.24, skipping with the reason on 4.7.1 where one test asserts absence with the package on the page.
- **Release plumbing.** `packages/3d-tiles` is in release.yml's publish check and ci.yml's maplibre-gl resolution check. npm trusted publishing for a package that does not exist yet needs the maintainer (bead ml-0249).

## As built (PR C, 2026-12-29)

What PR C changed from U6, and why:

- **Where the backend lives: split along the three.js line.** `@maplibre-yaml/effects` owns `backends.tiles`: a stub in the main entries (the fills and lines stubs now share one factory, `backends/shared/lazy.ts`) and the lazy entry `backends/tiles.js`, which holds the contract side — the shared assembly (`glsl.ts` `assembleFragment` with a `tiles` `FragmentKind`, turned into a `vec4 fx_tiles_color()` function), the effect's uniforms and decoded textures, `i.sun` (`SunTracker`), `i.block`, the animation gate, the guard and the feature hash. `@maplibre-yaml/3d-tiles` owns the three.js side: `src/effect.ts` (the `onBeforeCompile` surgery, no imports) and the lazy scene (the varyings, the anchor frame, the per-vertex feature hash, the blend state). They speak a plain-data protocol, mirrored in each package (the slot precedent): the custom layer has `layerType: "3d-tiles"`, `setEffect(effect | null)`, `currentEffect()`, `whenDrawn()` and `unavailable`; the effect is `{ key, fragment, uniforms, textures, blend, feature?, frame(renderArgs) }`. Neither imports the other; three.js never reaches the effects package.
- **Write once.** `attachEffects` reads a custom layer's `implementation.layerType` in place of MapLibre's `custom`, so the layer's type picks `backends.tiles`. Where core draws the `fallback:`, the fallback's own type picks its backend. A package registered after the map: core's `3d-tiles` chunk calls the element's `reattachEffects()` after the swap (as it calls `withdrawNotices`), so the effect moves from the fallback to the mesh (CDN entry +0 B). A lost WebGL context rebuilds the layer with its effect.
- **The surgery.** The effect's code goes before three's whole fragment source, not after `#include <common>` as in the spike, so three's macros (`PI`, `saturate`) never rewrite an author's identifiers. The vertex stage writes `fx_v_world` / `fx_v_normal` after `#include <project_vertex>`; the fragment writes `fx_tiles_color() * opacity` after `#include <dithering_fragment>` (the last chunk on every tile material: `tests/effect.test.ts` checks standard, physical, basic, lambert and phong on r188, and `tests/peers.test.ts` the chunk names). `3d-tiles-opacity` multiplies the effect; `3d-tiles-color` tints only the unshaded mesh. `blend: alpha | additive` sets the material's blending (premultiplied, depth writes off); detaching restores three's material state.
- **Inputs.** `world` / `height` in east/north/up metres at the tileset's root bounding-box centre at the ground height (fixed when the root loads); a planet-spanning root (Google) anchors at the map centre of the effect's first frame. `normal` is the mesh's, or `cross(dFdx, dFdy)` of `world` when the geometry has no `NORMAL` (fixture `tileset-facets.json`: the same picture). `feature` hashes the feature's whole batch-table or `EXT_structural_metadata` property-table row (the fills' and lines' `propertyHash`, the sorted row's JSON), so a feature that carries the same row in every tile and level of detail reads one value (fixtures `tileset-meta*.json`: a `gml_id` per tower, IDs numbered both ways, identical pixels); with feature IDs but no properties, the ID's hash (mixed: one tile's small consecutive IDs otherwise hash nearly alike); without IDs, 0. `uv`, `faceSize`, `edge`, `along`, `across`, `width` neutral (DECISION 4; ml-fug8); `attr` / `has` members neutral (constant zero texels, so an effect with `attributes` compiles).
- **Matrix.** tiles × Mercator built and tiles × globe built, both with floor 5.24 (the layer's own floor); tiles × terrain pending, ml-lneb (the effect declares "terrain is not available for 3D Tiles meshes yet" and the mesh draws unshaded). The guard gained the `tiles` kind ("3D Tiles meshes").
- **Demos and tests.** AE1 for the tiles cell: `examples/verification/effects/index.html?doc=tiles` (`tiles.yaml`: `contract-shade` on a fill, a line, an extrusion and the fixture towers, under the palette pass; `host=none` shades the fallback instead) and `doc=tiles-globe` (the 40x fixture on the sphere). `package.html` gained `effect=` (built-ins, `contract-shade` and probes) for PLATEAU and the fixtures. `e2e/effects-contract.spec.ts` runs both tiles cells and AE1-with-tiles; `e2e/3d-tiles.spec.ts` adds effects on the mesh (pixels only the effect draws, detach, faceted normals, the property hash, the globe, the late package).
- **Sizes (gzip -9).** Effects CDN entries +52 / +54 B (`index.browser.js` 33,094 → 33,146; `register.browser.js` 33,154 → 33,208), npm entries +175 B (unminified: the stub, the matrix row and the guard's kind keep their names and comments); every other lazy backend +~35 B (the contract's data); the new `backends/tiles.js` 2.8 KB own (15,053 with its shared closure), `backends/tiles.browser.js` 11,778 closure. The tiles entry imports `shared/adapter` and `shared/projection` (the render arguments' floor check, the variant for the HUD) and writes out the few lines of the property hash rather than importing `shared/feature-hash`, so esbuild's chunk partition is unchanged and no other entry gains a file. 3D Tiles package (private): register entry +96 B CDN (4,158), scene +1.7 KB (5,920), all re-recorded.

## As built (PR D, 2026-12-29)

What PR D changed from U8, and why:

- **Pages.** `/guides/3d-tiles/` (PLATEAU `no_texture` on positron with a line and an extrusion of the document's, `blueprint` on the mesh, the globe; the terms, keys, export and limitations) and `/examples/gallery/add-3d-tiles-using-threejs/` (re-badged X → YAML: floating `fill-extrusion` blocks stand in for upstream's three.js spheres; upstream renamed the example `add-3d-tiles-3d-objects-and-models-using-threejs`, so a gallery entry may carry both `slug` and `upstream`). Configs under `docs/public/configs/3d-tiles/`.
- **Google on a page of its own** (`/guides/google-photorealistic-3d-tiles/`), not in the guide: the guide shows positron basemaps, and ToS 3.2.3(e) forbids Google content "with or near" a non-Google map. Its map takes `PUBLIC_GOOGLE_MAPS_KEY` at build time and shows the keyless notice without it; setting the deploy's key is ml-ntg2.
- **The package in the docs.** Private, so the docs depend on it as a workspace package with its pinned peers, as on `@maplibre-yaml/effects` (`TilesPackage.astro`, `EffectsPackage.astro`); with a bundler the Draco decoder loads from jsDelivr's three. The guide's CDN snippet loads the package from the reader's own copy of `dist/`, never npm or unpkg.
- **Phones.** `LiveMap` gained `lazy`: a map mounts from a `<template>` within a screen of the viewport and is removed beyond it (the effects gallery's rule, ml-06fe), so the guide's three tileset maps never all hold a context at once.
- **Absence, live.** The page loads the package, so the absence demo is the playground (it doesn't load it): every map's "Edit this map in the playground" link shows the fallback and its notice. Whether the playground should load the package is ml-le9k.
- **Tests.** `e2e/docs-3d-tiles.spec.ts` on the built pages: PLATEAU routed to the fixture towers, OpenFreeMap to a blank style, Google to the stand-in. From 5.24 (the docs build's maplibre-gl) the meshes, the effect, the globe, lazy mounting, the keyless notice and the keyed Google block; below it the fallback and the floor notice.

## Risks

| Risk | Mitigation |
|---|---|
| The CDN entry has ~300 B of budget left | Everything but the schema, a type check and the key attribute lives in the `3d-tiles` core chunk; deltas reported per PR |
| Photoreal over a styled basemap is what users expect, and the terms forbid it | A validation error with the reason; the guide says it plainly |
| Phone memory | DECISION 6 defaults; the gallery mounts one tiles map at a time (ml-06fe) |
| three.js internals (`onBeforeCompile` chunk names) | Pinned peer range and a test (PR C) |
| 3d-tiles-renderer 0.x and three monthly majors | Peer ranges; the e2e vendors the pinned versions |
| A fallback that differs from the mesh confuses readers | The notice names the layer and the package; docs show both |
| Globe transition slide | Documented, cosmetic; `ShaderMaterial` route later |
| The package name changes (ADR-002) | Core spells it once (the notice); docs change with it |

## Stop conditions

- Core needs a three or 3d-tiles-renderer import, or a main entry grows > ~150 B gzip for a document without `3d-tiles`.
- `size-baseline.json` or a size budget needs raising beyond the new chunk's own entry.
- Google's terms, read again with a real key in PR B, differ from the spike's §3.
- The Google block cannot keep its slot clear.
- Any path would draw Google content with a non-Google basemap, or cache, prefetch or export tile content.

## Sequencing and PR split

1. **PR A = U1 + U2 + U3 (core, cli, astro).** Lands with the spike page, the spike spec (still skipped) and the report. One changeset `3d-tiles-core` (core minor, cli minor, astro minor). Release checklist row: demo `examples/verification/3d-tiles/core.html`, `docsGap: no-docs-example` ("the live example lands in PR D").
2. **PR B = U4 + U5 + U7.** The package, Google, the hermetic e2e on ≥ 5.24, Mercator and globe. Changeset: the new package's first minor.
3. **PR C = U6.** Effects tiles kind; AE1 page. Changeset: effects minor, 3d-tiles minor, core patch (attach).
4. **PR D = U8.** Guide and gallery row; the checklist row's docs gap closes.

Later cells (beads): tiles × terrain (6.23 floor), per-tile anchors for planet tilesets on the globe, the globe transition (`ShaderMaterial`), shadows (ml-3mwb.7.18), triplanar `uv`, `attr` from tileset metadata, the official Google logo, the Navara output target (ml-ycq).

### Critical files

- packages/core/src/schemas/sources/3d-tiles.ts, schemas/layer.schema.ts (`TilesLayerSchema`)
- packages/core/src/parser/tiles-checks.ts
- packages/core/src/tiles-host.ts, renderer/tiles-layers.ts, renderer/layer-manager.ts
- packages/core/src/emitter/lower-3d-tiles.ts
- packages/core/src/components/ml-map.ts (`google-maps-key`)
- examples/verification/3d-tiles/core.html, e2e/3d-tiles-core.spec.ts
