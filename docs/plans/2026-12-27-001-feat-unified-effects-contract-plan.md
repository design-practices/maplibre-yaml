---
title: Unified Effects Contract - Plan
type: feat
date: 2026-12-27
topic: unified-effects-contract
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-brainstorm
execution: code
---

# Unified Effects Contract - Plan

## Goal Capsule

- **Objective:** one way to write and apply an effect that holds across every kind of geometry, every projection and, later, another renderer, so nothing already built in `@maplibre-yaml/effects` precludes it.
- **First deliverable:** a "Writing effects" guide that states the whole contract, whose examples become demo pages and a kind × projection test matrix, plus an audit that files a bead for every place today's code blocks the contract.
- **This plan builds stage one:** the guide, the audit, the committed matrix that drives both the browser tests and the guide's support table, and extrusions, fills and lines brought onto one contract (write-once registration, one shared assembly, documented per-kind neutral values) with the five looks unchanged. Every other kind, projection and terrain cell is written into the guide and the matrix as pending with its bead, and gets its own later plan.
- **Product authority:** the maintainer, in dialogue on 2026-12-26 and 2026-12-27. The Product Contract outranks the Planning Contract; the Planning Contract outranks unit text.
- **Execution profile:** code, multi-unit, dependency-ordered (see Sequencing). Characterization before behaviour change in U4.
- **Stop conditions:** stop and ask if a look cannot stay visually identical after U4, if an effects or core size budget would need raising, or if a unit would start building a pending cell's backend (models, 3D Tiles, globe, terrain, other MapLibre layer kinds, shared 3D shadows).
- **Open blockers:** none. Whether Google's platform terms allow Photorealistic 3D Tiles in a MapLibre map is assumed yes and confirmed by the ml-u5np spike before the Google provider is enabled; OGC 3D Tiles from any provider is unaffected.

---

## Product Contract

### Summary

Define one effect contract — the same inputs, parameters, lifecycle and fallback — that applies unchanged to MapLibre's vector layers, the whole frame, glTF models and 3D Tiles, on Mercator, globe and terrain, with every 3D kind lit by one sun and casting and receiving shadows.
Write it first as a user-facing guide that doubles as the implementation spec and the maintainer's acceptance test, and audit today's effects package against it.

### Problem Frame

The effects package grew one backend at a time, and each backend took its own shape.
Extrusions got per-feature attributes (`i.feature`, `i.attr`) first; fills got them later through a different feature-identity rule; lines carry them inside their instance data.
Every backend guards against globe and terrain on its own and switches off with its own notice (`packages/effects/src/backends/{extrusions,fills,lines}/impl.ts`), and screen passes are a separate kind of thing again.
3D objects exist only as page code: the docs gallery's three.js and babylon.js examples, and the OGC 3D Tiles example, add custom layers from `mapReady()` (`docs/src/data/gallery.mjs`).
MapLibre now has its own 3D globe engine, Navara, with declarative `3d-tiles` and `terrain` layers and an effect API, which an effect model built for maplibre-gl alone could rule out.

The effects already cut a lot of code for anyone who uses them.
The risk is that each new kind of geometry gets an effect model bent around its first example, and the differences compound until writing an effect means learning a backend.

### Actors

- A1. Effect author: writes an effect in page code with `registerEffect` (shader body, parameters, fallback).
- A2. Document author: applies a registered effect in YAML with `effect:` on a layer, or with the scene's lighting and screen passes; never writes shader code.
- A3. Maintainer: reads the guide and opens its demos to judge whether the contract is right and whether it holds.
- A4. Implementing agent: builds against the guide until every cell of the matrix passes.

### Key Decisions

- **Write once, apply anywhere.** One effect definition — the same shader body against the same inputs — applies to any kind of geometry. Comparable systems confirm the shape: CesiumJS's `CustomShader` applies one GLSL function over a standard input struct to both glTF models and 3D Tiles, and deck.gl layer extensions apply one shader hook across layer types.
- **An input a kind lacks reads a neutral value.** Every input exists on every kind. One a kind cannot supply (a line's along-distance on a fill, a wall edge on a 3D Tiles mesh, a feature on a screen pass) reads a documented neutral value, and the effect still draws. Authors write shaders that tolerate absent inputs; refusal is reserved for a runtime that cannot run effects at all (maplibre-gl 4, WebGL1), as today.
- **Contract now, shader language later.** Effect bodies stay GLSL ES 3.0 written to a documented portable subset that translates cleanly. Whether a second target uses GLSL-to-WGSL translation, three.js TSL, or another route is decided when that target is real, after checking what Navara's `addEffect` accepts.
- **Stay Navara-compatible; decide the renderer question later.** Nothing here targets Navara. The contract, vocabulary and the new 3D keys must not rule out either Navara loading our effect definitions or a maplibre-yaml document rendering on Navara; a later spike chooses.
- **Vocabulary follows MapLibre, then Navara.** Keys reuse MapLibre's term where one exists, and Navara's for what MapLibre lacks (`3d-tiles`, `terrain`), per the no-unnecessary-divergence rule.
- **The guide leads the code.** The guide describes the full contract, including what does not ship yet. Unbuilt cells appear as pending, with their bead, never as working.
- **Effects are a differentiator; the erasable core stands.** This supersedes the July 2026 call that effects stay at validation tier (`docs/brainstorms/2026-07-24-library-direction-requirements.md`, line 39). The library's identity there (R1) holds: effects remain an optional runtime package, and `mlym emit` keeps exporting each effect's static fallback as lossy.
- **3D kinds share one sun and one shadow model.** Extrusions, models and 3D Tiles are all lit by the scene's single sun and cast and receive shadows, including on each other.

```mermaid
flowchart TB
  E[One registered effect: a shader body over the standard inputs] --> C[The effect contract: inputs and neutral values, params, lifecycle, fallback]
  C --> V[MapLibre vector layers]
  C --> F[The whole frame: screen passes, lighting, shadows]
  C --> M[glTF models]
  C --> T[3D Tiles]
  V --> P[Mercator, globe, terrain]
  F --> P
  M --> P
  T --> P
  G[Writing effects guide] --> C
  G --> D[Demo pages and the kind x projection test matrix]
  D --> S[Support matrix shown in the guide]
```

### Requirements

**The contract**

- R1. One registered effect definition applies, unchanged, to every geometry kind in R6.
- R2. The effect inputs (`i.*`) have one set of names, units and coordinate frames across every kind.
- R3. An input a kind cannot supply reads a documented neutral value, and the effect still draws.
- R4. Parameters, uniforms, textures, animation, fallback and lifecycle follow one model on every kind.
- R5. Effect bodies are GLSL ES 3.0 within a portable subset that the guide defines.
- R6. The kinds covered are: MapLibre's vector layers (fill, line, fill-extrusion, circle, symbol, heatmap, raster, hillshade); the whole frame (screen passes, scene lighting, shadows); glTF models; and 3D Tiles, including Google Photorealistic 3D Tiles as one provider.
- R7. Every kind works on Mercator, globe and terrain, with the same inputs and no per-kind projection or terrain notice.

**3D geometry**

- R8. glTF models and 3D Tiles are document layer types, declared in YAML like other layers.
- R9. Every 3D kind is lit by the scene's one sun and casts and receives shadows, including on other 3D kinds.
- R10. A 3D Tiles provider key follows the Protomaps `key:` model: a key the page supplies wins over the document's, and `mlym emit` does not embed a key unless asked.
- R11. Google Photorealistic 3D Tiles are drawn under Google's Map Tiles API policies: the Google logo and the tiles' copyright strings are shown and never obscured by other attributions, the map states which part of the scene is Google's, the mesh is never extracted or exported, and nothing is cached beyond the response's cache headers.

**The guide and its tests**

- R12. A "Writing effects" guide states the full contract: every input with its neutral value per kind, the portable subset, the fallback rule, lighting and shadows, and projections. It replaces per-backend notes.
- R13. Every example in the guide is a runnable demo page, which is also a browser test.
- R14. A kind × projection test matrix covers the contract; a cell that is not built yet is pending with its bead, so it reports as skipped, never as passing.
- R15. The guide's support matrix is generated from that test matrix, not maintained by hand.
- R16. An audit compares today's effects package with the guide and files one bead for each place the code blocks the contract.

**Compatibility**

- R17. The five gallery looks and every existing effect render as they do today on Mercator.
- R18. Input names or shapes that change to make R2 true are a minor-version change of the experimental effects package, with migration notes in the guide.
- R19. Documents never carry shader code; effects stay registered from page code.
- R20. Models, 3D Tiles and effects export through `mlym emit` as lossy, each with its static fallback, under the existing rule.

### Acceptance Examples

- AE1. **Covers R1, R6, R13.** **Given** one effect registered once, **when** a document applies it to a fill, a line, an extrusion, a glTF model and a 3D Tiles mesh, with a screen pass over the scene, **then** all five are shaded by the same body and the screen pass runs over them, on one demo page that is also a browser test.
- AE2. **Covers R3.** **Given** an effect that reads a line's along-distance, **when** it is applied to a fill, **then** along-distance reads its documented neutral value and the fill is shaded without a warning.
- AE3. **Covers R7.** **Given** the AE1 page, **when** the projection is globe or terrain is on, **then** every kind renders with the same inputs as on Mercator and no per-kind notice appears.
- AE4. **Covers R3, R4.** **Given** maplibre-gl 4 or a WebGL1 context, **when** a document applies effects, **then** every effect layer shows its static fallback with one notice, as today; this is the only case where effects refuse.
- AE5. **Covers R14, R15.** **Given** a matrix cell that is not built yet (for example 3D Tiles on globe), **then** its test reports as skipped with its bead, and the guide's support matrix shows that cell as pending with the same bead.
- AE6. **Covers R9.** **Given** a building, a glTF model beside it and a 3D Tiles mesh, **when** the sun is low, **then** each casts a shadow on the ground and on the others.

### Success Criteria

These describe the whole effort. Stage one (this plan) meets them for the built cells — extrusions, fills and lines on Mercator — and the support matrix shows every other cell as pending.

- One registered effect, unchanged, shades every kind in one demo page, and a whole-frame pass runs over the same scene.
- The five gallery looks and every existing effect look the same on Mercator after the migration.
- The same demo and looks run on globe and terrain with the same inputs and no per-kind notices.
- One guide documents the contract, and the maintainer can judge the work by reading it and opening its demos.

### Scope Boundaries

**Deferred for later**

- Navara as a rendering target for maplibre-yaml documents, and Navara loading our effect definitions: a later spike decides, under the compatibility rule above.
- The shader-language route for a second target (GLSL-to-WGSL translation, three.js TSL, or other).
- Effects described in documents as data (an operation graph) rather than registered from page code.

**Outside this product's identity**

- A general 3D engine: scene graphs, physics, model editing, or arbitrary three.js scenes. maplibre-yaml stays the YAML authoring layer for maps, with effects as an optional runtime package.
- Documents carrying shader code.

**Deferred to Follow-Up Work** (pending cells in this plan's matrix, each with its audit bead and its own later plan)

- glTF models (ml-chh.19) and 3D Tiles (ml-u5np) as document layer types and effect kinds.
- Globe for each kind (ml-chh.20), and terrain for each kind on maplibre-gl 6.23 and later.
- Effect backends for circle, symbol, heatmap, raster and hillshade layers.
- One shadow pass shared by extrusions, models and 3D Tiles, with shadows between objects.
- Screen passes reading the same `i.*` struct as layer effects (this plan documents them under the contract's vocabulary only).
- Enforcing the portable GLSL subset at registration.

### Dependencies / Assumptions

- Globe for every kind depends on MapLibre's custom-layer projection support (its per-projection shader prelude), as ml-chh.20 records.
- Models and 3D Tiles render through an existing renderer inside a MapLibre custom layer (3DTilesRendererJS or deck.gl's `Tile3DLayer` are the candidates in ml-u5np), loaded on demand so pages without them pay nothing.
- Google Photorealistic 3D Tiles are assumed usable in a MapLibre map: the Map Tiles API policies do not prohibit it and describe hybrid scenes with third-party data, but the broader platform terms are unconfirmed (see Outstanding Questions).
- Shadows between 3D kinds assume the kinds can share one shadow pass even though they draw in separate custom layers; this is the riskiest assumption in the contract.
- Shading MapLibre's symbol, raster, heatmap and hillshade layers assumes effects can redraw those layers, as the fill, line and extrusion backends redraw theirs today; until a backend exists, those cells are pending.

### Outstanding Questions

**Deferred to planning**

- Whether the broader Google Maps Platform terms (beyond the Map Tiles API policies) restrict using Photorealistic 3D Tiles with a non-Google map; the ml-u5np spike confirms this before the Google provider is enabled.

- How one shadow pass is shared across extrusions, models and 3D Tiles drawn in separate custom layers.
- Whether the portable GLSL subset is enforced when an effect is registered (a warning) or only documented.
- How symbol, raster, heatmap and hillshade layers can be redrawn by an effect backend, and in what order the matrix cells are built.
- What Navara's `addEffect` accepts, as input to the later renderer spike.

### Sources

- `docs/plans/2026-12-24-001-feat-effects-gallery-sun-shadows-plan.md`: scene lighting (one sun plus ambient), the screen backend, the one animation policy, and emit's lossy rule.
- `docs/brainstorms/2026-07-24-library-direction-requirements.md`: the library's identity (R1) and the July call on effects tier.
- `packages/effects/src/glsl.ts` and `packages/effects/src/contract.ts`: today's `EffectInput` fields (uv, normal, diffuse, height, screen, time, world, sun, lit, feature, camera, edge, along, across, width, block, attributes).
- `docs/src/data/gallery.mjs`: the three.js, babylon.js and 3D Tiles gallery rows, all page code today.
- Beads: ml-chh.19 (glTF models backend), ml-chh.20 (globe-capable backends), ml-u5np (3D Tiles spike), ml-pjck (ImmersiveMapWeb comparison).
- Google Map Tiles API policies (developers.google.com/maps/documentation/tile/policies): attribution, overlay, extraction and caching rules for Photorealistic 3D Tiles.
- External comparisons: CesiumJS `CustomShader` (one GLSL function over a standard input struct, applied to glTF models and 3D Tiles); deck.gl layer extensions and shader injection hooks; three.js TSL; Babylon.js Node Material; Navara (github.com/maplibre/navara).

---

## Planning Contract

**Product Contract preservation:** changed only by clarification: a scope line under Success Criteria (stage one meets them for the built cells), the per-kind neutral-value question removed from Outstanding Questions (answered by KTD5), and a Deferred to Follow-Up Work list under Scope Boundaries. No requirement changed. R15's "generated from that test matrix" is met by one committed matrix declaration that both the browser tests and the guide read (KTD3); the requirement's intent — the guide's table cannot drift from what is tested — stands.

### Key Technical Decisions

- KTD1. **The contract is data, and everything else is derived from it.** The inputs are described in `packages/effects`, split in two so no documentation prose reaches a bundle: a runtime part (name, GLSL type, neutral value per built kind) that the shader module imports, and a docs part (units, frame, per-kind meaning, pending kinds) that only tests and the docs generator read, published as its own subpath. The GLSL struct comment, `EffectInputDoc`, and the guide's input table are generated from it or pinned to it. Today the struct is documented by hand in three places that have already drifted (roof `faceSize` is `(0, height)` in code, `(0, 0)` in two docs).
- KTD2. **One function assembles `i.*` for every layer kind.** Extrusions and fills already share the fragment `main()` in `packages/effects/src/glsl.ts`; lines have their own in `packages/effects/src/backends/lines/shader.ts`. Lines move onto the shared assembly. Each kind supplies a descriptor — its varyings, its uniforms, statements before `i.*` is built, an expression per input it supplies, and an epilogue after `effect_color` — and every input it omits gets the kind's neutral value. The assembler lives in `glsl.ts`; the lines descriptor stays in the lazy lines chunk and is passed in, as the prelude is today, so no line code reaches the main entries. One assembly is what makes "an input a kind lacks reads a neutral value" true by construction instead of by convention.
- KTD3. **The matrix is one committed declaration, read by the tests and the docs.** Test results cannot reach the guide: CI builds the docs before the browser tests run, and presubmit does not run Playwright. So one committed file in the effects package lists every cell (kind × projection) with its status (built or pending), its maplibre-gl floor, its bead and its demo; the runtime guard reads only kind, projection, status and floor from it, so bead ids never appear in console warnings; the matrix spec runs built cells and skips pending ones with `pending: <bead>`; an Astro build hook renders the same file into the guide, in the style of the existing `classics-export` and agent-assets generators; and a docs test keeps the file, the spec and the guide in step.
- KTD4. **Effects stop naming one backend; the layer's type picks it.** `backend:` becomes optional. A definition without it applies to every kind whose backend declares the layer type (`Backend.layerTypes`, declared today but read nowhere). A definition with `backend:` keeps today's behaviour and is documented as deprecated. This is additive, so it is a minor version of the experimental package and existing page code keeps working.
- KTD5. **Neutral values are per kind, and they are today's values.** Each kind keeps what it supplies now as its documented neutral: `edge` reads 0 on walls and 1024 on fills and lines; `diffuse` reads 0.9196919 on fills and lines; `feature` reads 0 when the kind has no feature table; `along`, `across` and `width` read 0 off lines; `height` reads 0 on flat kinds. Today's values mean different things per kind (0 is "at an edge", 1024 is "far from any edge"), so unifying them would flip one kind's outlines; keeping them meets R3 and R12 with no look, built-in or third-party effect drawing differently. A before/after comparison still guards the refactor.
- KTD6. **Meanings that differ by kind are named once, as surface terms.** `uv` is the position across the drawn face (wall, roof, or line stroke) from 0 to 1, `faceSize` is that face's size in metres, and `isRoof` means "an upward-facing surface". Where a kind has no face to measure, the input reads its neutral: `uv` reads (0.5, 0.5) on roofs and fills; `faceSize` reads (0, height) on roofs and (0, 0) on fills. Lines keep their current values under these definitions. No value changes on any kind.
- KTD7. **One shared guard decides whether effects can run, and why not.** The runtime floor (maplibre-gl 5, WebGL2), the projection and the terrain checks move from four copy-pasted copies into one shared check modelled on the screen backend's up-front floor check. Its reasons name the missing capability from the matrix (kind, projection, or the maplibre-gl floor), never a bead id, and the existing warning wording that specs match ("is not drawn", "the static layer renders instead") is kept.
- KTD8. **Screen passes join the contract's vocabulary, not its struct, in this plan.** The guide documents the whole frame as a kind whose layer inputs read their neutral values. Merging `ScreenInput` into `i.*` in code is a pending cell, because it changes every screen effect's signature.
- KTD9. **Terrain's floor is maplibre-gl 6.23.** Custom-layer draping (`renderToTerrainTile`) and GPU terrain sampling (`renderTerrainHeightMap`) exist only from 6.23.1 and are marked experimental. Below that, terrain cells declare one uniform "needs maplibre-gl 6.23" absence, the same rule as maplibre-gl 4 today. Globe's floor is 5.24 (`shaderData` and `projectTile`), with `getProjectionData` for per-tile uniforms from 6.x.
- KTD10. **The portable GLSL subset is defined in the guide now and enforced later.** GLSL ES 3.0 with no `#extension`, no reliance on implementation-defined precision, and only the contract's inputs and helpers — the shape that translates to WGSL. Registration does not lint it in this plan (deferred, with a bead).

### High-Level Technical Design

One source of truth per concern, fanned out to every surface that must agree:

```mermaid
flowchart TB
  CR[Contract inputs, runtime part: name, type, neutral value per kind] --> GS[GLSL struct and the shared i.* assembly]
  CD[Contract inputs, docs part: units, frame, meaning per kind] --> GT[Guide: generated input table]
  CR --> DOC[EffectInputDoc and the struct comment]
  CD --> DOC
  MX[Committed matrix in the effects package: kind x projection, status, floor, bead, demo] --> SP[Matrix spec: built cells run, pending cells skip with their bead]
  MX --> GM[Guide: generated support matrix]
  MX --> GD[Shared guard: the absence reason names the missing capability]
  DT[Docs test] -.checks.-> MX
  DT -.checks.-> GM
  DT -.checks.-> SP
  UT[Unit and type checks] -.checks.-> CR
  UT -.checks.-> GS
  UT -.checks.-> DOC
```

How a definition reaches a layer after KTD4:

```mermaid
flowchart TB
  R[registerEffect: definition without backend] --> A{Attach: which kind is this layer?}
  A -->|fill-extrusion| X[extrusions backend]
  A -->|fill| F[fills backend]
  A -->|line| L[lines backend]
  A -->|other type| P[pending cell: static fallback, one warning naming the kind]
  X --> G{Shared guard: runtime floor, projection, terrain}
  F --> G
  L --> G
  G -->|supported| D[Draw with the shared i.* assembly]
  G -->|unsupported| N[Static fallback, one warning]
```

### Sequencing

U1 first (everything reads the contract data). U2 next (the audit fills the matrix's beads), then U3 (the matrix). U4 next, so its characterization frames are recorded before any change that can affect rendering; U5 follows U4 (it is verified against U4's looks spec). U6 can run any time after U1 and U3. U7 needs U3–U6. U8 needs U1, U3 and U7.

### System-Wide Impact

- **Core ↔ effects host interface.** Parse-time validation gains the layer's type (U5), run from a layer-level check in both the v1 and v2 layer schemas so the base layer schema stays composable. The host interface in `packages/core/src/effects-host.ts` stays at its current API version: the argument is additive, an older effects package ignores it, and core treats a host that does not read it as before.
- **Third-party effect code.** Definitions with `backend:` keep working. Effects that read an input whose neutral value changes (KTD5) may draw differently; the changeset and the guide's migration note name each changed value (R18).
- **map-party.** It consumes core and effects. Before U4 lands, check its registered effects (if any) for reads of the changing values, and note the result on the plan's PR.
- **Docs build.** One more `astro:config:setup` generator; it reads one committed JSON file and the contract data, so build time is unaffected in practice.
- **CI.** The matrix spec and the looks-unchanged spec add browser time to every leg; pending cells cost a skip each.

### Risks

| Risk | Mitigation |
|---|---|
| The before/after comparison flakes between runs or machines | Render old and new in the same browser session (the base commit's built effects vendored as a test fixture) and diff at a stated tolerance; no committed reference images |
| The shared assembly and guard grow the effects main entry (`glsl.ts` ships there) | Measure per unit against `packages/effects/size-budgets.json`; raising a budget is a stop condition |
| A changed neutral value silently alters a third-party effect | One value per input, recorded in the changeset and the guide's migration note; the looks prove the common reads |
| The 6.23 terrain hooks are experimental and may change | Terrain stays a pending cell in this plan; the guide records the floor and the plan that builds terrain re-checks the API |
| The matrix and the guide drift | The docs test fails on any mismatch between the matrix file, the spec's skips and the generated guide table |

### Assumptions

- The five looks can be made pixel-identical under the chosen neutral values; if one cannot, the maintainer decides between changing the neutral value and accepting the visual change (stop condition).
- The size headroom in `packages/effects/size-budgets.json` absorbs the runtime contract data, the shared assembly and the guard; the docs part of the contract and the matrix's bead and demo fields stay out of every entry. `glsl.ts` ships in the main entries, so this is checked per unit.

---

## Implementation Units

### U1. Contract inputs as data

- **Goal:** one machine-readable description of every `i.*` input, split into a runtime part (name, GLSL type, neutral value per built kind) and a docs part (units, frame, per-kind meaning, pending kinds), that the struct, the docs and the guide derive from.
- **Requirements:** R2, R3, R5, R12.
- **Dependencies:** none.
- **Files:** new `packages/effects/src/contract-inputs.ts` (runtime part, imported by `glsl.ts`); new `packages/effects/src/contract-inputs-doc.ts` (docs part, published as its own subpath export, reached by no main entry); `packages/effects/package.json` and `packages/effects/tsup.config.ts` (subpath export); `packages/effects/src/contract.ts` (`EffectInputDoc` pinned by a compile-time check); `packages/effects/src/glsl.ts` (struct emitted from the runtime part); new `packages/effects/tests/contract-inputs.test.ts`.
- **Approach:** the runtime part lists only built kinds (extrusion wall, extrusion roof, fill, line); the docs part lists all R6 kinds, so pending kinds carry their intended meaning and neutral value without reaching a bundle. Record KTD5's per-kind neutral values and KTD6's surface meanings. Fix the roof `faceSize` doc drift here. Measure the main entries against `packages/effects/size-budgets.json` before moving on.
- **Patterns to follow:** `fragmentPrelude(layout)` in `packages/effects/src/glsl.ts`; the existing `EffectInputDoc` shape in `packages/effects/src/contract.ts`.
- **Test scenarios:**
  - Every field of the emitted GLSL struct appears in the data, and every data entry appears in the struct.
  - A compile-time assertion in `packages/effects/src/contract.ts` that `keyof EffectInputDoc` equals the union of the data's input names, so `pnpm typecheck` fails on drift.
  - Every input has a neutral value for every kind, and the neutral value parses as a GLSL literal of the input's type.
  - Each built kind's neutral values equal what that kind supplies today (wall `edge` 0, fill and line `edge` 1024, flat-kind `diffuse` 0.9196919, roof and fill `uv` (0.5, 0.5)).
  - No main entry's bundle contains the docs part (a size-budget closure check).
  - Roof `faceSize` is documented as `(0, height)`, matching what the extrusions vertex stage writes.
- **Verification:** the three hand-maintained copies of the struct are gone or pinned; the unit test fails if any copy drifts.

### U2. Audit the effects package against the contract

- **Goal:** one bead per place today's code blocks the contract, each with the cell or requirement it blocks.
- **Requirements:** R16.
- **Dependencies:** U1.
- **Files:** no source changes; beads created with `bd create` (unlabeled, parent ml-3mwb), each cross-referenced in U3's matrix.
- **Approach:** walk the contract (U1) and the matrix cells against the code. Known seeds from research: the single required `backend:` field; `Backend.layerTypes` unread; the per-kind neutral values documented nowhere; lines' separate `i.*` assembly; four copy-pasted absence guards; `ScreenInput` outside `i.*`; no backend for circle, symbol, heatmap, raster or hillshade; no globe or terrain path in any backend; no models or 3D Tiles kinds; no shared 3D shadow pass; the portable subset unenforced; parse-time validation never seeing the layer type (a fill effect on a line layer passes `host.validate`). Beads for items this plan fixes (U4–U6) are closed by those units; the rest are the pending cells' beads.
- **Test expectation:** none — produces tracked issues, not code.
- **Verification:** every pending cell in U3's matrix names an open bead from this audit, and every blocker this plan fixes has a bead closed by its unit.

### U3. The committed matrix and its spec

- **Goal:** one file declaring every kind × projection cell and a browser spec that runs the built cells and skips the pending ones by bead.
- **Requirements:** R13, R14, R15; covers AE5.
- **Dependencies:** U1, U2.
- **Files:** new `packages/effects/src/contract-matrix.json` (also read by the shared guard in U6; only kind, projection, status and floor are bundled); new `e2e/effects-contract-page.ts` (shared helpers in the style of `e2e/null-earth-page.ts`); new `e2e/effects-contract.spec.ts`; new `docs/test/effects-matrix.test.mjs` (added to the explicit list in `docs/package.json`).
- **Approach:** cells are kind × projection (Mercator, globe, terrain), each with status, bead (pending only), demo page and query, and the maplibre-gl floor; the docs build, the spec and the docs test read the same file by path (5 for Mercator and globe, 6.23 for terrain, per KTD9). The spec iterates the file: built cells assert the effect is active and drawing on every applicable CI leg; pending cells call `test.skip(true, "pending: <bead>")`; cells below their floor on the current leg assert the uniform absence instead, except pending cells, which skip first (so the 6.12 leg's skipped count equals the pending count).
- **Patterns to follow:** `e2e/null-earth-page.ts` (shared, non-spec helpers); version gating in `e2e/effects-fills.spec.ts`; the `__fx` probe in `examples/verification/effects/index.html`.
- **Test scenarios:**
  - Covers AE5. A pending cell (3D Tiles on globe) reports as skipped with its bead in the reason, never as passed.
  - A built cell (fill on Mercator) fails if its effect is absent or draws nothing.
  - On the maplibre-gl 4 leg, every built cell asserts the static fallback and one warning instead of drawing.
  - The docs test fails when a cell lacks a status, when a pending cell lacks a bead, when a built cell lacks a demo, or when a bead id is malformed.
- **Verification:** the spec's skipped count equals the matrix's pending count on the 6.12 leg; the docs test passes.

### U4. One `i.*` assembly with per-kind neutral values

- **Goal:** extrusions, fills and lines assemble `i.*` through one function, with every unsupplied input reading its kind's documented neutral value (today's value, per KTD5).
- **Requirements:** R2, R3, R17, R18; covers AE2.
- **Dependencies:** U1, U3.
- **Files:** `packages/effects/src/glsl.ts`; `packages/effects/src/backends/lines/shader.ts`; `packages/effects/src/backends/fills/impl.ts` (vertex varyings); `packages/effects/tests/glsl-adapter.test.ts`, `packages/effects/tests/fills-shader.test.ts`, `packages/effects/tests/lines-backend.test.ts`; new `e2e/effects-looks-unchanged.spec.ts`; new `e2e/fixtures/effects-base/` (the base commit's built effects, vendored for the before/after comparison); `.changeset/effects-one-contract.md`.
- **Execution note:** characterization first. Vendor the base commit's built effects and land the before/after spec passing on unchanged code before changing the assembly.
- **Approach:** each kind supplies a descriptor (KTD2) — varyings, uniforms, preamble statements, input expressions, epilogue — to one assembler in `glsl.ts`; inputs a kind omits get its neutral value from U1. The lines descriptor stays in `packages/effects/src/backends/lines/shader.ts` and is passed in. No value changes on any kind (KTD5, KTD6), so the looks and built-ins are not edited.
- **Patterns to follow:** the varyings-match regex test in `packages/effects/tests/fills-shader.test.ts`; the existing hermetic looks page and its `__look` probe.
- **Test scenarios:**
  - Covers AE2. An effect reading the line along-distance, applied to a fill, compiles, draws, and reads along as the fill's neutral value (0).
  - For each kind, every `i.*` field is assigned exactly once in the assembled shader, from the kind's table or the neutral value.
  - Each kind's vertex stage writes every varying the shared fragment stage reads.
  - Each of the five looks and each built-in effect, rendered in one browser session with the vendored base build and with the new code, differs by no more than the spec's stated pixel tolerance (animated looks under reduced motion).
  - A fill effect reading `edge` gets 1024 and a wall reading it gets 0, as today.
  - The lines main entry carries no line shader code (the descriptor stays in the lazy chunk).
- **Verification:** no backend writes `i.*` outside the shared assembly; the looks spec passes on every CI leg that runs looks.

### U5. Write-once registration

- **Goal:** one definition without `backend:` applies to any built kind; the layer's type chooses the backend.
- **Requirements:** R1, R4, R18, R19; covers AE1 for the built kinds.
- **Dependencies:** U1, U3, U4.
- **Files:** `packages/effects/src/registry.ts`; `packages/effects/src/contract.ts` (`backend` optional; `Backend.layerTypes` read); `packages/effects/src/attach.ts` (backend chosen per layer type; parse-time validation told the layer type); `packages/core/src/schemas/layer.schema.ts` and `packages/core/src/schemas/map-v2.schema.ts` (effect validation run from a layer-level check after each layer schema is composed, issue paths kept under `effect` / `runtime.effect`); new `packages/effects/tests/write-once.test.ts`; `e2e/effects-contract.spec.ts` (the AE1 cells).
- **Approach:** at attach, find the registered backends whose `layerTypes` include the layer's type; a definition with `backend:` is restricted to that backend (deprecated path). An effect on a layer type no built backend draws shows its static fallback with one warning naming the kind. A deprecated-path mismatch (`backend:` on the wrong layer type) is a one-time parse warning, not an error, so documents that load today still load. The looks keep `backend:`. The proof of write-once is existing single-kind effects applied unchanged to other kinds.
- **Patterns to follow:** `EffectRegistry.register` and `checkAttributes` in `packages/effects/src/registry.ts`; `validateEffect` in `packages/effects/src/attach.ts`.
- **Test scenarios:**
  - Covers AE1. One definition without `backend:` shades a fill, a line and an extrusion on one demo page, each drawn by its own backend.
  - The tonal-hatch and blueprint built-ins and one effect from each look, unchanged and without `backend:`, compile and draw non-fallback output on a fill, a line and an extrusion.
  - A definition with `backend: extrusions` still attaches only to fill-extrusion layers, unchanged from today.
  - An effect applied to a circle layer shows the static fallback and warns once, naming the kind (no bead id).
  - A deprecated `backend: lines` effect on a fill layer parses with one warning and renders its static fallback, as today.
  - The same mismatch in a v2 document reports its position under `runtime.effect`.
  - Registering the same `type` twice still throws.
- **Verification:** the write-once cells pass in the matrix spec, and the looks render identically (U4's spec) with `backend:` kept.

### U6. One shared guard

- **Goal:** one check decides whether an effect can run on this map and kind, with one wording, replacing the four copies.
- **Requirements:** R7, R13; covers AE4.
- **Dependencies:** U1, U3.
- **Files:** new `packages/effects/src/backends/shared/guard.ts`; `packages/effects/src/backends/extrusions/impl.ts`, `packages/effects/src/backends/fills/impl.ts`, `packages/effects/src/backends/lines/impl.ts`, `packages/effects/src/backends/screen/layer.ts`, `packages/effects/src/scene.ts` (call the shared guard); new `packages/effects/tests/guard.test.ts`.
- **Approach:** model on the screen backend's up-front floor check in `packages/effects/src/scene.ts`. Inputs are the map, the kind and the matrix; the result is supported, or unsupported with a reason. Globe and terrain on built kinds are pending cells, so their reason names the missing capability ("effects on fills are not available on globe yet"); terrain below 6.23 names the floor. No reason contains a bead id. Keep the existing warning phrases specs match on.
- **Patterns to follow:** `MAPLIBRE_FLOOR`, `mapVersion` and `screenUnsupported` in `packages/effects/src/scene.ts`; `isMercator` and `hasTerrain` in `packages/effects/src/backends/shared/adapter.ts`.
- **Test scenarios:**
  - Covers AE4. On maplibre-gl 4 or without WebGL2, every kind is unsupported with the same reason.
  - On globe, a built kind's reason says effects on that kind are not available on globe yet, with no bead id.
  - With terrain on maplibre-gl 6.12, the reason names the 6.23 floor; on 6.23 it says terrain is not available for that kind yet.
  - A live switch to globe and back suspends and restores the effect, as today.
  - The warning text still contains "is not drawn" and "the static layer renders instead".
- **Verification:** no backend contains its own projection, terrain or runtime-floor check.

### U7. Demo pages for the guide's examples

- **Goal:** every example in the guide is a runnable page that the matrix spec drives.
- **Requirements:** R13, R14; covers AE1, AE2, AE3 (pending), AE6 (pending).
- **Dependencies:** U3, U4, U5, U6.
- **Files:** new `examples/verification/effects/contract.yaml` and its query in `examples/verification/effects/index.html` (one effect on a fill, a line and an extrusion, with a screen pass over the scene); demo queries for each other guide example; `packages/effects/src/contract-matrix.json` (demo references); `e2e/effects-contract.spec.ts`.
- **Approach:** pages are hermetic, like the existing effects verification page. Pending cells reference the demo they will use, so the page exists before its backend does and shows the static fallback until then.
- **Patterns to follow:** `examples/verification/effects/index.html` query-selected documents and the `__fx` probe.
- **Test scenarios:**
  - Covers AE1. The contract page's fill, line and extrusion are each shaded by the one effect, and the screen pass runs over them.
  - Covers AE2. The neutral-value page draws the fill with along-distance at its neutral value.
  - Covers AE3 and AE6. Their cells are pending and skip with their beads.
  - Every demo referenced by the matrix loads without console errors.
- **Verification:** every guide example links to a page that the spec opens.

### U8. The "Writing effects" guide

- **Goal:** one guide that states the whole contract, with its input table and support matrix generated, replacing the per-backend notes.
- **Requirements:** R5, R12, R15, R20; covers AE5.
- **Dependencies:** U1, U3, U7.
- **Files:** new `docs/src/content/docs/guides/writing-effects.mdx`; new `docs/scripts/effects-matrix.mjs` (renders the matrix and the input table at build); `docs/astro.config.mjs` (build hook); `docs/src/content/docs/guides/effects.mdx` and `docs/src/content/docs/guides/effect-attributes.mdx` (per-backend tables replaced by links to the guide); `docs/test/effects-matrix.test.mjs`.
- **Approach:** sections follow the contract: write-once definitions, the input table (from U1), neutral values, the portable GLSL subset (KTD10), parameters and textures, animation, the fallback rule, lighting and shadows, projections and terrain (KTD9), the whole frame (KTD8), and the support matrix (from U3) with pending cells and their beads. Each example names its demo page. Written in the present tense for the full contract; pending parts are marked pending where they appear.
- **Patterns to follow:** the `astro:config:setup` generators in `docs/astro.config.mjs` (agent assets, classics export) and their pinning tests; `docs/STYLE.md`.
- **Test scenarios:**
  - Covers AE5. The guide's support matrix shows every pending cell with the same bead the spec skips with.
  - The rendered input table matches U1's data field for field.
  - Every YAML sample in the guide passes `pnpm docs:validate-snippets`.
  - Every demo the guide links exists in the matrix.
- **Verification:** the per-backend input tables are gone from `effects.mdx` and `effect-attributes.mdx`; the guide builds and its docs test passes.

---

## Verification Contract

| Gate | Command | Proves |
|---|---|---|
| Presubmit | `pnpm presubmit` | Build, typecheck, lint, unit tests (U1, U4, U5, U6), docs tests (U3, U8), snippet validation, size budgets |
| Matrix and contract demos | `pnpm verify:browser` (CI legs ^4.7.1, ^5.24.0, ^6.12.0, ^6.19.0) | `e2e/effects-contract.spec.ts` built cells pass and pending cells skip by bead; absence on the 4.x leg |
| Looks unchanged | `e2e/effects-looks-unchanged.spec.ts` within `pnpm verify:browser` | The five looks and built-ins match their pre-change frames |
| Existing effects | All `e2e/effects*.spec.ts` within `pnpm verify:browser` | No regression in extrusions, fills, lines, screen, shadows, sun, attributes |
| Size | `packages/effects/size-budgets.json` and core's budgets via presubmit | No budget raised without maintainer approval |
| Changeset | `.changeset/effects-one-contract.md` present | `@maplibre-yaml/effects` minor; `@maplibre-yaml/core` patch (parse-time warning for a deprecated-path mismatch) |

---

## Definition of Done

- The guide is published and states the whole contract; its input table and support matrix are generated and pinned by the docs test.
- Every pending cell names an open bead from the audit; every blocker this plan fixed has a closed bead.
- Extrusions, fills and lines assemble `i.*` through one function; one definition without `backend:` shades all three.
- The five looks and every built-in effect render as before on Mercator, with no edits to the looks.
- The built-ins and one effect per look apply unchanged, without `backend:`, to fills, lines and extrusions.
- One shared guard replaces the four copies, with the existing warning phrasing.
- All gates in the Verification Contract pass, and a changeset is present.
- No abandoned-attempt code, debug probes or scratch fixtures remain in the diff.
