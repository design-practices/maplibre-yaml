# ml-07fu: attach the U0 numbers to maplibre-gl-js #9280 (URL-loaded GeoJSON posted back to the main thread)

Prepared 2026-12-28. Not posted. A **comment** on the existing thread, not a new issue.

## The thread

**#9280** (open, 2026-12-09, by David-Essaadi, labels `enhancement`, `PR is more than welcomed`): "Let a map keep URL-loaded GeoJSON in the worker instead of copying it back to the main thread". Asks for an opt-in map option (suggested `keepGeoJSONUrlDataInWorker`, modelled on `collectResourceTiming`) so `loadData` in `geojson_worker_source.ts` does not post the parsed GeoJSON back for URL sources; `getData()` / `getBounds()` would ask the worker, `getStyle()` returns the URL, `updateData` reloads. Reporter's numbers: 55 MB / 2.9 M points, main thread blocked 644 ms with `setData(url)`. History cited: #6667, #6668, #6738 (copy removed), #6811 (copy reintroduced for `getStyle()` / `updateData`).

- HarelM, 2026-12-11: unsure why he avoided it originally ("probably a complexity concern besides changing the public API"); would consider it **for v7's breaking changes**; docs should steer very large data toward tiles; the main thread needs the data for query and diff.
- Two AI-generated PRs by a third party (#9356, closed the same day; #9357, closed 2026-12-19 as "a very low quality PR. I'm not planning to waste my time reviewing this code").

So: the maintainer is open to it as a v7 change, and has just been burned by a prompt-generated PR on this exact issue. Our contribution is measurements and a use case, clearly human-defended, not code. No new issue.

## Our numbers (U0, 2026-12-24, `docs/plans/2026-12-24-002-perf-large-vector-plan.md`)

NYC PLUTO citywide GeoJSON, 359 MB, city view, Chromium, `scripts/bench/large-vector/`:

| maplibre-gl | plain `addSource({type: 'geojson', data: url})`: first render | longest main-thread task | main heap after GC |
|---|---|---|---|
| 4.7.1 (no post-back) | **6.6 s** | **0 ms** | **3.3 MB** |
| 5.24.1 | 18.9 s | 5,613 ms | 487 MB |
| 6.12.0 | 18.5 s | 5,526 ms | 487 MB |

Same file, same machine. The single 5.5 s task on 5.x/6.x is the structured-clone receive of the posted-back data (heap snapshot: the parsed object lives on main as well as in the worker); 4.7.1 has no such task. A measurement page that shows the shape on a synthetic file is `ml-07fu.html` beside this file: 300,000 points, 47 MB, on 6.23.1 the longest task during the load was **832 ms** (long tasks 325, 120, 253, 832, 761 ms) and the source was loaded after 7.8 s, headless, 2026-12-28.

## Command (maintainer only)

```bash
gh issue comment 9280 --repo maplibre/maplibre-gl-js \
  --body-file docs/upstream/maplibre-gl-js/ml-07fu.comment.md
```

After the upstream change lands (v7 at the earliest), reconsider T (`LARGE_GEOJSON_BYTES`, 16 MB) and whether plain `data: url` beats worker tiling for the handoff track, as the bead says.
