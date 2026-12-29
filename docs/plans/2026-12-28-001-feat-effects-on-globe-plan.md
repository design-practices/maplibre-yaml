---
title: Globe-capable effects backends - Plan
type: feat
date: 2026-12-28
topic: effects-on-globe
bead: ml-chh.20 (parent ml-6cc; contract plan 2026-12-27-001 R7, AE3, KTD9)
---

## Goal Capsule

- **Objective:** effects on extrusions (walls and roofs), fills, lines and the whole frame draw on `projection: globe`, through the globe↔Mercator transition, with the same `i.*` inputs as on Mercator and no notice for any one kind. Six matrix cells flip from pending to built: wall, roof, fill, line, frame and the globe ground shadows' "pending" note.
- **Proof:** in `e2e/effects-contract.spec.ts`, each globe cell is built, with a pixel probe taken **at a zoom where MapLibre actually renders a sphere**. The looks-unchanged spec stays at 0 px on Mercator. The `#on-the-globe` section of effects-in-practice changes from showing absence to showing the effect drawing.
- **Stop conditions:** stop and ask if a Mercator look changes by even 1 px, if a size budget needs raising beyond what D5 approves, if per-tile projection needs anything not in `args.defaultProjectionData` (such as `transform.getProjectionData` or another internal), or if subdivision changes the seam or feature-table output for Mercator meshes.

## Findings that shape the plan

1. **The globe preset is Mercator from zoom 12 up.** `GlobeProjection.shaderVariantName` is `"mercator"` once `transitionState` reaches 0. Today `isMercator()` in `backends/shared/guard.ts` reads the projection *type*, so effects suspend at z16 on a globe map even though MapLibre is drawing flat. Both demo docs (`contract.yaml` at z16.2, `on-globe.yaml` at z15.6) are in that range. That means **the matrix's current globe demos would pass with today's code** and prove nothing about the sphere. The globe cells need a new demo at z≤9.
2. **Every input except the projection is local to the tile.** `i.world`, `i.edge`, `i.along`, `i.uv`, `i.faceSize`, `i.normal`, the feature tables and the seams are all computed in tile units or in the anchor's metre frame (`shared/pipeline.ts` placeTile/worldAnchor, the worker). Only `gl_Position` depends on the projection. Globe support is therefore a change to the vertex position (plus subdivision), not a change to the contract.
3. **The custom-layer data is built from a [0..1] base tile.** `getProjectionDataForCustomLayer` hands over `tileMercatorCoords=[0,0,1,1]`, a fallback (Mercator) matrix in Mercator units, and a globe `mainMatrix` that does not depend on the tile. For precision, set the prelude's uniforms per tile ourselves:
   - `u_projection_tile_mercator_coords = [(x+wrap·n)/n, y/n, 1/(n·extent), 1/(n·extent)]`
   - `u_projection_fallback_matrix = placeTile(fallbackMatrix, tile, extent, zScale)`, which is today's `u_fx_matrix` composition
   - `u_projection_matrix`, `u_projection_clipping_plane` and `u_projection_transition` copied as given

   This needs no `getProjectionData` and no 6.x API. It is the same per-tile arrangement MapLibre's own tiles use, so no projection maths of our own is added (the flow plan's KTD3 rule).
4. **Extrusion heights already reach the GPU in metres.** The `zMerc` factor is baked into the matrix's z. The globe prelude's `projectTileFor3D(pos, elevation)` takes metres on the sphere (`GLOBE_RADIUS`) and passes them through the fallback matrix. Baking `zMerc` into the per-tile fallback matrix keeps one `z` in metres for both. This matches MapLibre's `fill_extrusion.vertex.glsl` (`projectToSphere` + `interpolateProjectionFor3D`).
5. **Lines unproject `gl_FragCoord` through `u_fx_matrix` in the fragment shader** (`lines/shader.ts`, the joint bisector test, `P`). This assumes a plane and has no closed form on the sphere or during the transition.
6. **The screen passes have no projection dependency.** `screen/layer.ts` copies the framebuffer and never reads depth or a matrix. Frame × globe needs only the cell flip and a probe.
7. **MapLibre subdivides globe geometry** (fill 128/2^z with a minimum of 2, line 512/2^z). Our worker meshes are earcut triangles and long segments, so they would cut chords under the sphere at low zoom.
8. **Core's flow layers chose floor 5.0** for the same contract (`FLOW_RUNTIME_FLOOR`, with the 5.x transition pop documented and fixed in MapLibre 6.4.1). The matrix and KTD9 say 5.24. The CI legs are 4.7.1, ^5.24, ^6.12 and ^6.19.

## Key Technical Decisions

- **KTD1. A Mercator variant keeps today's program unchanged.** Programs are cached per `args.shaderData.variantName`. When the variant is `"mercator"`, which includes a globe map at z≥12, the backend runs today's program and uniforms. That is how the looks stay at 0 px. Any other variant compiles `#version 300 es` + `vertexShaderPrelude` + `define` + body, as `packages/core/src/formats/lib/flow/programs.ts` does. The depth-prepass program gets its own variant too, because `invariant gl_Position` must match the colour pass.
- **KTD2. One projection macro.** The shared vertex stage in `glsl.ts`, `DEPTH_VERTEX_SHADER`, `fills/impl.ts` and `lines/shader.ts` write `gl_Position = FX_PROJECT(pos, z);`, with `#ifndef FX_PROJECT` defaulting to `u_fx_matrix * vec4(p, z, 1.0)`. The same expression gives identical bits. The globe variant defines `FX_PROJECT(p,z)` as `projectTileFor3D(p,z)` for walls and roofs and as `projectTile(p)` for fills and lines; `projectTile` replaces z with the horizon clip. This avoids string surgery and adds about 60–100 B gzip to the main entries, where `glsl.ts` ships.
- **KTD3. The projection helper is lazy.** A new `backends/shared/projection.ts` holds the variant-source assembly, the per-tile uniforms and a ~15-line `setProjectionUniforms` modelled on core's (effects does not import core). Only the extrusions, fills and lines backends import it, so it is not in the screen closure (35 B of headroom) or the main entries.
- **KTD4. The worker subdivides on a grid, only for the globe.** A mesh request carries `granularity` (MapLibre's settings, 0 for Mercator), and the mesh key includes it. The worker clips each roof or fill triangle against grid lines (convex Sutherland–Hodgman, then a fan), splits wall quads where the footprint edge crosses a grid line, and splits line segments at grid crossings. Shared edges are cut at the same points on both sides, so no T-junctions appear. Attributes are affine on a triangle and are interpolated exactly. Seam records and feature rows are produced **before** subdivision and do not change. Mesh lookup prefers the exact granularity and accepts the other one, so crossing z12 never shows a hole.
- **KTD5. Input frames stay as defined (D2).** `i.world` stays "metres from the anchor in Mercator scaled at the anchor's latitude", and `i.camera` comes from `cameraMetres()` as on Mercator. Both are exact once the transition ends. On the sphere they keep the same values for the same view, which is literally "the same inputs". `i.normal`, `i.sun` and `i.diffuse` stay in the local east/north/up frame, and `i.screen`, `i.edge` and `i.along` do not change.
- **KTD6. World copies and `renderWorldCopies` need no change.** The backends draw MapLibre's own `getVisibleCoordinates()`, and on the globe the wrap offset is harmless because x is periodic on the sphere.
- **KTD7. The floor is 5.24 unless D1 lowers it.** The guard already words it as "globe needs maplibre-gl 5.24 or later (running …)". Add a guard unit test at 5.10. Below 4.x the shared floor reason comes first, as today.

## Maintainer decisions

**Resolved 2026-12-28: D1–D8 approved as recommended.** D1 floor 5.24; D2 keep the Mercator-plane frames, documented; D3 shadows on the sphere deferred (ml-chh.20.1); D4 pole caps deferred (ml-chh.20.2); D5 size growth approved as listed; D6 approximate joint bisector on the globe; D7 match MapLibre's static extrusions; D8 the four-PR split below.

**D5 amended 2026-12-28:** globe code ships as a lazy `backends/globe.js` loaded on the first sphere frame; Mercator-only pages pay the stub and wiring, measured +317 B npm / +248 B CDN on fills; the inline estimate (+0.6–0.9 KB per backend) was low (fills measured +1.8 KB npm inline).

The options considered are kept for the record:

- **D1. Globe floor.** Keep 5.24, which is the matrix value and the lowest tested 5.x leg (recommended). The alternative is 5.0 to match core's flow layers, which would need a 5.0.x CI run.
- **D2. `i.world` and `i.camera` on the sphere.** Keep the Mercator-plane definition and document it (recommended), or define geodesic metres. Geodesic metres would make the same effect read different values on the same view.
- **D3. Ground shadows (ml-3mwb U7) on the sphere.** Recommended: out of scope. Shadows draw whenever the variant is `mercator`, which covers every building zoom. At globe-rendered zooms the shadow layer skips silently, and this is recorded under `ml-chh.20.1` in a matrix note. The alternative puts shadows in scope as U5b: the same macro in `shadow-layer.ts`, with `groundMpu` and `u_fx_k` per tile.
- **D4. Fill pole caps.** MapLibre extends fills in polar tiles to the poles on the globe; our meshes stop at ±85.05°. Recommended: a follow-up bead with a guide note, not a blocker.
- **D5. Size.** Approve in advance:
  - main entries +≤120 B (the macro; npm headroom ~321 B, CDN ~692 B)
  - fills, lines and extrusions closures +~0.6–0.9 KB each (projection.ts in their shared chunk)
  - mesh worker +~1–1.5 KB (subdivision)

  The alternative to the backend growth is a stable-named lazy `backends/globe(.browser).js` imported on the first non-Mercator variant, like `extrusions-shadows`. It costs about 100 B per backend for the import stub but adds a frame of latency at the first globe frame.
- **D6. Line joints on the globe.** The globe variant decides the bisector from the interpolated `fx_v_pos` with a fixed tie-break, which can leave a 1-px overlap at translucent joints. The alternative is to skip the joint split on the globe. Mercator keeps the exact unprojection.
- **D7. Extrusions on the far side of the sphere.** Match MapLibre's static extrusions bit for bit (`projectTileFor3D`, no clip) (recommended). The alternative adds a varying from `globeComputeClippingZ` and discards below 0.
- **D8. PR split** (below).

## Implementation Units

### U1. Projection plumbing and frame × globe (PR 1)

- **Files:**
  - `packages/effects/src/glsl.ts` (the FX_PROJECT default)
  - new `packages/effects/src/backends/shared/projection.ts`
  - `backends/shared/adapter.ts` (`probeProjection(args)`, which returns `shaderData` and `defaultProjectionData` or null)
  - `contract-matrix.json` (frame × globe built; demo `doc=globe`)
  - `examples/verification/effects/index.html` and a new `examples/verification/effects/globe.yaml`
  - `e2e/effects-contract.spec.ts`
  - new `packages/effects/tests/projection.test.ts`
- **globe.yaml:** hermetic, at z≈4 with pitch 0. It contains a ~6° fill, a ~10° zigzag line, and a ~1°-wide block 300 km tall, in three columns like contract.yaml.
- **Tests:**
  - The per-tile coords and fallback matrix equal `placeTile` on Mercator.
  - The variant source starts `#version 300 es\n<prelude>\n<define>`.
  - The default macro expands to today's expression, which the unit test asserts on the emitted strings.
  - A frame probe at z4 on the globe.
- **Verify:** looks-unchanged is 0 px. In the size test, screen.js does not move.

### U2. Worker subdivision (PR 2, with U3)

- **Files:**
  - `backends/{fills,extrusions,lines}/mesh-build.ts`
  - a new `backends/shared/subdivide.ts` (worker side)
  - `backends/shared/mesh-cache.ts` (the key and either-granularity lookup)
  - `worker.ts`
- **Tests:**
  - The subdivided area equals the original area.
  - No T-junctions (every edge midpoint appears in two triangles).
  - Attributes interpolate exactly.
  - Seam and feature-table output is byte-identical with and without subdivision.
  - Mercator meshes are unchanged (golden buffer hash).

### U3. Fills on the globe (PR 2)

- **Files:** `backends/fills/impl.ts` (programs per variant, per-tile projection uniforms, request granularity when the variant is not Mercator), `contract-matrix.json` (fill built).
- **Tests:**
  - The fill probe at z4 on the globe.
  - A transition probe at z11 (in the middle of the transition).
  - A globe map at z16 draws through the Mercator variant, so an effect on a globe map now draws where today it was absent.
  - `onEnvironmentChange` no longer suspends on a globe map.

### U4. Lines on the globe (PR 3)

- **Files:** `backends/lines/shader.ts`, `lines/impl.ts`.
- **GLOBE variant changes:**
  - Multiply the outset by `projectLineThickness(pos.y)` (from the prelude, with per-tile coords), as MapLibre's `line.vertex.glsl` does.
  - Decide joints by D6.
- **Tests:**
  - The line probe on the globe.
  - The stroke is as wide as the static line within ±1 px at z4 at 60° latitude.
  - The tile-square clip still holds, with no double draw at tile edges, measured as alpha < 1.

### U5. Extrusions on the globe (PR 4)

- **Files:** `backends/extrusions/impl.ts` (programs and depth programs per variant, `zMerc` in the per-tile fallback matrix), `glsl.ts` DEPTH_VERTEX_SHADER (macro), `shadow-layer.ts` (D3 gate), `contract-matrix.json` (wall and roof built).
- **Tests:**
  - Wall and roof probes on the globe.
  - The depth prepass still leaves no z-fighting (the existing seam and overlap specs, run on the `doc=globe` query).
  - A block on the far side draws as MapLibre's static block does (D7).
  - Shadows behave as D3 decides.

### U6. Docs, example, release (lands with PR 4, or PR 5)

- **Files:**
  - `docs/public/effects-examples/on-globe.yaml`: zoom down to about 11 so the sphere is visible, or add a second map at z5 over a large fill.
  - `effects-in-practice.mdx` `#on-the-globe`: it now shows the effect drawing, and the badge reads active.
  - `e2e/effects-in-practice.spec.ts`: the globe test now expects the effect active and no warning.
  - `guides/writing-effects.mdx` and `guides/effects.mdx`: remove "Mercator only" and document the floor, the 5.x transition pop, D2's frames and the D3/D4 gaps.
  - `docs/src/content/docs/examples/classics.mdx`, line 63.
  - `examples/verification/release-0.12/checklist.json`: a row naming the docs page and the spec.
  - `.changeset/` entry: `@maplibre-yaml/effects` minor.
  - `size-budgets.json`: re-record with notes, per D5.
- **Beads:** close ml-chh.20 and D3/D4 follow-ups are ml-chh.20.1 and ml-chh.20.2. The bead's gallery row (add-a-3d-model-to-globe) stays with the models bead ml-3mwb.7.16.

## Risks

| Risk | Mitigation |
|---|---|
| Globe cells pass at z16 without exercising the sphere | Probes run at z4 and z11 on `doc=globe`; the spec asserts `variantName !== "mercator"` through `__fx` stats |
| A shader compiles synchronously at the first globe frame and causes a hitch | Accept for v1; note `KHR_parallel_shader_compile` (as core uses) as a follow-up |
| Float32 precision in `projectToSphere` near z11 | It is the same arithmetic as MapLibre's own tiles; per-tile fallback keeps Mercator precision |
| Subdivision makes the worker slower at low zoom | Granularity is only set on non-Mercator variants; the perf spec gets a globe z3 case |
| Mesh rebuild flicker when crossing z12 | Either-granularity lookup (KTD4) |
| 5.x transition pop (MapLibre #8169) | Documented, not gated, as core does |

## Sequencing and PR split (recommended)

1. **PR 1 = U1.** Plumbing, the globe demo doc and the frame cell. This is small and proves the variant cache and probes.
2. **PR 2 = U2 + U3.** Subdivision and fills.
3. **PR 3 = U4.** Lines.
4. **PR 4 = U5 + U6.** Extrusions, the docs example flip, the changeset and the checklist.

Each PR flips only its own cells. Until then, the guard keeps declaring the other kinds absent with today's wording. One changeset accumulates, or each PR adds one minor entry; the maintainer chooses. ml-3mwb.7.20 (sun and camera on the frame) is independent, and its budget note should be raised together with D5.

### Critical Files for Implementation
- /home/mario/dev/maplibre-yaml/packages/effects/src/glsl.ts
- /home/mario/dev/maplibre-yaml/packages/effects/src/backends/shared/pipeline.ts (plus new shared/projection.ts; pattern: packages/core/src/formats/lib/flow/programs.ts)
- /home/mario/dev/maplibre-yaml/packages/effects/src/backends/extrusions/impl.ts
- /home/mario/dev/maplibre-yaml/packages/effects/src/backends/lines/shader.ts
- /home/mario/dev/maplibre-yaml/packages/effects/src/contract-matrix.json (with e2e/effects-contract.spec.ts and packages/effects/size-budgets.json)