# @maplibre-yaml/effects

> **Experimental.** The API may change in a minor release. Pin the version.

Shader effects for [maplibre-yaml](https://docs.maplibre-yaml.org) maps. An
effect is a named, parameterized shader that enhances an ordinary
`fill-extrusion` layer: the YAML names it, page JavaScript registers it, and
documents never carry GLSL. The layer stays a complete static layer and is the
effect's fallback: it renders as written without this package, where an
effect can't run (3D terrain, a globe on maplibre-gl older than 5.24,
maplibre-gl 4), and in
`emit` output.

Built in: **`tonal-hatch`** (the Mapzen/Tangram crosshatch: pen-stroke density
follows the light on each face) and **`blueprint`** (a drafting grid measured
in metres). Screen passes over the whole drawn frame, listed under a
document's `runtime.screen` (v1 `screen:`): **`bloom`**, **`grain`**,
**`vignette`**, **`palette`** (a fixed palette with ordered dither),
**`edges`** (colour-difference outlines) and **`pixelate`** (square pixels,
nearest neighbour). Any number param can be a MapLibre zoom expression
(`["interpolate", ["linear"], ["zoom"], 12, 1, 13, 2]`, or `["step", ["zoom"],
…]`), re-read every frame. They need maplibre-gl 5 and WebGL2,
load their GL code as a separate file (`backends/screen.js`), and are dropped
on export.

Backends: `backends.extrusions` (`fill-extrusion` layers), `backends.fills`
(`fill` layers) and `backends.lines` (`line` layers: `i.along`, metres along
the line and continuous across tile seams, and `i.across`, −1 … +1 across the
stroke — datastreams and streaks) and `backends.tiles` (`3d-tiles` layers: the
mesh @maplibre-yaml/3d-tiles draws, maplibre-gl 5.24+). The fill, line and 3D
Tiles backends load their code on first use (`backends/fills.js`,
`backends/lines.js`, `backends/tiles.js`); the 3D Tiles one carries no
three.js — it hands the assembled effect to the mesh's renderer.

## Use

```bash
npm install @maplibre-yaml/core @maplibre-yaml/effects maplibre-gl@^6
```

Needs `@maplibre-yaml/core` 0.13 or later (declared as an optional peer
dependency): this package registers through core's plugin slot, which an
older core does not read. Update the two together.

In your entry file (Vite shown):

```js
import { setWorkerUrl } from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import "@maplibre-yaml/core/register";
import "@maplibre-yaml/effects/register"; // built-ins + the <ml-map> hook
import "maplibre-gl/dist/maplibre-gl.css";

setWorkerUrl(workerUrl);
```

The `setWorkerUrl` lines are maplibre-gl 6's bundler setup; on maplibre-gl 5,
leave them out.

Then put `effect:` on a `fill-extrusion` layer. `type` names the effect;
every other key is a param:

```yaml
type: map
id: blueprint
config:
  center: [-74.0118, 40.7075]
  zoom: 15.9
  pitch: 60
  # a basemap with no 3D buildings of its own, so only `buildings` draws them
  mapStyle: "https://basemaps.cartocdn.com/gl/positron-gl-style/style.json"
sources:
  omt:
    type: vector
    url: "https://tiles.openfreemap.org/planet"
layers:
  - id: buildings
    type: fill-extrusion
    source: omt
    source-layer: building
    paint:
      fill-extrusion-color: "#1a56b0"
      fill-extrusion-height: ["coalesce", ["get", "render_height"], 10]
    effect:
      type: blueprint
      grid: 4
```

## Your own effect

```ts
import { registerEffect, backends, z } from "@maplibre-yaml/effects";

registerEffect({
  type: "ink-wash",
  backend: backends.extrusions,
  params: z.object({ color: z.string().default("#223344") }),
  uniforms: (p) => ({ u_color: p.color }),
  fragment: `vec4 effect_color(EffectInput i) { return vec4(u_color * (0.5 + 0.5 * i.diffuse), 1.0); }`,
  fallback: (_params, layer) => layer, // export: ship the static layer (null = doesn't export)
});
```

## Compatibility

- maplibre-gl 5 or 6 (`>= 6.4.1`) with WebGL2; mercator projection only;
  vector-tile (MVT) or GeoJSON sources. Elsewhere the static layer renders.
- Heights come from the layer's own `fill-extrusion-height` / `-base`
  expressions, evaluated in a module worker (`mesh-worker.js`, emitted
  by Vite and webpack 5).
- Hooks into `<ml-map>` from `@maplibre-yaml/core`; `attachEffects(map, …)`
  applies effects to a plain maplibre-gl map rendering an exported style.

### How it registers with core

Since core 0.13 the register import goes through core's **plugin slot**: one
realm-global registry (`globalThis[Symbol.for("@maplibre-yaml/plugins")]`)
that every optional package registers in, with a list per kind and an
integer protocol per kind that core checks. This package registers a
plugin of kind `"effects"` at **protocol 1** whose `impl` is the effects
host (`apiVersion: 1`), declaring that it understands document versions 1
and 2. A core that accepts a different protocol says so once on the
console and renders the document as if effects were not loaded (static
layers, one warning), never a broken map. The package imports nothing from
core at runtime; it writes the slot's shape directly, and a test diffs that
copy against core's declaration.

A core before 0.13 read a key of its own (`Symbol.for("@maplibre-yaml/effects-host")`)
and does not see this registration: update core alongside this package.
Core 0.13 still reads that key for one minor, so an effects package from
before the slot attaches on a new core; that fallback goes in 0.14.

The full guide covers the `EffectInput` struct, GLSL helpers, export, loading
from a CDN and the backend's limits:
[Effects (experimental)](https://docs.maplibre-yaml.org/guides/effects/).
Live examples: [Crosshatch](https://docs.maplibre-yaml.org/examples/gallery/crosshatch/)
and [Blueprint](https://docs.maplibre-yaml.org/examples/gallery/blueprint/).

The crosshatch look follows Tangram's `styles/crosshatch.yaml`
(tangrams/tangram-sandbox) and the tangrams/blocks hatch filter, both MIT.

## License

MIT
