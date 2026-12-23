---
title: Flow and field layers, and a time dimension - Plan
type: feat
date: 2026-12-23
origin: docs/brainstorms/2026-11-13-null-earth-replication.md
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: legacy-requirements
execution: code
deepened: 2026-12-23
---

# Flow and field layers, and a time dimension - Plan

## Goal Capsule

- **Objective:** a document declares `flow` (particles) and `field` (scalar colour) layers over `type: grid` sources and steps its sources through time with a playback control, so `examples/verification/null-earth/` renders particles, the temperature overlay and time stepping with no page JavaScript.
- **Release:** 0.12 headline (epic ml-zob; beads ml-nb1.3, ml-nb1.4).
- **Authority:** this plan, then the origin brainstorm (§5 R3–R4, §6 decisions, §8 spike findings), then `CLAUDE.md`.
- **Stop conditions:** stop and ask if the globe custom-layer contract cannot be met on maplibre-gl 5.x without importing maplibre-gl into the chunk; if the main bundle needs more than ~3 KB gzip beyond a re-baselined allowance; or if time templating forces a document diff on every playback tick.
- **Execution profile:** four stacked PRs into `main` (see Sequencing); each passes `pnpm presubmit`, the docs build and its browser specs on the maplibre-gl matrix before review.

---

## Product Contract

### Summary

Two layer types and one time model, built on the shipped grid source. `field` colours a scalar grid with a MapLibre `interpolate` ramp and covers the poles; `flow` animates particles with persistent fading trails over a vector grid, the null.earth look. A `type: time` parameter fills `{key}` placeholders in source URLs, and `controls.playback` steps it. Both layer types are experimental for one minor and need maplibre-gl 5+ with WebGL2; below that the map declares their absence and draws everything else.

### Problem Frame

The null.earth spike proved the look on the globe, but it needs about 400 lines of page JavaScript: two third-party custom layers, hand-fed field arrays, and a frame loop that rewrites the document. Students cannot write that, and the third-party engines bring a second maplibre-gl copy, geotiff, and inconsistent no-data conventions (see origin §8).

### Requirements

**Field layer**

- R1. A `field` layer colours a scalar `grid` source with a `field-color` `interpolate` ramp over `["field-value"]` and a `field-opacity`.
- R2. A `field` layer draws to ±90° latitude on the globe, through the globe/mercator transition, and in Mercator.
- R3. Missing values draw nothing, and a globe-spanning grid wraps across the date line.

**Flow layer**

- R4. A `flow` layer animates particles over a vector `grid` source with persistent fading trails.
- R5. Its knobs are `flow-count`, `flow-speed`, `flow-max-age`, `flow-trail` (fade per second), `flow-color` (an `interpolate` ramp over `["flow-speed"]`), `flow-size` and `flow-opacity`.
- R6. Its frame cost stays bounded after a slow frame; one dropped frame never multiplies the next frame's work.
- R7. It stops animating while hidden, off-screen or with the tab in the background, and honours `prefers-reduced-motion`.

**Both layer types**

- R8. Ordering, `before:`, `visible:`, `minzoom`/`maxzoom` and live updates of their paint keys work as for other layers.
- R9. On maplibre-gl below 5, or without WebGL2, each such layer is skipped with one warning; the rest of the map renders.
- R10. A document never carries shader code; every knob is a value or a MapLibre expression.
- R11. A new field for the same source (a URL change) replaces the drawn field in place, without removing the layer.

**Time**

- R12. A `parameters` entry with `type: time` declares an ordered list of values (and optional labels) for a `state:` key.
- R13. A `{key}` placeholder in a source `url` or `tiles` entry is filled from that state key; MapLibre's own tile tokens stay untouched.
- R14. Changing the key (panel, playback, `setState`) retargets every source that uses it, with one `state:change` per write.
- R15. Grid and image frames swap without a blank frame; the next frame is fetched ahead.
- R16. `controls.playback` plays, pauses, steps forward and back, and sets speed for one time parameter, with labelled buttons in the document's locale.
- R17. Templated URLs are checked against `allowedOrigins` after filling, per frame.

**Export and demo**

- R18. `mlym emit` reports `flow` and `field` layers as lossy, and exports a templated URL with its default frame filled in.
- R19. `examples/verification/null-earth/` declares particles, the overlay and time stepping in YAML; only the readout and the colour bar stay page JavaScript.

### Acceptance Examples

- AE1. **Covers R2.** Given a `field` layer over the committed 1° temperature frame under `projection: globe`, when the camera looks at the north pole, then the cap above 85° is coloured.
- AE2. **Covers R11, R15.** Given playback stepping faster than frames decode, when a step lands while the previous frame is still loading, then the old field keeps drawing until the newest requested frame arrives, and no intermediate frame overwrites it.
- AE3. **Covers R9.** Given maplibre-gl 4.7.1, when a document with a `flow` layer loads, then one warning names the layer and the floor, the coastlines draw, and `mapReady()` resolves.
- AE4. **Covers R14.** Given two grid sources whose URLs both use `{time}`, when the time parameter changes once, then both retarget and one `state:change` fires.

### Scope Boundaries

**Deferred for later**

- A per-source `frames:` list; one shared time parameter covers the brainstorm's cases and keeps sources in step.
- Flicker-free swaps for raster tile templates, which needs a double-buffered source; v1 uses MapLibre's `setTiles` and documents a possible flash.
- Particles poleward of ~85°; the field layer covers the poles.
- Trails that persist while the camera moves; v1 clears them on camera change, as null.earth does.
- A raster or `color-relief` fallback for `field` in `mlym emit`.
- `flow-layer-blend` and `field-layer-blend` compositing (origin §8 blend-modes finding); revisit once flow and field ship.
- The readout control and the continuous colour-bar legend (origin R5, bead ml-nb1.5).
- URL-hash sync of the time parameter (origin R7, bead ml-nb1.7).

**Outside this product's identity**

- Shader code or custom GLSL in documents.
- Non-globe projections beyond globe and Mercator (origin "Out of scope").

### Dependencies

- Grid sources (origin R2, shipped in 0.11): `GridSourceManager`, `GridField.values()`, `source:loaded`.
- Lazy-chunk seams from 0.11: `LOADERS` in `packages/core/src/formats/decoders.ts`, the size gate.
- `allowedOrigins` enforcement (0.11, ml-k8l) for filled URLs.

---

## Planning Contract

### Key Technical Decisions

- KTD1. **One new `LOADERS` chunk, `flow`, holds both layer types.** It imports core as types only, never imports maplibre-gl, and receives a small host (the field, a warn callback, the map instance). The `grid` and `update` chunks are the pattern; a `CORE_LOADERS` chunk would add registry bytes to the entry for every name it uses.
- KTD2. **The layers are MapLibre custom layers whose id equals the document layer id.** That gives ordering, `before:`, `moveLayer` and `visibility` for free; paint and zoom changes are forwarded to the layer object, since MapLibre rejects `setPaintProperty` on custom layers.
- KTD3. **Projection comes only from MapLibre's custom-layer prelude.** Shaders are `#version 300 es` plus `shaderData.vertexShaderPrelude`, `define` and a body calling `projectTile()`; a program is compiled and cached per `shaderData.variantName` the first time that variant appears (the contract hands over only the current projection's prelude), using `KHR_parallel_shader_compile` when available, and the layer skips drawing while keeping the repaint loop alive until it links. A globe map meets both variants, since it flips to `mercator` at the end of the transition. No projection math of our own (no-divergence rule).
- KTD4. **`field` draws a lon/lat-tessellated mesh with pole rows and samples the equirectangular texture per fragment.** Pole vertices use MapLibre's ±32768 pole convention through the two-argument `projectTile(pos, rawPos)`, so the globe closes the cap and Mercator drops it; the one-argument form turns a pole vertex into Inf/NaN. A full-screen inverse pass was rejected: it has no closed form during the transition.
- KTD5. **`flow` forks Deltares `GeographicStreamlineLayer` 5.2.0 (MIT).** Keep transform-feedback particle state in lon/lat float32, the RK2 step on the sphere, screen-speed scaling and the spawn table. Drop WMS, geotiff and the maplibre-gl import. Each forked file carries a `/*! @license */` header naming Deltares and 5.2.0, and core ships a third-party notice file.
- KTD6. **Fix the fork's frame-time spiral.** Clamp dt, reset the clock on `visibilitychange` and on add, cap sub-steps, and draw particles once per frame rather than once per sub-step.
- KTD7. **Trails are one screen-space RGBA8 texture faded in place and cleared on camera or transition change.** The offscreen work runs in `prerender`, which MapLibre documents for framebuffer use. No float render targets and no float linear filtering, so no WebGL2 extensions are required.
- KTD8. **Floor: `FLOW_RUNTIME_FLOOR = 5.0.0` in `packages/core/src/capabilities.ts`, plus a WebGL2 check in the layer's `onAdd`.** On 5.x the globe/mercator transition pops instead of easing (MapLibre #8169, fixed in 6.4.1); this is documented, not gated. The floor holds only if a 5.0.x run passes (U9); otherwise it rises to the lowest verified 5.x.
- KTD9. **Time is renderer-side, not a document diff.** Time-parameter keys write through the existing state path, which records them and emits `state:change` even without MapLibre's global-state setter, so time works below the 5.6 floor. Templates are filled for declared state keys only, wherever a source spec enters the layer manager (first add, `reload()`, style rebuild, update ops), and a key change calls the existing `setSourceUrl`, `updateImage` and `setTiles` paths. `getDocument()` and the differ keep the template. A playback tick therefore costs one state write, not a document update.
- KTD10. **Prefetch warms the existing grid cache and preloads images.** The grid manager's generation-and-swap stays the single swap mechanism; prefetches bypass its abort-on-retarget so a fast step cannot starve them.
- KTD11. **`controls.playback` is DOM chrome in the `extras` chunk.** It follows the `ParamsBuilder` corner-mount pattern, writes through `setState`, takes strings from `i18n/strings.ts`, and mounts late like all chrome (after `ml-map:load`).
- KTD12. **Emit treats both layers like effects.** They drop as `lossy`, so `--strict` refuses; the grid source stays under `metadata`. A templated URL exports with its default value filled in and a warning.
- KTD13. **Ramps read dedicated inputs, `["field-value"]` and `["flow-speed"]`, in MapLibre's own style.** MapLibre's ramp layers use `["raster-value"]`, `["heatmap-density"]` and `["elevation"]`; reusing that shape keeps the vocabulary familiar and avoids a `["get", …]` that would suggest feature properties. The ramp is evaluated to a lookup texture in JS, so no MapLibre expression support for these inputs is needed.

### High-Level Technical Design

How a document reaches the GPU, and where time enters:

```mermaid
flowchart LR
  doc[Document: grid sources, flow/field layers, time parameter] --> parse[Parse: schema in entry, rules in source-checks chunk]
  parse --> render[MapRenderer / LayerManager]
  render -->|prefetch at registration| chunk[(chunks/flow.js)]
  render --> grid[GridSourceManager]
  grid -->|field ready / swapped| layer[Custom layer: field or flow]
  chunk --> layer
  layer -->|projectTile prelude| map[MapLibre frame]
  state[Time parameter value] -->|fill url template| render
  playback[controls.playback, extras chunk] -->|setState| state
  state -->|prefetch next value| grid
```

The flow layer's frame, after KTD5–KTD7:

```mermaid
sequenceDiagram
  participant M as MapLibre
  participant L as flow layer
  M->>L: prerender(gl, args)
  L->>L: camera changed? clear trail
  L->>L: dt = min(elapsed, clamp); n = capped sub-steps
  L->>L: n x propagate particles (transform feedback)
  L->>L: fade trail, draw particles once into trail
  M->>L: render(gl, args)
  L->>M: composite trail onto the frame, triggerRepaint if animating
```

### Assumptions

- The committed 1° fixtures stay the e2e data (origin §6 decision 3).
- maplibre-gl 5.x WebGL1 fallbacks are rare enough that "declare absence" is the right answer there.

### Sequencing

Four PRs, each stacked on the previous until it merges:

1. U1, U2, U3, U5: schema, chunk, the `field` layer and renderer integration (a field draws end to end).
2. U4: the `flow` layer.
3. U6, U7, U8: time, prefetch and `controls.playback`.
4. U9, U10: the YAML-only demo, docs and the changeset.

### Risks & Dependencies

- **Bundle budget.** Two layer schemas, a parameter type and a control key land in the entry; measure each PR and bring any re-baseline to the maintainer in that PR's body (the grid source precedent).
- **TS limits.** The layer union is at TS7056; annotate new members in the existing tuple and keep cross-field rules in check modules.
- **SwiftShader cost.** Particle cost balloons under software GL; e2e asserts presence and motion with a low particle count, and performance is a ratio tripwire, not an fps assertion.
- **Matrix gaps.** The maplibre 4.x/5.x legs have broken specs before; nothing in the chunk or its tests imports `maplibre-gl` or the package index.

### Sources & Research

- Origin: `docs/brainstorms/2026-11-13-null-earth-replication.md`; grid plan `docs/plans/2026-11-14-001-feat-grid-source-plan.md`.
- MapLibre custom-layer contract: `maplibre-gl/src/webgl/draw/draw_custom.ts`, `src/shaders/glsl/_projection_globe.vertex.glsl` (pole convention, transition blend), official example "add a simple custom layer on a globe".
- Deltares 5.2.0 `dist/webgl-streamline-visualizer.js`: domain mesh, programs and cache, visualiser, spawn table; `LICENSE`.
- Effects precedent: `packages/effects/src/backends/extrusions/backend.ts` (WebGL2 probe, context-loss recovery, absence wording); `docs/brainstorms/effects/flowLintes.ts` (prelude sketch).
- Live documents: `docs/plans/2026-10-27-001-feat-live-documents-plan.md` (coalescing, state provenance).

---

## Implementation Units

| U-ID | Title | Key files | Depends on |
|---|---|---|---|
| U1 | Schema, parse rules and floor | `schemas/layer.schema.ts`, `parser/grid-checks.ts`, `capabilities.ts` | — |
| U2 | The `flow` chunk and shared GL core | `formats/decoders.ts`, `formats/lib/flow/*` | U1 |
| U3 | The `field` layer | `formats/lib/flow/field-layer.ts` | U2 |
| U4 | The `flow` layer | `formats/lib/flow/flow-layer.ts` | U2 |
| U5 | Renderer integration and emit | `renderer/layer-manager.ts`, `renderer/map-renderer.ts`, `emitter/lower-grid.ts` | U1, U2 |
| U6 | Time parameter and URL templates | `schemas/map.schema.ts`, `renderer/time-sources.ts` | U5 |
| U7 | Prefetch and flicker-free swap | `renderer/grid-sources.ts`, `formats/lib/grid.ts` | U6 |
| U8 | `controls.playback` | `renderer/playback-control.ts`, `i18n/strings.ts` | U6 |
| U9 | YAML-only null.earth demo and specs | `examples/verification/null-earth/*`, `e2e/null-earth.spec.ts` | U3, U4, U7, U8 |
| U10 | Docs, notices and changeset | `docs/src/content/docs/*`, `.changeset/*` | U9 |

All paths below are under `packages/core/` unless they start with `docs/`, `e2e/`, `examples/` or `.changeset/`.

### U1. Schema, parse rules and floor

- **Goal:** documents can declare `type: flow` and `type: field` layers over grid sources and get worded errors for misuse.
- **Requirements:** R1, R5, R8, R10.
- **Dependencies:** none.
- **Files:** `src/schemas/layer.schema.ts`, `src/schemas/map-v2.schema.ts`, `src/parser/validation-utils.ts` (`LAYER_TYPES`), `src/parser/grid-checks.ts`, `src/capabilities.ts`, `src/index.ts` (type re-exports), `schemas/*.json` snapshots; tests `tests/schemas/flow-field.schema.test.ts`, `tests/parser/grid-checks.test.ts`.
- **Approach:**
  - Add `FlowLayerSchema` and `FieldLayerSchema` to the layer union with their paint keys; they exclude `source-layer`, `filter`, `classify`, `effect`, `interactive` and `legend` entries.
  - Ramps reuse the MapLibre `interpolate` expression shape with `["field-value"]` or `["flow-speed"]` as the input (KTD13); a check refuses any other input and names the right one, and refuses `cubic-bezier`, `interpolate-hcl` and `interpolate-lab`, naming linear and exponential as the supported forms.
  - Relax the layer-over-grid error in `grid-checks.ts`: `flow` needs a vector grid, `field` a scalar one when the encoding says so; every other layer type keeps the existing error.
  - Add `FLOW_RUNTIME_FLOOR = "5.0.0"` beside the other floors.
- **Patterns to follow:** `ColorReliefLayerSchema` and its floor; the annotated `LayerUnionMembers` tuple; `grid-checks.ts` message style.
- **Test scenarios:**
  - A `field` layer over `scalar-r` and a `flow` layer over `rg-uv` parse with no errors or warnings.
  - `flow` over a scalar grid errors at the layer's `source` line, naming the encoding.
  - A `fill` layer over a grid still gets the existing layer-over-grid error.
  - `flow-color` reading `["get", "speed"]` errors and names `["flow-speed"]`; `field-color` reading `["flow-speed"]` errors and names `["field-value"]`.
  - `interpolate-hcl` on `field-color` errors and names the supported forms.
  - `filter:` on a `field` layer warns as an unknown key.
  - The JSON-schema snapshots gain both types; `LAYER_TYPES` equals the union.
- **Verification:** schema and check tests pass; the entry's size growth is measured and recorded in the PR body.

### U2. The `flow` chunk and shared GL core

- **Goal:** a lazy chunk exports a factory for both custom layers, with program caching, uniforms, WebGL2 detection and context-loss handling shared between them.
- **Requirements:** R9, R10.
- **Dependencies:** U1.
- **Files:** `src/formats/decoders.ts` (new `LOADERS.flow`), `src/formats/lib/flow/index.ts`, `src/formats/lib/flow/programs.ts`, `src/formats/lib/flow/ramp.ts`, `src/formats/lib/flow/textures.ts`, `src/formats/lib/flow/host.ts`; tests `tests/formats/flow-ramp.test.ts`, `tests/formats/flow-textures.test.ts`, `tests/lazy-chunks.test.ts`.
- **Approach:**
  - `programs.ts` assembles shaders from the prelude, compiles a program per `variantName` on first sight (KTD3), sets projection uniforms null-safely, and converts 6.x 64-bit matrices to float32.
  - `ramp.ts` evaluates a linear or exponential `interpolate` ramp to a 256-texel lookup over the field's range, in pure JS, with its own CSS colour parser (the style-spec package is only a devDependency).
  - `textures.ts` packs `GridField.values()` into an `R32F` or `RG32F` texture plus a missing mask, with a sentinel for missing values; sampling is manual bilinear with `texelFetch`.
  - `onAdd` checks WebGL2 and calls the host's warn once if it is missing.
  - The layer listens for `webglcontextlost` and `webglcontextrestored` itself and rebuilds GL resources, since MapLibre does not call `onAdd` again (the effects backend precedent).
- **Patterns to follow:** `LOADERS.grid` and its host; effects' WebGL2 probe and context-loss recovery.
- **Execution note:** keep everything except GL calls pure so jsdom tests cover it.
- **Test scenarios:**
  - The ramp lookup matches MapLibre's `interpolate` at stops and midpoints, linear and exponential.
  - Stop colours parse in hex, `rgb()`/`rgba()`, `hsl()`/`hsla()` and named forms.
  - A program for a variant not yet seen is compiled on first use, and the layer draws nothing until it links.
  - A vector field packs u and v into the expected texel order from the north-west node; missing nodes carry the sentinel.
  - `chunks/flow.js` exists, has no static import of maplibre-gl, shares no chunk, and its markers are absent from `register.browser.js`.
- **Verification:** chunk tests pass; the entry size is unchanged by this unit.

### U3. The `field` layer

- **Goal:** a scalar grid draws coloured to the poles on the globe, through the transition and in Mercator.
- **Requirements:** R1, R2, R3, R11.
- **Dependencies:** U2.
- **Files:** `src/formats/lib/flow/field-layer.ts`, `src/formats/lib/flow/mesh.ts`; test `tests/formats/flow-mesh.test.ts`.
- **Approach:**
  - `mesh.ts` builds a lon/lat mesh at about 2° with rows evenly spaced in latitude, plus pole rows using the ±32768 convention, clipped to the field's bounds.
  - The vertex shader calls `projectTile(pos, rawPos)` with the untranslated mesh position as `rawPos` (KTD4).
  - The fragment shader samples by lon/lat, wraps longitude when the field wraps, discards missing values, applies the ramp and opacity, and outputs premultiplied colour.
  - In the `mercator` variant it draws once per visible world copy.
  - A new field for the source swaps the texture in place.
- **Patterns to follow:** Deltares' domain mesh and pole rows; MapLibre's own pole-vertex meshes.
- **Test scenarios:**
  - The mesh has pole rows only when the field reaches ±85.05°, and none for a regional grid.
  - Pole vertices carry y = -32768 (north) and 32767 (south) exactly.
  - Vertex count stays under the `Uint16` index limit at the finest tessellation.
  - Covers AE1: in e2e (U9), pixels above 85° are coloured on the globe.
- **Verification:** mesh tests pass; the field draws in the e2e page on 5.24, 6.12 and 6.19.

### U4. The `flow` layer

- **Goal:** particles with null.earth trails animate over a vector grid on the globe and in Mercator, with bounded frame cost.
- **Requirements:** R4, R5, R6, R7, R11.
- **Dependencies:** U2.
- **Files:** `src/formats/lib/flow/flow-layer.ts`, `src/formats/lib/flow/particles.ts`, `src/formats/lib/flow/spawn.ts`, `src/formats/lib/flow/step-policy.ts`, `THIRD_PARTY_NOTICES.md`, `package.json` (`files`); tests `tests/formats/flow-step-policy.test.ts`, `tests/formats/flow-spawn.test.ts`.
- **Approach:**
  - Fork the propagate, particle-render, fade and composite programs and the spawn table from Deltares 5.2.0, with the licence header on each file.
  - `step-policy.ts` owns dt clamping, the sub-step cap and the clock reset.
  - Trails run in `prerender`; the trail clears on camera or transition change and on resize.
  - Particle count follows `flow-count` and scales with canvas area, with a hard cap.
  - The layer stops calling `triggerRepaint` while hidden, off-screen or in a background tab; under `prefers-reduced-motion` it draws one static frame of particles.
  - A swapped field updates the velocity texture without resetting particles.
- **Patterns to follow:** Deltares visualiser structure; effects' rule of no repaint while static.
- **Test scenarios:**
  - A 2 s gap yields at most the capped number of sub-steps, and the next step returns to normal.
  - A `visibilitychange` resets the clock, so the first frame back is one normal step.
  - Spawn acceptance is zero for cells with no data and for sky cells.
  - Count scaling stays within the cap at very large canvases.
  - In e2e (U9), particles move between screenshots and the layer survives a simulated frame gap.
- **Verification:** policy and spawn tests pass; particles move in the e2e page on 5.24, 6.12 and 6.19.

### U5. Renderer integration and emit

- **Goal:** flow and field layers behave like other layers in the renderer, live updates and emit, and declare absence cleanly.
- **Requirements:** R8, R9, R11, R18.
- **Dependencies:** U1, U2.
- **Files:** `src/renderer/layer-manager.ts`, `src/renderer/map-renderer.ts`, `src/renderer/flow-needs.ts`, `src/renderer/update/apply.ts`, `src/renderer/legend-builder.ts`, `src/emitter/lower-grid.ts`, `src/emitter/lower-effects.ts`, `src/export/registrations.ts`; tests `tests/renderer/flow-layers.test.ts`, `tests/renderer/flow-needs.test.ts`, `tests/emitter/lower-flow.test.ts`.
- **Approach:**
  - `addClaimedLayer` resolves a grid source through the grid manager rather than `map.getSource`, then awaits the chunk and adds the custom layer under the document id.
  - `flow-needs.ts` starts the chunk download at registration, in parallel with the grid chunk.
  - `prepareLayer` skips the layer with one warning below the floor; a chunk failure is a per-layer notice and `reload()` retries it.
  - `setLayerProperty` forwards paint keys to the layer object and applies zoom range in the layer itself.
  - The grid manager's `onLoaded` fans out to the layers drawing that source.
  - The legend skips both types; the "no layer type draws a grid" wording in checks, emit and docs is rewritten.
  - Emit lowers both types as lossy.
- **Patterns to follow:** `renderExtensionsLoading` for awaiting a chunk; the `color-relief` floor gate in `prepareLayer`; `lower-effects.ts`.
- **Test scenarios:**
  - A `field` layer over a named grid source is added under its own id, below `before:`, after the field is ready.
  - Covers AE3: below the floor, one warning per layer, no `addLayer` call, other layers added, `mapReady()` resolves.
  - A blocked `chunks/flow.js` gives one notice; `reload()` with the chunk available draws the layer.
  - An `update()` changing `field-opacity` forwards it without removing the layer; changing the grid URL swaps the field in place.
  - A grid refused by `allowedOrigins` leaves the layer drawing nothing, with no throw.
  - `mlym emit` reports both layers as lossy; `--strict` refuses.
- **Verification:** renderer and emit tests pass on the default maplibre-gl and with the 4.7.1 and 5.24.1 installs swapped in.

### U6. Time parameter and URL templates

- **Goal:** a `type: time` parameter drives `{key}` placeholders in source URLs, renderer-side, for grid, image and raster sources.
- **Requirements:** R12, R13, R14, R17, R18.
- **Dependencies:** U5.
- **Files:** `src/schemas/map.schema.ts` (`ParametersSchema`), `src/renderer/extras-needs.ts` (`parameterSeed`), `src/renderer/time-sources.ts`, `src/renderer/map-renderer.ts` (`writeState`, `setState`, `seedParameters`), `src/renderer/layer-manager.ts`, `src/renderer/update/apply.ts`, `src/renderer/params-builder.ts`, `src/utils/tile-url.ts`, `src/emitter/modes.ts`; tests `tests/renderer/time-sources.test.ts`, `tests/schemas/time-parameter.test.ts`, `tests/emitter/time-templates.test.ts`.
- **Approach:**
  - `type: time` takes `values` (strings, in order) and optional `labels`; its seed is the first value unless `state:` sets a default.
  - `time-sources.ts` indexes which sources reference which declared state keys, fills templates, checks origins after filling, and calls the existing retarget paths.
  - `writeState` records time-parameter keys and emits `state:change` without MapLibre's setter; `setState` accepts them below 5.6, and `seedParameters` seeds them without a setter.
  - `time-sources.ts` exposes one fill step that the layer manager applies wherever a source spec enters it: registration and first add, `reload()`, the style-rebuild re-add, and the update ops in `update/apply.ts`.
  - The params panel renders a time parameter as a dropdown over its values, showing labels, and writes through the same state path.
  - A time parameter whose key collides with a MapLibre tile token is a parse error.
  - Only declared `state:` keys are filled, so `{z}`, `{x}`, `{y}`, `{quadkey}`, `{bbox-epsg-3857}`, `{ratio}` and `{prefix}` pass through.
  - Writes coalesce last-wins under a generation, following the live-documents rule.
  - `getDocument()` returns templates; emit fills the default and warns.
- **Patterns to follow:** `stateValues` provenance and `writeState`; `setSourceUrl` per source type.
- **Test scenarios:**
  - Covers AE4: two grid sources with `{time}` both retarget on one write, and one `state:change` fires.
  - A tile template keeps `{z}/{x}/{y}` and fills `{time}`.
  - An undeclared `{foo}` stays literal and warns once at parse.
  - A filled URL on a refused origin is reported per frame and keeps the old data.
  - With no global-state setter (below 5.6), a time write records the value, fires `state:change` and retargets sources.
  - First render fetches the filled URL, and an `update()` changing only a templated grid's `range:` keeps the filled URL.
  - A panel change retargets templated sources and fires one `state:change`.
  - A time parameter keyed `z` errors at its line.
  - Emit fills the default value and warns that the export has one frame.
- **Verification:** tests pass; the null.earth YAML (U9) steps both sources from one parameter.

### U7. Prefetch and flicker-free swap

- **Goal:** stepping never shows a blank or stale-then-older frame, and the next frame is usually already decoded.
- **Requirements:** R15.
- **Dependencies:** U6.
- **Files:** `src/renderer/grid-sources.ts`, `src/formats/lib/grid.ts`, `src/renderer/time-sources.ts`, `src/renderer/layer-manager.ts` (image preload); tests `tests/renderer/grid-sources.test.ts`, `tests/renderer/time-prefetch.test.ts`.
- **Approach:**
  - After each applied value, prefetch the next value's grid URLs into the decode cache; a prefetch is never aborted by a later retarget, and each prefetched URL is checked against `allowedOrigins` first.
  - Sources with caching disabled are not prefetched, since they would fetch each frame twice.
  - Images preload through a detached `Image` before `updateImage`.
  - Raster tile templates retarget through `setTiles`, with the possible flash documented.
  - Count `values()` materialisations against the grid cache budget, since playback multiplies retained arrays (ml-3cp item 1).
- **Patterns to follow:** the grid manager's generation-and-swap; `GRID_CACHE_MAX_BYTES`.
- **Test scenarios:**
  - Covers AE2: steps faster than decode leave the old field in place until the newest requested frame lands, and an older frame arriving late is discarded.
  - The prefetched frame is served from cache on the next step, with no second fetch.
  - Retained `values()` arrays push older entries out of the cache instead of growing past the budget.
- **Verification:** tests pass; the e2e page steps through all three frames with no frame lacking particles or overlay.

### U8. `controls.playback`

- **Goal:** a document adds play, pause, step and speed controls for one time parameter.
- **Requirements:** R16, R7.
- **Dependencies:** U6.
- **Files:** `src/schemas/map.schema.ts` (`ControlsConfigSchema`), `src/renderer/playback-control.ts`, `src/renderer/extras.ts`, `src/i18n/strings.ts`; tests `tests/renderer/playback-control.test.ts`, `e2e/i18n-a11y.spec.ts`.
- **Approach:**
  - The schema takes `parameter`, `position`, `interval` (milliseconds per step at 1×), `speeds` (viewer multipliers, default 0.5×, 1×, 2×, 4×), `loop` and `autoplay`.
  - The control mounts in a chrome corner, writes through `setState`, and shows the current label, or the raw value when the parameter has no labels.
  - Play and pause are one toggle whose label, icon and accessible name swap with state; step buttons are disabled at a non-looping end; play is disabled until the first frame is ready.
  - A speed select scales the interval; speed is control state, not a document state key.
  - It waits for the first frame before playing; autoplay is off under `prefers-reduced-motion`.
  - A step waits until every retargeted source has settled: a grid on its generation's load or error, an image on its `data` event or an error, a raster tile template at once. A refused or failed frame counts as settled and is reported, so playback never stalls on it.
- **Patterns to follow:** `ParamsBuilder` corner mount and strings; `extrasNeeds` already pulls the chunk for any truthy `controls.*`.
- **Test scenarios:**
  - Play advances one value per interval and wraps when `loop` is set; without it, playback stops at the end.
  - Step back from the first value stays there, or wraps when `loop` is set.
  - A `parameter` that isn't a time parameter is a parse error at that line.
  - Buttons have accessible names in a non-English locale.
  - Under reduced motion, autoplay does not start and a warning explains why.
  - Choosing 2× halves the step interval.
  - The play toggle's accessible name changes from Play to Pause when playback starts; step forward is disabled at the last value without `loop`.
  - Playback advances past a frame refused by `allowedOrigins`.
  - Playback steps a templated source with no global-state setter present.
- **Verification:** tests pass; the a11y spec includes the control.

### U9. YAML-only null.earth demo and specs

- **Goal:** the demo is pure YAML for particles, overlay and time, and the browser specs prove every requirement on the maplibre-gl matrix.
- **Requirements:** R19, plus the e2e halves of AE1–AE4.
- **Dependencies:** U3, U4, U7, U8.
- **Files:** `examples/verification/null-earth/null-earth.yaml`, `examples/verification/null-earth/index.html`, `examples/verification/null-earth/README.md`, `e2e/null-earth.spec.ts`, `e2e/flow-field-absence.spec.ts`, `e2e/flow-perf.spec.ts`, `e2e/perf-baselines/flow-swiftshader.json`, `e2e/server.mjs`, root `package.json`.
- **Approach:**
  - The YAML declares the time parameter over the manifest's frames, both sources with `{time}`, a `field` layer under the coastlines, a `flow` layer on top, and `controls.playback`.
  - The page keeps only the readout and the colour bar (bead ml-nb1.5).
  - Rewrite the spec around the document, `state:change` and `source-loaded`, keeping its hermetic guard, low particle count and pixel diffs.
  - Add a pole-pixel check, a mid-transition check, a frame-gap check, and an absence spec on 4.7.1.
  - Run the null-earth and absence specs once against a maplibre-gl 5.0.x install to confirm the floor (KTD8).
  - Retire `?engine=`, the Deltares and mapbox-exif-layer devDependencies and the `/vendor/dsv` route.
- **Patterns to follow:** `e2e/effects-perf.spec.ts` for the ratio tripwire; `e2e/pixels.ts`.
- **Execution note:** freeze or seed particle state for screenshot comparisons so the animated layer cannot flake them.
- **Test scenarios:**
  - The page has no custom-layer code and makes no off-origin requests.
  - Particles move, the overlay paints, and both swap on a step.
  - Covers AE1, AE2, AE3 and AE4 in the browser.
  - The perf ratio is recorded on SwiftShader and fails only on a regression beyond the tripwire.
- **Verification:** the specs pass on 4.7.1 (absence), 5.24, 6.12 and 6.19.

### U10. Docs, notices and changeset

- **Goal:** authors can find, use and understand the limits of flow, field and time; the release changelog is accurate.
- **Requirements:** R9, R18, plus documentation of the deferred items.
- **Dependencies:** U9.
- **Files:** `docs/src/content/docs/guides/flow-and-field.mdx`, `docs/src/content/docs/guides/time.mdx`, `docs/src/content/docs/guides/grid-sources.mdx`, `docs/src/content/docs/schema/sources-and-layers.mdx`, `docs/plans/docs-positioning-and-examples.md`, `.changeset/flow-field-time.md`.
- **Approach:**
  - Mark both layer types experimental for 0.12.
  - Document the floor, the WebGL2 requirement, the transition pop below 6.4.1, cleared trails, the ~85° particle limit, the raster-template flash and the emit behaviour.
  - Update the positioning page, which lists custom WebGL under "use MapLibre directly".
  - The changeset is a core minor; astro and cli get none unless they change.
- **Patterns to follow:** the grid-sources guide and its reference rows.
- **Test expectation:** none beyond `docs:validate-snippets` and the docs build, which run the guides' YAML.
- **Verification:** snippets validate; the docs build passes; the changeset reads in the changelog voice.

---

## Verification Contract

| Gate | Command | When |
|---|---|---|
| Presubmit | `pnpm presubmit` | every PR |
| Docs build | `pnpm --filter docs build` | every PR that touches docs or schemas |
| Core suite, older maplibre | core tests with `packages/core/node_modules/maplibre-gl` pointed at 4.7.1 and 5.24.1 installs | every PR |
| Browser specs | `pnpm verify:browser` for the null-earth, grid-sources, flow-field-absence and flow-perf specs, with `VERIFY_MAPLIBRE_DIR` for 4.7.1 and 5.24.1 | PRs 1, 2, 3 and 4 |
| Size gate | `tests/bundle-size.test.ts` against `packages/core/size-baseline.json` | every PR; a re-baseline needs the maintainer's approval in the PR body |
| Changeset | `.changeset/flow-field-time.md` present | PR 4 |

---

## Definition of Done

- Every requirement R1–R19 is met and AE1–AE4 pass in unit and browser tests.
- `examples/verification/null-earth/` contains no custom-layer or frame-stepping JavaScript.
- The Deltares and mapbox-exif-layer devDependencies are gone, and forked files carry the MIT notice with `THIRD_PARTY_NOTICES.md` in the published package.
- The GPU and phone frame-rate measurements owed since the spike are recorded in bead ml-nb1.3.
- Beads ml-nb1.3 and ml-nb1.4 are closed; the deferred items above are filed as beads under ml-nb1.
- Abandoned-attempt code and debug instrumentation are removed from the diff.
