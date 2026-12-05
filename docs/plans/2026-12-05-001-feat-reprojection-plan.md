---
title: In-browser reprojection - Plan
type: feat
date: 2026-12-05
origin: docs/plans/2026-10-23-portolan-compat.md
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: legacy-requirements
execution: code
---

# In-browser reprojection - Plan

## Goal Capsule

- **Objective:** GeoParquet and FlatGeobuf files in a projected CRS, and COGs in a CRS other than Web Mercator, draw on the map instead of being refused. Vectors are reprojected to longitude/latitude on read, whole-file and by view; COGs are warped to Web Mercator tiles in the browser.
- **Authority:** this plan, then the origin spike (sections 3 and 5), then beads ml-cnv.8 and ml-37r.12, then `CLAUDE.md`.
- **Decisions (maintainer, 2026-12-04):** one plan, two PRs. PR 1: vector reprojection plus EPSG:4326 COGs through the closed form. PR 2: projected COGs through a per-tile mesh warp. When a file carries only an EPSG code, the definition comes from a bundled table, never the network. Reprojection is automatic, with one console note per source naming the CRS; no new YAML key (MapLibre has no vocabulary for it, and the file already says its CRS).
- **Constraints:** extend MapLibre without divergence; nothing fitted to one course or one publisher; every projection library and table lives behind the lazy-chunk seam (main-bundle headroom is about 280 bytes); Node-safe, so `mlym emit` and `mlym prepare` get the same behaviour.
- **Stop conditions:** stop and ask if the main bundle cannot stay inside its budget, if reprojection needs a change to MapLibre's own source specs, or if projected COG warping in PR 2 needs a fork of `@geomatico/maplibre-cog-protocol` rather than our own tile path beside it.

---

## Product Contract

### Requirements

**CRS definitions (PR 1)**

- R1. A file's CRS definition is taken, in order, from: GeoParquet `crs` PROJJSON (an object, or a JSON string parsed first) and the native GEOMETRY logical type's CRS; FlatGeobuf header `wkt`; a GeoTIFF's EPSG code. A missing GeoParquet `crs` means OGC:CRS84 as today.
- R2. A bare `AUTHORITY:CODE` (or an srid) is looked up in a bundled table: UTM zones by formula (WGS 84 326xx/327xx, NAD83 269xx, ETRS89 258xx), the NAD83 state plane zones in metres and US feet, and a set of national and polar grids (at least 27700, 2154, 25832, 25833, 3035, 5070, 3005, 28992, 31370, 2056, 3067, 3006, 5514, 2193, 3577, 3413, 3031, ESRI:54009), each with the datum shift it needs (towgs84 or a datum code proj4 resolves). Geographic codes the lon/lat rule already accepts stay untransformed.
- R3. A CRS with no usable definition keeps a refusal, reworded: it names the code, says the library could not find its definition, and gives the `ogr2ogr` / `gdalwarp` command as today.
- R4. Axis order is always x = easting/longitude, y = northing/latitude, regardless of the definition's declared axis order.

**Vectors (PR 1)**

- R5. GeoParquet and FlatGeobuf features in a projected CRS are transformed to longitude/latitude after decoding, before they reach the source, for whole-file reads, viewport reads, overview reads and the Node decoders `mlym emit` and `mlym prepare` use.
- R6. `load: viewport` transforms the map view into the file CRS by densified edges (at least 21 points per edge), includes the projection's origin or pole when it lies inside the view, pads the result, and falls back to no spatial filter if any transformed point is not finite. The GeoParquet bbox covering filter, the row-group statistics checks, the FlatGeobuf R-tree rect and the feature estimates all use the transformed view.
- R7. A projected file's extent, used by `fitTo`, is transformed to longitude/latitude the same way.
- R8. Overview level selection (`geo:overviews`) treats a projected file's `gsd` in its own linear unit converted to metres.
- R9. Each reprojected source logs one console note: "`<file>` is in `<CRS>`; reprojecting it in the browser. For a large file, writing it in EPSG:4326 loads faster." No on-page notice.

**COG, EPSG:4326 (PR 1)**

- R10. A COG in EPSG:4326 (and the geographic codes the lon/lat rule accepts) is served by our own tile path: TileJSON bounds from the file extent, and tiles built by the closed-form inverse Mercator, with latitude clamped to ±85.0511° and pixels outside the source left transparent. EPSG:3857 COGs keep the plugin path unchanged.
- R11. Overview selection picks the coarsest overview whose pixel size is at most the tile's pixel size at the tile centre. Resampling is nearest. Only the blocks a tile touches are decoded.
- R12. The three rendering modes the plugin offers work on this path: photo (RGB/RGBA, nodata and mask to transparent), `raster-dem` (the same elevation encoding the plugin produces), and `colorRamp:` (the same colour function). Reuse the plugin's render code if its license and exports allow; otherwise reimplement with tests that compare against the plugin's output on a 3857 file.
- R13. A COG whose GeoKeys declare a user-defined projection (model type 1, or ProjectedCSType 32767), which is drawn misplaced today because it is treated as Web Mercator, is refused in PR 1 with the reworded R3 message, and drawn in PR 2.

**COG, projected (PR 2)**

- R14. A COG in a projected CRS with a definition under R1/R2 (or user-defined GeoKeys translated for the transverse Mercator, Lambert conformal conic, Albers, polar stereographic and Mollweide cases) is warped per tile through a coarse mesh (16×16 or an adaptive triangulation) inverse-projected into source pixel coordinates, with the R11 overview selection and the R12 rendering modes. Antimeridian-spanning sources are split; polar sources sample the interior.

**Hosts and CLI**

- R15. `mlym prepare` no longer leads with a reprojection command for a projected file it can read; it notes the CRS and keeps the command as an option for speed. `mlym emit` inlines reprojected features. An emitted style that references a non-3857 COG through `cog://` warns lossy, because the stock plugin cannot draw it.

### Acceptance Examples

- AE1. `districts-native-2272.parquet` (native GEOMETRY, EPSG:2272 PROJJSON) draws over the same place as `districts.parquet`; `fitTo` frames it.
- AE2. `districts-3857.parquet` and `districts-3857.fgb` draw (EPSG:3857 vectors are reprojected like any other CRS).
- AE3. The same projected GeoParquet with `load: viewport` reads only the row groups in view.
- AE4. `imagery-4326.cog.tif` draws aligned with `imagery.cog.tif` (3857) within one pixel at zoom 12, as photo, as `raster-dem` and with `colorRamp:`.
- AE5. A file declaring an EPSG code missing from the table is refused with the reworded message naming the code.

### Scope Boundaries

- No authored `crs:` override key in this plan; a file with a wrong or missing CRS is a data problem.
- No vertical datums, no grid-based datum shifts (NTv2, OSTN15); Helmert shifts only.
- No reprojection of PMTiles, GeoJSON or image sources.
- No network lookup of EPSG codes.

---

## Planning Contract

### Key Technical Decisions

- KTD1. **One projection chunk.** A custom proj4 2.23 build (core, Proj, the 11 projection families tmerc, etmerc, utm, lcc, aea, moll, eqc, stere, sterea, laea, somerc, with wkt-parser; no mgrs), about 28 KB gzip, plus the EPSG table, as seam chunk `proj` (`LOADERS.proj`). Reader chunks request it through their host (`getDecoder`), as the geoparquet chunk requests `geoparquet-brotli`, so the CDN build carries one copy. proj4 is pinned to a minor version because the deep imports are not a public API.
- KTD2. **Transform after decode** for vectors: in GeoParquet `toFeatures` and FlatGeobuf `collect()`, the single points every feature passes. Viewport filters transform the view, not the data.
- KTD3. **Our own COG tile path beside the plugin.** `cog-reader.ts` `handle()` routes a non-3857 file to our TileJSON and tile function; 3857 files keep `cogProtocol`. EPSG:4326 needs no proj chunk.
- KTD4. **No main-bundle code.** Wording lives in `student-messages.ts` only where unavoidable (the reworded refusal replaces the existing sentence).

### Sequencing

PR 1: U1 (proj chunk) and U4 (COG 4326) start together; U2 (GeoParquet) and U3 (FlatGeobuf) after U1; U5 (CLI) after U2 and U3; U6 (page, spec, docs, changeset) last. PR 2: U7 (projected COG) on top of PR 1.

---

## Implementation Units

### U1. Projection chunk

- **Files:** `packages/core/src/formats/lib/proj.ts` (new chunk: `projectionFor(def) → Projection { forward, inverse, toLonLat(coords), transformBounds(bbox, densify), name }`, the definition resolver for PROJJSON objects and strings, WKT1/WKT2, and codes), `packages/core/src/formats/lib/epsg-table.ts` (the R2 table, generated by a committed script under `scripts/` from PROJ with towgs84 kept), `formats/decoders.ts` (`LOADERS.proj`), `renderer/cloud-host.ts` and the host types (a `getDecoder("proj")` the reader chunks can call), `packages/core/package.json` (proj4 pinned), `tests/lazy-chunks.test.ts`.
- **Tests:** `tests/formats/proj.test.ts` against PROJ reference values: EPSG:2272 from PROJJSON, WKT2 and proj string; 32618; 54009; 27700 and 28992 with datum shifts within 1 m; densified bounds against a dense grid; non-finite fallback; axis order; unknown code.

### U2. GeoParquet reprojection

- **Files:** `formats/lib/geoparquet.ts` (keep the PROJJSON in `crsFacts`/`GeoMetadata`; replace the `geoInfo` refusal by resolving a projection; transform in `toFeatures`; transform the view in `readBbox`, `rowsInView`, `rowGroupsInView`, `canSkipByView`, estimates; transform `extent`; overview gsd units), `formats/crs.ts` if the rule needs a "can reproject" outcome, `components/student-messages.ts` (reworded refusal and the console note).
- **Tests:** `tests/formats/geoparquet.test.ts` (AE1, AE2, AE3, AE5; projjson-key variants), node readers.

### U3. FlatGeobuf reprojection

- **Files:** `formats/lib/flatgeobuf.ts` (keep header `wkt`; replace the `headerCheck` refusal; transform in `collect()`; rect and `indexLevel` in file CRS; `extent`; the header-only probe rect).
- **Tests:** `tests/formats/flatgeobuf.test.ts` (3857 file, a projected fixture, viewport).

### U4. COG in EPSG:4326

- **Files:** `formats/lib/cog-reader.ts` (`handle()` routing, TileJSON for non-3857), `formats/lib/cog-warp.ts` (new: closed-form tile builder, overview selection, block decode via geotiff `getTileOrStrip`, nodata/mask), the render modes (R12), `formats/cog-header.ts` (bounds for 4326; refuse user-defined projections, R13), `formats/cog-protocol.ts` and `ml-map.ts` fitTo from the 4326 bounds.
- **Tests:** `tests/formats/cog-warp.test.ts` (closed form against proj4 reference, overview choice, transparent outside, clamp), cog tests updated from refusal to drawing.

### U5. CLI

- **Files:** `packages/cli/src/commands/prepare.ts` (R15), `packages/cli/src/lib/data-refs.ts` (no lossy warning for a readable projected file), emit COG lossy warning for non-3857, tests.

### U6. Verification, docs, changeset (PR 1)

- **Files:** `examples/verification/reprojection.html` (projected vectors beside their lon/lat twins, 4326 COG beside the 3857 one in all three modes, the unknown-code refusal), `e2e/reprojection.spec.ts` (pixel alignment, viewport row-group counts, the console note, no page errors; maplibre-gl 4, 5, 6), docs (guides/cog.mdx, flatgeobuf.mdx, geoparquet.mdx, large-data.mdx, troubleshooting.mdx, the STAC guide's data-prep section, `mlym prepare` reference), the e2e refusal assertions updated, `.changeset/reprojection.md` (core minor, cli minor).

### U7. Projected COGs (PR 2)

- **Files:** `formats/lib/cog-warp.ts` (mesh warp through the proj chunk), `cog-header.ts` (user-defined GeoKeys → definition), fixtures (UTM and Mollweide COGs from `scripts/fixtures/cog.py`), tests, page cases, docs, changeset.

---

## Verification Contract

- Unit: projection accuracy against PROJ reference values; each reader's transform, viewport filter and extent; COG tile alignment.
- Browser: `e2e/reprojection.spec.ts` on maplibre-gl 4.7.1, 5.24.1 and 6.12.0, hermetic.
- Gates: `pnpm presubmit` exit 0; docs build with its link validator exit 0; lazy-chunks and bundle-size green with the number recorded in the PR.

## Known residuals

- **COG warp runs on the main thread** (PR 2, U7). geotiff.js decodes in its worker pool, but each tile's mesh, window clustering and nearest-pixel fill run where MapLibre calls the protocol. Measured on 1 km world files (review of U7): mean 0.5–4 ms per tile at working zooms, 5–30 ms per tile at z0–z2, worst 20–40 ms for z0/z1 tiles along a world Mollweide's or equirectangular file's edge (the adaptive mesh splits cells near the domain boundary). Follow-up: ml-dv5, "COG warp: move mesh + resample into a worker" (related to ml-cnv.8).
- **Vector extents outside a projection's domain** (PR 1, proj.ts `transformBounds`): proj4 answers a point outside Mollweide's ellipse with a clamped one, so a world Mollweide vector file's fitTo extent can come out short. The COG path samples its extent with a round-trip check instead (`lonLatBounds`, U7); the shared `transformBounds` was left as it is (its view-to-file direction must keep pole and unwrapped-longitude points the round trip would drop).

## Appendix

- Research (2026-12-04): proj4 2.23.0 reads PROJJSON (objects only) and WKT2 natively; a custom build with 11 projections is 28.4 KB gzip; PROJJSON and WKT inputs carry datum shifts correctly where modern proj strings drop them (100 to 190 m errors for OSGB36, Amersfoort, BD72); `geotiff-geokeys-to-proj4` is 115 KB gzip and drops towgs84, so not used; the 4326 closed form matches proj4 to 5.7e-14°; densified-edge bounds (21 per edge) fall short of a dense grid by 16 ft on EPSG:2272 where corners fall short by 12,940 ft; `@geomatico/maplibre-cog-protocol` 0.10.0 does not reproject (issues #43, #59 open).
- Code map: GeoParquet `crsFacts` :444, `geoInfo` refusal :687, `toFeatures` :129, `readBbox` :1168; FlatGeobuf `headerCheck` :242, `collect` :271, `readBbox` :518; COG `cog-reader.ts handle()` :283, `cog-header.ts` CRS decision :243 (user-defined projections pass as Web Mercator today); seam precedent `CloudHost.getDecoder("geoparquet-brotli")`.
