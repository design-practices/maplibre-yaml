# Effects demo + browser fixture (`@maplibre-yaml/effects`, experimental)

`index.html` is both the demo and the fixture `e2e/effects.spec.ts` drives
(demos-as-regression-tests): the crosshatch and blueprint classics over the
vendored lower-Manhattan tile fixture, with the `tonal-hatch` / `blueprint`
effects attached by `<ml-map>` once `@maplibre-yaml/effects/register` is
loaded.

```bash
pnpm --filter @maplibre-yaml/core build && pnpm --filter @maplibre-yaml/effects build
pnpm verify:serve            # or VERIFY_PORT=4201 pnpm verify:serve
open http://localhost:4174/examples/verification/effects/index.html
```

Query params: `doc=crosshatch|blueprint|heights|sun|pulse|attributes|overture` (`sun`: a 40 m
block under `light.sun`, painted by its `i.lit` — e2e/effects-sun.spec.ts
moves the light and reads each face; `pulse`: an animated effect that
pauses in a hidden tab, off screen and under reduced motion; `attributes`:
straight down on a z14 tile edge with `?probe=feature|height|edge|attr|camera|additive|additive-opaque`
swapping in a debug effect for `i.feature`, `i.edge`, `i.attr`, `i.camera` and `blend`,
`?bind=bad` a binding that doesn't compile, `?extras=1` a raster and an icon layer drawn
before the effect (`?extras=2` also a foreign WebGL custom layer that leaves the
unpack state dirty) — e2e/effects-attributes.spec.ts;
`overture`: Overture-shaped GeoJSON buildings with `promoteId: id`, `?promote=0`
without it; `park`: the
fills backend — a procedural `canopy` inside a GeoJSON park laid over a tile
corner, probed by e2e/effects-fills.spec.ts; `fills`: `canopy` and an
animated `ripple` on the OpenMapTiles fixture's parks and water; `lines`: the
line backend — GeoJSON lines across two tile seams and a zigzag, probed by
e2e/effects-lines.spec.ts with `line-solid`, `line-glow` (additive),
`line-along` (`i.along`/`i.across` as colour) and `line-pulse` (animated);
`roads`: the fixture's roads, for the S3 stroke-parity check), `effect=<json>`
(replace every layer's effect block, e.g. `{"type":"fill-world"}`), `paint=<json>` (merged into
every effect layer's paint), `fx=0` (no effects package: the
static fallback), `tiles=live` (OpenFreeMap instead of the fixture), and
`z`, `b`, `p`, `lng`, `lat` camera overrides. `doc=screen` is the screen
backend's scene (a dark ground, two opaque patches, a bright lamp, a
flat-ink block and a label with real glyphs); `screen=bloom,grain` adds
screen passes to any document, `before=<layer>` runs them below that layer,
`aa=1` turns on antialiasing and `webgl=1` forces a WebGL1 context on
maplibre-gl 5 (the screen backend's absence path) — e2e/effects-screen.spec.ts
drives these, and `story.html?screen=invert` (a scrollytelling story whose
root `screen:` runs over its map). The HUD switches documents and
effect on/off, shows fps, and runs the tour (rotate 360°, zoom out to z14,
in to z17.5).

`index.html?shadows=<opacity>` adds ground shadows to any document (the
`e2e/effects-perf.spec.ts` shadows case).

## Ground shadows: `shadows.html`

The demo and fixture for `lighting.shadows` (ml-3mwb U7,
`e2e/effects-shadows.spec.ts`). Its seam scene has synthetic GeoJSON blocks
on a flat warm ground. Two blocks straddle z16 tile edges, and two cast
shadows that overlap. The page is hermetic. PASS = each block casts one
hard-edged, even, blue-grey shadow north-west, away from a south-east sun.
The shadow doesn't darken along a tile edge or where two shadows overlap.

Query params: `scene=seam|crosshatch`, `shadows=0` (no `lighting:`),
`opacity=0–1`, `az`/`alt` (the sun, degrees), `time=1` (the sun follows a
`type: time` parameter, with `controls.playback`: step the hour and the
shadows swing round), `layers=1` (a plain extrusion casts through
`shadows.layers`), `failfb=1` (the absence path), `fx=0`.

## Assets and attribution

| File | Source |
|---|---|
| `crosshatch/hatch-atlas.png` | tangrams/blocks `filter/imgs/hatch.png` — the 3×3 tonal hatch atlas (MIT), verbatim |
| `crosshatch/earth.png`, `landuse.png` | `mlym bake crosshatch` from tangrams/tangram-sandbox `styles/imgs/hatch_0.png` / `hatch_2.png` (crosshatch style by @patriciogv, 2015, MIT): ink-on-paper, pre-filtered for un-mipmapped sampling (same files as `docs/public/classics/crosshatch/`) |
| `crosshatch/water.png` | baked from tangram-sandbox `styles/imgs/normal-0031.jpg` lit under the crosshatch style's fixed lights |
| `blueprint/grid.png` | generated drafting grid |
| `../data/omt/` | OpenStreetMap data (ODbL), see its README |

`mlym bake crosshatch --out examples/verification/effects/crosshatch`
regenerates the baked files (`packages/cli/src/lib/bake.ts`).
