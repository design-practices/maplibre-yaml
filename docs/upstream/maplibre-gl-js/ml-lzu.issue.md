**maplibre-gl-js version**: 6.23.1 (slicing on by default since 6.0, #7537)

**browser**: Chromium 1.62 headless (Playwright); not browser-specific

### Steps to Trigger Behavior

 1. A `vector` source whose tiles end at z14 (`maxzoom: 14`), viewed at z17, so each z17 tile is sliced from the z14 tile on the fly (`zoomLevelsToOverscale`).
 2. A feature that crosses the z17 tile's clip-buffer edge several times (any coastline, parcel boundary or road along a tile edge does); every clip intersection is a vertex with fractional coordinates.
 3. Read the sliced tile's geometry back through `querySourceFeatures` / `queryRenderedFeatures` (or any consumer of the tile's `rawTileData`) and compare it with the source.

### Link to Demonstration

https://raw.githack.com/design-practices/maplibre-yaml/main/docs/upstream/maplibre-gl-js/ml-lzu.html?v=6.23.1

(Single file. It builds one z14 tile in the page with geojson-vt + @maplibre/vt-pbf, serves it with `addProtocol`, and measures, in z17 tile units, how far every vertex returned by `querySourceFeatures` sits from the ideal polyline, at z14 and at z17. Source: https://github.com/design-practices/maplibre-yaml/blob/main/docs/upstream/maplibre-gl-js/ml-lzu.html)

### Expected Behavior

Every vertex of the re-encoded slice within 1 tile unit of the geometry MapLibre draws (the MVT encoding is integer; at most a rounding error), and the same vertex at the same place in neighbouring tiles.

### Actual Behavior

The error grows along a feature by up to one unit per clip crossing, in one direction. In the demo a LineString that crosses the buffer edge 40 times comes back with vertices **19.9 units** off at z17 (0.00 at z14, served as is; 0.00 for the neighbouring z17 tile that holds the line unclipped). The drawn line is correct, because the renderer uses the in-memory geometry; only what is read back from `rawTileData` drifts, so `queryRenderedFeatures` geometry, `querySourceFeatures`, and anything built on `latestRawTileData` see geometry that does not match the screen and differs between tiles.

Cause: [`writeGeometry` in @maplibre/vt-pbf](https://github.com/maplibre/vt-pbf/blob/main/index.ts#L155-L160):

```ts
const dx = ring[i].x - x;
const dy = ring[i].y - y;
pbf.writeVarint(zigzag(dx));
pbf.writeVarint(zigzag(dy));
x += dx;
y += dy;
```

`zigzag` truncates `dx` to an integer through its bit operations, so the decoder's running position advances by the truncated delta, while the encoder's `x += dx` keeps the fraction; from the first fractional vertex on, the two diverge, and each further fractional vertex adds up to one more unit. The fractional vertices come from [`sliceVectorTileLayer`](https://github.com/maplibre/maplibre-gl-js/blob/main/src/source/vector_tile_overzoomed.ts#L72-L96) (scaled and clipped geometry), re-encoded in [`vector_tile_worker_source.ts`](https://github.com/maplibre/maplibre-gl-js/blob/main/src/source/vector_tile_worker_source.ts#L197-L204).

Fix options: round each vertex before taking the delta (`const px = Math.round(ring[i].x)`), or track `x` as the integer actually written (`x += zigzag-decoded dx`). Either bounds the error at half a unit with no accumulation. Since #9380 proposes removing the vt-pbf dependency, the fix should go wherever the encoder ends up.

We work around it in our own `latestRawTileData` consumer with a seam tolerance of several units; it would be good to drop that.

*AI assistance: the reproduction page and this report were drafted with an AI tool from our own measurements; I reviewed both.*
