---
title: Effects-forward gallery looks, sun position and cast shadows - Plan
type: feat
date: 2026-12-23
reviewed: 2026-12-24
origin: docs/brainstorms/2026-07-15-tangram-style-replication.md
epic: ml-3mwb
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
execution: code
release: "0.12"
---

# Effects-forward gallery looks, sun position and cast shadows - Plan

## Goal Capsule

- **Objective:** ship five effects-forward gallery looks: a TRON-style port, a night look with Metropolis and Kodachrome presets, an isometric pixel look, an ink-drawing look and a watercolour look. Also ship a sun you can set by date and time. It lights every effect, casts ground shadows, and erases to MapLibre's `light` on export. The library gains only capabilities that any effect can use.
- **Release:** **0.12** (maintainer decision 2026-12-23: all of U1–U11 ship in 0.12). This builds on the `type: time` parameter and `controls.playback` already in `main` (ml-nb1.4). It goes in under epic ml-3mwb, related to ml-zob.
- **Authority:** this plan, then ADR-001 (the erasability test, "effects own nothing global", lighting is scene-scoped as `runtime.lighting`, "requirements degrade, never blank"), then `CLAUDE.md`. Two standing rules also apply. First, no unnecessary divergence from MapLibre vocabulary. Second, chrome and UI are never duplicated or hard-coded: looks use the params panel and `controls.playback` and never build their own sliders.
- **Stop conditions** (stop and ask the maintainer, with the measured numbers):
  1. Any spike (S1–S6 below) misses its go threshold.
  2. The shadow pass costs more than one extra draw per visible tile per casting layer, plus one composite draw per frame.
  3. The screen backend can't read the frame MapLibre has drawn without importing maplibre-gl internals.
  4. `light.sun` can't erase to a spec-valid `light` in `mlym emit`.
  5. Core's CDN entry (`dist/register.browser.js`) would grow by more than 600 B gzip across U3 and U6 together.
- **Execution profile:** stacked PRs into `main`, one per unit or small group, in the order given under Sequencing. Each PR passes `pnpm presubmit` and the browser specs it touches (`pnpm verify:browser e2e/<spec>`) on the four matrix legs: `^4.7.1`, `^5.24.0`, `^6.12.0`, `^6.19.0` (the last resolves to 6.23.1 today). Each published-surface change carries a changeset: `@maplibre-yaml/core` minor for U3, U6, U7-schema and U8-schema; `@maplibre-yaml/effects` minor for U4, U5, U7, U8, U9 and U10 (effects is experimental at 0.1.3, so minor is correct).

---

## Product Contract

### Summary

Gallery first: each look starts on today's effect contract, with its shader registered in the look's own page code. The gaps the looks expose then become general contract additions:

- a sun direction;
- per-feature values with a seam-stable feature hash;
- the camera position;
- blending;
- distance to the roof edge.

After those come:

- a sun-position sugar that erases to MapLibre's `light`;
- a runtime ground-shadow pass driven by one uniform;
- a screen backend for whole-frame passes;
- a fill backend and a line backend;
- one animation policy shared by every animated backend.

### Problem Frame

The two built-ins (`tonal-hatch`, `blueprint`) show the contract works. A launch needs a gallery that reads at a glance, and the looks in demand all hit the same walls:

- lighting comes from two fixed lights (Tangram's, hard-coded in `VERTEX_SHADER` in `packages/effects/src/glsl.ts`). The document's `light:` doesn't reach effects.
- nothing tells one building from another, and tile feature ids aren't stable across tiles (`packages/effects/src/backends/extrusions/seams.ts`: OpenFreeMap lower-Manhattan tiles share 9 of 54 ids).
- effects are opaque only.
- there is no roof outline.
- nothing can see beyond its own layer: no bloom, grain, palette or silhouette lines.
- `animated: true` repaints every frame unconditionally (`backend.ts`). The flow layer already has better rules: pause when hidden or off screen, and show a still frame under reduced motion.

ADR-001 listed "Porting the Mapzen classics" as the marketing surface. This plan takes that up on the raw-GL backend that shipped.

### Gallery targets (visual references held by Mario, not committed)

| Look | Reference character | On today's contract | Needs |
|---|---|---|---|
| **TRON port** (after Mapzen's MIT `tangrams/tron-style`; its own gallery name, since TRON is a Disney mark) | dark ground, glowing wall-edge lines, random window bands per building, additive glow, animated datastream roads | wall-edge lines from `uv`, window bands from `uv × faceSize`, dark basemap, `line-blur` roads | R5, R18 (seam-stable variation), R7 additive, R8 roof edges, R14 bloom, R16 datastreams, R19 |
| **Night: Metropolis** (black and white) and **Kodachrome** (blue) | dark masses, scattered lit windows, avenues as light streaks, distance haze, halation, grain, vignette | window grid in metres, `line-blur` avenues, MapLibre `sky` fog, CSS overlay grain/vignette (KTD7) | R5/R18 (lit share, window colour), R6 distance haze, R14 halation/grain |
| **Isometric pixel city** (visual grammar of Isometric NYC, not its hand-drawn detail) | near-isometric camera, three-tone faces, 1-px outlines, pixel-pitch window grids, material variety, roof clutter, dithered tree canopies | fixed bearing/pitch; `config.pixelRatio` below 1 plus CSS `image-rendering: pixelated` (KTD8); face tones from `normal`; windows snapped to pitch | R5 (material, colour, floors via KTD10), R18, R8 outlines, R17 canopies, R14 `palette` |
| **Ink drawing** (after Soleri's arcology elevations) | black ink on cream, cellular texture, hatching, column stripes, crisp outlines | cells from `uv × faceSize`, corner/top-edge lines, cream basemap, CSS paper | R8, R14 `edges` |
| **Watercolour** | warm ochre lit faces, mauve shade, ink window grids, washes, paper grain, lilac sky | window grids, noise washes, paper via `textures` (an `images:` name), `sky` colour | R1–R4 sun, R9–R12 shadows, R17 washes |

### Requirements

**Sun and light (core, style half)**

- R1. `light.sun` sets the light from a sun position. It takes `date` (`YYYY-MM-DD`), `time` (`HH:MM[:SS]`, or a full local `YYYY-MM-DDTHH:MM[:SS]`, which then omits `date`) and `timezone` (IANA name, `UTC`, or `±HH:MM`). The location is `at: [lng, lat]`, defaulting to the map's initial centre (`config.center` in v1, `style.center` in v2). The sun can be set directly with `azimuth` (degrees clockwise from north) and `altitude` (degrees above the horizon) instead. With `sun`, `position` is an error, and so is `anchor: viewport` (the sun is fixed to the world). `color` and `intensity` keep their MapLibre meaning.
- R2. `light.sun` erases. `mlym emit` writes `light: { anchor: map, position: [1.15, A, P], ...color/intensity }`. That is MapLibre's default radial, the azimuth `A` mapped by the verified convention (KTD3a), and `P = 90 − altitude` (spec range 0–180). The exported style and the live map are lit identically. **MapLibre's `light` shades only `fill-extrusion` layers**, so the static fallback matches the live map only on extrusions. Fill, line and screen effects that read the sun have no lit fallback, and the docs say so.
- R3. Every extrusion, fill and line effect receives `i.sun` (a unit vector toward the sun in east-north-up) and `i.lit` (`max(dot(normal, sun), 0)`; on fills and lines `normal = (0,0,1)`) beside the unchanged `i.diffuse`. `i.sun` is derived from the map's **live** light (`map.getLight()`), so it follows any `light:` the document sets, sun or not. Existing effects compile and render unchanged.
- R4. `light.sun.date` and `light.sun.time` may be `{key}` templates filled from a `type: time` parameter. This extends the declared-key fill rule from source `url`/`tiles` to exactly these two fields. Every value of the referenced parameter, and its `state:` default, must parse in the field's format. Parse-time errors name the line. A key write recomputes the sun and calls `map.setLight`. It is never a document diff, and it works below maplibre-gl 5.6 (time keys don't need `setGlobalStateProperty`).

**Contract additions (extrusions backend)**

- R5. An effect declares named per-feature attributes: `attributes: { material: { type: "category", values: [...] }, facade: { type: "color" }, floors: { type: "number" } }`. The document binds each one to a style-spec expression beside the params: `effect: { type, material: ["get", "facade_material"] }`. The mesh worker evaluates the bindings per feature with MapLibre's evaluator. The shader receives `i.attr.<name>`, plus `i.has.<name>` (false when the expression yields null or a value outside `values`). A binding that fails to compile warns once and reads as absent. It never takes the effect down.
- R18. Every effect gets `i.feature`, a hash in [0, 1) that is **identical on both sides of a tile seam** and deterministic across reloads. With source `promoteId` (MapLibre's own vocabulary for "this property is the feature id"; Overture `id`, OSM `osm_id`), it hashes that property and is also stable across tile zoom levels. Without it, it is derived from geometry and unified across seams by the seam registry (KTD11).
- R6. Effects receive `i.camera`, the camera position in the same metre frame as `i.world` (from the public `map.getFreeCameraOptions().position`).
- R7. An effect may declare `blend: "opaque" | "alpha" | "additive"` (default `opaque`). With `alpha` or `additive`, the depth prepass is skipped and depth writes are off, while the depth test stays on.
- R8. Roof fragments receive `i.edge`, the distance in metres to the nearest **true** roof edge. Edges the tile generator introduced at the tile square never count. Walls keep `uv`, and walls report `i.edge = 0`.

**Shadows (effects, runtime half)**

- R9. `runtime.lighting.shadows: { color, opacity, layers? }` (v1: root `lighting:`) turns on ground shadows. They come from every `fill-extrusion` layer with an extrusion effect, plus any plain `fill-extrusion` layer listed in `layers` (shadow-only: its static layer stays visible). Shadows are opt-in: the block's presence turns them on.
- R10. Shadows follow the sun with no remeshing. Moving the sun changes one uniform.
- R11. Overlapping shadows, shadows of one building split across tiles, and shadows of the tile buffer's duplicate geometry all darken exactly once.
- R12. At `altitude ≤ 0` shadows switch off, and effects can switch to a night mode through `i.sun.z`. Low sun clamps the shadow length to 8 × height and fades it toward the clamp.

**Screen backend**

- R13. `runtime.screen: [{ type, before?, ...params }]` (v1: root `screen:`) runs registered full-frame effects in order. `before: <layer-id>` keeps labels crisp, using the library's existing `before` vocabulary.
- R14. First built-ins: `bloom`, `grain`, `vignette`, `palette` (fixed palette with ordered dither) and `edges` (colour-difference outlines). Params are numbers, colours and `images:` names only (R20).
- R15. Where the screen backend can't run, the map draws without the pass and warns once (`[effects] screen pass not drawn (<reason>)`). That covers maplibre-gl 4, a WebGL1 context, a framebuffer or shader failure, globe, and terrain. `emit` drops `runtime.screen` and reports it as lossy, so `--strict` refuses.

**Line backend**

- R16. Effects on `line` layers receive `i.along` (metres along the line, world-anchored so it agrees across tile seams; KTD13), `i.across` (−1 to 1 across the stroke), `i.width` (px) and `i.world`. Width, join and cap come from the static layer's own expressions. This enables datastreams and traffic streaks.

**Fill backend**

- R17. Effects on `fill` layers receive `i.world` (metres from the anchor), `i.screen`, `i.feature`, `i.attr.*` and `i.sun`. They can draw procedural tree canopies, dithered grass or water inside any base data's landcover, park and water polygons.

**Cross-cutting**

- R19. **One animation policy** for every animated backend: extrusion and fill effects with `animated`, line datastreams, and animated screen effects. Frames are requested only while the map is visible, matching the flow layer's rules (`packages/core/src/formats/lib/flow/flow-layer.ts`, `step-policy.ts`). Under `prefers-reduced-motion: reduce`, `i.time` freezes and one still frame is drawn. In a hidden tab nothing is scheduled, and the clock resets on `visibilitychange`. When the map is off screen (an IntersectionObserver on the container) nothing is scheduled either. A gap longer than 1 s resumes without a jump. Preference changes take effect on the next frame.
- R20. Documents never carry shader code or anything that becomes shader code. GLSL is registered only by page JavaScript (`registerEffect`). New built-ins take numbers, booleans, hex colours and `images:` names only (never URLs), so every texture a document can name goes through core's image loader and its `allowedOrigins`.

### Acceptance examples

- AE1. **R1, R2.** `light: { sun: { date: 2026-06-21, time: "15:00", timezone: America/New_York } }` centred on Lower Manhattan. `mlym emit` writes a spec-valid `light` whose sun azimuth and altitude are within 0.5° of NOAA's solar calculator (reference values recorded in the test fixture with their NOAA source), and `anchor: map`.
- AE2. **R4, R10.** A `type: time` parameter `hour` with values `["06:00", ..., "20:00"]`, `light.sun.time: "{hour}"` and `controls.playback`. A playback tick is one state write. It moves the effect lighting and the shadows. The extrusions worker's `stats.builds` doesn't change during playback.
- AE3. **R11.** A building split across two tiles casts a shadow of uniform opacity across the tile edge. Luminance across a 6-px band straddling the seam differs from the shadow interior by ≤ 2/255.
- AE4. **R15.** On the maplibre-gl 4.7.1 leg, and on any leg with the WebGL2 check forced to fail (spec hook), `runtime.screen: [{ type: bloom }]` renders the unprocessed map and logs exactly one warning.
- AE5. **R18.** In the hermetic Manhattan fixture, a building split by the z14 tile edge draws with the same `i.feature` on both sides: a debug effect outputs `vec4(vec3(i.feature), 1)`, and pixel probes either side of the seam agree to ±1/255. With `promoteId` on an Overture-shaped fixture, the same holds across the z13/z14 switch.
- AE6. **R19.** With an animated effect, a hidden tab schedules no frames for 2 s (counted with `requestAnimationFrame` instrumentation, as `effects.spec.ts` test 5 does). Under reduced motion, two screenshots 1 s apart are identical.
- AE7. **R4, KTD5.** A story chapter `onChapterEnter: [{ action: setGlobalStateProperty, property: hour, value: "18:00" }]` relights the map when the chapter is scrolled into view, and its params-panel row updates.
- AE8. **R4.** `light.sun.time: "{run}"` where `run` has values `["f000", "f003"]`. The parse error points at the first bad value's line: "light.sun.time is filled from time parameter `run`, but "f000" isn't a time (write HH:MM, e.g. "15:00")".
- AE9. **R2, R3.** For one sun, the live static fallback (effects package not loaded) and the exported style give the same brightness ordering of a building's four faces. The extrusion effect's `i.lit` orders them the same way.
- AE10. **R8.** A roof cut by a tile edge shows no outline along the cut. A `vec4(step(i.edge, 1.0))` probe along the seam is 0.
- AE11. **R16.** A straight avenue crossing a tile edge shows the datastream phase continuous across the seam: pulse positions either side agree within 1 px.

---

## Key Technical Decisions

- **KTD1. Gallery first; look code stays out of the library.** Each look's GLSL is a plain ES module in `docs/public/looks/<look>/effect.js` exporting `register({ registerEffect, backends, z })`. The docs serve it, and the hermetic e2e server serves it from the repo root, as the classics' textures already are (`/docs/public/classics/...`). Only pieces two or more looks share are promoted to `packages/effects/src/glsl.ts` `fx_*` helpers in U2: window grid, cell noise, hatch and stipple, edge lines, a two-tone light ramp.
- **KTD2. The sun is sugar; shadows and screen passes are deviations.** `light.sun` is computed at compile time and erases to `light`, so it lives in core's style half. Shadows and screen passes need runtime JavaScript, so they go in the runtime half (`runtime.lighting`, `runtime.screen`; v1 root `lighting:`/`screen:`, as v1 carries `controls:`/`markers:` at the root). That settles ADR-001 open question 1 the minimal way: one directional sun plus MapLibre's ambient.
- **KTD3. Solar math is dependency-free and lazy.** NOAA's algorithm (about 80 lines) lives in `packages/core/src/sun/solar.ts`, tested against NOAA reference values. There is no SunCalc and no timezone database: local time converts to UTC through `Intl.DateTimeFormat` offset iteration. It ships in a new core-code chunk, `chunks/sun.js`. That chunk is registered in `CORE_LOADERS` (`packages/core/src/formats/decoders.ts`) as an extension slot (`packages/core/src/extension-slots.ts`), and the parser loads it for any document with `light.sun` (`parser/extension-needs.ts`, as `source-checks` is loaded for a time parameter). It is therefore resident before first render, and the renderer resolves the light synchronously with no mis-lit first frame. Only the zod shape of `light.sun` and a ~10-line hook go in the entry.
- **KTD3a. The azimuth convention is verified, not assumed.** MapLibre's `sphericalToCartesian` (`src/util/util.ts`) adds 90° to the azimuth and returns `(r·cos(a+90°)·sin p, r·sin(a+90°)·sin p, r·cos p)`. That is dotted with tile-frame normals (x east, **y south**; `fill_extrusion_bucket.ts` `_perp()`), and under `anchor: viewport` it is rotated by the bearing (`fill_extrusion_program.ts`). Reading this, the vector may point toward compass `a + 180°` rather than `a`. The crosshatch document's comment ("from the south-west (239°)") assumes `a`. S6 settles the convention with a pixel probe on all four legs. One function, `sunToLightPosition()`, encodes the answer, and so does its inverse, `lightToSunVector()`, which the effects package uses for `i.sun`. AE9 pins that both agree with MapLibre's own shading.
- **KTD4. Shadows: an offscreen max-blend mask is the default; stencil is not used.** For custom layers, MapLibre disables the stencil test and leaves the stencil buffer holding its own tile-clipping masks (6.18 `src/webgl/draw/draw_custom.ts`: `setStencilMode(StencilMode.disabled)`). The painter clears stencil once per frame and caches its masks, so writing to the stencil would corrupt later layers. It also differs between 5.x and 6.x. So:
  - **No second mesh.** The shadow vertex shader reuses each tile's existing extrusion VBO. Every vertex already carries its ground position and height, and the shader places it at `ground + h·k` with z = 0, where `k = −sun.xy / sun.z` (east-north metres, converted to tile units with y flipped). The union of projected wall quads and roof caps is exactly the shadow polygon. The draft's `−(sun.x, sun.y)/tan(altitude)` was off by a factor of cos(altitude) unless `sun.xy` is normalised; this fixes it. There's no extra worker work and no extra memory.
  - **One shadow custom layer per map** (`renderingMode: "2d"`), inserted directly below the lowest casting layer's `::fx-` layer: above the ground, roads and fills beneath the buildings, and below the buildings.
  - **`prerender`** (MapLibre's offscreen pass, which runs bottom-to-top before the main framebuffer is bound; 6.18 `painter.ts`) binds the layer's own R8 framebuffer. That framebuffer matches the drawing-buffer size, or half size if S1 shows that's needed. The pass clears it to 0, sets `blendEquation(MAX)`, culling off and depth off, and draws every casting layer's chosen tiles. The draws write a coverage value that already includes the low-sun fade. It then restores MapLibre's framebuffer and viewport, the flow layer's `prerender` pattern.
  - Because `prerender` runs before the extrusion layer's own `render`, the extrusions backend gains an idempotent-per-frame `prepareFrame()`: uploads under budget, seam patches and `selectTiles`. Both its own `prerender` and the shadow layer call it, so shadows and buildings always use the same tile set in the same frame.
  - **`render`** draws one full-screen triangle sampling the mask, premultiplied `(color·opacity·m, opacity·m)` with `ONE, ONE_MINUS_SRC_ALPHA`. Max-blend coverage guarantees darken-once across overlaps, tile buffers and seams (R11, AE3), independent of MapLibre's stencil.
  - Only ground receives shadows. Building-on-building shading needs a shadow map (Deferred).
- **KTD5. Time of day reuses the shipped time model.** There's no new clock. `MapRenderer.writeState` already calls `layerManager.timeChanged(key)` for time keys. It gains a sibling call, `sun.changed(key)`, which re-resolves the light through the `sun` chunk and calls `map.setLight` (load path: `map-renderer.ts` ~1345; update path: `applyScene('light')` ~2730 and `update/resync.ts`, all through one `resolveLight()`). The effects package needs no new host API for the sun: each backend reads `map.getLight()` in `render`, which MapLibre's `setLight` repaint triggers, and caches it by JSON. Story chapters gain **`setGlobalStateProperty`** (MapLibre's method name, reusing the action schema's existing `property`/`value` fields). It writes through the renderer's `setState`, so time keys work below 5.6 and other keys report through `onProblem` there.
- **KTD6. The screen backend reads the frame, not MapLibre internals.** One top-of-stack custom layer per map (`renderingMode: "2d"`), or one placed before `before:` when that is set. In `render` it copies the current framebuffer into a texture with `copyTexSubImage2D` (legal from the default framebuffer, multisampled or not, in WebGL2; S2 verifies with `antialias: true`). It then runs each effect's fragment shader on a full-screen triangle, with depth test and writes off, ping-ponging between two textures, and bloom at quarter resolution. It never asks MapLibre for depth, so `edges` works on colour differences. Animated screen effects follow R19.
- **KTD7. Grain, paper and vignette start as a documented recipe.** An absolutely positioned overlay with `mix-blend-mode: multiply; pointer-events: none` covers three looks without shader code. It doesn't appear in canvas exports, and the docs say so. The `grain` and `vignette` screen built-ins supersede it where exports matter.
- **KTD8. Pixelation uses `config.pixelRatio` plus CSS.** `pixelRatio` is a MapLibre `MapOptions` key passed through `config:` (v1) or `runtime.map` (v2). It is listed in `MAPLIBRE_MAP_OPTIONS` (`packages/core/src/parser/document-checks.ts`), and the emitter carries it (`emitter/project.ts` ~809). It is not a declared field of `MapConfigSchema`, which is a passthrough; the draft's "map.schema.ts ~642" is `ImageConfigSchema.pixelRatio`. The canvas gets `image-rendering: pixelated` from the look's page CSS. `palette` (R14) adds a true fixed palette.
- **KTD9. Licensing and naming.** The TRON port credits `tangrams/tron-style` (MIT, © Mapzen) in a `/*! @license ... */` banner on its `effect.js` and on its docs page. If any adapted code or palette is promoted into `packages/effects` (U2), the package gains `THIRD_PARTY_NOTICES.md`, listed in its `package.json` `files`, plus the banner on the file. That is core's precedent (`packages/core/THIRD_PARTY_NOTICES.md`, the Deltares flow fork). The gallery entry gets its own name. Reference images stay uncommitted. Effects are original procedural shaders.
- **KTD10. Universal base data first.** Looks run on OpenMapTiles (OpenFreeMap), the Protomaps basemap or Overture buildings, through a per-schema binding profile: a set of attribute expressions in the look's YAML, not library code. Shaders must look right when tags are absent. They read `i.attr.*` when `i.has.*` is true, and otherwise fall back to a palette choice from `i.feature`, weighted by height band and, where present, class. Floors come from `num_floors`, or else height ÷ 3.2 m.
- **KTD11. Seam-stable `i.feature` and a per-tile feature table.**
  - Per-feature data lives in a **feature table texture** per tile (RGBA32F, one texel row per feature: hash, attributes, presence bits), fetched with `texelFetch` by a new per-vertex `a_fidx` (uint16). The vertex grows from 20 to 24 bytes, because the attribute has to stay aligned. The depth prepass still fetches only `a_posz`.
  - **Hash source, in order:**
    1. The source's `promoteId` property, hashed FNV-1a, when the source declares it (string or per-source-layer object, MapLibre's shape). The backend reads it from the style's source spec and passes it to the worker.
    2. Otherwise a geometric hash. The worker hashes the footprint's lexicographically smallest outer-ring vertex that is not a generator cut (`isCut`), quantised to 0.5 m in world mercator, together with the quantised height and base. Pieces of one building in different tiles start with different local hashes. The `SeamRegistry`, which already groups cut walls by geometry across tiles, gains a union-find over `(meshKey, featureIndex)` through shared groups. Each union takes the minimum member hash and patches the affected texels with one `texSubImage2D` per tile, the way `u` is patched today.
  - `CutWall` records must therefore carry the per-tile feature index, and must be emitted even when the tile feature has no id. Today `mesh-build.ts` skips cuts when `fid === undefined`, which also fixes a latent uv-stitch gap. As with `uv`, a piece keeps its local hash until the neighbouring tile has loaded.
  - The geometric hash is not guaranteed stable across tile zoom levels, because generalisation moves vertices. The docs say: set `promoteId` for that.
- **KTD12. `i.edge` costs no vertex growth.** Roof vertices become per-triangle (un-indexed; roofs only). Each roof vertex stores its distance to the line of each of its triangle's three edges. That is affine across the triangle, so it interpolates exactly, and edges that are interior diagonals or tile-square cuts get a large sentinel. The three values go in the slots roofs leave unused: `a_uv` (unorm16 × 2, scaled to 0–1024 m) and `a_facew` (half). The fragment takes the minimum. Error: a point within w of an edge belonging to a different triangle (an earcut sliver) overestimates. S4 measures it for 1-m outlines.
- **KTD13. Lines: world-anchored `i.along`.** Line pieces are cut per tile. A per-piece cumulative distance would restart at every seam, which shows as a phase jump in a datastream. `i.along` is instead `dot(P_world, d̂) + c_seg`, where `d̂` is the segment direction (the data's vertex order is preserved across tiles) and `c_seg` makes `i.along` continuous at a joint within a piece. Across a seam, the continuing segment is the same original segment, so `dot(P_world, d̂)` agrees exactly. `c_seg` is chosen per piece so that the first segment's offset is 0, making straight runs, which are what datastreams sit on, exactly seamless. At a bend that falls in a different tile from the run's start, the phase can jump by the accumulated offset. That is documented, and a stitched cumulative `along` is Deferred.
- **KTD14. Backends share one tile pipeline; new backends are lazy.**
  - The extrusions backend's tile plumbing moves to `backends/shared/`, used by extrusions, fills and lines: the adapter, worker pool, upload budget, `selectTiles` dedupe, ancestor/child fallback and context-loss handling.
  - One mesh worker (`extrusions-worker.js`, renamed `mesh-worker.js` with a compatibility alias) dispatches on `kind`. The style-spec evaluator dominates its size, and three workers would download it three times.
  - `backends.screen`, `backends.lines` and `backends.fills` are small synchronous stubs, so `registerEffect` stays synchronous. Their `attach` dynamic-imports the implementation from a stable-named tsup entry (`backends/screen.js`, `backends/lines.js`, `backends/fills.js`).
  - Shadows live inside the extrusions backend, about 2 KB.
- **KTD15. Core ↔ effects protocol stays apiVersion 1, with additive methods.** `EffectsHost` (`packages/core/src/effects-host.ts`) gains optional `validateScene?(scene)` and `attachScene?(map, scene)`, where `scene = { lighting?, screen? }`. `<ml-map>`'s `setupEffects` (`components/ml-map.ts` ~2783) no longer returns early when there are no `effect:` layers but a scene block is present. A host without `attachScene` (an older effects package) gets one warning: "runtime.screen/lighting needs @maplibre-yaml/effects ≥ 0.2".
- **KTD16. Every new backend has a maplibre-gl 5 floor.** That matches the effects peer range (`^5.0.0 || ^6.4.1`) and the extrusions backend's `defaultProjectionData` probe. On 4.7.1 each declares absence with one warning, as `e2e/effects.spec.ts` test 8 pins today, and the screen backend does too, though it needs no projection data, for one consistent story. Every backend also requires WebGL2 (`canvas.getContext("webgl2") instanceof WebGL2RenderingContext`). maplibre-gl 6 is WebGL2-only (`ContextType = 'webgl2'`). 4.x and 5.x can fall back to WebGL1, which is the AE4 path.

---

## Implementation Units

### Sequencing (PR stack)

```
U3 (sun schema, solar, emit) ─┬─> U6 (setSun, templates, chapter action)
                              └─> U4 (i.sun/i.lit, animation policy) ─┬─> U5 (attributes, i.feature, camera, blend, edge) ─┬─> U11 (profiles)
U1 (looks v0, today's contract) ── runs in parallel from day 1        ├─> U7 (shadows; needs U6 for AE2)                 └─> U9 (lines; needs U10's pipeline)
                                                                      ├─> U8 (screen)
                                                                      └─> U10 (fills + shared pipeline) ──> U9
U2 (promote helpers) after U1, re-run after U9/U10
```

The spikes run first and in parallel with U1/U3: S1 (shadows) and S2 (screen) before U7/U8 build, S3 (lines) before U9, S4 (vertex/table) before U5, S5 (fills/pipeline) before U10, S6 (azimuth) inside U3. After each unit, re-shoot the gallery looks.

### Spikes (go/no-go)

| Spike | Question | Go threshold (all four legs on SwiftShader, plus the maintainer's M2) | No-go option to bring to the maintainer |
|---|---|---|---|
| S1 shadows | Does the `prerender` mask plus composite work on 5.24 / 6.12 / 6.23, and is it cheap? | AE3 band ≤ 2/255. Shadows-on with opacity 0 is pixel-identical to shadows off (no state leak) over labels, fills and extrusions. M2 at 1920×1200: fps ratio with shadows vs effect only ≥ 0.85. SwiftShader ratio recorded as a tripwire baseline. Context loss recovers. | half-res mask; or ship shadows only for effect layers (drop R9 `layers:`); or defer U7 |
| S2 screen | `copyTexSubImage2D` in `render` on every leg, with `antialias: true`, under `before:` | Correct copy (pixel probe equals the map below), no GL errors (`getError` sweep in debug), bloom ≤ 2 ms on M2 at 1920×1200, SwiftShader recorded | ship `grain`/`vignette`/`palette` only (no bloom); or defer |
| S3 lines | Width, join and cap parity with MapLibre's line, and additive joints | `unmatchedPixels(radius 1, tol 24)` ≤ 1.5% of stroke pixels against the static line at z14 / 15.9 / 17. Additive joint luminance ≤ segment interior + 3/255 (use a per-layer depth or max trick, chosen by the spike). AE11 holds. | **overlay mode**: the effect draws over the visible static line and doesn't replace it, so parity isn't needed |
| S4 vertex/table | 24-byte vertex, feature texture, un-indexed roofs | Effect/static fps ratio drops ≤ 5% from the baseline. Roof vertex growth ≤ 2.2×. AE5 and AE10 pass. `i.edge` error ≤ 0.5 m on 95% of outline pixels | per-vertex hash only (no attributes texture) |
| S5 fills/pipeline | Shared pipeline extraction with no extrusions regression | `effects.spec.ts`, `effects-tile-overlap.spec.ts`, `effects-perf.spec.ts` unchanged within tripwire tolerance | keep extrusions unrefactored; fills copies the pipeline |
| S6 azimuth | KTD3a convention | A unit square extrusion at `[1.15, 0, 60]` with `anchor: map`: the probe shows which face is brightest on every leg. Result encoded in `sunToLightPosition` | n/a (it is a fact to record) |

---

### U1. Gallery looks on today's contract

- **Goal:** five looks, plus the Metropolis/Kodachrome presets as two documents, running live with the effects package, each beside its exported static fallback. Each uses only today's contract, and the needs table records what is missing.
- **Requirements covered:** the gallery targets; KTD1, KTD7, KTD8, KTD9, KTD10 (OpenMapTiles profile first).
- **Files:**
  - Create: `docs/public/looks/<look>.yaml` (the five, plus `night-kodachrome.yaml`), `docs/public/looks/<look>/effect.js`, `docs/src/content/docs/examples/effects-gallery.mdx`, `examples/verification/looks/index.html` (hermetic demo, `?look=<name>`), `examples/verification/looks/<look>.yaml` (hermetic twins on `examples/gallery/fixtures/omt`), `e2e/effects-gallery.spec.ts`.
  - Modify: `docs/src/components/ClassicViewer.astro` (optional `register` prop: the URL of a look's `effect.js`, imported after `@maplibre-yaml/effects` loads), `docs/scripts/classics-export.mjs` (export the looks), `docs/test/classics-export.test.mjs`, `docs/astro.config.mjs` (sidebar).
- **Approach:** the classics pattern (one document, live plus exported, synced cameras). The looks' CSS overlay recipe sits in the mdx page. Time-of-day UI is never built by the look. It comes from `parameters:`, `controls.playback` and the params panel once U6 lands.
- **Patterns to follow:** `docs/public/classics/crosshatch.yaml`, `ClassicViewer.astro`, the hermetic-twin header comment in `examples/gallery/configs/crosshatch.yaml`, the demo-as-regression-test rule of `examples/verification/effects/index.html`.
- **Test scenarios:**
  - *Happy:* on ≥ 5 legs each look attaches. Its `::fx-` layer sits directly above its static layer, and the frame differs from the fallback by more than a threshold.
  - *Edge:* with `fx=0` every look renders its fallback, and `mlym emit --strict` refuses with the lossy effect warning. `--with-fallbacks` output renders in plain maplibre-gl.
  - *Error:* if a look's `effect.js` fails to load (404 route), the fallback shows with one console warning.
  - *Integration:* 4.7.1 leg: every look declares absence and the static map renders. The idle map schedules no frames (non-animated looks).
- **Verification:** `pnpm verify:browser e2e/effects-gallery.spec.ts` on all legs; `pnpm --filter docs build`; `scripts/verify-docs-gallery.mjs`.
- **Execution note:** start day 1. Commit no reference images.

### U2. Promote shared GLSL helpers

- **Goal:** move the helpers that two or more looks duplicate into `fx_*`.
- **Requirements covered:** KTD1, KTD9.
- **Files:** Modify: `packages/effects/src/glsl.ts`, `docs/src/content/docs/guides/effects.mdx` (Helpers section), each `docs/public/looks/<look>/effect.js`. Test: `packages/effects/tests/glsl-adapter.test.ts`. Create if anything adapted from tron-style lands: `packages/effects/THIRD_PARTY_NOTICES.md` (and add it to `files` in `packages/effects/package.json`).
- **Approach:** candidates are `fx_window_grid`, `fx_cell_noise`, `fx_hatch`, `fx_stipple`, `fx_edge_line`, `fx_ramp2`. Each stays pure, under the reserved `fx_` prefix. No helper reads attributes directly.
- **Test scenarios:** *happy:* each helper compiles in the prelude (shader-assembly test). *Edge:* an effect defining its own `fx_window_grid` fails at registration with the reserved-prefix message. *Integration:* the looks re-shot unchanged (pixel diff ≤ 0.5%).
- **Verification:** `pnpm --filter @maplibre-yaml/effects test`, `e2e/effects-gallery.spec.ts`.
- **Execution note:** run after U1, and again after U9/U10.

### U3. `light.sun` schema, solar function, erasure

- **Goal:** R1 and R2 in core, with the solar code in a lazy chunk.
- **Requirements covered:** R1, R2, KTD2, KTD3, KTD3a.
- **Files:**
  - Create: `packages/core/src/sun/solar.ts` (NOAA position), `packages/core/src/sun/time.ts` (format parse; local → UTC via `Intl`), `packages/core/src/sun/light.ts` (`resolveLight(light, center, timeValue)`, `sunToLightPosition`, `lightToSunVector`), `packages/core/src/sun/extension.ts` (slot registration), `packages/core/src/emitter/lower-light.ts`.
  - Modify: `packages/core/src/schemas/map.schema.ts` (`LightSchema` ~816: optional `sun` object with a `superRefine` forbidding `position` and `anchor: viewport` beside it, plus format regexes), `packages/core/src/extension-slots.ts` (`sun` slot), `packages/core/src/formats/decoders.ts` (`CORE_LOADERS.sun`), `packages/core/src/parser/extension-needs.ts` (`sunNeededBy`), `packages/core/src/emitter/project.ts` (~775: call `lowerLight`), `packages/core/tsup.config.ts` if the chunk table needs it, `packages/core/size-budgets.json` (add `chunks/sun.js` if PR #255 has merged, else add it to whichever gate exists), and the generated schema reference (`docs/scripts/generate-yaml-reference.ts` output). Also `docs/src/content/docs/schema/map-config` light section.
  - Test: `packages/core/tests/sun/solar.test.ts` (NOAA fixtures: four cities × solstices/equinoxes × three times, ≤ 0.5°), `packages/core/tests/sun/time.test.ts` (formats, DST edges, `±HH:MM`, invalid zones), `packages/core/tests/emitter/light.test.ts` (extend: sun erases, spec-valid via the style-spec validator), `packages/core/tests/schemas/light-sun.test.ts`, `packages/core/tests/parser/extension-parity.test.ts` (corpus with `light.sun`), `packages/core/tests/lazy-chunks.test.ts`, and a browser probe `e2e/light-sun.spec.ts` (S6, AE9).
- **Approach:** `at` defaults to the initial centre (v2: `style.center`). Erasure: `position = [1.15, A(az), 90 − alt]`. `alt` is NOAA's refraction-corrected elevation, which may exceed 90 → polar up to 180 below the horizon (decision D3). `azimuth`/`altitude` direct form skips the time code. Emit calls the chunk's code directly; Node imports it as an ordinary module.
- **Patterns to follow:** `emitter/lower-effects.ts` (a lowering module), `classify/extension.ts` + `CORE_LOADERS` (core-code chunk), `parser/time-checks.ts` (positioned errors), `renderer/map-options.ts` (pure-over-data shaping, tested without MapLibre).
- **Test scenarios:**
  - *Happy:* AE1. Direct `azimuth: 225, altitude: 30` erases to the convention-mapped position.
  - *Edge:* polar exactly 0 and 180; `time` with a full date and no `date`; `at` far from centre; date-line timezones; the DST gap (02:30 on spring-forward day resolves to the post-gap instant, documented).
  - *Error:* `sun` with `position` gives an error at `position` with a line number. So do `anchor: viewport` with `sun`, an unknown IANA zone, `time: "3pm"` and `date: 2026-13-01`.
  - *Integration:* `mlym emit --strict` on a sun document succeeds with zero warnings (pure sugar). A document without `light.sun` doesn't fetch `chunks/sun.js` (`lazy-chunks.spec.ts`). The core entry grows ≤ 600 B gzip across U3 and U6 (`bundle-size.test.ts`).
- **Verification:** `pnpm presubmit`; `e2e/light-sun.spec.ts` on four legs.
- **Execution note:** S6 first: one afternoon, the result written into `sun/light.ts`'s header, plus a fix to the crosshatch comment if it is wrong. Core minor changeset.

### U4. `i.sun`, `i.lit` and the animation policy

- **Goal:** R3 and R19 in the effects package.
- **Requirements covered:** R3, R19, KTD5 (the effects side), KTD16.
- **Files:**
  - Create: `packages/effects/src/light.ts` (`map.getLight()` → ENU unit vector with the U3 convention mirrored, viewport anchor rotated by bearing; MapLibre's default light when none is set), `packages/effects/src/animation.ts` (`AnimationGate`: `document.hidden`, `visibilitychange`, `matchMedia('(prefers-reduced-motion: reduce)')`, IntersectionObserver on `map.getContainer()`, `FrameClock`-style pause gap), and `packages/effects/tests/light.test.ts`, `packages/effects/tests/animation.test.ts`.
  - Modify: `packages/effects/src/glsl.ts` (`EffectInput` gains `sun` and `lit`; uniform `u_fx_sun`), `packages/effects/src/contract.ts` (`EffectInputDoc`), `packages/effects/src/backends/extrusions/backend.ts` (upload `u_fx_sun` per frame; replace the unconditional `if (this.def.animated) map.triggerRepaint()` with the gate; `u_fx_time` frozen under reduced motion), `docs/src/content/docs/guides/effects.mdx` (EffectInput table; animation rules).
  - Test: `e2e/effects.spec.ts` (new cases: `i.sun` follows `setLight`; AE6).
- **Approach:** the light lookup doesn't duplicate core's solar code. It inverts MapLibre's `[r, a, p]`, so any `light:` works. Changing behaviour for existing `animated` effects (reduced motion now freezes) goes in the changeset text.
- **Patterns to follow:** `formats/lib/flow/flow-layer.ts` loop rules and `step-policy.ts` `FrameClock`; `extrusions/backend.ts` `absent()`.
- **Test scenarios:**
  - *Happy:* `tonal-hatch`/`blueprint` render pixel-identical (R3 back-compat). A debug effect `vec4(i.lit)` brightens the face toward the sun.
  - *Edge:* `anchor: viewport` rotates with bearing. No `light:` uses MapLibre's default.
  - *Error:* a light rejected by `setLight` leaves `i.sun` at the previous value.
  - *Integration:* AE6 on ≥ 5 legs; AE9 face ordering; an idle static effect still schedules zero frames (existing test 5).
- **Verification:** effects unit tests; `e2e/effects.spec.ts`; `e2e/effects-perf.spec.ts` within tripwire.
- **Execution note:** effects minor changeset.

### U5. Attributes, `i.feature`, `i.camera`, `blend`, `i.edge`

- **Goal:** R5, R6, R7, R8, R18 on the extrusions backend.
- **Requirements covered:** R5, R6, R7, R8, R18, KTD11, KTD12.
- **Files:**
  - Create: `packages/effects/src/backends/extrusions/feature-table.ts` (per-tile RGBA32F texture, texel patching), `packages/effects/src/backends/extrusions/feature-hash.ts` (FNV-1a over `promoteId` values; geometric hash), and `packages/effects/tests/feature-hash.test.ts`, `packages/effects/tests/feature-table.test.ts`, `packages/effects/tests/roof-edge.test.ts`.
  - Modify: `packages/effects/src/contract.ts` (`attributes`, `blend` on `EffectDefinition`), `packages/effects/src/attach.ts` (`validateEffect`: attribute bindings are expressions, checked for shape on the main thread and compiled in the worker), `packages/effects/src/glsl.ts` (`i.attr`, `i.has`, `i.feature`, `i.camera`, `i.edge`; `a_fidx`; the generated attribute struct), `packages/effects/src/backends/extrusions/{expressions.ts,mesh-build.ts,vertex-format.ts,worker.ts,seams.ts,backend.ts}` (emit `CutWall`s with the feature index even without `fid`; un-indexed roofs with edge distances; union-find in `SeamRegistry`; blend modes; camera uniform via `map.getFreeCameraOptions()`), `packages/effects/tests/{mesh-build,vertex-format,seams}.test.ts`.
  - Test: `e2e/effects.spec.ts` (AE5, AE10, additive blend), `e2e/perf-baselines/effects-swiftshader.json` (re-record, with the reason in the PR).
- **Approach:** see KTD11 and KTD12. Category attributes map to the index into the declared `values`; colour attributes are parsed with the style-spec `Color` in the worker; numbers become float32. A maximum of 8 attribute channels (2 texels) per effect, enforced at registration.
- **Patterns to follow:** `seams.ts` (geometry grouping, patch callback), `expressions.ts` (static-layer expressions evaluated off-thread), the `vertex-format.ts` packing table.
- **Test scenarios:**
  - *Happy:* bindings for `colour` on OpenMapTiles (OMT) produce `i.has.facade` true for tagged features. `promoteId` hashing is identical across z13/z14.
  - *Edge:* a feature split across 3 tiles unifies. A building only touching a seam corner doesn't merge with its row-house neighbour (the existing overlap test extended). There's no `fid` in the fixture.
  - *Error:* a bad binding (`["get"]`) warns once and the effect still draws with `i.has` false. Nine attribute channels throw at `registerEffect`.
  - *Integration:* AE5, AE10; the perf ratio drop is ≤ 5% (S4); the depth prepass still fetches only `a_posz`.
- **Verification:** effects unit tests; `e2e/effects.spec.ts`; `e2e/effects-tile-overlap.spec.ts`; `e2e/effects-perf.spec.ts`.
- **Execution note:** **spike-first (S4).** Effects minor changeset.

### U6. Time-templated sun, `setSun`, chapter `setGlobalStateProperty`

- **Goal:** R4 and the KTD5 core side.
- **Requirements covered:** R4, KTD5; AE2, AE7, AE8.
- **Files:**
  - Create: `packages/core/src/sun/checks.ts` (the template rule for `light.sun.date|time`: `{key}` must name a `type: time` parameter; every substituted value and the default must parse), `packages/core/tests/sun/checks.test.ts`, `packages/core/tests/renderer/sun.test.ts`.
  - Modify: `packages/core/src/parser/time-checks.ts` (call the sun template check when the `sun` slot is loaded; extend the table in the file header), `packages/core/src/renderer/time-sources.ts` (export the `WORD` matcher for reuse; no behaviour change), `packages/core/src/renderer/map-renderer.ts` (one `resolveLight()` at load ~1345 and `applyScene('light')` ~2730; `writeState` calls `sun.changed(key)` beside `layerManager.timeChanged(key)`), `packages/core/src/renderer/update/resync.ts`, `packages/core/src/schemas/scrollytelling.schema.ts` (`ChapterActionSchema.action` enum ~102 gains `setGlobalStateProperty`), `packages/core/src/scrollytelling/engine.ts` (`ActionContext.setState`, a new `case`; `onProblem` when the renderer throws), `packages/core/src/components/ml-scrollytelling.ts` (wire `ctx.setState` to the inner `<ml-map>`'s renderer), and the docs (`guides/time` page, scrollytelling actions reference).
  - Test: `packages/core/tests/scrollytelling/engine.test.ts`, `packages/core/tests/renderer/time-sources.test.ts` (unchanged behaviour), `packages/core/tests/schemas/time-parameter.test.ts`, `e2e/light-sun.spec.ts` (AE2 playback on the verification page, AE7 on a story fixture).
- **Approach:** emit fills templates from the `state:` default (or the first value), exactly as source URLs do (`tests/emitter/time-templates.test.ts`). Live, `setSun` coalesces bursts per microtask with newest-wins, the time-sources rule. MapLibre transitions `light.position` (spec `transition: true`). The effects read the target value through `getLight()`, so during the default 300 ms transition, shadows lead the extrusion shading slightly. That is documented, and AE2 measures after idle.
- **Patterns to follow:** `parser/time-checks.ts`, `renderer/time-sources.ts` (coalescing), `engine.ts` `setPaint` context hook.
- **Test scenarios:**
  - *Happy:* AE2, AE7.
  - *Edge:* a write of the current value doesn't call `setLight`. A time param used by both a source URL and the sun moves both with one write. Below 5.6 (4.7.1 leg) the sun still steps.
  - *Error:* AE8. `{nope}` (not a time key) is an error. `setGlobalStateProperty` on an undeclared key reports a chapter problem and doesn't throw.
  - *Integration:* the params-panel row follows a chapter write. The `update` path with a changed `light.sun` relights in place on the same map.
- **Verification:** `pnpm presubmit`; `e2e/light-sun.spec.ts`, `e2e/scrollytelling.spec.ts` on four legs.
- **Execution note:** core minor changeset (one, covering the template rule and the chapter action).

### U7. Ground shadows

- **Goal:** R9–R12 via KTD4.
- **Requirements covered:** R9, R10, R11, R12; AE3.
- **Files:**
  - Create: `packages/effects/src/backends/extrusions/shadows.ts` (the shadow custom layer, mask framebuffer, programs), `packages/effects/src/scene.ts` (`attachScene` for lighting; shadow-only extrusion attachments for `layers:`), `packages/effects/tests/shadows.test.ts` (k math, clamp/fade, below-horizon off), `e2e/effects-shadows.spec.ts`.
  - Modify: `packages/effects/src/backends/extrusions/backend.ts` (`prepareFrame()`, idempotent per frame; `prerender`; a shadow-only mode that skips the colour pass and doesn't hide the static layer), `packages/effects/src/glsl.ts` (shadow vertex and composite shaders), `packages/effects/src/host.ts` (`attachScene`, `validateScene`), `packages/core/src/effects-host.ts` (optional methods), `packages/core/src/components/ml-map.ts` (`setupEffects` considers the scene), `packages/core/src/schemas/map.schema.ts` (v1 root `lighting:`), `packages/core/src/schemas/map-v2.schema.ts` (`RuntimeV2Schema.lighting`), `packages/core/src/model/{types.ts,normalize.ts,read-v2.ts}` (`RuntimeHalf.lighting`), `packages/core/src/emitter/lower-effects.ts` (lossy report for `runtime.lighting`), `examples/verification/effects/index.html` (`?shadows=1`).
  - Test: `packages/core/tests/components/ml-map-effects.test.ts`, `packages/core/tests/schemas/*` (lighting), `e2e/effects-perf.spec.ts` (a `shadows` case) plus a baseline entry.
- **Approach:** see KTD4. The composite draws once per frame for all casting layers. A canvas resize reallocates the mask, and context loss re-adds the layer, as the backend already does.
- **Patterns to follow:** flow-layer `prerender`/`render` split and framebuffer restore; `extrusions/backend.ts` absence and context-loss handling; `emitter/lower-fit-to.ts` lossy wording.
- **Test scenarios:**
  - *Happy:* shadows appear on the opposite side of the sun. AE2's shadow movement happens without builds.
  - *Edge:* AE3; two buildings whose shadows overlap give uniform darkness; `altitude ≤ 0` draws no shadow; at altitude 2° the shadow is clamped at 8 × h and fades; `opacity: 0` is pixel-identical to no shadows (S1 leak check).
  - *Error:* framebuffer incomplete (forced by a spec hook) → one warning, no shadows, the effect still drawn. On 4.7.1, absence with one warning.
  - *Integration:* shadow-only layer from `layers:` (static extrusion visible plus shadow); `emit --strict` refuses with the lossy runtime.lighting warning; the perf tripwire.
- **Verification:** `e2e/effects-shadows.spec.ts`, `e2e/effects-perf.spec.ts` on four legs; `pnpm presubmit`.
- **Execution note:** **spike-first (S1).** Changesets: effects minor; core minor (schema plus host protocol).

### U8. Screen backend and built-ins

- **Goal:** R13–R15 via KTD6.
- **Requirements covered:** R13, R14, R15, R19, R20; AE4.
- **Files:**
  - Create: `packages/effects/src/backends/screen/index.ts` (stub), `packages/effects/src/backends/screen/impl.ts`, `packages/effects/src/backends/screen/builtins.ts` (`bloom`, `grain`, `vignette`, `palette`, `edges`), `packages/effects/tests/screen.test.ts` (params, ordering, validation), `e2e/effects-screen.spec.ts`.
  - Modify: `packages/effects/src/contract.ts` (`ScreenEffectDefinition`: fragment `vec4 screen_color(ScreenInput s)`, `s.color` sampler, `s.uv`, `s.texel`, `s.time`), `packages/effects/src/registry.ts`, `packages/effects/src/scene.ts`, `packages/effects/src/builtins/index.ts`, `packages/effects/tsup.config.ts` (stable `backends/screen` entry), `packages/core/src/schemas/map.schema.ts` (v1 root `screen:`), `packages/core/src/schemas/map-v2.schema.ts` (`runtime.screen`), `packages/core/src/model/*`, `packages/core/src/emitter/lower-effects.ts` (lossy), `examples/verification/effects/index.html` (`?screen=bloom,grain`).
  - Test: `e2e/effects-perf.spec.ts` (`screen-bloom` case), `e2e/lazy-chunks.spec.ts` (a page without `screen:` doesn't fetch `backends/screen.js`).
- **Approach:** see KTD6. `palette` takes a list of hex colours (≤ 16) and a Bayer size, not an image URL (R20).
- **Patterns to follow:** flow-layer composite blending; `extrusions/backend.ts` absence; `e2e/flow-field-absence.spec.ts` for AE4.
- **Test scenarios:**
  - *Happy:* bloom brightens highlights only. `before: <labels>` leaves label pixels identical to the no-pass frame. Two effects apply in document order.
  - *Edge:* `antialias: true`; resizing the canvas; animated `grain` under reduced motion is still (AE6).
  - *Error:* an unknown `type` gives a parse-time error with a line (via `validateScene`). AE4. A missing `before` layer gives a warning and falls back to the top of the stack (as `e2e/before-missing-layer.spec.ts` does for layers).
  - *Integration:* emit lossy; the perf tripwire; the lazy chunk.
- **Verification:** `e2e/effects-screen.spec.ts`, `e2e/effects-perf.spec.ts`, `e2e/lazy-chunks.spec.ts` on four legs.
- **Execution note:** **spike-first (S2).** Changesets: effects minor; core minor (schema).

### U9. Line backend and TRON datastreams

- **Goal:** R16 via KTD13.
- **Requirements covered:** R16, R19; AE11.
- **Files:**
  - Create: `packages/effects/src/backends/lines/index.ts` (stub), `packages/effects/src/backends/lines/impl.ts`, `packages/effects/src/backends/lines/mesh-build.ts` (segment quads with join/cap geometry; the world-anchored along), `packages/effects/tests/lines-mesh.test.ts`, `e2e/effects-lines.spec.ts`.
  - Modify: `packages/effects/src/backends/shared/*` (from U10), `packages/effects/src/backends/index.ts`, `packages/effects/src/glsl.ts` (`LineInput` struct and vertex stage), `packages/effects/tsup.config.ts`, `docs/public/looks/tron/effect.js` (datastreams).
- **Approach:** `line-width`, `line-join`, `line-cap` and `filter` are evaluated from the static layer, as the extrusions backend evaluates height. Screen-space width extrusion in the vertex shader. The static layer is hidden with `line-opacity: 0` (replace mode), or left visible in overlay mode if S3 fails.
- **Patterns to follow:** `extrusions/expressions.ts`, `seams.ts` header discipline, `effects-tile-overlap.spec.ts`.
- **Test scenarios:**
  - *Happy:* parity with the static line (S3 threshold); datastream pulses move.
  - *Edge:* AE11; an additive joint isn't doubled; a polyline that bends exactly at a tile edge.
  - *Error:* a `line-dasharray` or `line-pattern` on the static layer → warn "not drawn by the line backend; the static dash shows" and declare absence for that layer.
  - *Integration:* R19 hidden tab and reduced motion; the 4.7.1 absence; the perf tripwire (a `tron-lines` case).
- **Verification:** `e2e/effects-lines.spec.ts`, `e2e/effects-perf.spec.ts`.
- **Execution note:** **riskiest unit; spike-first (S3).** Its no-go path (overlay mode) is pre-agreed, so 0.12 ships either way. Effects minor changeset.

### U10. Fill backend and the shared pipeline

- **Goal:** R17, plus the KTD14 extraction.
- **Requirements covered:** R17, R18 (fills), KTD14.
- **Files:**
  - Create: `packages/effects/src/backends/shared/{pipeline.ts,adapter.ts,workers.ts,tile-select.ts}` (moved from `extrusions/`, re-exported there for compatibility), `packages/effects/src/backends/fills/{index.ts,impl.ts,mesh-build.ts}`, `packages/effects/tests/fills-mesh.test.ts`, `e2e/effects-fills.spec.ts`.
  - Modify: `packages/effects/src/backends/extrusions/{backend.ts,worker.ts}` (`kind` dispatch), `packages/effects/tsup.config.ts` (`mesh-worker` entry plus `extrusions-worker` alias; `backends/fills` entry), `packages/effects/src/contract.ts` (`AttachOptions.workerUrl` doc), `packages/effects/tests/tile-select.test.ts`.
- **Approach:** polygons are clipped to the tile square, so alpha fills never double-draw in the buffer, and the roof clipping in `mesh-build.ts` is reused. Static fill hidden with `fill-opacity: 0`.
- **Patterns to follow:** `extrusions/mesh-build.ts` roofs, `tile-select.ts`.
- **Test scenarios:**
  - *Happy:* a canopy effect draws in parks and its silhouette matches the static fill (`unmatchedPixels` ≤ 1%).
  - *Edge:* an alpha fill shows no seam line at tile edges; polygons with holes.
  - *Error:* `fill-pattern` on the static layer is drawn by the effect instead (documented). A worker load failure means absence.
  - *Integration:* S5's no-regression on every existing effects spec.
- **Verification:** all `e2e/effects*.spec.ts` on four legs; effects unit tests.
- **Execution note:** **spike-first (S5)** for the extraction. Effects minor changeset.

### U11. Binding profiles and docs

- **Goal:** each look runs on OpenMapTiles, Protomaps and Overture; the docs teach binding.
- **Requirements covered:** KTD10, R5, R18 (`promoteId` guidance).
- **Files:**
  - Create: `docs/public/looks/<look>/profiles/{openmaptiles,protomaps,overture}.yaml` (attribute bindings and source `promoteId` where the schema has an id), `docs/src/content/docs/guides/effect-attributes.mdx`, and an Overture-shaped hermetic fixture `examples/verification/looks/fixtures/overture/` (small, license noted: ODbL / CDLA as applicable).
  - Modify: `docs/src/content/docs/guides/effects.mdx`, `docs/astro.config.mjs`, `e2e/effects-gallery.spec.ts` (each profile parses and attaches; AE5 with `promoteId`).
- **Approach:** profiles are YAML fragments merged by the look document (`$ref`, or documented copy). There's no library code.
- **Test scenarios:**
  - *Happy:* each profile attaches with `i.has.*` set where tags exist.
  - *Edge:* the all-absent profile still renders.
  - *Error:* a profile naming a missing property reads as absent.
  - *Integration:* `docs:validate-snippets`.
- **Verification:** `pnpm presubmit`; `e2e/effects-gallery.spec.ts`.
- **Execution note:** docs and examples only, so no changeset.

---

## Verification Contract

- **Every PR:** `pnpm presubmit` (build, typecheck, lint, test, docs snippets), plus the browser specs it touches on `^4.7.1`, `^5.24.0`, `^6.12.0`, `^6.19.0` (6.23.1) under SwiftShader (`pnpm verify:browser e2e/<spec>`; `VERIFY_MAPLIBRE_DIR` for local legs).
- **GPU features under SwiftShader**, per backend:

| Backend | Correctness proof | Absence proof (4.7.1, WebGL2-check forced off) | Perf |
|---|---|---|---|
| extrusions (U4/U5) | `i.lit` face ordering (AE9); `i.feature` seam probes (AE5); `i.edge` seam (AE10); additive blend not occluded | existing test 8 | `effects-perf.spec.ts` ratio tripwire, re-recorded once in U5 |
| shadows (U7) | AE3 band; overlap uniformity; opacity-0 leak check (pixel-identical); below-horizon none | one warning, effect still drawn on ≥ 5 | new `shadows` case |
| screen (U8) | copy equals the map; `before:` labels identical; ordering | AE4 | new `screen-bloom` case |
| lines (U9) | `unmatchedPixels` parity; AE11; additive joint | one warning per layer | new `tron-lines` case |
| fills (U10) | silhouette parity; no alpha seam | one warning per layer | new `fills` case |

- **Animation (R19):** AE6 for each animated backend; idle static maps schedule zero frames (existing test 5 extended to shadows and non-animated screen).
- **Size:**
  - Core: `packages/core/size-baseline.json` entry (143,875 + 3,072 allowance), with U3+U6 growth ≤ 600 B. `chunks/sun.js` gets a budget in `packages/core/size-budgets.json` (PR #255; if it hasn't merged, U3 adds the entry when it lands).
  - Effects has no size gate today. U4 adds `packages/effects/size-budgets.json` and `packages/effects/tests/size-budgets.test.ts`, mirroring #255. They gate `index.browser.js`, `register.browser.js`, the mesh worker, and each `backends/*.js` lazy entry (stable names via KTD14), and U4 records the initial numbers.
- **Perf on a real GPU:** before release, the maintainer records `EFFECTS_PERF_GPU=1` on the M2 for every new case. The KTD7 ratio budget (≥ 0.8× static, from the existing harness) applies to the shadows and screen cases too.
- **Security:** a test in `packages/effects/tests/registry.test.ts` asserts that no built-in's params schema accepts a string that reaches `textures()` as a URL (R20). Core's `tests/effects/effect-key.test.ts` asserts that no document key carries GLSL (the `effect:`, `screen:` and `lighting:` schemas have no `fragment`/`shader` field, and unknown keys are rejected or passed only to zod params).

## Definition of Done

- All of U1–U11 are merged in 0.12, each spike's result recorded in its PR. Any no-go path taken (S3 overlay mode, say) is approved by the maintainer and documented.
- AE1–AE11 pass on every applicable leg. The absence posture is proven on 4.7.1.
- Changesets: core minor (U3; U6; U7/U8 schema and host protocol) and effects minor (U4, U5, U7, U8, U9, U10), one per logical change. No changeset for docs-only U1/U2/U11, unless U2 touches `packages/effects`, in which case effects patch.
- Docs: effects guide (EffectInput, attributes, blend, animation rules, screen, lines, fills, shadows), `light.sun` in the schema reference, the time guide (sun templates), story actions (`setGlobalStateProperty`), the effects gallery page, the CSS overlay recipe with its export caveat, and the "light shades only extrusions" note.
- Licensing: tron-style credited in look source and docs. `packages/effects/THIRD_PARTY_NOTICES.md` exists and ships if anything adapted lands in the package.
- Size gates green; the perf tripwires re-recorded only with a stated reason.
- Beads: units filed under ml-3mwb. A follow-up bead (unlabeled) for `allowedOrigins` on effect texture URLs (the pre-existing gap: `extrusions/backend.ts` `fetch(src)` ~148 bypasses it).

## Risks

- **MapLibre pass ordering differs by version.** `prerender` ordering and framebuffer state on 5.24 vs 6.x (6.18 adds terrain RTT for custom layers, `drawCustomTerrainTile`; terrain is already an absence case). Mitigation: S1/S2 on all legs; `prepareFrame()` idempotence; restore the framebuffer and viewport explicitly.
- **Azimuth convention (KTD3a).** If it's inverted, every sun is 180° off. Mitigation: S6 before any erasure code merges.
- **`copyTexSubImage2D` cost on large canvases and HiDPI.** Mitigation: quarter-res bloom; S2 thresholds; the stop condition.
- **Vertex growth (20 → 24 bytes) and un-indexed roofs.** These can regress the fetch-bound path measured in `vertex-format.ts`. Mitigation: S4's 5% threshold; per-vertex-hash-only fallback.
- **The geometric `i.feature` isn't zoom-stable.** Mitigation: `promoteId` guidance in the U11 profiles. Overture's `id` covers Overture.
- **Line parity is the largest new surface.** Mitigation: S3 with an overlay-mode fallback agreed in advance.
- **Light transitions.** MapLibre eases `light.position` over the style transition, while effects read the target: a brief mismatch during playback. Documented; tests measure after idle.
- **Long low-sun shadows reach far beyond a tile.** Mitigation: the clamp at 8 × h with a fade (R12); tiles' shadows are drawn regardless of where they land, and max-blend absorbs overlap.
- **Mercator only.** Shadows, screen, lines and fills inherit the globe/terrain absence.
- **Release load.** Eleven units in one release. Mitigation: spikes first, a strict PR stack, pre-agreed no-go options so nothing broken ships.

## Deferred

- A shadow map (building-on-building shading, `i.shadow` for any effect).
- A stitched cumulative `i.along` across tiles (KTD13's bend jump).
- Cumulative sun hours (analysis; data production, outside the library).
- A models backend with shadows (ml-chh.19), which could share KTD4's mask.
- An isometric pre-rendered tile "art view" (its own plan: camera mode plus a coordinate transform).
- Screen effects reading depth (would need MapLibre internals).
- `light.position` via MapLibre's own `global-state` expression (spec support from maplibre-gl js 6.1). That would be an alternative to `{key}` for authored positions, not for the sun, which needs solar math.

## Decisions for the maintainer

**Decided 2026-12-24 (maintainer):**
- **Lead look:** the TRON-style port leads the launch under its own name (working name "Gridrunner"; credit "after tangrams/tron-style"). Watercolour is the second shot.
- **D1–D7, shadows default and screen packaging:** all accepted as recommended below.
- **D8:** fix now, in 0.12, as the first effects PR (bead ml-vhbt), not as a follow-up.


Answers to the draft's open questions:

1. **Lead look and the TRON name.** Recommend leading with **TRON** for the launch hero, since it shows the most new capability (attributes, additive, bloom, datastreams), and **Watercolour** as the second shot to show the sun and shadows. Name the TRON port with a new name rather than Mapzen's palette names, for example "Gridrunner", the maintainer's call. Keep "after tangrams/tron-style" in the credit.
2. **Shadows default.** Opt-in by the presence of `runtime.lighting.shadows` (R9). It applies to all effect extrusion layers, plus `layers:` for plain extrusions. There is no per-layer opt-out in 0.12; add `exclude:` later if asked.
3. **Screen backend packaging.** Ship it inside `@maplibre-yaml/effects` as its own lazy, stable-named chunk (`backends/screen.js`, KTD14). It shares the host, registry, absence and animation policy, and a separate package would duplicate the slot protocol.

New decisions:

4. **D1. Chapter action name.** Recommend `setGlobalStateProperty` with the existing `property`/`value` fields: MapLibre's vocabulary, as every other chapter action already is. The alternative is `setState { key, value }`, the renderer's API name, which the draft proposed.
5. **D2. `timezone` required.** Recommend requiring `timezone` (or a `Z`/`±HH:MM` in `time`) whenever date or time is given. Inferring the zone from `at` needs a timezone database (about 100 KB) the library shouldn't ship.
6. **D3. Below-horizon erasure.** Recommend emitting the true polar angle (90–180°, spec-valid), so the exported night map is dim like the live one. The alternative is clamping to 90° and leaving intensity as authored.
7. **D4. Behaviour change for existing `animated` effects.** R19 makes them freeze under reduced motion and pause off screen. Recommend accepting it (an effects minor, called out in the changeset). It's experimental and matches the flow layer.
8. **D5. Effects size gate.** Recommend adding `packages/effects/size-budgets.json` in U4 (Verification Contract). Who approves raises: the same reviewers as core's.
9. **D6. Line-backend fallback.** Pre-approve **overlay mode** as the S3 no-go path, so U9 ships in 0.12 either way.
10. **D7. Vertex format growth.** Pre-approve 20 → 24 bytes, gated by S4's ≤ 5% perf threshold.
11. **D8. The pre-existing texture-URL gap.** Recommend a follow-up bead to route `textures()` URLs through `allowedOrigins` (or refuse document-supplied URLs) in 0.12.x. New built-ins avoid URLs now (R20).

---

## Review changes

- **Frontmatter and capsule.** Added `artifact_contract`, set readiness to implementation-ready, and set the release to 0.12 per the 2026-12-23 decision and epic ml-3mwb. Added stop conditions for the spikes and for core entry growth.
- **Paths fixed against `origin/main`:**
  - There is no `spec` package and no `src/model/solar.ts`. `src/model/` is the document model, so the solar code moves to `packages/core/src/sun/`, as a lazy core-code chunk.
  - `examples/gallery/<look>/` is the MapLibre-examples gallery. Looks now follow the classics pattern instead (`docs/public/looks/`, `ClassicViewer.astro`, a hermetic demo in `examples/verification/looks/`).
  - Scrollytelling paths are confirmed: `schemas/scrollytelling.schema.ts`, the action enum at ~102, and `scrollytelling/engine.ts`.
  - The effects host is split. `packages/effects/src/host.ts` mirrors the protocol and `packages/core/src/effects-host.ts` owns it.
  - Runtime keys: `map-v2.schema.ts` has `RuntimeV2Schema` (no `lighting`/`screen` today), and v1 root keys are added.
- **`config.pixelRatio` corrected.** It is a MapLibre `MapOptions` passthrough (in `MAPLIBRE_MAP_OPTIONS`, carried by the emitter). `map.schema.ts` ~642 is `ImageConfigSchema.pixelRatio`. `LightSchema` is at ~816 and works as the draft describes.
- **R4 made real.** Time values are opaque strings today (`parser/time-checks.ts`), so I added explicit formats and parse-time checks over every value and default. The fill rule is widened deliberately to two fields, and the hook point is `writeState` → `timeChanged` (which works below 5.6). Added AE8.
- **Seam-stable `i.feature` (R18, KTD11, AE5).** Uses MapLibre's `promoteId` when it is present, and otherwise a geometric hash unified by the seam registry's union-find. Found that `mesh-build.ts` drops `CutWall`s when the tile feature has no id, and fixed that in U5. Per-feature data moved to a feature texture to cap vertex growth.
- **KTD4 reworked.** An offscreen max-blend mask is now the default and the stencil is dropped: MapLibre disables stencil for custom layers and keeps its clipping masks there (6.18 `draw_custom.ts`, `painter.ts`). The shadow geometry reuses the extrusion VBO, so there is no second mesh. Fixed the shadow-offset formula (`k = −sun.xy/sun.z`). Added `prepareFrame()`, because `prerender` runs before the effect's own `render`.
- **Light semantics (KTD3a).** MapLibre's `sphericalToCartesian` adds 90° and dots with y-south tile normals, so the compass convention needs a probe (S6). Noted that `light` shades only extrusions, so the static fallback matches only those (R2, AE9). `i.sun` is now read from the map's live light, so the effects need no sun API.
- **R19 added.** One animation policy following the flow layer's rules. Today's `animated` repaints unconditionally (D4).
- **Size.** The solar code goes in a lazy `chunks/sun.js` loaded at parse via an extension slot. Entry growth is capped at 600 B. New effects backends become stable-named lazy entries. Effects currently has no size gate, so one is added (PR #255 covers core chunks only and is still open).
- **Feasibility.** Added the maplibre-gl 5 floor and WebGL2 requirement for all backends (6.x is WebGL2-only; 4.x is already absent), the `attachScene` host extension under apiVersion 1, `before:` reuse, and the line-backend joint and parity problem with an overlay fallback.
- **Testing.** Added a per-backend SwiftShader verification table, perf tripwire cases in `e2e/effects-perf.spec.ts` with baselines, and AE5–AE11.
- **Scope.** Six spikes with go/no-go thresholds and pre-listed no-go options. U9 (lines) is flagged as the riskiest. Added a sequencing graph.
- **Security (R20).** Confirmed documents can't carry GLSL (`contract.ts`: page JS only). Found that texture URLs are fetched without `allowedOrigins` (`backend.ts` ~148), so new built-ins take no URLs and a follow-up bead is proposed (D8).
- **Licensing.** Follows core's `THIRD_PARTY_NOTICES.md` and `/*! @license` banner precedent if adapted code reaches `packages/effects`.
- **Coherence.** R16/R17 sections reordered (line before fill) with their IDs kept. Every R maps to a unit. Every unit has Files, Approach, Patterns, Test scenarios, Verification and an Execution note. Open questions answered, and eight new decisions listed.
- **Vocabulary.** The chapter action is renamed to MapLibre's `setGlobalStateProperty` (D1), and `promoteId` is reused for feature identity.

### Critical Files for Implementation
- `packages/effects/src/backends/extrusions/backend.ts`
- `packages/effects/src/backends/extrusions/seams.ts` (with `mesh-build.ts` and `vertex-format.ts`)
- `packages/effects/src/glsl.ts` (with `contract.ts`)
- `packages/core/src/renderer/map-renderer.ts` (`writeState`, the load-time `setLight` ~1345, `applyScene` ~2730)
- `packages/core/src/schemas/map.schema.ts` (`LightSchema` ~816) with `packages/core/src/parser/time-checks.ts`
