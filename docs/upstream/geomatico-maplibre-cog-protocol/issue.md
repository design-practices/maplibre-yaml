<!--
Draft for geomatico/maplibre-cog-protocol. Recommended form: a COMMENT on the
maintainer's own tracking issue #43 ("Support arbitrary projections via
@developmentseed/raster-reproject"), not a new issue; see notes.md for the
alternative `gh issue create` and the reasons. Title if filed as an issue:

  Non-Web-Mercator COGs: EPSG:4326 in closed form, projected CRSs through a
  refined mesh, a header preflight. Would you take it, and in what shape?

Everything below the line is the body. Written for Oscar (maintainer) and
Alex (@geoawd, who proposed the setReproject hook in this thread).
-->

Hi Oscar, hi Alex,

I maintain [maplibre-yaml](https://github.com/design-practices/maplibre-yaml), a YAML authoring layer on MapLibre GL JS. We use `@geomatico/maplibre-cog-protocol` for Web Mercator COGs and, since our 0.11, draw COGs in any other CRS through a tile path of our own that sits beside your protocol. We would rather that code lived here than in a competing protocol, and I wanted to ask before sending a pull request, since this issue is open and Alex has a hook proposal on the table.

### What we built (shipped, MIT)

1. **EPSG:4326 and other geographic CRSs in closed form.** No projection library: per 256-px tile, longitude is linear across the columns and the latitude of each row is `atan(sinh(π·(1 − 2y/n)))`, nearest sampling, latitude clamped to ±85.0511°. This alone answers #33 and the silent miss in #59 at no bundle cost.
2. **Projected CRSs through a refined mesh.** A 17 × 17 grid of the tile's points (16 × 16 cells of 16 px) is taken by the closed form to lon/lat, by proj4 into the file's CRS and by the file's georeferencing to its pixel grid; each pixel's source position is interpolated bilinearly within its cell. A cell whose centre is further than **half a source pixel** from its interpolation is split in four, down to single pixels, each then projected exactly (Mollweide far from the central meridian, tiles spanning many degrees). A point the projection can't place, or can't take back to where it came from, has no pixel. The overview is the coarsest image whose pixel, measured *through the projection* at the tile's centre (so scale factor and shear count), is no larger than the tile's. Only the pixel window a tile touches is read, so geotiff.js fetches and decodes only the blocks it needs, in its worker pool as your reader does. World files across the antimeridian or centred off Greenwich read both sides of their seam.
3. **CRS definitions without the network.** A custom proj4 2.23 build (core, `Proj` with wkt-parser, and 13 projection families: tmerc/etmerc/utm, lcc, aea, moll, eqc, stere/sterea, laea, somerc, krovak, omerc), about 28 KB gzip, plus a generated table of 734 EPSG codes (UTM by formula; every SPCS83 state-plane zone on NAD83, HARN and 2011 in m, ft and us-ft; the national and polar grids; ESRI:54009) with the grid-free Helmert shift PROJ picks for each, 8.7 KB gzip. PROJJSON, WKT1/WKT2, PROJ strings and projections described by GeoKeys alone (user-defined, as GDAL writes Mollweide) are read. A file whose definition can't be resolved is refused by name, with the `gdalwarp` command. Loaded lazily, only for a non-3857 file.
4. **A header preflight.** The first 64 KB (and the IFD when it lies past them) are read once before geotiff.js opens the file, to say plainly what geotiff.js can't: no range support (a 200 for a range request), a CORS refusal, an HTTP error, not a TIFF (a web page saved under a `.tif` name), a geographic CRS (so #59 becomes a routed draw rather than a silent nothing), a projection with no definition, and a hint when the file isn't cloud-optimized. The same bytes become geotiff.js's first block, so nothing is read twice.
5. **Optional: decoding without the `Pool`.** About 90 KB (gzip) of our COG bundle is geotiff.js's inlined worker source. An option to decode on the main thread would shrink bundles and let COGs work under a CSP without `worker-src blob:`. Small and separable; mentioned only because it touches the same reader.

### What is yours and what is new

The render step (`renderPhoto`, `rgba`, `renderTerrain`, `renderColor`, `alpha`, `noData` and the `#color:` parsing of `renderTile`) is vendored from 0.10.0 so both paths look identical, with your MIT notice kept ([cog-render.ts](https://github.com/design-practices/maplibre-yaml/blob/main/packages/core/src/formats/lib/cog-render.ts)); `colorScale` is used as you export it. The warp, mesh, overview rule, preflight, proj build, EPSG table and generator are new, written for maplibre-yaml, MIT.

- Warp and mesh: [cog-warp.ts](https://github.com/design-practices/maplibre-yaml/blob/main/packages/core/src/formats/lib/cog-warp.ts) (about 800 lines)
- Routing and preflight: [cog-reader.ts](https://github.com/design-practices/maplibre-yaml/blob/main/packages/core/src/formats/lib/cog-reader.ts), [cog-header.ts](https://github.com/design-practices/maplibre-yaml/blob/main/packages/core/src/formats/cog-header.ts)
- Projections and the table: [proj.ts](https://github.com/design-practices/maplibre-yaml/blob/main/packages/core/src/formats/lib/proj.ts), [epsg-table.ts](https://github.com/design-practices/maplibre-yaml/blob/main/packages/core/src/formats/lib/epsg-table.ts), [generate-epsg-table.py](https://github.com/design-practices/maplibre-yaml/blob/main/scripts/generate-epsg-table.py)
- Design and measurements: [the reprojection plan](https://github.com/design-practices/maplibre-yaml/blob/main/docs/plans/2026-12-05-001-feat-reprojection-plan.md); the unit tests compare the closed form with proj4 (5.7e-14°) and the mesh with exact projection at every pixel.

### Demo

A side-by-side page, your 0.10.0 UMD from unpkg on the left and `@maplibre-yaml/core@0.11` from unpkg on the right, same file, cameras linked: [demo/index.html](https://github.com/design-practices/maplibre-yaml/tree/main/docs/upstream/geomatico-maplibre-cog-protocol/demo) (serve it over HTTP; `verify.mjs` beside it renders it headless, and the screenshots next to it are its output). The default file is the Sentinel-2 scene from #36 (UTM 36N, 235 MB, straight from the AWS bucket): your side shows the EPSG:32636 refusal, ours draws it. The other files are our small fixtures in UTM 32N, ETRS89 UTM, LAEA Europe, Mollweide and EPSG:4326; with `?left=twin` your side draws GDAL's EPSG:3857 twin of the same pixels, so the two warps can be compared directly. The same path is live in our docs: [Add a COG in a projected CRS](https://docs.maplibre-yaml.org/examples/gallery/add-a-projected-cog/), [Projected data](https://docs.maplibre-yaml.org/guides/projections/).

### Cost, honestly

The warp runs where MapLibre calls the protocol, on the main thread: measured on 1 km world files, 0.5–4 ms per tile at working zooms, 5–30 ms per tile at z0–z2, worst 20–40 ms for z0/z1 tiles along the edge of a world Mollweide (where the adaptive mesh splits most). Decoding stays in geotiff.js's pool. Moving the mesh and resample into a worker is a follow-up we have not done. Resampling is nearest only; no grid-based datum shifts.

### How this relates to Alex's hook

They fit together. The `setReproject()` hook with the CRS code in a separate package is a good shape, and I don't want to displace it. The pieces above could land in three places: the preflight and the EPSG:4326 closed form in the core protocol (no dependencies, fixes #59 and the geographic half of #33 for everyone); the mesh, the proj build and the table in the reprojection package, either alongside or as its engine. Where ours differs from `maplibre-cog-reproject` as published: the mesh refines itself to a measured half-pixel bound rather than a fixed density; 734 codes ship in the table rather than being registered one at a time; the proj4 build is 28 KB gzip rather than the full library; world files and the antimeridian are handled. We have not benchmarked against `@developmentseed/raster-reproject` and would be glad to.

### The question

Would you take this, and in which shape: in the core behind the hook, in the reprojection package with Alex, or neither? If yes, I would send it in pieces, in your conventions (Biome, vitest with mocked `geotiff`, README and MIGRATIONS entries): the preflight and the 4326 path first, small; the mesh second. If no, we keep it where it is, and this thread is still the right place to have asked.

*Disclosure: the code and this write-up were produced with AI assistance; I have reviewed both and can defend them in review.*
