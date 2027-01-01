<!--
Draft for safwat-halaby/maplibre-gl-three. A NEW ISSUE: the repository had no issues and no
pull requests at all when this was drafted (2027-01-01), so there is no thread to join. See
notes.md for the command. Title:

  3D Tiles below z12 on the globe, grounding without terrain, Google tiles, memory budgets: would you take them?

Everything below the line is the body. Written for Safwat Halaby (@safwat-halaby), the maintainer.
-->

Hi Safwat,

I maintain [maplibre-yaml](https://github.com/design-practices/maplibre-yaml), which builds MapLibre maps from YAML documents. We draw OGC 3D Tiles with 3DTilesRendererJS in a MapLibre custom layer. For the camera we use your `MapCameraSync` decomposition (MIT, credited in our source and README). We recently decided not to publish our renderer as another standalone MapLibre 3D Tiles plugin: maplibre-gl-three is the one MapLibre's own examples use, and a second one would only confuse people. We'd like to offer you the parts that ours does and yours doesn't. I'm asking before sending any pull request, because some of it may not fit your "thin wrapper" design.

### What we built (MIT)

**1. Drawing on the globe below about z12, including during the transition.** `ThreeLayerImpl.render` returns when `defaultProjectionData.projectionTransition > 0`, so on a globe map the tiles are not drawn or updated below about z12. `features.md` lists this as a known issue, and the 3.0.0 changelog explains why: drawing there with the Mercator transform would put the scene in the wrong place. We draw those frames through MapLibre's own unit sphere:

- On the `globe` shader variant, the anchor's east/north/up metres map onto the sphere. MapLibre's convention is `x = sin(lng)·cos(lat), y = sin(lat), z = cos(lng)·cos(lat)`, scaled by `1 / 6371008.8`. See [`enuToGlobe` in geo.ts](https://github.com/design-practices/maplibre-yaml/blob/main/packages/3d-tiles/src/geo.ts).
- That result is multiplied by `mainMatrix`, as on Mercator. We pick the transform per frame from `args.shaderData.variantName`.
- We re-anchor at the map centre on every frame (ECEF → ENU, in float64), so float32 jitter stays out at street zoom. I don't know whether this bears on the zoom-out drift listed in `features.md`, and I haven't tested it.

Measured on the demo below (headless Chromium), comparing the last frame's matrices with `map.project()` for the same lng/lat:

| Zoom | `projectionTransition` | Map centre | 5 km away |
|---|---|---|---|
| 6 | 1 | 0 px | 0.01 px |
| 11 | 1 | 0 px | 0.31 px |
| 11.9 | 0.1 | 0 px | 0.58 px |

Limits, plainly:

- The sphere is a local approximation. Our earlier spike measured 5–8 px about 1° from the anchor, which was off-screen at those zooms.
- While `0 < projectionTransition < 1`, MapLibre blends each vertex in its `projectTile` prelude, and three.js materials don't run that code. So the mesh draws with the sphere matrix and slides slightly against the basemap until the transition ends. A `ShaderMaterial` route could remove this; we haven't built it.
- A planet-spanning tileset at low zoom would need an anchor per tile. We draw it from the view centre, so the error grows toward the edges.

In your code this would be a second transform beside the Web Mercator one, selected by variant, and the early return would be removed.

**2. Grounding without terrain or a datum file.** Your [heights and datums](https://maplibre-gl-three.readthedocs.io/latest/principles/#heights-and-datums) page describes two cases:

- With terrain, the EGM96 grid gives automatic alignment. That is the right tool there, and we are not suggesting you replace it.
- Without terrain, you say to disable the datum and offset by hand.

We automate the second case. `ground: auto` takes the lowest ellipsoidal height of the root bounding volume and draws it at MapLibre's 0: 297.3 m for the AGI tileset, 53 m for PLATEAU Shinjuku. It needs no datum fetch (your default grid is 1.19 MiB, or 6.25 MiB for the 5-arcminute one) and no geotiff or proj4 on the page. Tilesets that span the planet (Google's) have no single lowest point. For those, the height is measured under the map centre:

- from the mesh (the lowest of five rays), or from the deepest bounding volume the centre crosses;
- each measurement carries its error: the hit tile's `geometricError`, or half the volume's height;
- a measurement is used only when its error is small relative to the camera distance;
- the height is measured again after the centre moves 10 km.

Without that error bound, a coarse level of detail sags kilometres under the surface, and grounding on it lifted the fine tiles out of view. It could be an opt-in beside `verticalDatum`, for example `offset: 'auto'`. ([scene.ts](https://github.com/design-practices/maplibre-yaml/blob/main/packages/3d-tiles/src/scene.ts), search "ground".)

**3. Google Photorealistic 3D Tiles.** Most of this is 3DTilesRendererJS's `GoogleCloudAuthPlugin` (`autoRefreshToken`, `useRecommendedSettings`). Our part is the glue and a reading of Google's terms:

- The key is sent only to Google's host and never written into a message or the console.
- The attribution line is live: `getAttributions()` is split on `;`, duplicates are removed, entries are sorted by how often they occur, and the line refreshes at most every 500 ms. It goes in a "Google Maps" block separate from MapLibre's attribution control.
- A document that pairs Google tiles with a non-Google basemap is refused, because Terms of Service 3.2.3(e) has no exception for Map Tiles.
- Tiles are cached only as their response headers allow, with no prefetch.

Given your design philosophy, this may suit a documented recipe on top of `getTilesRenderer()` better than library code. Our browser tests run it against a stand-in for `tile.googleapis.com`; the demo below doesn't use Google and contains no key.

**4. Memory budgets by device class.** `TilesRenderer` currently runs on its defaults (only `maxDepth` and `preprocessURL` are exposed). We measured PLATEAU's textured LOD2 at a 469 MB tile cache at the renderer's defaults. iOS kills a tab at a combined JS and GPU budget of a few hundred MB. A 128 MB cap starved the view down to the root tile. So we set two budgets ([budget.ts](https://github.com/design-practices/maplibre-yaml/blob/main/packages/3d-tiles/src/budget.ts)):

| Device | How it's detected | `errorTarget` | `lruCache` | Max tiles |
|---|---|---|---|---|
| Desktop | everything else | 16 | 300–400 MB | 2,000 |
| Phone or tablet | a coarse pointer with a short side under 1,024 px, or `deviceMemory` of 4 GB or less | 24 | 96–160 MB | 600 |

These are from desktop measurements; we have not yet profiled a real phone. The smallest upstream form is a passthrough for `errorTarget` and the `lruCache` sizes in `tilesRendererOptions`; a device-aware default is a further step you may not want.

### What is yours and what is new

- **Adapted from maplibre-gl-three (MIT):** the camera decomposition (`MapCameraSync`, `src/library/helpers/mapCamera.ts`), credited in [scene.ts](https://github.com/design-practices/maplibre-yaml/blob/main/packages/3d-tiles/src/scene.ts) and in [our README](https://github.com/design-practices/maplibre-yaml/tree/main/packages/3d-tiles#readme).
- **New, written for maplibre-yaml (MIT):**
  - the globe transform and the per-frame re-anchor;
  - the grounding;
  - the Google glue and the terms reading;
  - the budgets.
- **Not yours to care about:** the rest of our package is specific to maplibre-yaml (the YAML vocabulary, fallbacks, a plugin registry, a shading hook) and stays with us.
- **Sources:**
  - the package: [packages/3d-tiles](https://github.com/design-practices/maplibre-yaml/tree/main/packages/3d-tiles);
  - the spike with the measurements: [docs/brainstorms/2026-12-29-3d-tiles-spike.md](https://github.com/design-practices/maplibre-yaml/blob/main/docs/brainstorms/2026-12-29-3d-tiles-spike.md).

### Demo

[demo/index.html](https://github.com/design-practices/maplibre-yaml/tree/main/docs/upstream/maplibre-gl-three/demo) puts the two side by side with their cameras linked:

- **Left:** your 3.1.0 from jsDelivr, set up as in your README (default datum, the README's `up: -234` offset for AGI), on three 0.187.0 and 3d-tiles-renderer 0.5.4.
- **Right:** ours, built from our repository (not yet on npm), on three 0.188.0 and 3d-tiles-renderer 0.5.5.
- **Both:** maplibre-gl 6.20.0, the OpenFreeMap positron basemap, and the globe projection.

`verify.mjs` next to the page renders it headless, and the screenshots beside it are its output (2027-01-01):

| View | Yours | Ours |
|---|---|---|
| AGI HQ, globe, z11.5 (transition 0.5) | not drawn: 0 tileset updates | drawn |
| AGI HQ, globe, z11.9 (transition 0.1) | not drawn | drawn |
| PLATEAU Shinjuku `no_texture`, globe, z11.8 (transition 0.2) | not drawn | drawn: 24 tiles |
| AGI HQ, globe, z16 (Mercator variant) | drawn | drawn |

At z16 both libraries draw, with two differences:

- **Height.** On this basemap without terrain, your README's offset (tuned for terrain) leaves the mesh about 100 m above the ground, as your docs say it would.
- **Refinement.** The two refine at different rates: 4 visible tiles against our 1 at z16, 21 against 15 at z17, 4 against 26 at z18. The meshes sit at different heights, so the camera distances differ and this is not a like-for-like comparison. I'm not making a claim either way.

### Cesium ecosystem grants

Cesium runs [ecosystem grants](https://cesium.com/cesium-ecosystem-grants/) for work that grows the 3D Tiles ecosystem. A maintained MapLibre integration that draws on the globe may fit. If you're interested, I'd be glad to help with an application, whether or not any of this lands.

### The question

Would you take any of this, and in what shape? If you would, I'd send small pull requests in your conventions (vitest, TypeDoc, the mkdocs pages, changelog entries), in this order:

1. The globe transform and removing the early return. This is the smallest piece and the most visible.
2. `offset: 'auto'` grounding.
3. A passthrough for the budget options.
4. Google, as a documented recipe or as code, whichever you prefer.

If not, that's fine too: we keep our adapter, it keeps crediting your camera sync, and it was still worth asking.

*Disclosure: the code and this write-up were produced with AI assistance. I have reviewed both and can defend them in review.*
