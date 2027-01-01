# Spike: OGC 3D Tiles (Google Photorealistic 3D Tiles first) as a lazy MapLibre custom layer

**Status:** spike report · **Date:** 2026-12-29 · **Bead:** ml-u5np
**Related:** ml-3mwb.7.17 (3D Tiles as a document layer type and an effect kind),
ml-3mwb.7.18 (one shared shadow pass), ml-chh.19 (glTF models backend),
ml-chh.20 (globe-capable backends, closed), ml-pjck (ImmersiveMapWeb
comparison), ml-ycq (Navara via emit)
**Plans it feeds:** the 0.12 3D Tiles plan. The maintainer has already decided
that 3D Tiles ship in 0.12. Requirements: R6, R8–R11 and R20 of
`docs/plans/2026-12-27-001-feat-unified-effects-contract-plan.md`.

**Artifacts**

- Verification page: `examples/verification/3d-tiles/index.html`. Run
  `VERIFY_PORT=4321 pnpm verify:serve`, then open
  `/examples/verification/3d-tiles/index.html`. Its query parameters are
  listed in the page's header comment.
- Smoke test: `e2e/spike-3d-tiles.spec.ts`. It is skipped by default.
  `SPIKE_3D_TILES=1` runs it against the CDN, and `SPIKE_3D_TILES_VENDOR=<dir>`
  runs it fully hermetically.
- Fixture: `e2e/fixtures/3d-tiles/`, a 4 KB tileset with three boxes, plus
  `make-fixture.mjs`, which generates it.

Decisions for the maintainer are marked **[DECISION n]** and gathered in §10.

---

## 0. Answer in one paragraph

**3D Tiles in a lazy MapLibre custom layer works, using 3DTilesRendererJS on
three.js.** The page draws three tilesets in MapLibre's own WebGL context and
depth buffer:

- a textured city model (PLATEAU Shinjuku: Draco, WebP, batch tables);
- a photogrammetry tileset (AGI HQ);
- a committed fixture.

Basemap labels and a data layer draw on top, and the mesh and MapLibre's
fill-extrusions occlude each other correctly.

**Globe also works, and is better than expected.** On the globe variant, the
mesh's anchor frame maps onto MapLibre's unit sphere. A point probe matches
`map.project()` to within 1 px near the anchor (and within 8 px about 1° away,
off-screen), at z6, z11 and z11.9 during the transition.

**An unmodified effect body shades the mesh.** The built-in `blueprint`, with
`FRAGMENT_PRELUDE` imported from `@maplibre-yaml/effects`, compiles into the
three.js materials through `onBeforeCompile`, and so do four probe effects.
The mesh supplies `world`, `normal`, `lit`, `sun`, `height`, `isRoof`,
`feature` and `camera`. `uv` and `edge` read their neutral values.

**deck.gl works on 9.4.3 but not on 10.0.0.** On 9.4.3, `Tile3DLayer` through
an interleaved `MapboxOverlay` draws, shares depth and supports globe. On
10.0.0, `luma.gl` rejects these tilesets' index buffers. It is heavier and
slower than the three.js route on the same tileset, and it has no material
hook for the effect contract.

**Navara is a separate globe engine and cannot be embedded.** It is an
alternate *renderer* for 3D-heavy documents, not a layer.

**Google's terms are the real constraint.** The renderer is allowed. A
non-Google basemap beside or under Google content is not: Terms of Service
3.2.3(e) has no Map Tiles API exception. Google mode must therefore turn the
OpenStreetMap basemap off, and the page does.

**Recommendation:** a `3d-tiles` source and layer in core's vocabulary, rendered
by a lazy chunk shipped in a new optional package, `@maplibre-yaml/3d-tiles`.
That package carries three and 3d-tiles-renderer as peer dependencies and
bridges to the effects package for shading. Google is a `provider: google`
shorthand with the Protomaps key model and a hard basemap rule.

---

## 1. Task 1: the verification page

### What it shows

At `/examples/verification/3d-tiles/index.html`, 1280×800:

| Scene | Tileset | URL / licence | Result |
|---|---|---|---|
| default | **PLATEAU Shinjuku LOD2 buildings** (MLIT Japan). 3D Tiles 1.0 b3dm, Draco, `EXT_texture_webp`, `CESIUM_RTC`, batch table with `gml_id` and building attributes, 710 tiles | `https://assets.cms.plateau.reearth.io/assets/ad/52340f-3f7f-470e-918e-38eb9c27e2db/13104_shinjuku-ku_pref_2023_citygml_2_op_bldg_3dtiles_13104_shinjuku-ku_lod2/tileset.json`. CORS `*`, verified with curl. Licence: PLATEAU site policy, Public Data License 1.0, explicitly usable under **CC BY 4.0**. Credit: "出典：国土交通省 PLATEAUウェブサイト" (source: MLIT PLATEAU website), plus the URL ([policy](https://www.mlit.go.jp/plateau/site-policy/)) | Draws, textured, under OpenFreeMap labels, with the route line and stops on top |
| `?tileset=agi` | **AGI HQ photogrammetry** (Exton, PA). The tileset MapLibre's own three.js 3D Tiles example uses | `https://pelican-public.s3.amazonaws.com/3dtiles/agi-hq/tileset.json`. CORS `*`. **Licence unstated** (Cesium sample data rehosted by the maplibre-gl-three author). Fine for a spike page, not for docs | Draws |
| `?tileset=fixture` | committed fixture: three boxes, `EXT_mesh_features`, no compression, 4 KB | `/e2e/fixtures/3d-tiles/tileset.json` | Draws (this is the smoke test's scene) |
| `?google=<key>` or the HUD box | Google Photorealistic 3D Tiles | `tile.googleapis.com/v1/3dtiles/root.json` | **Not exercised with a real key** (none available to the agent). With a bogus key the request reaches Google, which answers 400, and the HUD reports `GoogleCloudAuth: … 400` cleanly. The maintainer should check with a real key |

### Controls (HUD)

| Control | What it does |
|---|---|
| Tileset | plateau / agi / fixture |
| Renderer | 3DTilesRendererJS / deck.gl (`&deck=10` tries deck.gl 10) |
| Projection | toggles Mercator / globe live, and shows the variant MapLibre drew and the transition value |
| Effect | off / blueprint / tonal-hatch / lit-probe / normal-probe / feature-probe / height-probe |
| Effect on/off | switches with a uniform, no recompile |
| Depth test | turns the tiles' depth test on or off |
| Red extrusion | toggles a 150 m MapLibre `fill-extrusion` standing among the tiles |
| Basemap 3D buildings | toggles the basemap's own buildings |
| Ground | a slider, plus a *ground at centre* raycast |
| Google key | key box |

The HUD stats show:

- median frame time;
- the layer's CPU render time;
- tiles visible, loaded, downloading and parsing;
- triangles, draw calls, geometries and textures;
- the tile cache, the JS heap, and module transfer by group;
- tile-content transfer;
- chunk import time and time to first tiles.

### Laziness

The page mounts a normal `<ml-map>` from a maplibre-yaml document. Only after
`mapReady()` does it `import("./three-layer.js")`, which pulls three and
3d-tiles-renderer through the import map. That module is the shape of the
future lazy chunk.

### How the custom layer works

The code is in `three-layer.js` and `geo.js`.

- **Anchor at the map centre every frame.** The tileset's ECEF coordinates go
  through an `ecefToEnu(centre, ground)` group, so every matrix three.js
  multiplies on the CPU (in float64) stays small. That keeps float32 jitter out
  at street zoom.
- **Anchor to MapLibre's world:**
  - On the `mercator` variant, the anchor's east/north/up metres map to
    MapLibre's Mercator world (`MercatorCoordinate`,
    `meterInMercatorCoordinateUnits`, y flipped).
  - On the globe variant, they map to MapLibre's unit sphere. The convention
    is MapLibre's own `angularCoordinatesRadiansToVector`, scaled by
    1/6371008.8 m. Either way the result is multiplied by
    `args.defaultProjectionData.mainMatrix`.
- **Camera:** the combined matrix is decomposed into a view and a projection
  using `args.projectionMatrix`. This is maplibre-gl-three's `MapCameraSync`
  (MIT, credited in the file). It gives 3DTilesRendererJS a real eye position,
  so its screen-space-error LOD is right.
- **Rendering:** `renderer.resetState()` runs before the frame, `autoClear` is
  off, and the shared context is used. MapLibre restores its own state after a
  custom layer.

**Prior art:** maplibre-gl-three 3.1.0 (`ThreeDManager`) is now what MapLibre's
own example uses (`add-3d-tiles-3d-objects-and-models-using-threejs.html`). The
gallery's `add-3d-tiles-using-threejs` row points at that upstream example.

maplibre-gl-three does not draw while `projectionTransition > 0`, so on a globe
map its tiles vanish below about z12. This spike draws through the sphere
instead. maplibre-gl-three also corrects heights with an EGM96 geoid grid (1.19 MiB by
default, 6.25 MiB for the optional finer grid; the datum can be disabled). This spike grounds tilesets differently (see the ground notes in §4).

### Results

| Check | 3DTilesRendererJS | deck.gl 9.4.3 Tile3DLayer (interleaved `MapboxOverlay`) |
|---|---|---|
| Mercator, PLATEAU | **works**, textured | draws, **untextured** (dark grey: the WebP textures are not applied) |
| Mercator, AGI photogrammetry | **works** | **works** |
| Labels and data on top | works (custom layer inserted before the basemap's first text symbol layer) | works (`beforeId`) |
| Depth against MapLibre fill-extrusions | **works both ways**: the red tower is hidden behind tiles and tiles behind it. With depth test off the tiles' self-occlusion breaks, as expected | works (deck interleaved shares the depth buffer) |
| Camera controls (drag, rotate, pitch, zoom) | MapLibre's own, unchanged | same |
| Globe at street zoom (`mercator` variant, ≥ about z12) | works (same path as Mercator) | works |
| Globe on the sphere (z ≤ 11.9, transition 1 → 0.1) | **works**. The probe matches `map.project` within 1 px at the anchor and within 5–8 px at 1° away (off-screen). During the transition (0 < t < 1) the mesh draws with the sphere matrix and slides slightly against the basemap until the transition ends: MapLibre blends per vertex in its `projectTile` prelude, which three.js materials don't run | works (deck 9.4 supports MapLibre globe in interleaved mode) |
| Effect proof of concept | **works** (§5) | not possible without a deck shader module or extension; not attempted |
| Google | wired (`GoogleCloudAuthPlugin`: session, key and root refresh; attribution sorted by frequency); not exercised with a real key | wired (`X-GOOG-API-KEY` header; attribution from `asset.copyright`, sorted by count); not exercised |

**deck.gl 10.0.0** (released this month) fails on both tilesets:
`indices buffer content must be of type uint16 or uint32`, raised from
`luma.gl` 10's `_normalizeBufferProps` on every ScenegraphLayer. Unsigned-byte
glTF indices are valid glTF, so this is a deck/luma 10 regression.

deck 10 also needs `MapLibreOverlay` from the new `@deck.gl/maplibre`:
`MapboxOverlay` throws "does not support MapLibre GL JS". jsDelivr's
per-package `+esm` graph pulls skewed luma.gl versions, and deck refuses to
start ("multiple versions detected"). The page therefore uses the umbrella
`deck.gl/dist.min.js` bundle.

### Ground and heights (an integration finding)

3D Tiles heights are **ellipsoidal**, but MapLibre's ground is 0. Without
correction:

- PLATEAU floats about 75 m (36.7 m geoid plus about 40 m of terrain);
- AGI floats about 300 m.

The page grounds each tileset at its root bounding volume's lowest height:

| Tileset | Ground used |
|---|---|
| PLATEAU | 53 m |
| AGI | 297 m |

It also offers *ground at centre*, a raycast straight down at the map centre.
Google's root spans the planet, so Google starts at 0 and needs the raycast or
the slider. This is the 3D Tiles equivalent of a datum. **[DECISION 7]**

---

## 2. Task 2: the smoke test

`e2e/spike-3d-tiles.spec.ts` has two tests:

1. The custom layer draws the fixture mesh. It asserts at least 30 triangles,
   the `mercator` variant, and more than 2,000 orange pixels.
2. `blueprint` shades it. It asserts more than 2,000 blueprint-blue pixels and
   fewer than 200 orange pixels left.

**Hermeticity:**

- The tileset URL is `https://tiles.spike.invalid/tileset.json`, fulfilled by a
  route from `e2e/fixtures/3d-tiles/`.
- The basemap is the suite's local style.
- Every other off-origin request fails the test, except cdn.jsdelivr.net.

**CDN modules:**

- `SPIKE_3D_TILES=1` lets them through to the network.
- `SPIKE_3D_TILES_VENDOR=<dir>` fulfils `cdn.jsdelivr.net/npm/<pkg>@<v>/<file>`
  from `<dir>/node_modules/<pkg>/<file>`. That makes the run fully hermetic and
  it passes, using an `npm install three@0.188.0 3d-tiles-renderer@0.5.5` in a
  scratch directory.

**Skipped by default** (`test.skip` with the reason), so it cannot affect any
CI leg (4.7.1 / 5.24 / 6.12 / 6.19).

Verified locally on 6.12:

| Mode | Result |
|---|---|
| Vendor | 2 passed (6.0 s) |
| Network | 2 passed |
| Default | 2 skipped |

**Not run on the other legs.** On maplibre-gl 4 the custom layer's `render` is
passed a matrix, not render arguments. The layer falls back to that matrix but
cannot decompose the camera, so its LOD would be wrong. The product's floor
should be 5.24, the same as the effects globe floor (KTD9). **[DECISION 8]**

---

## 3. Task 3: terms (Google Map Tiles API, Photorealistic 3D Tiles)

Read 2026-12-29 from Google's raw `.md.txt` pages. Versions:

- Terms of Service: modified 2026-08-26
- Service Specific Terms: modified 2026-12-16
- Core Services list: modified 2026-10-28

This is a reading of public terms, not legal advice.

| Topic | Finding | Source |
|---|---|---|
| **Renderer** | Any OGC 3D Tiles renderer that displays the attribution is fine: "You can … use any renderer that supports the OGC 3D Tiles spec". CesiumJS and deck.gl (≥ 8.9.13) are named; three.js, 3DTilesRendererJS and MapLibre are not named and not excluded | [use-renderer](https://developers.google.com/maps/documentation/tile/use-renderer), [3d-tiles](https://developers.google.com/maps/documentation/tile/3d-tiles) |
| **Logo** | "Attribution should take the form of the Google Maps logo whenever possible. In cases where space is limited, the text **Google Maps** is acceptable." Official assets only (`Google_Maps_Attribution_Assets.zip`), unmodified. Height 16–19 dp. Clear space 10 dp left, right and top and 5 dp bottom. Outlined variant on busy backgrounds. Accessibility label "Google Maps". Not overlapped by any other logo, including the renderer's | [policies](https://developers.google.com/maps/documentation/tile/policies) |
| **Data attribution** | "You must aggregate, sort, and display in a line, all attributions for displayed tiles … under `asset`, `copyright`". Split on `;`, sort by number of occurrences, most first, usually along the bottom. A "Data sources" hover or click element inside the map is allowed when space is tight. Third-party data attribution must be visibly separate from Google's | [policies](https://developers.google.com/maps/documentation/tile/policies), [create-renderer](https://developers.google.com/maps/documentation/tile/create-renderer) |
| **Session / root** | "The renderer can make at least three hours of tile requests from a single root tileset request." After that, request the root again. Child URIs carry `session`, and the renderer must append `key` to every request. Only root requests are billed. 3DTilesRendererJS's `GoogleCloudAuthPlugin` does all of this (`autoRefreshToken`) | [3d-tiles](https://developers.google.com/maps/documentation/tile/3d-tiles), [create-renderer](https://developers.google.com/maps/documentation/tile/create-renderer) |
| **Caching** | ToS 3.2.3(b): no caching "except as expressly permitted". The policies page requires the client to respect `max-age`, `stale-while-revalidate`, `must-revalidate`, `private` and `ETag`. No 30-day allowance applies (no Map Tiles section in the Service Specific Terms). No offline use | [ToS](https://cloud.google.com/maps-platform/terms), [service terms](https://cloud.google.com/maps-platform/terms/maps-service-terms) |
| **Extraction / export** | ToS 3.2.3(a): no exporting, extracting or scraping; no "pre-fetch, index, store, reshare, or rehost". 3.2.3(c): no content created from Google Maps content. Policies page: "don't … build 3D or terrain models", and no "non-visualization use cases". Your own 3D objects may overlay the tiles if they are not "extracted, traced, or otherwise derived" from them | [ToS](https://cloud.google.com/maps-platform/terms), [policies](https://developers.google.com/maps/documentation/tile/policies) |
| **Non-Google maps** | **ToS 3.2.3(e): "Customer will not use the Google Maps Core Services with or near a non-Google Map in a Customer Application."** Map Tiles API is a Core Service, and **no exception exists** for Map Tiles API or 3D Tiles (only Places UI Kit has one). "Non-Google Map" is not defined | [ToS](https://cloud.google.com/maps-platform/terms), [core services](https://cloud.google.com/maps-platform/terms/maps-services) |
| **Non-Google data on top** | Explicitly allowed: "display Google Maps data as a basemap and overlay third-party (non-Google) geospatial data", with that data's attribution kept separate and Google's not obscured | [policies](https://developers.google.com/maps/documentation/tile/policies) |
| **Keys** | Restrict keys to Map Tiles API, plus an application restriction and a quota. Google's own CesiumJS and deck.gl samples put the key in browser code. **Unverified:** whether an HTTP-referrer restriction is honoured on `tile.googleapis.com`. EEA-billed projects get 403 (Photorealistic 3D Tiles are unavailable there) | [get-api-key](https://developers.google.com/maps/documentation/tile/get-api-key), [EEA](https://developers.google.com/maps/comms/eea/map-tiles) |
| **Pricing** | Enterprise SKU. 1,000 free root requests a month, then $6 per 1,000. At most 10,000 root requests a day per project | [pricing](https://developers.google.com/maps/billing-and-pricing/pricing) |

### Verdict

| Use | Verdict |
|---|---|
| (a) Google 3D Tiles in a MapLibre custom layer | **GO** for the renderer |
| (a) … over or beside an OpenStreetMap, OpenFreeMap or Protomaps basemap | **NO-GO** (3.2.3(e)) |
| (b) Your own non-Google data layers on top | **GO with conditions** (separate attribution, not derived from the tiles) |
| (c) `mlym emit` output that streams Google tiles live with a key supplied at view time | **GO with conditions** |
| (c) … bundling, prefetching or rehosting tile content | **NO-GO** |

What the page already does in Google mode:

- turns the basemap off (background only, no OpenStreetMap labels);
- shows a "Google Maps" text attribution with the logo's clear-space padding,
  bottom-left, clear of MapLibre's control;
- shows the live, sorted copyright line under it.

**[DECISION 1]** covers shipping the official logo asset, which the spike does
not commit (assets zip:
`https://developers.google.com/static/maps/documentation/images/Google_Maps_Attribution_Assets.zip`).
**[DECISION 2]** covers the basemap rule.

### What a document or page must do (input to R11)

1. Show the official Google Maps logo with its size and clear space, and the
   live sorted `asset.copyright` line. Neither may be obscured or overlapped
   by MapLibre's attribution or logo.
2. Keep Google's attribution in its own block. The document's other sources
   keep MapLibre's attribution control.
3. Draw no non-Google basemap with `provider: google`. The validator refuses
   the combination (§7).
4. Use the renderer's session handling and refresh the root every 3 hours or
   less.
5. No service-worker or offline caching, no prefetch, and no bundling of tile
   content. `emit` refuses offline or bundle modes for this source.
6. The key is supplied by the publisher. Document the restrictions to set on
   it (API, website and quota).

---

## 4. Task 4: measurements

> **Headless SwiftShader numbers are not GPU numbers.** Every frame time below
> is CPU-rasterised WebGL on this box (opti) in headless Chromium at
> 1280×800, DPR 1. They rank the routes against each other on the same scene;
> they say nothing about a real GPU or a phone. **The maintainer should open
> the page over the tailnet on a desktop GPU and an iPhone** and read the HUD.
> The agent could not measure a phone.

### Transfer and chunk size

Bundles are esbuild minified ESM, compressed with gzip -9 and brotli 11 (the
script is reproducible: a scratch install plus `measure.mjs`, described in the
appendix).

| What | raw | gzip | brotli |
|---|---|---|---|
| **three route, the spike's whole layer** (three tree-shaken + 3d-tiles-renderer + glue + effect PoC) | 1.06 MB | **294 KB** | 240 KB |
| three route, floor (TilesRenderer + GLTFExtensionsPlugin + DRACOLoader + core three) | 734 KB | 191 KB | 157 KB |
| three route **without three** (three as a peer the page already has) | 119 KB | **38 KB** | 33 KB |
| glue alone (camera sync, anchor, effect assembly) | 10 KB | 4 KB | 4 KB |
| **deck route**: `MapboxOverlay` + `Tile3DLayer` (deck.gl 9.4.3, luma.gl 9, loaders.gl 4) | 1.31 MB | **363 KB** | 294 KB |
| deck.gl umbrella `dist.min.js` 9.4.3 (what the page loads) | 2.09 MB | 580 KB | — |
| Draco decoder (wasm + wrapper), fetched on the first Draco tile | 251 KB | 76 KB | 59 KB |
| Basis/KTX2 transcoder (wasm + js), fetched on the first KTX2 tile (Google does not use KTX2; some tilesets do) | 585 KB | 263 KB | 218 KB |
| meshopt decoder (inside the bundle) | 29 KB | 8 KB | 7 KB |
| *for scale:* maplibre-gl 6.12 main thread (`maplibre-gl.mjs` + shared chunk) | 1.11 MB | 299 KB | — |
| *for scale:* Navara engine wasm + `@navaramap/three` (from jsDelivr, per the research) | ~6.9 MB | ~2.3 MB, plus ~33 MB of atmosphere tables | — |

These match what was measured on the wire over the CDN with CDP
`encodedDataLength` (brotli from jsDelivr):

| Module | On the wire |
|---|---|
| three | 498 KB (the untree-shaken `three.core.js` + `three.module.js` + addons) |
| 3d-tiles-renderer | 137–142 KB (its whole plugins chunk, untree-shaken) |
| decoders | 67 KB |

**Reading:** the three route costs about as much as maplibre-gl again, or about
40 KB if three is already on the page. The deck route costs about 25% more,
with no shader hook.

### Tile content, frame time and memory

At 1280×800, measured 30–45 s after load at the page's default camera
(PLATEAU z16.2, pitch 62; AGI z17, pitch 60):

| Scene | Tile bytes in | Tiles visible / loaded | Tile cache (renderer's own accounting) | JS heap | Median frame (SwiftShader) |
|---|---|---|---|---|---|
| Basemap only (`?tileset=none`) | — | — | — | 67 MB | 90 ms (5 frames, idle) |
| three × PLATEAU | **157 MB** in 162 responses | 6 / 65 | **469 MB** (over the LRU's default 0.4 GiB cap: tiles in use are not evicted) | 95 MB | 103 ms |
| three × PLATEAU `?cache=128` | 157 MB | **1** / 14 | 162 MB, and visible tiles drop to the root | 56 MB | 112 ms |
| deck 9.4.3 × PLATEAU | 126 MB in 144 | 66 / 97 | deck reports 1.7 GB of GPU memory | **374 MB** | **317 ms** |
| three × AGI | 4.9 MB in 28 | 22 / 27 | 69 MB | 40 MB | 72 ms |
| deck 9.4.3 × AGI | 5.4 MB in 35 | 26 / 33 | 92 MB | 51 MB | 258 ms |
| three × fixture | 4 KB | 1 / 1 | 2 KB | 17 MB | 33 ms |

Module import of the lazy chunk: 300–700 ms over the CDN. First tiles: 1.0 s
(fixture), 2–4 s (AGI, PLATEAU).

**Findings:**

- **PLATEAU's textured LOD2 is too heavy for a phone as configured.** It moves
  157 MB in 40 s, and its decoded textures blow through a 128 MB cache: a
  single tile's textures exceed it, so the cap starves the view to the root
  tile. iOS kills tabs at a shared JS+GPU budget of a few hundred MB (ml-06fe).
  The plan needs:
  - a per-layer cache budget, smaller on mobile;
  - `errorTarget` (LOD aggressiveness) exposed or tuned by device;
  - for PLATEAU specifically, its `no_texture` variant as the docs example.
  
  **[DECISION 6]**
- **Photogrammetry is modest.** AGI moves 5 MB and uses 69 MB of cache.
- **deck uses roughly 3–4× the heap and about 3× the CPU frame time** of
  3DTilesRendererJS on the same tileset here.

Google tiles were not measured (no key). Google's renderer guidance sets
`errorTarget` about 20, and the plugin's `useRecommendedSettings` does that.

---

## 5. Task 4 (continued): integration questions

### Effects on the mesh: the contract's "tiles" kind

The proof of concept is in `tiles-effect.js` and `patchMaterial` in
`three-layer.js`. Every tile material gets an `onBeforeCompile` that:

- adds `fx_v_world` and `fx_v_normal` varyings in the vertex stage, in the
  effect anchor's east/north/up metres;
- adds a flat feature-ID varying from `_batchid` (b3dm) or `_feature_id_0`
  (`EXT_mesh_features`);
- puts the `EffectInput` struct and the `fx_*` helpers in the fragment header
  (`FRAGMENT_PRELUDE`, **imported from `@maplibre-yaml/effects`**), plus the
  effect's uniforms and its body under `#line 1`;
- in `main()` after `dithering_fragment`, builds `i` in struct order and writes
  `gl_FragColor = effect_color(i)`.

Toggling on and off is a uniform. Swapping the effect is a material recompile
(`customProgramCacheKey`).

Shown working:

- `blueprint` on PLATEAU walls (a metre grid along each wall from `i.normal`)
  and on AGI photogrammetry (the grid drapes the mesh);
- `lit-probe`, `normal-probe`, `height-probe`, and `feature-probe` (one colour
  per PLATEAU building);
- `tonal-hatch` on AGI: it reads `i.uv`, which is neutral here, so it falls back
  to a flat tone with no strokes.

What each input means on a tiles mesh. This proposes filling the pending
cells in `contract-inputs-doc.ts`; they agree with what is drafted there:

| `i.*` | On a 3D Tiles mesh | Neutral? | Note |
|---|---|---|---|
| `uv` | **neutral (0.5, 0.5)** | yes (as drafted) | Texture UVs are not the contract's face UV. Consequence: `tonal-hatch` loses its strokes and `fx_edge_px` and `fx_outline` read "no edge". **[DECISION 4]**: add a triplanar `uv` (world-space, metre-scaled, picked by the dominant normal axis) so hatching reads on meshes, or keep it neutral |
| `faceSize` | neutral (0, 0) | yes | |
| `normal` | supplied: the vertex normal turned into east/north/up | — | **Google's tiles are unlit and carry no normals**, so meshes without `NORMAL` take the faceted normal from `cross(dFdx(world), dFdy(world))`. The spike does this; it is faceted per triangle |
| `diffuse` | supplied: the two fixed Tangram lights on `normal` | — | |
| `height` | supplied: `world.z` above MapLibre's ground plane (after grounding) | — | It depends on the ground decision (§1) |
| `isRoof` | supplied: `normal.z > 0.7` | — | The threshold is a choice; on photogrammetry it makes "roofs" of every flat patch, roads included |
| `screen`, `time` | supplied (frame) | — | |
| `world` | supplied: metres from the effect's anchor (the tileset's centre, fixed at load), x east, y north, z up | — | **Google's root spans the planet, so there is no fixed centre.** The plan must choose the anchor: the first camera position, or a document-given anchor |
| `sun`, `lit` | supplied from `map.getLight()`, the same as the effects' `light.ts` | — | The three.js scene also gets a `DirectionalLight` from the same vector, so un-effected PBR shading agrees with the sun. Photorealistic tiles have baked-in daylight, so `lit` on Google content fights the photo's own shadows |
| `feature` | supplied: a hash of the batch or feature ID where the tile has one, else 0 | — | **Not stable**: batch IDs are per tile and per level of detail. A stable hash must come from a property (PLATEAU `gml_id` through the batch table or `EXT_structural_metadata`), as `promoteId` does for vector features. Google tiles have no feature IDs, so this reads 0 |
| `camera` | supplied, in `world`'s frame | — | |
| `edge` | neutral 1024 | yes | |
| `along`, `across`, `width` | neutral 0 | yes | |
| `block`, `color`, `frameUv`, `frameSize` | frame values / neutral | yes | |
| `attr` / `has` | not declared | — | Possible later from batch-table or metadata properties (the same as `attr` on vector features); out of scope for 0.12 |

**What this means for the effects package:** a `tiles` backend is not a new
renderer. It is a descriptor for the shared assembly (KTD2), expressed as
three.js `onBeforeCompile` string surgery instead of a MapLibre program. That
is fragile across three.js versions: chunk names like `#include
<project_vertex>` and `#include <dithering_fragment>` are internal.

The plan should either:

- pin a three range and test it in CI; or
- replace the tile materials with the effects' own `ShaderMaterial` built from
  `assembleFragment` plus a tiles `FragmentKind`, which is cleaner but loses
  three's PBR and texture handling for the un-effected look.

**[DECISION 5]**

Shadows (R9, AE6, ml-3mwb.7.18) were not attempted. Receiving the effects'
shadow mask would be one more sampler in the same injection. Casting into the
shared pass needs a depth render of the tiles from the sun.

### Depth with fill-extrusions and terrain

- **Fill-extrusions:** shared depth works out of the box (custom layer
  `renderingMode: "3d"`, the same `mainMatrix`). A style that loads a city
  tileset will want its own `building-3d` off. The page defaults it off with a
  toggle, and PLATEAU and OpenStreetMap footprints z-fight when both are on.
  **[DECISION 7b]**: should a `3d-tiles` layer hide extrusions in the same
  footprint? That is not automatable. Leave it to the document, and say so
  in the docs.
- **Terrain: not tested.**
  - Google's mesh includes terrain, so a document with `provider: google` and
    `terrain:` double-draws the ground. Refuse it or warn.
  - PLATEAU or AGI over MapLibre terrain would need the ground per tile to
    follow the DEM. A custom layer cannot read the DEM below maplibre-gl 6.23
    (KTD9).
  
  Proposal for 0.12: terrain × 3D Tiles is a pending matrix cell, declared as
  absence. **[DECISION 9]**

### Globe

It works for the three route, through the sphere matrix. Mercator is used on
the `mercator` variant, which covers a globe map at street zoom. Caveats:

- The ellipsoid-to-sphere mismatch is a local approximation (sub-pixel near the
  anchor, a few pixels 100 km away). That is fine for city tilesets. A planet
  tileset (Google at z2) would need a per-tile anchor (re-anchor each tile at
  its own centre), which is a simple extension.
- During the transition the mesh uses the sphere matrix, a small slide. A
  three.js `ShaderMaterial` route ([DECISION 5]) could run MapLibre's
  `projectTile` prelude and remove it.

deck 9.4.3 also draws on the globe.

### `mlym emit`

A 3D Tiles layer has no MapLibre style equivalent, so it exports **lossy**
(R20), like effects:

- The `3d-tiles` source and layer are dropped from `style.json`, with an
  `exportClass: "no-export"` warning naming the layer. Its fallback is a
  document-declared static layer (for example a `fill-extrusion` of the same
  buildings, or nothing).
- A Google key is never embedded unless `--include-key`, exactly like
  `basemap.key` (`emitter/project.ts`).
- For Google, `emit` warns that the emitted page must carry the Google
  attribution block and must not add a non-Google basemap.
- `--bundle` and offline modes refuse `provider: google` (terms §3).

---

## 6. Task 5: the three options

### Option A: a core layer type rendered by a lazy chunk in `@maplibre-yaml/core`

- **Shape:** core's schema learns `type: 3d-tiles`. Core's renderer, on seeing
  one, `import()`s a chunk with 3d-tiles-renderer and three bundled, about
  294 KB gz, or 38 KB with three as a peer.
- **For:** one install, and the document just works.
- **Against:**
  - core's tarball and build carry three; it would be core's first heavy
    optional dependency;
  - three's internals (onBeforeCompile chunk names) become core's
    compatibility surface;
  - D-A1's spirit (0.7) is "no heavy 3D framework as a backend";
  - three's release cadence is monthly, with breaking changes.

### Option B: an optional package, `@maplibre-yaml/3d-tiles` (recommended)

- **Shape:**
  - **Core** owns the vocabulary: the `3d-tiles` source and layer schema,
    validation, the Google provider rules, key resolution (the page attribute
    wins), the attribution block, and `emit`'s lossy warnings. Core never
    imports three.
  - **The package** registers a renderer through a host hook (the effects
    package already has the pattern: `installEffectsHost`, `getEffectsHost()`).
    It carries the lazy custom layer, and declares `three` and
    `3d-tiles-renderer` as **peer dependencies**. The chunk is the glue plus
    the plugins, about 40 KB gz above three.
  - **Without the package**, core declares absence: the layer's static
    fallback renders, with a console notice naming the package (the effects
    model).
  - **The effects bridge:** `@maplibre-yaml/effects` gains a `tiles` kind
    descriptor that the 3d-tiles package's materials consume. Neither package
    depends on the other at runtime; each looks the other up through core's
    host.
- **For:**
  - core stays three-free;
  - the CDN and import-map story matches maplibre-gl (a peer in the import map);
  - three upgrades are decoupled from core;
  - it matches how effects ship.
- **Against:** one more package to release, and users must add it. The CLI's
  `preview` needs to know to include it.

### Option C: Navara as an alternate renderer

Navara is the MapLibre-org globe engine (Rust/WASM core and a three.js
renderer, by Eukarya). v0.4.0 came out 2026-12-21; it is dual MIT /
Apache-2.0.

| | |
|---|---|
| **Shape** | The CLI or a page renders a maplibre-yaml document *with Navara instead of maplibre-gl*, through `@navaramap/maplibre-style` (experimental) plus native `addSource({type:"3d-tiles"})` / `addLayer({type:"3d-tiles"})` |
| **Translates** | The basemap: fill, line, symbol (with web fonts, not glyph PBFs), circle, heatmap, color-relief, background, basic fill-extrusion; `terrain`; camera; data-driven expressions (84 operators) |
| **Does not** | dashed lines; circle strokes; raster and hillshade paint properties; geojson clustering; `feature-state`; glyph PBFs; strict layer order (grouped by type, issue #1201); Mercator (globe only, issue #947); MapLibre controls, markers, popups, legends, stories (all would be rebuilt); maplibre-yaml effects (Navara has its own `addEffect` descriptors: SSAO, bloom, aerial perspective, CSM sun shadows, which are better than ours for photoreal but a different API); flow and field layers |
| **Weight** | about 2.3 MB gz of wasm and js, plus about 33 MB of atmosphere tables (lazy-loading unverified) |
| **3D Tiles** | the strongest of the three: implicit tiling, `EXT_mesh_features`, Draco and meshopt, a Google attribution plugin; KTX2 unverified; cmpt not supported |

**Verdict on C:** it is not an implementation route for 0.12's layer type. It
is a **separate output target** worth keeping open, as ml-ycq already frames it:

- "render this document on Navara" for 3D-heavy, globe-first documents;
- a fit table (what drops) produced by `emit`'s existing lossy warnings.

**Vocabulary alignment is the cheap win now.** Use Navara's `type: 3d-tiles`
for both source and layer, and the same `url`, so a future Navara target maps
one to one.

### Recommendation

**Option B**, with the vocabulary in core (Option A's schema half) and Navara's
vocabulary, which leaves Option C reachable later.

Renderer: **3DTilesRendererJS**, not deck.gl. Reasons:

- it is lighter in heap and per frame on the same tileset;
- it has a material hook for the effect contract;
- it handles Google sessions and attribution itself;
- it is the route MapLibre's own docs now take (maplibre-gl-three).

deck.gl 10's regression and its MapLibre-overlay split are a further caution.
**[DECISION 3]**

Do **not** depend on maplibre-gl-three:

- its globe handling skips transition frames;
- its EGM96 geoid grid is a 1.19 MiB download by default (6.25 MiB for the optional finer grid), and we can ground without one;
- the spike's equivalent glue is about 4 KB gz.

Credit its camera decomposition (MIT).

---

## 7. Proposed document shape

The vocabulary is MapLibre's and Navara's. It follows the no-divergence rule:
MapLibre has no 3D Tiles type, so take Navara's.

```yaml
sources:
  shinjuku:
    type: 3d-tiles                 # Navara's source type
    url: https://…/tileset.json    # OGC 3D Tiles 1.0/1.1 tileset.json
    attribution: '出典：国土交通省 PLATEAU'   # like any MapLibre source
  photoreal:
    type: 3d-tiles
    provider: google               # shorthand: url = Google's root, session handling,
                                   # Google attribution block, terms checks
    key: "${PUBLIC_GOOGLE_MAPS_KEY}"   # optional; the page's attribute wins (R10)

layers:
  - id: city
    type: 3d-tiles                 # Navara's layer type
    source: shinjuku
    ground: auto                   # auto (root's lowest bound) | <metres ellipsoidal> | terrain (pending)
    paint:                         # Navara's model material maps here, MapLibre-style names
      3d-tiles-opacity: 1          # hedged: maybe only opacity and color-multiply in 0.12
      3d-tiles-color: "#ffffff"    # multiplies the mesh colour (Navara: model.color)
    layout:
      visibility: visible
    effect: { type: blueprint, grid: 6 }   # the effects contract, "tiles" kind
    fallback:                      # what renders without the package and in emit
      type: fill-extrusion
      source: osm-buildings
      source-layer: building
```

- **Key model:**
  - `<ml-map google-maps-key="…">` (alongside `protomaps-key`) and the Astro
    prop `googleMapsKey` (from `import.meta.env.PUBLIC_GOOGLE_MAPS_KEY`) win
    over the document's `key:`;
  - `emit` writes a placeholder unless `--include-key`;
  - the validator warns on a literal key in a committed document, as for
    Protomaps.
  
  **[DECISION 10]**: the attribute name, and whether one `--include-key` covers
  both providers.
- **Validation rules for `provider: google`:**
  - error if the document has a non-Google basemap (`mapStyle` or
    `style.basemap` other than none or background-only);
  - warn on `terrain:` (double ground);
  - error on `emit --bundle` and offline modes.
  
  **[DECISION 2]**
- **Attribution:**
  - non-Google tilesets: the source's `attribution` goes in MapLibre's control,
    as today;
  - Google: core renders a separate Google block (the official logo plus the
    live sorted copyright line), bottom-left, clear of MapLibre's control, with
    its slot reserved so legends or controls cannot cover it. That last point
    is a slots/layout rule.
- **`ground`:** this replaces maplibre-gl-three's geoid: `auto`, an explicit
  number, or `terrain` once terrain is built.

---

## 8. Risks

1. **The Google basemap rule.** The headline use, photoreal over our styled
   basemap, is not allowed. Photoreal is "Google is the basemap, our data on
   top". Product and docs must say this plainly.
2. **Mobile memory.** Textured city tilesets exceed phone budgets by default.
   Budgets and LOD must be device-aware, and the gallery must mount one at a
   time (ml-06fe).
3. **three.js internals.** The onBeforeCompile chunk names are not API.
   Pin a range and test it.
4. **Version churn.** 3d-tiles-renderer is 0.x with monthly minors, and
   three.js has monthly majors. Peer ranges need a CI leg.
5. **Effects on photoreal.** Baked lighting and missing normals make
   `lit`-based looks muddy on Google. Effects suit untextured or semantic
   tilesets (PLATEAU `no_texture`, OSM-derived) more than photoreal.
6. **Licence of sample tilesets.** AGI's is unstated. PLATEAU's is CC BY 4.0
   compatible but needs the credit line. Docs should use PLATEAU, or a Cesium
   ion sample under its own terms.
7. **deck.gl comparison drift.** deck 10 currently fails on these tilesets.
   This does not affect Option B, but don't promise a deck path.
8. **Globe transition slide.** Cosmetic; fixable with the `ShaderMaterial`
   route.

---

## 9. Implementation-unit outline for a 0.12 plan

| Unit | Package | What |
|---|---|---|
| U1 | core | Schema: `type: 3d-tiles` source (`url`, `attribution`, `provider: google`, `key`) and layer (`ground`, opacity/color paint, `visibility`, `effect`, `fallback`). Validator rules (Google: basemap error, terrain warning). Hints. Docs reference pages |
| U2 | core | Key resolution (page attribute and Astro prop win, the Protomaps pattern), and `emit` lossy warnings plus key placeholder and `--include-key`, with `--bundle` refusing Google |
| U3 | core | Renderer host hook: core asks a registered 3D Tiles host to add the layer, else renders the `fallback` and declares absence. The Google attribution block and its reserved slot |
| U4 | new `@maplibre-yaml/3d-tiles` | The lazy custom layer from this spike (anchor, camera sync, Mercator and sphere matrices, ground auto and raycast, cache budget, `errorTarget` by device). Peers: three, 3d-tiles-renderer. CDN and import-map docs |
| U5 | 3d-tiles | Google: `GoogleCloudAuthPlugin`, root refresh, the sorted credits feed into U3's block, the official logo asset (per DECISION 1) |
| U6 | effects + 3d-tiles | The `tiles` kind: the descriptor (normals or derivatives, world anchor, stable feature hash from a property), and the contract-inputs doc cells built (status `built` for tiles × Mercator), matrix rows |
| U7 | e2e | This spike's spec made hermetic in CI: vendor three and 3d-tiles-renderer from the package's devDependencies through the e2e server, so it runs on every leg ≥ 5.24 and is skipped with a reason on 4.7.1. Plus the AE1 page (one effect on fill, line, extrusion and tiles) |
| U8 | docs | A guide (PLATEAU example; Google section with the terms in plain words), gallery row `add-3d-tiles-using-threejs` re-badged from X to YAML |
| Later | — | Globe cells (the sphere path is proven; the transition fix and per-tile anchors), terrain × tiles (6.23 floor), shadows (ml-3mwb.7.18), triplanar `uv`, `attr` from metadata, Navara output target (ml-ycq) |

---

## 10. Decisions for the maintainer

1. **Google logo asset.** Ship the official Google Maps logo (from the
   attribution assets zip) inside the package, or fetch it, or use the
   "Google Maps" text fallback ("acceptable where space is limited")? The
   spike uses text and commits no Google asset. Check the asset's
   redistribution terms before bundling.
2. **Google basemap rule.** Accept that `provider: google` documents get no
   non-Google basemap (validator error), per ToS 3.2.3(e)? Or seek a written
   exception from Google Sales? The page enforces "no basemap" in Google mode.
3. **Renderer.** Use 3DTilesRendererJS (recommended), or keep deck.gl as an
   alternative? (D-A1 already removed deck as an effects backend.)
4. **`uv` on tiles.** Keep it neutral (as drafted), or add a triplanar
   metre-scaled `uv` so hatching and outline looks read on meshes?
5. **Shading route.** Use onBeforeCompile on three's own materials (keeps PBR
   and textures; fragile to three internals), or the effects' own
   `ShaderMaterial` from `assembleFragment` (robust; could run MapLibre's
   projection prelude; loses three's PBR for the un-effected look)?
6. **Mobile budget.** Set a default tile-cache budget and `errorTarget` per
   device class, and decide whether docs examples use PLATEAU's `no_texture`
   tilesets.
7. **Ground.** Ship `ground: auto | <m> | terrain`, with no geoid model (versus
   maplibre-gl-three's EGM96 grid, 1.19 MiB by default)? And 7b: leave hiding a basemap's
   extrusions to the document?
8. **Floor.** maplibre-gl ≥ 5.24 for 3D Tiles (the same as the globe floor),
   with absence declared on 4.x?
9. **Terrain × tiles.** A pending cell in 0.12, declared as absence?
10. **Key naming.** Use `google-maps-key` / `googleMapsKey` /
    `PUBLIC_GOOGLE_MAPS_KEY`, and decide whether one `--include-key` covers
    every provider key.
11. **Package.** Create `@maplibre-yaml/3d-tiles` as a new package (Option B),
    or fold it into `@maplibre-yaml/effects`? It is not an effect, so a
    separate package is recommended.

---

## Appendix: how the numbers were taken

- **Page runs:** headless Chromium (Playwright's) with
  `--use-gl=swiftshader --enable-unsafe-swiftshader --enable-precise-memory-info`,
  1280×800, against `VERIFY_PORT=4321 node e2e/server.mjs`. The HUD numbers
  are read from `window.__tiles` after 25–45 s, and transfer comes from CDP
  `Network.loadingFinished.encodedDataLength`.
- **Bundle sizes:** a scratch `npm install three@0.188.0
  3d-tiles-renderer@0.5.5 @deck.gl/{core,mapbox,geo-layers,mesh-layers,layers,extensions}@9.4.3
  @loaders.gl/{core,3d-tiles}@4 esbuild@0.25`, then esbuild `--bundle --minify
  --format=esm` over the spike's `three-layer.js` and a deck entry
  (`MapboxOverlay`, `Tile3DLayer`, `Matrix4`). Compression is gzip -9 and
  brotli q11.
- **Globe check:** `tiles.debugProject(lng, lat)`, the last frame's matrices
  applied to a geodetic point, compared with `map.project()` at z6, z11,
  z11.9 and z14 on `?projection=globe`.
- **Versions:** maplibre-gl 6.12.0 (the repo's), three 0.188.0,
  3d-tiles-renderer 0.5.5, deck.gl 9.4.3 and 10.0.0, maplibre-gl-three 3.1.0
  (read, not used).
