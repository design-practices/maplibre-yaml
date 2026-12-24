# Large-vector bench (ml-37r.18)

Harness behind `docs/plans/2026-12-24-002-perf-large-vector-plan.md`: how long a
large GeoJSON or FlatGeobuf `url:` takes to draw, what it blocks on the main
thread, and what memory it keeps, for core today against plain MapLibre and
against prototypes of the plan's fixes. **No product code lives here**; the
prototypes under `proto/` exist only to get go/no-go numbers before the plan's
units are built. Data is generated or downloaded into a directory outside the
repo and is never committed.

| File | What it is |
|---|---|
| `generate.mjs` | Synthetic parcels: N polygons (5–8 vertices, 6 PLUTO-named properties, ~370 B a feature) as GeoJSON (+ `.gz`), FlatGeobuf (`flatgeobuf`'s `serialize`, no index) and, with `--fgb-index`, an indexed FlatGeobuf rewritten by GDAL in docker |
| `pluto.py` | MapPLUTO 26v2 → the PLUTO bench's slim citywide GeoJSON (+ `.gz`) and indexed FlatGeobuf (the recipe of the PLUTO plan's appendix) |
| `run.mjs` | The runner: a fresh Chromium per run, CDP + `/proc` measurements, results as JSON lines |
| `summarize.mjs` | Medians per (leg, data, variant) from the JSON lines, as a Markdown table |
| `pages/bench.html`, `pages/bench.mjs` | The page every variant loads |
| `proto/main.mjs`, `proto/worker.mjs`, `proto/split.mjs` | Variant D: worker tiling outside the library (fetch → bytes to a worker → streaming FeatureCollection split → `@maplibre/geojson-vt` → `@maplibre/vt-pbf` → `addProtocol` vector source) |
| `proto/fgb-worker.mjs` | Variant E: FlatGeobuf read by view in a worker |

The MapLibre behaviour spike is a browser check, not part of this folder:
`e2e/maplibre-url-probe.spec.ts` with `examples/verification/data/maplibre-url-probe.html`.

## Variants

| | Page does | Stands for |
|---|---|---|
| A | `<ml-map>`, `sources: { lots: { type: geojson, url } }` | core today |
| A-fgb | the same with an indexed `.fgb` and `load: viewport` | core today, FlatGeobuf by view |
| B | `addSource({ type: geojson, data: absoluteUrl })` | plain MapLibre; also what the time-track handoff would make core do |
| C | `fetch().json()` on main, then `setData(object)` | plain MapLibre the way core does it, minus core |
| D | worker tiling prototype, streaming split | the memory track (U9–U14) |
| D2 | D, but the worker parses the whole text at the end | the split's cost on a fast disk |
| E | FlatGeobuf by view, decoded in a worker, `setData` on main | the decode worker (U4) |

All variants draw the same `fill` layer (`fill-color` a `match` on `LandUse`,
11 categories) over a source-less local style, so the numbers are the data's.

## Measurements (per run)

- **First render**: `performance.now()` at the first map `idle` after the data
  reached the map (A: `ml-map:layer-data-loaded`; C: `setData` called; D: the
  worker's index ready; B: any idle) with the lots source loaded. The page
  patches `Map.prototype.fire` so an `idle` before `mapReady()` resolves is
  not missed.
- **Long tasks** until first render: count, longest, total (`PerformanceObserver`, `longtask`, buffered).
- **Main JS heap after GC** and **each dedicated worker's heap after GC**:
  raw CDP over `--remote-debugging-port` (`Target.setAutoAttach` on the page
  session, flattened, for workers), `HeapProfiler.collectGarbage` twice then
  `Runtime.getHeapUsage`, 1.5 s after first render.
- **Peaks during load**: renderer and GPU process RSS from `/proc/<pid>/status`
  (descendants of the runner only) every 250 ms; main and worker heaps over CDP
  every 250 ms (a main thread inside a long task cannot answer, so the main
  heap peak is a lower bound).
- **Pan**: four 300/200 px drags and seven wheel steps over ~7 s, a rAF log →
  FPS, p95 frame interval, long tasks inside the pan window.
- **z14**: `jumpTo` zoom 14 at the view centre → time to idle; then `panBy`
  one viewport → time to idle. For D, the protocol round-trip and the worker's
  own time per z14 tile, cold (the jump) and warm (the pan).

## Running

```bash
D=<scratch dir>                                   # never inside the repo
node scripts/bench/large-vector/generate.mjs --out $D                       # 10k … 1M, ~1.5 GB
node --max-old-space-size=8192 scripts/bench/large-vector/generate.mjs --out $D --sizes 1000000 --fgb-index
# PLUTO (optional, ~1 min after a 155 MB download): see pluto.py's docstring
node scripts/bench/large-vector/run.mjs --data-dir $D --data pluto_slim.geojson --variants A,B,C,D,D2 --runs 3 --label 6.12
node scripts/bench/large-vector/run.mjs --data-dir $D --data pluto_slim.idx.fgb --zoom 13 --center -73.95,40.66 --variants A-fgb,E --label 6.12
node scripts/bench/large-vector/run.mjs --data-dir $D --leg /path/to/maplibre-gl@5.24.1/package --label 5.24.1 …
```

- `--gpu docker` (default) re-runs the runner inside
  `mcr.microsoft.com/playwright:v1.60.0-noble` with `/dev/dri` and the
  render/video groups, Chromium on ANGLE GL-EGL (real GPU: the host user is
  not in the render group), and the host's `~/.cache/ms-playwright` mounted
  so the repo's Playwright finds its own Chromium. `--gpu swiftshader` runs
  on the host with software WebGL. Every result records the WebGL renderer
  string: check it before trusting a number.
- `--leg <dir>` serves another `maplibre-gl` package directory through
  `e2e/server.mjs` (`VERIFY_MAPLIBRE_DIR`).
- `--wq imz=8` passes options to the D worker (`indexMaxZoom`).
- `--heap-snapshot <dir>` also writes the main thread's heap snapshot after GC
  (for retainer analysis; large).
- `node scripts/bench/large-vector/summarize.mjs <results.jsonl> [--leg 6.12] [--data pluto]`
  prints the medians.
- **Load hygiene**: before its first run the runner waits until the 1-minute
  load average is ≤ `--max-load` (3) for `--gate` s (120), polling every 30 s;
  before each later run for `--gate-each` s (30). Every result records the
  load average at its start and end.
- Results append to `--out` (default `<data dir>/results.jsonl`), one JSON
  object per run.
