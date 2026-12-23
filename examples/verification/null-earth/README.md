# null.earth replica (beads ml-nb1.1 spike, ml-nb1.2 grid source, ml-nb1.3 flow and field layers, ml-nb1.4 time)

A globe of GFS wind particles over 2 m temperature after
[earth.nullschool.net](https://earth.nullschool.net), stepping through three
forecast hours — declared in `null-earth.yaml`. The particles, the overlay
and the time stepping are the library's (`type: flow`, `type: field`, a
`type: time` parameter and `controls.playback`); the page's JavaScript is
the readout under the pointer and the colour bar, which have no key yet
(bead ml-nb1.5). It is the demo and the regression test at once:
`e2e/null-earth.spec.ts` drives it on maplibre-gl 5 and 6,
`e2e/flow-field-absence.spec.ts` on every leg (on 4.x, where the two layers
are declared absent), and `e2e/flow-perf.spec.ts` measures it. The flat
demo of a grid source and of what a student sees when one doesn't load is
`examples/verification/grid-sources.html` (`e2e/grid-sources.spec.ts`).

## What is YAML, what is JS

| piece | where | how |
|---|---|---|
| globe, sky and atmosphere, Natural Earth coastlines and lakes, the globe/mercator toggle | `null-earth.yaml` | the library's own keys |
| the two data fields | `null-earth.yaml`, `sources:` | `type: grid` sources (`encoding: rg-uv` for u/v in the red and green bytes, `scalar-r` for the temperature in the red byte), with `grid:` node geometry, `range:`, `units:` and a `nodata:` rule each; core fetches and decodes each PNG once |
| the temperature overlay | `null-earth.yaml`, layer `temp-field` | `type: field` under the coastlines: `field-color` is null.earth's temperature scale as an `interpolate` ramp over `["field-value"]` in kelvin, `field-opacity: 0.55` |
| the wind particles | `null-earth.yaml`, layer `wind-flow` | `type: flow` on top: `flow-count`, `flow-trail`, `flow-size`, `flow-max-age`, and `flow-color` as a ramp over `["flow-speed"]` in m/s |
| the forecast hour | `null-earth.yaml`, `state:` + `parameters:` | a `type: time` parameter, `time`, over `f000`, `f003`, `f006` with a label each; both source URLs carry `{time}`, so one state write retargets both (one `state:change`; the document keeps the template). The next frame is prefetched, and the old fields keep drawing and answering until the new frame is decoded |
| play, pause, step, speed | `null-earth.yaml`, `controls.playback` | `parameter: time`, `loop: true`; playback waits for each frame before the next step |
| the panel: the hour as a dropdown, "Temperature" and "Wind" checkboxes | `null-earth.yaml` | from `parameters:` and the layers' `label:` |
| sampling, the date-line wrap, no-data | core | `el.getGrid(id).sample(lngLat)`: bilinear over the four nodes, wrapping in longitude, `null` where a node has no data |
| the readout (wind speed and direction, temperature) | `index.html` | a few lines over the two samples — speed and direction from `{ u, v }`, °C from kelvin; it follows `ml-map:source-loaded` |
| the colour bar | `index.html` | drawn from the `temp-field` layer's own `field-color` stops, read from `el.getDocument()` |

What `index.html` exposes for the specs (`window.__nullEarth`): `el`, `map`,
`fields()` (the two fields as decoded now), `readout(lngLat)`, `pin(lngLat)`.

The flow and field layers need maplibre-gl 5 or later; on 4.x each is
skipped with one warning naming the floor and the rest of the page —
coastlines, the grid sources, the readout and the time control — works.
On 5.x the globe/mercator transition pops instead of easing (MapLibre
#8169, fixed in 6.4.1).

```bash
pnpm --filter @maplibre-yaml/core build
node e2e/server.mjs            # http://localhost:4174
# open /examples/verification/null-earth/index.html
```

## Data

`data/` holds three forecast hours of NOAA GFS 10 m wind and 2 m temperature
at 1° (about 150 KB a frame), baked by `tools/gfs-to-grid.py`, which reads
only the GRIB2 records it needs from NOAA's public bucket on AWS Open Data by
byte range and needs no system GDAL or wgrib2:

```bash
cd examples/verification/null-earth
uv run tools/gfs-to-grid.py --date 20261114 --cycle 00 --hours 0 3 6 --res 1p00 --out data
```

The files are named `<run>-f<hour>-<field>.png`; the `f<hour>` part is
the time parameter's value. To add an hour, bake it and add its value and
label to `parameters.time` in `null-earth.yaml` (another run date means
changing the fixed `2026111400` part of both URLs). Nothing reads
`manifest.json` at run time; it records what the converter wrote.

Encodings (`data/manifest.json` carries the exact ranges and bounds):

| file | channels | range |
|---|---|---|
| `*-wind-10m.png` | R = u, G = v, B = 255, A = 255 | u, v over −40..40 m/s |
| `*-temp-2m.png` | R = temperature, G = B = 0 | 193..328 K |

The blue channel is the no-data flag, with opposite conventions per file:
B < 128 marks a wind cell with no data, B > 153 a temperature cell — the
conventions the converter writes, declared to core as each source's
`nodata:` rule (`{ channel: b, below: 128 }` and `{ channel: b, above: 153 }`
in `null-earth.yaml`).

Pixel centres sit on the 1° grid nodes, so the image bounds extend half a
cell past ±180° / ±90°. Longitudes are rolled from GFS's 0..359 to −180..179.
The YAML declares that as node geometry, `grid: { nx: 360, ny: 181, lo1:
-180, la1: 90, dx: 1, dy: 1 }` (the manifest's `grid`); core infers that the
grid wraps from the 360 columns spanning the globe.

GFS is a US government work (public domain). Natural Earth coastlines and
lakes (110m) are public domain.
