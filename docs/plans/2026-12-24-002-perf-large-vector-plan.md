---
title: Large vector data off the main thread - Plan
type: perf
date: 2026-12-24
origin: bead ml-37r.18 (PLUTO benchmark ml-37r.5; maintainer decision 2026-12-23)
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: bead notes + docs/plans/2026-10-23-pluto-lonboard-benchmark.md
execution: code
---

# Large vector data off the main thread - Plan

## Goal Capsule

- **Objective:** a large GeoJSON `url:` (PLUTO citywide: 856,687 polygons,
  359 MB raw / 35 MB gzip) draws without freezing the page and without the
  features living on the main thread; FlatGeobuf and GeoParquet are decoded
  off the main thread; documents with small files see no change.
- **Authority:** this plan, then the bead's notes (maintainer decision
  2026-12-23), then `docs/plans/2026-10-23-pluto-lonboard-benchmark.md`, then
  `CLAUDE.md`.
- **Decisions (maintainer, 2026-12-23):**
  - **Memory track:** a GeoJSON `url:` switches to **worker tiling
    automatically** above a decoded-size threshold **T (~32 MB, bench-tuned;
    see U0 below)** unless disqualified. Main fetches and streams the bytes to
    a worker; the worker parses (streaming FeatureCollection split), builds
    `@maplibre/geojson-vt` with **MapLibre's own options** (extent 8192,
    buffer ×16, tolerance ×16, maxzoom 18, `updateable: false`), encodes MVT
    with `@maplibre/vt-pbf`, and serves it through `addProtocol` as a
    `vector` source (source-layer `_geojsonTileLayer`); main keeps only the
    bbox and the feature count.
  - **Disqualifiers** (today's path, or the handoff, instead): `cluster*`,
    `lineMetrics` / `line-gradient`, `refresh` / `refreshInterval` /
    `updateStrategy` / `stream`, inline `data` / `prefetchedData`, FlatGeobuf
    or GeoParquet format, a `{time}` key in the URL, a registered non-Mercator
    CRS, no promise-form `addProtocol`, blob workers refused (CSP).
  - **No YAML key.** A host-level opt-out only (renderer option / global
    config, e.g. `largeGeoJSON: handoff`).
  - The upstream MapLibre change (#9280, a worker that does not post URL data
    back) is a post-0.12 follow-up, not a dependency.
  - **Go/no-go** for PLUTO citywide on 5.x/6.x: retained main heap after GC
    ≤ 50 MB; longest main-thread long task during load ≤ 200 ms (today
    9.4 s); first render ≤ plain MapLibre `data: url` + 10%; renderer RSS ≤
    plain MapLibre; pan FPS within 10% of plain MapLibre; tile round-trip p95
    at z14 ≤ 50 ms; synthetic 10k first render ≤ +5% (the gate must cost
    nothing below T). Time track: on 6.x the longest task for city GeoJSON
    drops ≥ 50% with the handoff. Decode worker: borough by-view long-task
    time during pan drops ≥ 60%, FPS not worse.
- **Constraints:** `maplibre-gl` stays a peer (`^3 || ^4 || ^5 || ^6.4.1`);
  every path keeps working on every leg (3.x has no promise `addProtocol`, so
  it never tiles); notices for a failed load stay worded exactly as today;
  each unit is its own PR with its browser check (which is also its demo) and
  a changeset where the published surface changes.
- **Stop conditions:** stop and ask if a tiled source cannot keep a document's
  layer behaviour (filters, `feature-state` highlight, popups) identical; if
  U9's size decision cannot be made without buffering the whole response; or
  if the worker cannot ship through the existing chunk/blob-worker seam
  without a new CDN file.

## U0. Bench harness, MapLibre spike and go/no-go (done, 2026-12-24)

Harness: `scripts/bench/large-vector/` (README there; no product code). Spike:
`e2e/maplibre-url-probe.spec.ts` + `examples/verification/data/maplibre-url-probe.html`.

### Outcome

| Track | Verdict | Why (PLUTO citywide unless noted) |
|---|---|---|
| **Memory track: worker tiling (U9–U14)** | **GO** on 5.x/6.x, with one gate to amend | Main heap after GC **3.7 MB** (today 529.5); longest main task **0 ms** on 6.12, 53 ms on 5.24.1 (today 10.3 s); first render **8.7 s vs 18.5 s** for plain MapLibre `data: url` (−53%); renderer RSS peak 1,680 vs 3,620 MB, after GC 838 vs 1,410 MB; pan 60 vs 60 fps. **Fails** "z14 tile round-trip p95 ≤ 50 ms": 1,621 ms cold, 440 ms warm (162 ms of worker time a tile), but the z14 jump settles *faster* than MapLibre's own geojson source (1,661 vs 1,906 ms): the cost is geojson-vt splitting, which MapLibre pays identically. Proposed gate: z14 jump / pan to idle ≤ plain MapLibre. |
| **Time track: handoff `data: url` (U1–U3)** | **NO-GO on 5.x/6.x** (46% < 50%), **GO on 4.x** | 6.12: longest task 10,290 → 5,526 ms (−46%), first render −7%, main heap 529 → 487 MB: 5.24+/6.x post the parsed data back to main (`result.data = params.data`), and its structured-clone receive *is* the 5.5 s task. 4.7.1: longest 4,671 → **0 ms**, main heap 529 → **3.3 MB**, first render 10.7 → **6.6 s** (no post-back): on 4.x the handoff alone meets every memory gate and beats tiling (8.5 s). |
| **Decode worker for FlatGeobuf / GeoParquet (U4)** | **GO** | Borough view by view (z13, indexed FGB): long tasks during the 7 s pan 8,857 → **835 ms (−91%)**, FPS 25.9 → **54.7**, p95 frame 100 → 16.8 ms; same on 5.24.1 (−91%, 25.5 → 55.6 fps) and on the 1M synthetic (−91%). First render +5% (5.1 → 5.4 s: the post and `setData` clone); what remains on main (one ~1 s task at load) is that clone, which U4's transferable-buffer follow-up would remove. GeoParquet not measured separately (same decode-then-post shape): measure in U4. |
| **T** | **16 MB decoded** (tunable in U14; 32 MB defensible) | See the threshold sweep: tiling is never slower than today at any size measured (−23% first render at 10k, −59% at 1M), so T is set by where today's path starts to hurt: the 200 ms long-task line is crossed at ~7 MB decoded, the 50 MB retained-heap line at ~27 MB, the PLUTO doc's "fine" GeoJSON tops out at Manhattan (18 MB, 42k lots). 16 MB ≈ 43k synthetic parcels, 1.6–2.4 MB gzip. On 4.x the same T routes to the handoff (U1–U3), not tiling. |

### Setup

- **Machine:** i7-8700 (6C/12T), 14 GB, Intel UHD 630. Chromium 151 (Playwright
  1.62 headless shell, revision 1234) in `mcr.microsoft.com/playwright:v1.60.0-noble`
  with `/dev/dri`, ANGLE on GL-EGL. Every run's WebGL renderer string:
  `ANGLE (Intel, Mesa Intel(R) UHD Graphics 630 (CFL GT2), OpenGL ES 3.2)` —
  **real GPU**. Viewport 1280×800 @1×. Data on localhost (gzip served
  precompressed), so fetch time is near zero: the numbers are CPU and memory.
- **Load hygiene:** 1-minute load ≤ 3 sustained 120 s before each runner
  invocation (11 invocations + 1 rerun), ≤ 3 for 30 s before every run; 96 runs,
  load at start/end recorded for each: max 2.91, none started above 3.
- **Data:** PLUTO rebuilt from MapPLUTO 26v2 with `pluto.py` (46 s): 856,687
  lots, 359.4 MB raw / 35.3 MB gzip / 286 MB indexed FlatGeobuf — identical to
  the PLUTO benchmark. Synthetic parcels (`generate.mjs`, ~370 B a feature,
  6 PLUTO-named properties): 10k 3.7 MB, 50k 18.4, 100k 36.9, 250k 92.1,
  500k 184.3, 1M 368.6 MB raw (gzip ≈ 15%).
- **Views:** city = the data's bbox at 90% of the viewport (PLUTO: z10.5, as
  the PLUTO doc); borough = −73.95, 40.66 z13 for by-view reads.
- **Runs:** PLUTO on 6.12 median of 3 (spread < 2%); everything else 1 run;
  synthetic 10k on 6.12 5 runs (A 759 ± 10 ms, B 642 ± 13, D 586 ± 17).

### PLUTO citywide GeoJSON (359 MB), city view

| Leg | Variant | First render s | Longest task ms | Long tasks total ms | Main heap after GC MB | Worker heaps after GC MB | Renderer RSS peak / after GC MB | Pan FPS | z14 jump → idle ms | z14 tile p95 cold / warm ms (worker) |
|---|---|---:|---:|---:|---:|---:|---|---:|---:|---|
| 6.12 | A core today | 19.9 | 10,290 | 11,152 | **529.5** | 589 | 4,093 / 1,576 | 60 | 2,096 | – |
| 6.12 | B MapLibre `data: url` | 18.5 | 5,526 | 5,526 | 487.1 | 567 | 3,620 / 1,410 | 60 | 1,906 | – |
| 6.12 | C fetch + `setData(object)` | 18.6 | 6,671 | 9,696 | 438.2 | 589 | 4,015 / 1,386 | 60 | 1,888 | – |
| 6.12 | **D worker tiling** | **8.7** | **0** | **0** | **3.7** | 568 | **1,680 / 838** | 60 | 1,661 | 1,621 / 440 (164) |
| 6.12 | D2 (whole-text parse) | 6.9 | 0 | 0 | 3.7 | 568 | 2,452 / 852 | 60 | 1,686 | 1,657 / 447 (167) |
| 6.12 | D, `indexMaxZoom: 8` | 8.9 | 0 | 0 | 3.7 | 571 | 1,683 / 843 | 60 | 1,660 | 1,632 / 444 (157) |
| 5.24.1 | A | 20.5 | 10,408 | 11,351 | 529.4 | 589 | 4,098 / 1,576 | 60 | 2,418 | – |
| 5.24.1 | B | 18.9 | 5,613 | 5,613 | 487.1 | 566 | 3,677 / 1,395 | 60 | 1,914 | – |
| 5.24.1 | C | 19.2 | 6,873 | 9,916 | 438.0 | 589 | 4,047 / 1,411 | 59 | 2,044 | – |
| 5.24.1 | **D** | **8.7** | 53 | 53 | **3.7** | 568 | **1,677 / 840** | 60 | 1,668 | 1,644 / 449 (162) |
| 4.7.1 | A | 10.7 | 4,671 | 5,520 | 529.0 | 994 | 3,149 / 1,783 | 60 | 2,733 | – |
| 4.7.1 | **B** | **6.6** | **0** | **0** | **3.3** | 994 | **1,681 / 1,171** | 60 | 2,391 | – |
| 4.7.1 | D | 8.5 | 0 | 0 | 3.3 | 568 | 1,680 / 841 | 60 | 1,693 | 1,659 / 454 (166) |

D's 8.7 s on 6.12: fetch 0.45 s, streaming split + per-feature `JSON.parse`
5.7 s (3.0 s of it parsing), geojson-vt index 1.9 s, first tiles 0.8 s. D2
parses the whole text at the end instead: 1.8 s faster on localhost but
+770 MB peak RSS (bytes + string + objects at once) and no overlap with a real
download; keep the streaming split (it also lifts V8's ~512 MiB string cap)
and optimise its scan (1.24 s of the 5.7 s in Node for 369 MB).

### Threshold sweep (synthetic parcels, city view, 6.12; A / B / D)

| N | Decoded MB | First render ms A / B / D | Longest task ms A / B / D | Main heap after GC MB A / B / D | Renderer RSS peak MB A / B / D |
|---:|---:|---|---|---|---|
| 10k | 3.7 | 759 / 642 / **586** | 116 / 67 / **0** | 12.5 / 9.5 / **3.9** | 277 / 274 / **252** |
| 50k | 18.4 | 2,107 / 1,925 / **1,289** | 545 / 337 / **0** | 36.4 / 32.1 / **3.8** | 602 / 629 / **494** |
| 100k | 36.9 | 3,701 / 3,461 / **2,103** | 1,101 / 659 / **0** | 66.5 / 60.2 / **3.8** | 868 / 982 / **735** |
| 250k | 92.1 | 8,305 / 7,661 / **5,000** | 2,785 / 1,477 / **53** | 156.7 / 144.7 / **3.9** | 2,110 / 1,717 / **1,629** |
| 500k | 184.3 | 10,908 / 10,046 / **5,008** | 5,517 / 3,009 / **0** | 306.6 / 285.1 / **3.7** | 2,231 / 2,195 / **1,056** |
| 1M | 368.6 | 22,829 / 20,446 / **9,294** | 11,616 / 6,312 / **0** | 607.0 / 566.4 / **3.8** | 4,613 / 4,169 / **1,895** |

5.24.1 (single runs) tracks 6.12 within ~10% from 100k up and is 8–18% slower at 10k (A/B/D). 4.7.1, 100k:
first render A 4,157 / B 3,536 / D 2,050 ms; 1M: 11,566 / **6,522** / 9,672 ms —
on 4.x the handoff overtakes tiling somewhere between 100k and 1M. Core's
retained heap is 1.6–2× the decoded file size, and the longest task ~30 ms
per decoded MB. Pan FPS is 60 at the city view for every GeoJSON variant and
size: once tiles are built the pan is GPU-bound on this machine, so the pan
gate passes trivially for GeoJSON (it bites for by-view reads below).

### FlatGeobuf by view, borough (z13, −73.95 40.66), indexed PLUTO slim FGB (286 MB)

| Leg | Variant | First render s | Longest load task ms | Main heap after GC MB | Pan FPS | Pan p95 ms | Pan long tasks ms |
|---|---|---:|---:|---:|---:|---:|---:|
| 6.12 (×3) | A-fgb core today | 5.1 | 1,258 | 65.4 | 25.9 | 100 | 8,857 |
| 6.12 (×3) | **E decode in a worker** | 5.4 | 984 | 65.4 | **54.7** | **16.8** | **835** |
| 5.24.1 | A-fgb | 5.4 | 1,248 | 65.5 | 25.5 | 100 | 8,041 |
| 5.24.1 | **E** | 5.6 | 1,004 | 65.2 | **55.6** | **16.8** | **717** |
| 6.12, 1M synthetic | A-fgb / **E** | 4.1 / 4.3 | 828 / 756 | 51.7 / 52.2 | 27.8 / **55.8** | 100 / **16.8** | 7,976 / **682** |

### MapLibre spike, per leg (`e2e/maplibre-url-probe.spec.ts`, passes on all four)

| Question | 4.7.1 | 5.24.1 | 6.12.0 | 6.23.1 |
|---|---|---|---|---|
| `GeoJSONSource.getData()` exists, resolves to URL-loaded features | yes (a round-trip to the worker) | yes (main copy) | yes (main copy) | yes (main copy) |
| Worker posts URL-loaded data back; `_data` after load | **no**: `_data` is the URL string | yes: `{ geojson }` | yes: `{ geojson }` | yes: `{ geojson }` |
| `addSource({data: url})`, good URL: events | `dataloading` → `data:visibility` → `data:metadata` → `data:content` → tile `data` | same | same | same |
| …404 | `dataloading` → `visibility` → `error` (**no** `metadata`) | same | same | same |
| …not JSON | same as 404, `error.status` absent | same | same | same |
| `setData(url)`: return; failure | returns the source; `error` only | returns the source; `error` only | returns a Promise that **resolves** on failure; `error` only | same as 6.12 |
| `error` names the source | `e.sourceId` set; 404 has `error.status` 404 and `error.url` | same | same | same |
| Core's copy vs MapLibre's (200k points) | **one object, three holders**: `LayerManager.sourceData`, the `DataFetcher` cache, MapLibre `_data`; heap 33 → 33 → 33 → 6 MB as each is dropped | same (33 → 7) | same (34 → 7) | same (33 → 7) |
| `addProtocol` promise form `(params, abortController) => Promise<{data}>` serving MVT to a `vector` source | works | works | works | works |

So: `metadata` is a success-only signal and `error` with `sourceId` a
failure-only signal on every leg (U2, U3); the post-back exists from 5.x
(at least 5.24) onward, which is why the handoff cannot fix memory there; the
protocol path works from 4.x; 3.x (callback `addProtocol`) never tiles.

### Surprises

1. **MapLibre 5.24/6.x load a URL GeoJSON ~2.8× slower than 4.7.1** (PLUTO
   `data: url`: 18.5 s vs 6.6 s). B's single 5.5 s main-thread task on
   5.x/6.x, absent on 4.x (no post-back), is consistent with the post-back's
   deserialise. Upstream #9280 matters more than its title suggests;
   attach these numbers to it.
2. **Core keeps a third reference** to the parsed data: the `DataFetcher`
   response cache (on by default, 5 min TTL). Dropping `sourceData` alone
   would free nothing (U6).
3. **Core retains ~20% more main heap than plain MapLibre for the same
   object** (PLUTO: A 529.5 vs C 438.2 MB; 100k: 66.5 vs 52.7). A heap
   snapshot diff at 100k: +1.5M boxed `HeapNumber`s (+17 MB) — core's
   coordinate pairs are object-element arrays, the shape Chromium's
   `structuredClone` produces (verified), while `response.json()` and
   `text()` + `JSON.parse` both produce unboxed double arrays (verified). The
   step in core that boxes them was not found; U6 chases it.
4. The PLUTO doc's 9.4 s single long task reproduces as 10.3 s on 6.12
   (19.9 s to first render vs the doc's 22.6 s on core 0.9.1).
5. `indexMaxZoom: 8` does nothing for z14 latency: geojson-vt stops
   pre-splitting tiles under `indexMaxPoints` (100k). Lower it in U14, or
   run a small pool of tiler workers, if the amended z14 gate needs more.

## Implementation Units

Time track (U1–U8): stop parsing on the main thread what MapLibre or a worker
can parse. Memory track (U9–U14): stop keeping the features on the main
thread at all, above T.

**After U0** (see Outcome): U4 (decode worker) and U9–U14 (worker tiling) are
GO. The handoff (U1–U3) is NO-GO as a 5.x/6.x fix (−46% longest task, needs
≥ 50%; the post-back keeps the heap) but GO on 4.x, where it meets every
memory gate and beats tiling; so U1–U3 are built as **the 4.x route above T**
(and, if the maintainer wants the 40–46% shorter task on 5.x/6.x below T, as
an optional below-T path there: a maintainer call, not in the GO). U5 and U6
are needed by the memory track either way.

### U1. Handoff eligibility (pure)
- `handoffEligible(source, context)` in `renderer/`: a GeoJSON `url:` whose
  data nothing on the main thread needs. **No** `refresh*` / `updateStrategy`
  / `stream`, no `cache:` overrides, no `{time}` template, no `fitTo` that
  targets it (unless U5 lands), no `classify` with a computed `method:` (U5),
  no merge, no inline / prefetched data, not FlatGeobuf / GeoParquet, no
  registered non-Mercator CRS, and no host `transformRequest` that core's
  fetch applies but MapLibre's would not (MapLibre applies the map's
  `transformRequest` to a worker-loaded URL, `resourceType: "Source"`).
- **Tests:** a table test over every disqualifier; the decision is logged in
  the debug channel, never in a notice.

### U2. Handoff load path
- `LayerManager.addGeoJSONSourceFromURL`: an eligible source is added as
  `{ type: "geojson", data: absoluteUrl }`. Success is the first
  `sourcedata` with `sourceDataType: "metadata"` for that source id (the
  spike: fires only on success, on every leg 4.7.1–6.23.1, before `content`);
  `layer:data-loaded` fires then, with `featureCount` from `getData()` on
  5.x/6.x (the worker posted the data back, so it is already on main) and
  **without a count on 4.x**, where `getData()` would post every feature back
  from the worker (decide: omit the count there, or count in a follow-up).
- `getSourceData(id)` becomes `async`-capable through `source.getData()`
  (exists on every leg; on 4.x it is a worker round-trip).
- **Tests:** browser check on every leg: eligible source drawn, no main-thread
  fetch of the file (request log), `ml-map:layer-data-loaded` fired once.

### U3. Handoff failure fallback
- A map `error` whose `sourceId` is the handed-off source (the spike: every
  leg sets `e.sourceId`; a 404 carries `e.error.status` and `url`, a non-JSON
  body does not) re-runs core's `DataFetcher` path for that URL, so the
  notice says exactly what it says today (HTTP status, CORS, parse error).
  On 6.x `setData(url)`'s promise **resolves** on failure and on 4.x/5.x
  `setData` returns the source: the error event is the only signal.
- **Tests:** 404, non-JSON and CORS fixtures: same notice text as the
  non-handoff path (snapshot).

### U4. Decode worker for FlatGeobuf and GeoParquet
- The `flatgeobuf` and `geoparquet` chunks run their decode in a dedicated
  module worker (the COG reader's blob-worker check decides whether workers
  are allowed; refused → today's main-thread decode). Whole-file and by-view
  reads both move; the worker posts the FeatureCollection (structured clone)
  and main calls `setData`. Measure transferable buffers (geobuf / columnar)
  as a follow-up only if the post costs more than U0's E variant shows.
- **Tests:** the existing large-data and cloud-native browser checks pass
  unchanged; a by-view pan check asserts no long task > 200 ms from decode.

### U5. Main-thread readers through `getData()` / worker facts
- Readers of `LayerManager.sourceData` today: the `fitTo` camera, the
  centre-in-data check (`geojsonBounds` over every coordinate on load), the
  classify runtime (computed breaks), merge/refresh, `getSourceData()` (public
  via the element). Each reads lazily through `getData()` or, for bounds,
  from a bbox the loader already has, so U1 can drop the `fitTo` and
  `classify method:` disqualifiers.
- **Tests:** `fitTo` and computed `classify` on a handed-off source.

### U6. Drop core's retained copies
- The spike found **one parsed object and three holders**: core's
  `LayerManager.sourceData`, the `DataFetcher` response cache (on by
  default, 5 min TTL) and MapLibre's `_data`. Dropping one or two frees
  nothing. For a `url:` source with no reader that needs it (U5), don't
  keep it in `sourceData`, and don't cache responses above a size (or by
  source: only sources with `refresh*` benefit from the cache).
- Also find the ~90 MB core retains on PLUTO **beyond** that object
  (A 529.5 vs C 438.2 MB after GC): U0's heap-snapshot diff shows core's
  coordinate pairs boxed (object-element arrays of `HeapNumber`s, +1.5M
  objects / +17 MB at 100k), the shape `structuredClone` produces; find the
  step that clones or transitions them (`run.mjs --heap-snapshot <dir>`).
- **Tests:** the probe's retained-heap check (e2e/maplibre-url-probe.spec.ts)
  extended to core with the fix: dropping MapLibre's copy frees the features.

### U7. Browser checks and the perf baseline
- One demo page per behaviour under `examples/verification/` (handoff,
  failure fallback, decode worker), each also the browser check; the large-
  vector bench (`scripts/bench/large-vector/`) re-run on PLUTO and the
  synthetic sweep, numbers recorded in this plan.

### U8. Docs and changeset (time track)
- Docs: the large-data page says which loads happen off the main thread.
  Changeset: `@maplibre-yaml/core` minor (observable: no main-thread fetch for
  eligible sources; decode in a worker).

### U9. Size decision (memory track entry)
- Main fetches the `url:` itself (as today) and decides **while streaming**:
  identity-encoded `Content-Length` ≥ T decides up front; otherwise (gzip,
  chunked) the bytes go to the tiler worker as they arrive and the worker
  counts decoded bytes; when the stream ends below T the worker hands the
  **bytes** back (transferred, zero-copy) and main parses them exactly as
  today, so below T nothing changes but a worker hop. **T defaults to 16 MB
  decoded** (U0's threshold sweep: tiling is faster than today at every size,
  today's path crosses the 200 ms long-task line at ~7 MB and the 50 MB heap
  line at ~27 MB; the maintainer's ~32 MB is the conservative alternative;
  tune in U14). On 4.x the same T routes to the handoff (U1–U3) instead:
  plain `data: url` there is 6.6 s / 0 ms / 3.3 MB on PLUTO vs tiling's 8.5 s.
- **Tests:** unit tests of the decision (identity, gzip, chunked, missing
  length); the 10k bench gate (≤ +5% first render).

### U10. Tiler worker
- The prototype in `scripts/bench/large-vector/proto/` productised: the
  streaming FeatureCollection splitter (bytes, depth/string state machine; no
  string the size of the file, so files above V8's ~512 MiB string limit
  load too), `@maplibre/geojson-vt` with MapLibre's options
  (`buffer: 128×16`, `tolerance: 0.375×16`, `extent: 8192`, `maxZoom: 18` or
  the source's `maxzoom`, `updateable: false`, `promoteId` / `generateId`
  passed through for `feature-state`), `@maplibre/vt-pbf`'s
  `fromGeojsonVt({ _geojsonTileLayer: tile }, { version: 2, extent: 8192 })`.
  Ships as an on-demand chunk started as a blob/module worker the way the COG
  reader is. MapLibre 6.12 itself passes `updateable: true` (it keeps the
  source features in the worker); we don't need to.
- U0's numbers for the shape: split + per-feature parse 5.7 s of D's 8.7 s
  on PLUTO (the scan alone 1.24 s for 369 MB in Node: optimise it; a
  whole-text parse is 1.8 s faster on localhost but +770 MB peak RSS and
  cannot overlap the download).
- **Tests:** splitter unit tests (escapes, nested `features` keys, chunk
  boundaries at every byte); tile equivalence against MapLibre's own geojson
  source on a fixture (same features per tile at z0–z14).

### U11. Protocol and source swap
- One protocol per map (`mlyvt://<sourceId>/{z}/{x}/{y}`), registered with
  the promise form (works on 4.7.1–6.23.1, the spike), removed with the map.
  The source is added as `{ type: "vector", tiles, tileSize: 512, maxzoom,
  bounds: bbox, promoteId? }` and every layer bound to it gets
  `source-layer: _geojsonTileLayer`. Audit every `type === "geojson"` /
  `setData` branch in core (highlight, interactions, live update, export).
- **Tests:** the document's layers draw identically (pixel check against the
  non-tiled path at 3 zooms); hover highlight and popups work on a tiled
  source.

### U12. Main-thread consumers with bbox + count only
- `fitTo` and the centre check use the worker's bbox; `layer:data-loaded`
  gets the worker's count; computed `classify` breaks are computed in the
  worker (a `breaks(field, method, classes)` message); `getSourceData()`
  returns `undefined` for a tiled source (documented).
- **Tests:** `fitTo`, computed classify and the centre check on a tiled
  source; `getSourceData` contract test.

### U13. Disqualifiers, fallbacks and the host opt-out
- The maintainer's disqualifier list (Goal Capsule) routes to today's path;
  no promise `addProtocol` (3.x) or blob workers refused route there too
  (the COG reader's `blobWorkersAllowed()` probe). Host opt-out
  `largeGeoJSON: "handoff" | "main"` (renderer option and global config, no
  YAML key).
- **Tests:** one browser check per fallback reason; the opt-out.

### U14. Verification, tuning, docs, changeset
- **Amend the z14 gate first** (maintainer): U0 measured 1,621 ms cold /
  440 ms warm tile round-trip p95 at z14 — the "≤ 50 ms" gate fails — while
  the z14 jump settles faster than MapLibre's own geojson source (1,661 vs
  1,906 ms); proposed gate: z14 jump / pan to idle ≤ plain MapLibre. If a
  tighter number is wanted: a lower `indexMaxPoints` (U0: `indexMaxZoom: 8`
  alone changed nothing) or a pool of tiler workers, priced against build
  time and worker heap.
- Re-run the bench on PLUTO and the sweep with the product path; tune T;
  record the numbers here. Docs (large-data page: what happens above T, what
  `getSourceData` returns); changeset `@maplibre-yaml/core` minor. Bead for
  the upstream #9280 follow-up (drop the post-back, then reconsider T).

## Verification Contract

- `pnpm presubmit` green per unit; the unit's browser check (also its demo)
  on every leg of the CI matrix.
- PLUTO and synthetic numbers re-measured with `scripts/bench/large-vector/`
  on the real-GPU desktop (UHD 630) at U7 and U14, load ≤ 3 sustained 2 min
  before each run; the go/no-go table above re-filled.

## Sequencing

U4 (decode worker, GO) ∥ U5 → U6 → U7/U8 (0.12). Memory track U9 → U10 →
U11 → U12 → U13 → U14 after U5/U6 (it reuses U5's readers and U6's dropped
copies). U1 → U2 → U3 (the handoff) as the 4.x route above T, alongside U13's
fallbacks.

## Residuals

- 4.x: `getData()` posts every feature back from the worker; any reader that
  calls it on a tiled or handed-off source pays a main-thread clone.
- geojson-vt splits tiles on demand from its z5 index; the first visit to a
  z14 area waits on splitting (see U0's z14 numbers) whether MapLibre or our
  worker runs it.

## Maintainer decisions after U0 (2026-12-24)

1. **The z14 gate is replaced.** "z14 tile round-trip p95 ≤ 50 ms" becomes "a z14 jump or pan reaches idle no slower than plain MapLibre's geojson source". Measured 1,661 ms vs 1,906 ms, so worker tiling passes every gate: **GO**.
2. **Threshold T = 16 MB decoded**, about 43k parcels.
3. **The URL handoff (U1–U3) is dropped.** It only helps on maplibre-gl 4.x; 4.x keeps today's behaviour.

Build order: the decode worker (U4–U7, GO), then worker tiling (U9–U14).
