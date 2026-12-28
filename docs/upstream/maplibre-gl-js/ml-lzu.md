# ml-lzu: overzoomed (sliced) vector tiles are re-encoded with drifting coordinates

Prepared 2026-12-28. Not posted. New issue (no existing thread covers it); one open PR to cite.

## Existing threads searched

Open and closed, with PRs, for: writeGeometry fractional, fromVectorTileJs, zoomLevelsToOverscale, rawTileData drift, overzoom re-encode geometry, vt-pbf, latestRawTileData, overscaled tile geometry precision, overzoomed polygon shifted, sliced tile geometry gap.

- #6521 (merged 2025-11-05): the on-the-fly slicing that introduced `zoomLevelsToOverscale` (experimental then). Where the bug lives; precision not discussed.
- #7537 (merged 2026-04-29): slicing on by default (4 levels) in 6.0. Widens the reach.
- #7701 / #7707 (closed 2026-05): `querySourceFeatures()` on overzoomed MLT tiles ("Block overruns tile"). Same `rawTileData` overwrite, a different defect.
- #8681 (closed 2026-10): crashes on 1-point linestrings in sliced tiles. Confirms sliced-tile output defects are taken as bugs.
- #8918 (closed 2026-11): sliced-tile caching. Not geometry.
- **#9380 (open PR, 2026-12-18): "chore: remove the vt-pbf dependency".** The encoder may be moving; the issue should mention it so the fix lands in whichever copy survives.

The encoder today is `@maplibre/vt-pbf` 4.3.5, [index.ts `writeGeometry`](https://github.com/maplibre/vt-pbf/blob/main/index.ts#L135-L166): `dx = ring[i].x - x; pbf.writeVarint(zigzag(dx)); x += dx;` with `zigzag` truncating through bit operations while `x` keeps the fraction. The fractional vertices come from [`sliceVectorTileLayer`](https://github.com/maplibre/maplibre-gl-js/blob/main/src/source/vector_tile_overzoomed.ts#L72-L96), which scales and clips the parent tile's geometry (clip intersections are not integers), and [`vector_tile_worker_source.ts`](https://github.com/maplibre/maplibre-gl-js/blob/main/src/source/vector_tile_worker_source.ts#L197-L204) re-encodes the slice with `fromVectorTileJs` and sends the bytes back as the tile's `rawTileData`.

Verdict: novel; file a new issue, cite #9380.

## Reproduction

`ml-lzu.html` beside this file. The page builds one z14 tile in the browser (geojson-vt + @maplibre/vt-pbf from esm.sh) holding a LineString that zig-zags 40 times across the clip-buffer edge of a z17 sub-tile, serves it through `addProtocol`, shows the map at z14 (control: served as is) and at z17 (sliced and re-encoded), and measures the distance of every vertex `querySourceFeatures` returns from the ideal polyline, in z17 tile units. The MVT encoding is integer, so anything over 1 unit is drift.

Verified headless 2026-12-28 (`ONLY=ml-lzu node docs/upstream/maplibre-gl-js/verify.mjs`):

| maplibre-gl | z14 (as served) | z17 slice through the buffer edge |
|---|---|---|
| 6.23.1 | 0.00 | **19.9** units (61 vertices in 21 parts); the sub-tile that holds the line whole: 0.00 |
| 5.24.2 | 0.00 | 0.00 (no slice was produced for that sub-tile; 5.x's slicing reaches differently) |

So on 6.x, where slicing is the default, the geometry a consumer reads back drifts by half a unit per clip crossing on average, in one direction; the same vertex lands differently in neighbouring tiles. What MapLibre draws is correct (it renders from the in-memory geometry).

Link for the template: `https://raw.githack.com/design-practices/maplibre-yaml/mariogiampieri/upstream-offers/docs/upstream/maplibre-gl-js/ml-lzu.html?v=6.23.1` (then `main`).

## Command (maintainer only)

```bash
gh issue create --repo maplibre/maplibre-gl-js \
  --title "Sliced (overzoomed) vector tiles are re-encoded with accumulating coordinate error: writeGeometry truncates fractional deltas but keeps the fraction in its running position" \
  --body-file docs/upstream/maplibre-gl-js/ml-lzu.issue.md
```

Once fixed upstream, `REENCODED_DRIFT_UNITS` in `packages/effects` can shrink (the bead's note).
