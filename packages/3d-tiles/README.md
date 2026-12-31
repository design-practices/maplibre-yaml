# @maplibre-yaml/3d-tiles

> **Experimental.** The API may change in a minor release. Pin the version.
> The package name is provisional and may change in a later release.
> **Not published to npm yet.** It will be published under its final name when
> the packages move to their new namespace; until then, build it from this
> repository. The commands below are how it will be used once published.

Draws OGC 3D Tiles in [maplibre-yaml](https://docs.maplibre-yaml.org) maps.
A document declares a `3d-tiles` source and layer: any tileset by `url:`, or
Google Photorealistic 3D Tiles by `provider: google`. This package draws them
with [three.js](https://threejs.org) and
[3DTilesRendererJS](https://github.com/NASA-AMMOS/3DTilesRendererJS). It draws
in a MapLibre custom layer that shares MapLibre's WebGL context and depth
buffer, so the mesh and your `fill-extrusion` layers hide each other correctly.
It draws on Mercator and on the globe.

Without this package, or on maplibre-gl older than 5.24, the layer's
`fallback:` is drawn instead, and the map shows one notice that says why.

## Use

```bash
npm install @maplibre-yaml/core @maplibre-yaml/3d-tiles maplibre-gl@^6 three@~0.188.0 3d-tiles-renderer@~0.5.5
```

```js
import "@maplibre-yaml/core/register";
import "@maplibre-yaml/3d-tiles/register"; // draws every <ml-map>'s 3d-tiles layers
```

three.js and 3d-tiles-renderer are peer dependencies, and so is
`@maplibre-yaml/core` 0.13 or later (optional): this package registers
through core's plugin slot, which core 0.12 does not read, so update the two
together. This package's code is about 4 KB gzip. three.js and 3d-tiles-renderer load the first time a map
draws a tileset, not when the page loads.

### From a CDN (no bundler)

Add three.js and 3d-tiles-renderer to the import map, next to maplibre-gl:

```html
<link rel="stylesheet" href="https://unpkg.com/maplibre-gl@6/dist/maplibre-gl.css" />
<script type="importmap">
  {
    "imports": {
      "maplibre-gl": "https://unpkg.com/maplibre-gl@6/dist/maplibre-gl.mjs",
      "three": "https://cdn.jsdelivr.net/npm/three@0.188.0/build/three.module.js",
      "three/addons/": "https://cdn.jsdelivr.net/npm/three@0.188.0/examples/jsm/",
      "3d-tiles-renderer": "https://cdn.jsdelivr.net/npm/3d-tiles-renderer@0.5.5/build/index.js",
      "3d-tiles-renderer/plugins": "https://cdn.jsdelivr.net/npm/3d-tiles-renderer@0.5.5/build/index.plugins.js"
    }
  }
</script>
<script type="module" src="https://unpkg.com/@maplibre-yaml/core@0.12/register.js"></script>
<script type="module" src="https://unpkg.com/@maplibre-yaml/3d-tiles@0.1/register.js"></script>

<ml-map style="display: block; height: 500px">
  <script type="text/yaml">
    type: map
    id: shinjuku
    config:
      center: [139.6932, 35.6875]
      zoom: 15.8
      pitch: 60
      mapStyle: https://tiles.openfreemap.org/styles/positron
    sources:
      shinjuku:
        type: 3d-tiles
        url: https://assets.cms.plateau.reearth.io/assets/60/2ddca9-285f-422c-b8e6-70661dfc6d49/13104_shinjuku-ku_pref_2025_citygml_1_op_bldg_3dtiles_13104_shinjuku-ku_lod2_no_texture/tileset.json
        attribution: "出典：国土交通省 PLATEAU"
    layers:
      - id: shinjuku
        type: 3d-tiles
        source: shinjuku
  </script>
</ml-map>
```

Draco-compressed tilesets load three.js's Draco decoder from the folder next
to the `three` your import map names (`examples/jsm/libs/draco/gltf/`). With a
bundler there is no import map, so the decoder loads from jsDelivr's copy of
your three.js version. To serve it yourself, pass its location:

```js
import { installTilesHost } from "@maplibre-yaml/3d-tiles";
installTilesHost({ dracoDecoderPath: "/draco/" }); // instead of the register import
```

## What it draws

- **`ground:`** 3D Tiles heights are measured from the ellipsoid, and
  MapLibre's ground is height 0. `auto` (the default) puts the tileset's
  lowest bounding height at MapLibre's ground. A tileset that spans the planet
  (Google's) has no single lowest point. For those, `auto` uses the mesh height
  under the map's centre, and measures again after the centre moves 10 km. A
  number is the ellipsoidal height, in metres, to draw at MapLibre's ground.
  There is no geoid model. To hide a basemap's own buildings under a city
  tileset, edit your document; this package doesn't hide them.
- **Paint:** `3d-tiles-opacity` (0–1) and `3d-tiles-color`, a colour
  multiplied into the mesh. **`visible:`**, `minzoom` and `maxzoom` work as on
  any layer.
- **Lighting:** the mesh is lit from the map's `light`, the same sun the
  effects package uses.
- **Effects:** with `@maplibre-yaml/effects` on the page, an `effect:` on the
  layer shades the mesh — the same registered effect that shades fills, lines
  and extrusions ("Writing effects" in the docs: 3D Tiles meshes). The effect
  is applied to three.js's own tile materials (`onBeforeCompile`), which is
  why the `three` peer is pinned to one minor. A tileset without normals
  (Google's) reads faceted normals; `i.feature` hashes a feature's batch-table
  or property-table row; `i.uv` reads its neutral value.
- **Globe:** on the globe the mesh is placed on MapLibre's sphere. Near the
  centre it is within a pixel of where MapLibre draws the same point; 100 km
  out, the error is a few pixels. While the map changes between globe and
  Mercator, the mesh slides slightly against the basemap until the change
  finishes. Planet-scale tilesets (Google below about zoom 6) are drawn from
  the view's centre, with that error growing toward the edges.
- **Memory:** phones and tablets get a smaller tile cache (160 MB) and fewer,
  coarser tiles (`errorTarget` 24). Desktops get 3DTilesRendererJS's defaults
  (400 MB, 16). Untextured city tilesets, such as PLATEAU's `no_texture`, suit
  phones. Pass `budget` to `installTilesHost` to change these limits.
- **Attribution:** a tileset's `attribution:` goes in MapLibre's attribution
  control.
- **A lost WebGL context:** the layer is put back where it was.

## Google Photorealistic 3D Tiles

```yaml
config:
  # Google is the basemap: an inline style with no sources, only a colour.
  mapStyle: { version: 8, sources: {}, layers: [{ id: bg, type: background, paint: { background-color: "#000" } }] }
sources:
  photoreal:
    type: 3d-tiles
    provider: google
layers:
  - id: photoreal
    type: 3d-tiles
    source: photoreal
```

Put your Map Tiles API key on the page: `<ml-map google-maps-key="…">`, or
`googleMapsKey` on the Astro components. Restrict the key to the Map Tiles API
and your site, and set a quota. Google's terms set these rules:

- **Google is the basemap.** Google's content may not be shown with or near a
  non-Google map (Terms of Service 3.2.3(e)), so a document with
  `provider: google` and a basemap that draws anything is refused. Your own
  data layers on top are allowed.
- **Attribution.** The map shows "Google Maps" and the copyright line of the
  tiles in view, sorted by how often each appears, in their own block in the
  bottom-left corner.
- **No caching or export.** Tiles are cached only as their response headers
  allow, with no prefetch. 3DTilesRendererJS's `GoogleCloudAuthPlugin`
  handles the session, and requests a new root tileset when Google ends one.
  The key is never written into a message.

## Compatibility

- maplibre-gl 5.24 or later (5.x or 6.x), with WebGL2.
- three.js r188 (`~0.188.0`) and 3d-tiles-renderer `~0.5.5`. Upgrading
  three.js can break the package, so the range is pinned to the tested
  versions.
- Works only with `@maplibre-yaml/core`, which owns the `3d-tiles` source and
  layer.

### How it registers with core

Since core 0.13 the register import goes through core's **plugin slot**: one
realm-global registry (`globalThis[Symbol.for("@maplibre-yaml/plugins")]`)
that every optional package registers in, with a list per kind and an
integer protocol per kind that core checks. This package registers a
plugin of kind `"tiles"` at **protocol 1** whose `impl` is the tiles host
(`apiVersion: 1`), declaring that it understands document versions 1 and 2.
A core that accepts a different protocol says so once on the console and
draws each `3d-tiles` layer's `fallback:` as it does without the renderer.
The package's imports from core are types only; it writes the slot's shape
directly, in whichever order the page loads the two.

Core 0.12 read a key of its own (`Symbol.for("@maplibre-yaml/3d-tiles-host")`)
and does not see this registration: update core alongside this package.
Core 0.13 still reads that key for one minor, so a renderer from 0.12
draws on a new core; that fallback goes in 0.14.

The camera sync follows maplibre-gl-three's `MapCameraSync` (MIT).

## License

MIT
