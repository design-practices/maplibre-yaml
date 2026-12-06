# @maplibre-yaml/core

## 0.11.0

### Minor Changes

- 9a33daf: A new `grid` source type declares a regular raster field on a latitude/longitude grid (elevation, temperature, density, a current, any scalar or vector field) that page code reads as numbers rather than MapLibre draws: `type: grid` with a `url`, an `encoding` (`scalar-r` or `rg-uv` for 8-bit PNGs scaled by `range`, `nullschool-json`, or `geotiff` in EPSG:4326), the field's geometry as MapLibre-ordered `bounds: [west, south, east, north]` or node `grid: { nx, ny, lo1, la1, dx, dy }`, and optional `units`, `nodata`, `bands` and `attribution`. The file is fetched and decoded once from an on-demand chunk, so pages without a grid pay nothing. `<ml-map>` and `MapRenderer` gain `getGrid(id)` (the field, or `undefined` before decode), `gridReady(id)` (a promise for it) and `hasGrid(id)` (a synchronous `boolean`, true whenever the applied document declares a grid source of that id, regardless of decode state, so a caller can tell "not yet decoded" from "no such source" without awaiting), and the element fires `ml-map:source-loaded` with `{ sourceId }` when a grid is decoded; `<ml-scrollytelling>` forwards `getGrid`, `gridReady` and `hasGrid` to its map. The field exposes `kind`, `units`, `bounds`, `grid`, `wraps`, `nx`, `ny`, `sample(lngLat)` (a number, `{ u, v, speed }`, or `null` for missing data or outside the grid, bilinear with date-line wrap), `contains(position)` (a `boolean`, true when the position falls inside the grid, so a `null` from `sample()` can be read as "outside" rather than "missing data"), `rescale(range)` and `values()`. Under live document updates a changed `url` swaps the field atomically after decode, a changed `range` or `units` rescales without a fetch, and a changed `encoding` or geometry decodes again. A module-level cache keeps a decoded field across identical fetches, bounded by both a 16-entry limit and `GRID_CACHE_MAX_BYTES`, a 256 MB budget on retained decoded bytes. Validation checks the cross-key rules (one geometry form, `range` on the byte encodings only, `nodata` shape per encoding, `format:` pointing at `encoding:`) and rejects a layer drawn over a grid, since no layer type draws one yet; `rg-uv` now requires an RGB or RGBA image (a grayscale or grayscale+alpha PNG is refused with an encoding notice), a `nodata` rule naming a channel the image lacks is an error rather than silently ignored, and a nullschool header whose rows run south to north is refused, while a geographic GeoTIFF with no explicit EPSG GeoKey is accepted as longitude/latitude. `mlym emit` leaves a grid out of the exported `sources`, keeps its declaration under `metadata["maplibre-yaml:grid-sources"]`, and reports a `contract` warning, so `--strict` passes. New exports: `GridSourceSchema`, the `GridSourceConfig` type, the `GridField` type, the `FailureFormat` type, `lowerGridSource` and `GRID_SOURCES_METADATA_KEY`.
- c1971ad: A layer's `interactive.click` and `interactive.hover` take a `tolerance` in pixels: how far from a feature the pointer may be and still count as on it, so thin lines and small points are easier to click and hover without a duplicate transparent hit-area layer. With `tolerance: 6`, a click or hover within 6 px of a feature of that layer opens its popup, runs its actions and `emit`, sets its cursor and highlight, and fires the element's `ml-map:layer-click` / `ml-map:layer-hover` events exactly as a click or hover on the feature itself does; the topmost feature within reach is the one picked. Absent or `0` keeps today's on-the-feature behaviour unchanged. The key is runtime-only, so `mlym emit` leaves it out of the exported `style.json` with the rest of `interactive:`, and a live document update that adds, changes or removes it re-binds the layer's listeners in place.
- 585aaa6: `config:` map options follow MapLibre 6.14–6.16's shapes. `dragRotate` now also takes MapLibre's `DragRotateOptions` — `{ around: pointer }` turns and tilts around the point under the pointer, `{ around: center, movement: circular | linear }` replaces the deprecated `aroundCenter` — and a changed `dragRotate` in a live document is applied in place through the handler instead of rebuilding the map. `maxBounds` may leave longitude open the way `setMaxBounds` takes it from maplibre-gl 6.16, `[-.inf, south, .inf, north]` (either bounds form), to limit only how far north and south readers can go; a half-open longitude is refused in MapLibre's own words at the `maxBounds` line. On a 6.14+ runtime the document's `state:` defaults are handed to the `Map` constructor as `globalState`, so the first frame already reads them; older runtimes keep the `setGlobalStateProperty` path. Each shape has a runtime floor (6.15, 6.16, 6.14): below it the map still does the nearest right thing — `dragRotate: true`, the latitude limits with longitude closed at ±180, the setter path — and says so in the console (at construction, and again when a live update changes the option). `transformStyle` and `globalState` are recognised as MapLibre map options, so a host's config object no longer draws an "Unknown key" warning; `globalState` under `config:` (or `runtime.map:`) is told that `state:` is the place and is never passed to MapLibre, and a function-typed option written as a value in a document (`transformStyle`, `transformRequest`, `transformCameraUpdate`, `transformConstrain`) warns and is dropped instead of being called. The Astro components and `<ml-scrollytelling>` hand a parsed document to `<ml-map>` through the new `serializeDocument` (exported from core), so an open-longitude `maxBounds` survives the trip into the `config` attribute, where `JSON.stringify` turned it into nulls.
- 3be6c1a: Layers can set the style spec's `fill-layer-blend`, `line-layer-blend` and
  `raster-layer-blend` (`normal`, `multiply`, `color`, `luminosity`,
  `plus-lighter`, `screen`, `overlay`; maplibre-gl 6.18), and vector sources
  the experimental `sparse: true` (maplibre-gl 6.17). Both are typed in the
  schema and the JSON Schema, and `mlym validate` no longer flags them as
  unknown keys: the bundled style spec moved to 26.8, which also teaches the
  validator the `interpolate-oklab` and `interpolate-oklch` expressions. On a
  maplibre-gl older than the release a key needs, the renderer drops that key
  with one console notice naming the release instead of letting MapLibre
  refuse the whole layer or source, and `mlym emit --target` below it reports
  the key as lossy. The new floors are exported as `LAYER_BLEND_RUNTIME_FLOOR`
  and `SPARSE_SOURCE_RUNTIME_FLOOR`.

  Fixed: an inline layer `source:` of type `vector` or `raster` now reaches
  MapLibre with every option you wrote. The inline path copied a fixed list of
  fields and silently dropped `scheme`, `promoteId`, `volatile`, `encoding` and
  `sparse` on vector sources and `scheme` and `volatile` on raster sources,
  while the same source declared under `sources:` kept them; both paths now
  hand MapLibre the same object.

- 141060b: Four keys that were accepted but did nothing (and warned "has no effect" since 0.9.1) are now errors that say what to write instead.

  - **`fetchStrategy: build` / `hybrid`** on a GeoJSON source fails validation: maplibre-yaml fetches a source's data in the browser when the map loads, and nothing ever fetched at build time. To inline data fetched elsewhere (at build time, by a script), write it under `prefetchedData:` — the Astro loader fills it for you. `fetchStrategy: runtime` stays accepted for one more release, as a deprecation warning: it names what always happens, so remove it.
  - **Multi-page `pages:` documents** (with their `content`, `mixed` and `map-fullpage` blocks, and the root `config.theme` and `config.dataFetching` that only existed there) fail with one error: "Multi-page documents (pages:) are not supported: write one document per page (type: map or type: scrollytelling); Astro and the web component compose pages." No package ever rendered one. A story's own `theme:` is unchanged.

  With the document go its entry points and schemas: `YAMLParser.parse`, `safeParse` and `validate` (the root-document parsers), the `parseYAMLConfig` / `safeParseYAMLConfig` aliases, `RootSchema`, `PageSchema`, `BlockSchema`, `MixedBlockSchema`, `ContentBlockSchema`, `MapFullPageBlockSchema` and their types, and `safeParseAny`'s `blockType: "root"` variant. `YAMLParser.resolveReferences` stays (a map's `source: { $ref: "#/sources/name" }` still resolves against its own `sources:`), widened to `<T extends RefScope>(config: T) => T` — compatible with existing calls; `RefScope` (`{ layers?, sources? }`) and `MULTI_PAGE_MESSAGE` (the text of the `pages:` error, for hosts that match on it) are new package-root exports. `GlobalConfigSchema` stays for the Astro integration's `loadGlobalMapConfig`, without `theme` and `dataFetching`. The hosted `root.schema.json` is no longer emitted, and `any.schema.json` is a `oneOf` over the map and scrollytelling shapes.

  CLI: `mlym validate` exits 1 on a `pages:` document with that one error; `mlym schema root` is gone (`map`, `scrollytelling`, `any` remain).

- f412962: A COG in a projected CRS now draws instead of being refused: each map tile is warped from the file to Web Mercator in the browser, as imagery, as `raster-dem` elevation and with `colorRamp:`, and `fitTo` frames it. The CRS comes from the GeoTIFF: an EPSG code the bundled table knows (UTM, state plane, the national and polar grids), the WKT GDAL stores in a citation (Mollweide, ESRI:54009), or a projection described by its GeoKeys (transverse Mercator, Mercator, Lambert conformal conic, Albers, Lambert azimuthal equal area, polar, oblique and plain stereographic, equirectangular, Hotine oblique Mercator), placed on its datum when the keys name one the library knows or carry GDAL's datum shift, and on its ellipsoid with no shift when they name no datum at all. The projection code is the same separate download the vector readers use, loaded only for such a file. A COG whose code has no definition, on a datum named by a code with no known shift or on another prime meridian, with a rotated pixel grid, or in a projection method the browser build doesn't include (Cassini-Soldner, sinusoidal), is refused with a message naming the code, the datum or the method and the `gdalwarp` command. A large world file centred off Greenwich reads only the pixels each tile needs, on both sides of its seam, and `fitTo` frames a file across 180° from its own extent rather than the whole band. A COG whose GeoKeys mark its model type as user-defined (as GDAL writes Mollweide), which used to be drawn in the wrong place as if it were Web Mercator, is now placed correctly. In the CLI, `mlym emit` words its `lossy` warning for a projected COG as it does for an EPSG:4326 one: the style draws it only with maplibre-yaml's runtime, not the stock COG plugin.
- cabefbf: GeoParquet and FlatGeobuf files in a projected CRS (UTM, US state plane, a national or polar grid, Web Mercator) now draw instead of being refused: the features are reprojected to longitude/latitude in the browser as they are read, whole or by view, and `fitTo` frames them. The CRS comes from the file (GeoParquet PROJJSON, the native GEOMETRY type, a FlatGeobuf header's WKT) or, for a bare EPSG code, from a table bundled with the library (UTM zones, NAD83 state plane including HARN and 2011, the national and polar grids, ESRI:54009), never the network; the projection code is a separate download loaded only for a projected file, and each file gets one console note naming its CRS. A COG in EPSG:4326 now draws too (as imagery, `raster-dem` and `colorRamp:`), warped to Web Mercator in the browser. A file whose CRS has no definition is refused with a message naming the code and the `ogr2ogr` command, and a COG with a user-defined projection, which used to be drawn in the wrong place as if it were Web Mercator, is refused with the `gdalwarp` command. In the CLI, `mlym prepare` no longer leads with a reprojection command for a projected file the browser reprojects (it reports the CRS and offers `ogr2ogr -t_srs EPSG:4326` after the route, to load faster), `mlym emit` writes projected GeoParquet and FlatGeobuf features in longitude/latitude, and an exported COG that is not in Web Mercator prints a `lossy` warning naming its CRS, because the stock COG plugin can't draw it, so `--strict` refuses it. Files across the 180° meridian (Alaska Albers, NAD83 UTM zone 1) draw in one piece and `fitTo` frames them, not the world; a geographic CRS on another prime meridian or in grads (NTF Paris, S-JTSK Ferro) is never drawn shifted: a vector file carrying its definition is converted, a code alone or such a COG is refused (EPSG:4818 is no longer taken for longitude/latitude); a COG in 0–360° longitudes draws round the world; a file whose CRS says longitude/latitude but whose coordinates are metres is told to set its real CRS (`ogr2ogr -a_srs` / `gdal_edit.py -a_srs`), and one in a projection method the build doesn't include is told which method; features with no place in longitude/latitude are left out with one console note. A PixelIsPoint COG is placed half a pixel more accurately, and the warped COG path cancels tiles MapLibre no longer wants and decodes each tile once for every source on the file.
- bd4db8b: A `geojson`, `vector`, `raster` or `raster-dem` source can name a STAC catalog, collection or item with `stac:` instead of `url:` — a string href, or `{ href, collection, item, asset, version }` — and the asset the source type reads (GeoParquet, FlatGeobuf or GeoJSON for `geojson`; PMTiles for `vector`; a Cloud Optimized GeoTIFF for `raster` and `raster-dem`) becomes its URL at load, after which the source loads as if that URL had been written. The collection's extent (or the item's `bbox`) frames `fitTo` before any data is read, for PMTiles archives too; the collection's producers, licensors and SPDX license become the source's attribution unless `attribution:` is set. `collection:` is found from a catalog through its `child` links, `item:` among a collection's items, `asset:` by key or role, and `version:` reads a Portolan `version-YYYY-MM-DD` archive asset. A catalog that doesn't answer, or doesn't hold what the source asked for, is a per-source notice that lists what the catalog has (collections, items, assets with their formats and roles, versions, with did-you-mean), and the element's `reload()` resolves it again — whether the host was down or the catalog has since been fixed in place. An explicit `asset:` must be a format the source type reads. Only `http(s)` links are followed from a catalog on the web. A `vector` source resolved from a collection's `rel: pmtiles` link knows the archive's layer names, so a layer over it written without `source-layer:` gets an author hint naming the layers the archive has. `stac:` beside `url:`, `tiles:` or `data:` is a parse error naming both; in format v2 `stac` sits under the source's `runtime:`. Core exports `resolveStacSources(document, options)` for JS hosts. In the CLI, `mlym validate` stays offline and checks the shape; `mlym validate --resolve` resolves every `stac:` source and reports a missing collection, item or asset, or one the source type can't read, as an error; `mlym emit` resolves `stac:` sources before export and writes the asset URL into the style (then the format's own export applies), failing with the resolver's message when the catalog can't be reached; a local catalog (a `stac:` path on disk) is read from disk and its assets are written as paths relative to the document.

### Patch Changes

- 5974d34: MLT tiles with 64-bit integer columns draw on maplibre-gl 6.21 or later, which reads them as numbers; on older versions the one notice for such a source now also names that upgrade as a fix, and the new `MLT_INT64_RUNTIME_FLOOR` constant (`"6.21.0"`) exports the release for code that needs it.

## 0.10.2

### Patch Changes

- 0148ba6: A story's map height set in a site stylesheet now takes effect in Astro. `<Scrollytelling>` loads core's `scrollytelling.css` after the site's own CSS, and its default `ml-scrollytelling { --ml-scrolly-map-height: 100vh }` won on source order, so the documented override (`ml-scrollytelling { --ml-scrolly-map-height: calc(100vh - 64px) }`, for a page under a fixed header) did nothing. The default is now declared at zero specificity (`:where(ml-scrollytelling)`), so any author rule on the element wins whichever stylesheet loads last. Stories that don't set it look exactly as before.
- fd48b20: `@maplibre-yaml/core` and `@maplibre-yaml/effects` now accept zod 4 (`zod: ^3.25.76 || ^4.6.6`) and import zod's v3 API from `zod/v3`, which zod 3.25 and zod 4 both ship, so validation, error messages, the exported schemas and the published JSON Schema are unchanged. On a fresh install with Astro 6 or 7, or without Astro, npm now installs one zod 4 for the whole site, and `npm audit` no longer reports GHSA-mrhx-c7xc-m3w5 (high, "Zod can exhaust memory while validating oversized constrained collections") through `@maplibre-yaml/*`. Next to Astro 4 or 5, which depend on zod 3 themselves, npm keeps sharing their zod 3 as before, and the advisory is still reported there through Astro. zod fixed the advisory in its zod 4 engine; the zod 3 engine maplibre-yaml validates with (at `zod/v3`, in either package) is unchanged in that respect, so this clears the audit report rather than changing how documents are validated, and maplibre-yaml validates the map documents a site's author writes, not visitor input. If your own code imports zod to extend or infer core's schemas (`MapConfigSchema.extend(…)`, `z.infer<typeof MapBlockSchema>`), import it from `zod/v3`.

## 0.10.1

### Patch Changes

- 37da0a7: A Parquet file whose geometry uses Parquet's native GEOMETRY (or GEOGRAPHY) type and has no `geo` metadata key (GeoParquet 2.x, geoparquet-io's `parquet-geo-only`) now has its CRS checked. A projected file, such as one in a US state plane, is refused with the same notice as GeoParquet with a `geo` key ("is in EPSG:2272; MapLibre needs longitude/latitude… Reproject it: ogr2ogr…"). Before, it loaded with no notice and nothing showed, because its coordinates landed off the map. Every CRS form the Parquet spec allows is read: none (longitude/latitude), inline PROJJSON, `projjson:<key>` pointing to a footer key, `srid:<n>`, and identifiers such as `EPSG:4326` or `OGC:CRS84`. When the code alone doesn't settle it, the column's geospatial statistics do. Such a file is now named by its code (`EPSG:4326`) rather than by its raw PROJJSON text. `mlym prepare` reads the CRS from the same place, so it reports these files' CRS and puts the reprojection command first.
- 2c1477f: A `__proto__` or `constructor` key where the document has no such key now gets the "Unknown key" warning, at the root or nested, in YAML, JSON and TOML. Before, the unknown-key check took both for known keys (they named JavaScript's own object properties), so a key there, typo or not, was passed over in silence. Neither key reaches the validated document or any shared object prototype, as before.
- 2c1477f: An integer too large for a JavaScript number to keep exactly now warns where it is written. Past 2^53 a number no longer holds every integer, so a feature id written `12345678901234567890` was read, silently, as `12345678901234567000`, and two ids that differ only in their last digits could become one. The warning names the digits as written and as read and says to write the id as a string, at the key's line and column (at the element, inside a list). In TOML every parse warns, so `<ml-map>`, `mlym validate` and the playground all show it. In YAML and JSON, `mlym validate` warns (in every output format) and the browser does not: the check is the new core export `bigIntegerWarnings(text)`, which tooling calls and the elements don't, so the CDN build doesn't carry it. Integers a number keeps exactly, including 2^53 itself, give no warning. It is a note, not a problem warning: `mlym validate --strict` (on by default in CI) still passes a document that has one, so no build that passed before this patch fails because of it.

## 0.10.0

### Minor Changes

- a944a09: Two new CLI commands for large data files. `mlym prepare <file>` takes a GeoParquet, FlatGeobuf, GeoJSON or PMTiles file (a local path or an `http(s)` URL, read by range requests) and reports its features, size, CRS, geometry, sort order, bbox column, row groups and overview levels. It then prints the one command that makes the file draw well, following the Large data guide's size-to-format table, and the YAML source block to paste. It reads only the footer or header (GeoJSON is counted in full up to 200 MB and estimated above that), writes no data and runs nothing; each range request gives up after 30 seconds, and a FlatGeobuf whose header records no feature count is routed by its size. `mlym breaks <file> --field <name>` computes `classify:` breaks from a whole local file with core's classify math, for sources the browser reads by view. With `-f json`, both commands report failures in `mlym convert`'s shape, `errors: [{ path, message, code }]`. Core now exports the producer-command builders its large-file notices use (`sortedParquetCommand`, `indexedFlatGeobufCommand`, `pmtilesCommand`, `overviewsCommand` for an overview GeoParquet file, `commandStem`, and `LARGE_DATA_DOCS` with the Large data guide's sections), so a map's notices, `mlym prepare` and the guide print the same command for each route; `prepare` ends with a link to the guide's section for the route it recommends.
- dae438d: Map and story documents can now be written in JSON or TOML as well as YAML, with the same validation and the same line-and-column diagnostics in every format. `<ml-map>` and `<ml-scrollytelling>` read all three from `src` (by extension or content type), inline `<script type="application/toml">` (and the YAML and JSON types), the `config` attribute and property, and `update(text)`. The format comes from the label when there is one and is sniffed otherwise. The TOML reader is a separate chunk downloaded the first time a page meets a TOML document, so YAML and JSON pages download nothing new. Errors name their format ("JSON syntax error", "TOML syntax error"), carry a new `format` field, and TOML syntax errors use the new `toml-syntax` code; TOML gets hints for unquoted colours, `null` (omit the key) and dotted keys. Changed: the `config` attribute and `update(string)` now read text through the same parser as `src`, so they accept YAML and TOML too, and a duplicate key in JSON there is an error instead of the last value winning. New in core: `parseDocumentText(text, options)`, `convertDocument(text, { to })` (converts the authored document between the three formats, keeping key order and inline expressions, and reports comments, expanded anchors and dropped nulls), `normalizeDocumentValue(value)`, `looksLikeDocumentText(text, format)` (whether JSON or TOML text is a map or story document, by the rule `mlym validate` picks a folder's files with), `readDocumentValue(text, options)` (a document's raw value in any of the three formats, unvalidated, with the same guards and error wording), `stripBom(text)` and `UNREADABLE_CODES` (the error codes that mean the text could not be read at all). In every format a root `$schema` key is accepted (and removed before rendering), nested tables under `locale` flatten to dotted keys, and date values become text; the published JSON Schemas accept both. An inline script of an unsupported type is named in the error card instead of "No configuration provided".

  The CLI's `validate`, `preview` and `emit` read all three formats; `mlym validate <folder>` also finds JSON and TOML documents by their content (a broken one still joins the run and fails), skipping other JSON and TOML files, with `--verbose` listing what it skipped and a clear message for a folder with no documents. New: `mlym convert <file> --to yaml|json|toml [--out] [--strict] [-f json]`, whose `-f json` prints the result and its losses as one JSON object. Folder discovery also checks the end of a large JSON file (sorted keys put `type` last), and a file it cannot read joins the run and fails instead of being skipped. Astro's `loadMapConfig`, `loadScrollytellingConfig`, `loadYAML` and `loadFromGlob` pick the format by extension, dev reload watches `.toml`, and content-collection schemas normalize entries first, so TOML collection entries with nested locale tables or dates validate.

- daa117d: A GeoParquet overview file (`geo:overviews`, major version 0) read by view now draws the level that fits the zoom: at each settled view, the finest level whose zoom is at or below the map's whole zoom (the coarsest one further out), instead of always the full-detail level. Levels apply whenever the file is read by view — `load: viewport`, or the default on a file over the whole-file limits counted on its full-detail rows; a smaller file is still read whole at full detail, and `load: { overviews: false }` keeps the full-detail level only. Without an author `minzoom`, such a file is read from zoom 0, so its coarsest level serves wide views; an author `minzoom` still wins. The per-view budget applies to the level being read: a level over `maxFeatures` shows the zoom-in line (no coarser level is drawn instead) with one author hint naming what the coarsest level holds there and how to rebuild the overviews, and a level that declares neither `zoom` nor `gsd` draws full detail with one hint. A level switch is a data change, not a document update: it fires no `ml-map:update-applied`, and hover and selection feature state for the source is reset at the switch, since feature ids are unique only within a level. Overview hints are shown once per source, also across the reader a live update recreates for a changed `load:`.

  GeoParquet and FlatGeobuf sources accept `load: { overviews: false }` (experimental), in v1 documents and under a v2 source's `runtime:`, and the key is in the JSON Schema. It is the switch for GeoParquet overview files (`geo:overviews`): read by view, they are set to draw the level that fits the zoom, and `overviews: false` keeps 0.9.2's full-detail level only. On a FlatGeobuf source the key warns that it does nothing; a value that isn't `true` or `false` is an error. A source key of the wrong type, such as `load: { maxFeatures: lots }`, is now reported at that key (`sources.lots.load.maxFeatures`) rather than at the source.

  New exports `readGeoParquetFacts(buffer, name)` and `readFlatGeobufFacts(buffer, name)` report what a GeoParquet or FlatGeobuf file holds — rows and row groups (rows per group, the bbox column, whether the groups are spatially sorted, overview levels with their zooms) or a FlatGeobuf header's feature count, spatial index and geometry type, plus the CRS and extent — from the file's footer or header alone, through any `AsyncBuffer` (`{ byteLength, slice(start, end?) }`, hyparquet's shape: a file handle, a range reader over HTTP, or bytes in memory). They are Node-safe and import nothing from `node:`, and a projected CRS or a GeoArrow encoding is reported (`lonLat: false`, `encoding`) instead of refused. The readers load on first use from the same on-demand modules as the decoders, so the CDN bundle does not grow.

  A `classify:` with a computed `method:` now works on a GeoParquet source read by view (`load: viewport`, or a file over the whole-file limits that switched itself to by view), instead of being refused. The breaks come from the `field` column (and the `normalize` column, if any) of the file's full-detail rows — never a coarse overview level — read once, without geometry, when the source loads, so the legend and the paint stay the same at every zoom and pan and change only when the document does. Each scanned column may be up to 32 MB compressed, counted separately for `field` and `normalize`. Over that, or when the read fails, the layer keeps its no-data colour and shows one notice naming `mlym breaks`. A missing or text field gets the usual field hint. FlatGeobuf sources read by view and vector tile sources (PMTiles) are still refused. Their notice, at parse time and at runtime, now names `mlym breaks` with the file, field, method and classes filled in, and you paste the `breaks: [...]` line it prints.

  Large-data hints and notices now point at the new [Large data guide](https://docs.maplibre-yaml.org/guides/large-data/), at the section for their route, with the command that fixes them. A view too dense to read on a GeoParquet file names both routes to every zoom — PMTiles, and an overview GeoParquet file with its tylertoo command — and a FlatGeobuf names PMTiles by way of GeoParquet. A too-dense overview level names the same overview command with a higher `drop_rate`, and an overview file in a newer `geo:overviews` format names the tylertoo 0.8.0 rebuild, or `load: { overviews: false }`, which now also silences that note. The auto-switch note on an overview file says it is read at the level that fits the zoom rather than "from zoom 0". The MLT notices link the guide's MLT section and the classify notice for a source read by view links its class-breaks section. The dense-view, decode-limit and auto-switch hints are shown once per source, also across the reader a live update recreates; a changed `maxFeatures` that is still too small hints again.

- 0e89a73: A changed document updates the running map in place. Assigning a different `config` or `src` to `<ml-map>` (or calling `reload()`, or changing `base`) now validates the whole document, then changes only what differs from the document the map shows: layers and sources by id, properties through MapLibre's setters, the legend, panel, markers and popups after them. The map object, its camera, your listeners and the layers you added through `getMap()` stay as they were; the camera moves only when the document's own camera changed (`camera="host"` on the element, or `camera: 'host'` on `MapRenderer`, keeps an update from ever moving it). An invalid document leaves the map untouched and reports why. A changed `mapStyle` still rebuilds the map, at the current camera, with no blank frame. The new element method `update(doc)` does the same as `config` and resolves with the outcome (`applied`, `rejected`, `fallback` or `superseded`) and a summary of what changed; `getDocument()` returns the document the map shows. The events are `ml-map:update-applied` (`{ summary }`), `ml-map:update-rejected` (`{ kind, errors }`) and `ml-map:state-change` (`{ values, changed }`), with `onml-map:*` props for React 19 and `update:applied`, `update:rejected` and `state:change` on `MapRenderer`. Trust is fixed per map: an update applies under the `capabilities` the renderer was built with and neither raises nor lowers them. Before 0.10, every new document rebuilt the map from scratch, reset the camera to the document's and made `getMap()` return a new object; pages that relied on the reset re-apply the document camera on `ml-map:update-applied`.

  Hosts can read and write the document's `state:` values: `setState(values)` writes declared keys (an undeclared key throws), `getState()` returns the current values, and the params panel and `setState` are one state, each reflecting the other. A changed document's new default replaces a value unless a reader wrote it. Fixed: `state:` values now survive every style load, including a host's own `getMap().setStyle()` — before, a style change dropped them and layers reading `global-state` fell back to the style's own defaults (ml-u0l). The update engine ships as a separate `chunks/update.js` next to the script, downloaded on the first update. `<ml-scrollytelling>` (and Astro's `<Scrollytelling>`) now re-applies the active chapter's `layers.show`/`hide` after an in-place update that adds or replaces layers, through the exported `watchMapUpdates` helper and `StoryController.reapplyLayers()`.

  Also in this release: `reload()` and a `base` change answer with `ml-map:update-applied` even when the document is unchanged (an empty summary; `DiffHints.reload` on `MapRenderer.update()`), while assigning an equal `config` stays silent; `update()` called before the element connects resolves with that first render's outcome (`fallback`, or `rejected` on the error card) instead of a synthetic `applied`; a layer whose `before:` names a basemap layer is pinned there and the document's other layers keep document order on top of the basemap, on first render and across updates; a document layer whose id collides with a layer the host added is reported with `MapErrorContext.reason: 'host-layer-collision'`; and a basemap rebuild moves the slot children to the new map only when it takes the old map's place (`MapRendererOptions.deferChrome` and `MapRenderer.mountHostChrome()` for hosts that build a map off the page themselves).

- 85ee765: A vector source on a PMTiles archive of MLT tiles (MapLibre Tiles, tile type 6 in the archive header) now draws without `encoding: mlt` in the YAML: core reads the header and sets the encoding on maplibre-gl 6 and later, the first version that draws MLT. An `encoding:` the author writes still wins, and `encoding` (`mvt` or `mlt`) is now a documented vector-source key in the schema and the JSON Schema. When MLT tiles fail because of 64-bit integer columns, which MapLibre decodes as BigInt and can't pass on, the map shows one notice per source naming the cause and the fixes (write those columns as doubles or strings, or build MVT tiles) instead of an error for every tile. Below maplibre-gl 6, an MLT archive gets one author note naming the version it needs. A page that registers its own `pmtiles` protocol keeps its handler and gets no automatic encoding.

### Patch Changes

- d341a28: The `<ml-map>` script is about 23 KB gzip smaller (197.8 KB to 174.7 KB), with no change to how maps, stories, classify documents or popups load. The CDN bundle no longer carries the schema descriptions (the npm build and `index.browser.js` keep them), the story stylesheet ships minified, polling and streaming load as a small on-demand `chunks/live.js` only for sources that refresh or stream, and the FlatGeobuf, GeoParquet and COG adapters now ride inside the reader chunks those formats already download, so a cloud page still makes one request per format. `decodeFlatGeobuf` and `decodeGeoParquet` are unchanged for callers. Self-hosted copies must now include `dist/chunks/` for documents with `refresh:` or `stream:` as well as for cloud-native formats; a `chunks/` folder left over from another maplibre-yaml version gets the same "copy the whole `dist/` folder" notice on the affected layer.
- ffca12d: `mlym preview` and `mlym validate --watch` no longer crash with an unhandled rejection when stopping the dev server or file watcher fails on Ctrl-C: the error is logged and the command exits 4. In core, `MapRenderer.off(event, callback)` now takes the same typed callback as `on()` instead of any `Function`; passing `off()` the callback you gave `on()` compiles as before.
- 2807025: `reload()` now retries a `pmtiles://` or `cog://` source whose reader file (`chunks/pmtiles.js`, `chunks/cog.js`) couldn't be downloaded — offline, a content blocker, a self-hosted copy without `chunks/` — and likewise any tile or image source whose TileJSON or image request failed: its url is set again, the reader is fetched anew, the source draws, and its notice line goes once it loads. Before, such a source was not counted among the sources whose last load failed, so `reload()` saw an unchanged document, asked for nothing, and the source stayed blank. Failed individual tiles (an ordinary 404) are still not retried this way. The renderer also emits a new `source:retried` event when such a source loads on a later try.
- 7d4b481: Streams (`stream:` on a GeoJSON source) now behave as documented when the connection drops or never opens. An SSE stream the browser is reconnecting from no longer shows "The data for layer … didn't load (SSE connection error)": a drop is reported only if reconnecting gives up. `reconnect: false` now keeps a dropped SSE stream closed instead of letting the browser reconnect it, and says once that the stream closed. `reconnectMaxAttempts`, `reconnectDelay` and `reconnectMaxDelay` now take effect for WebSocket and SSE streams (they were ignored, and the first retry didn't wait); the browser's own SSE retries count toward `reconnectMaxAttempts`. Under `updateStrategy: merge`, stream messages now merge into the features of an inline `data:` block instead of replacing them on the first message. A stream whose first connection fails no longer removes its layer: the layer keeps its starting data, the map's notice says once that it isn't getting live updates, and the stream keeps retrying per the reconnect options. For code using the streaming classes directly: `BaseConnection` now emits `reconnecting` before every attempt and waits before the first one, makes at most `reconnectConfig.maxRetries` attempts, and has a public `reconnect()`; SSE and WebSocket drops are reported as `disconnect`, not `error`; and `StreamManager.connect()` still rejects when the first connection fails but keeps retrying in the background until `disconnect(id)`.

## 0.9.2

### Patch Changes

- 491aafc: A GeoParquet overview file — one written by tylertoo, which stores a simplified copy of the data per zoom level as extra rows listed in its `geo:overviews` footer key — now draws each feature once. Before, every level's rows were read, so a map drew several overlaid copies of each feature (a 600-lot test file reads as 1,732 rows), counted them all against the size limits, and computed `classify` breaks and `mlym emit`'s inlined data over the duplicates. Whole-file reads, reads by view, the size guards, `classify` and `mlym emit` now read only the file's full-detail (canonical) level. A file whose `geo:overviews` version is newer than this release understands is read the same way, with a note to the author. Choosing a coarser level for the map's zoom is planned for 0.10.
- 1b941a4: GeoParquet files now open on servers that refuse every suffix range request but serve ordinary ones, such as `npx http-server`. The reader used to fall back to downloading the whole file there, and a large file was then refused as "too large" with the whole file's size wrongly described as the columns the map reads; it now asks for the file's last bytes by their offsets and reads only what the map needs, as on any other host. A file whose size a host hides from the page is described by its own size, with the header the host needs to send.
- b80ed39: GeoParquet and FlatGeobuf files are now read whole when they are small and by view when they are large, with a limit you can see and change. Before, the GeoParquet guard counted only the compressed bytes of the columns a map reads, so an 857,000-row file that downloads as 47 MB passed it and was decoded on the page (142 MB of decoded columns, over 4 GB of memory and a page frozen for seconds). Both formats now check, before reading any data, how many features the file holds (GeoParquet's footer, FlatGeobuf's header) and, for GeoParquet, how large the columns it reads are once decoded. Up to 400,000 features (and 50 MB transferred, 100 MB decoded) a file loads whole, as in 0.9.1 — a 275,000-parcel borough still draws whole. Above that, a file that can be read in parts (a GeoParquet file with a `bbox` column and sorted row groups, an indexed FlatGeobuf) is read by view, and any other is refused with a notice that names the count and how to fix it. `load: { maxFeatures: N }` is the one override: above 400,000 it raises the whole-file limit for that source. The 100 MB decoded limit still applies, so a citywide parcel file is never loaded whole however high `maxFeatures` goes. Every notice and author hint about a large file now names its cause and each way to make it draw, with a command to run: add `load: viewport`; raise `maxFeatures` — offered only up to 600,000 features loaded whole or 250,000 in a view, with the memory it costs, since a raise past that froze the page for seconds; make the file readable by view (a `gpio sort hilbert` command that adds a `bbox` column and sorts it along a Hilbert curve, or an `ogr2ogr` command that adds a FlatGeobuf spatial index); or convert it to PMTiles, drawn at every zoom (a one-line `uv run --with tylertoo` command; a FlatGeobuf file is first converted with `gpio`, so no GDAL Parquet driver is needed); and it links the GeoParquet, FlatGeobuf and PMTiles guides. A refusal no longer tells a source that already says `load: viewport` to add it, or a host without range requests to read by view: it names what blocks reading by view (no `bbox` column, unsorted row groups, no spatial index, the hosting). A FlatGeobuf served compressed is now measured by its decompressed bytes, and the note that a large file is being read by view now reaches the page while the author is developing, not only the console.
- b80ed39: `hover.highlight` now works on vector-tile sources — PMTiles archives and plain `tiles:` URLs. Before, every mouse move over such a layer logged "The sourceLayer parameter must be provided for vector source types" and nothing lit; the highlight now names the feature's tile layer, both when it lights a feature and when it clears it. Tiles that carry no feature ids can't be highlighted, so instead of failing on every move the map tells the author once — on the console, and on the page while developing — to add `promoteId: { <source-layer>: <property> }` to the source. `hover.emit` on such a layer gives the same `promoteId` advice instead of suggesting `generateId`, which vector sources don't take.
- b15c3bf: `<ml-map>` and `<ml-scrollytelling>` now read an inline document from `<script type="application/json">` or `<script type="application/yaml">` (and `text/x-yaml`, `application/x-yaml`, `text/json`), not only `text/yaml`. Before, `<ml-map>` showed "No configuration provided" for those scripts even though its stylesheet already hid them, and `<ml-scrollytelling>` ignored JSON. JSON goes through the same parser as YAML, so errors keep their line numbers and did-you-mean hints, and a syntax error in a JSON script now reads "JSON syntax error". The documented order is unchanged (property, inline script, `src`, `config` attribute), so an `<ml-map>` that carries both a JSON script and a `config` attribute now renders the script. A document script inside slot content or a nested element is no longer mistaken for the map's own document.
- b80ed39: `load: viewport` now has a limit per view, so zooming a large FlatGeobuf or GeoParquet file out to a whole city no longer reads the whole file (and re-reads it on every pan) until the tab runs out of memory. Before each read the map estimates how many features the view holds — from the FlatGeobuf spatial index or the GeoParquet row groups' extents, without downloading any features — and above the budget it reads nothing: readers see "Too many features to show here — zoom in to see them." over the map until they zoom in, and the author gets a one-time hint with the count. The default is 150,000 features per view; set it with `load: { mode: viewport, maxFeatures: 50000 }` (a whole number, 1 or more). The budget also applies to a file too large to load whole that switched itself to reading by view. A GeoParquet view is also left unread when the row groups it touches hold more than 3 × `maxFeatures` rows, since each is decoded whole: a file written in 100,000-row groups decoded about 600,000 rows for a view of 145,000 features (3.8 GB, 10 fps). Its author is told to rewrite it with about 10,000-row groups sorted along a Hilbert curve (a one-line `uvx … gpio sort hilbert` command in the hint), or — when the row groups are already small but loosely packed, as GDAL's `SORT_BY_BBOX` writes them — to sort it along a Hilbert curve, or to convert it to PMTiles. The same line shows below the source's `minzoom`, where nothing is read either, and a `fitTo` on a source read by view now frames it where its features are read: centred on the file's extent, at the outermost zoom (never below `minzoom`) whose view the file's spatial index or row-group statistics say fits the budget. A citywide parcel file used to open on a blank map at zoom 9.9; it now opens at about zoom 12 on a desktop-sized map, with parcels drawn. The line follows the page's colour scheme, is hidden whenever `<ml-map quiet>` is set (not only when it first shows), and goes when the source's last layer is removed — a source no layer draws also stops reading on every move.

## 0.9.1

### Patch Changes

- 586f1de: Pattern and icon images declared denser than the screen no longer alias. An `images:` entry with a `pixelRatio` above the display's (for example a hatch declared at `pixelRatio: 2` on a standard-density screen, or at `pixelRatio: 4` on a Retina one) used to reach MapLibre at full size and be drawn minified without mipmaps, so thin hatch strokes broke into dots and crawled as the map moved. `<ml-map>` now resamples such images to the screen's pixel ratio before registering them, keeping their size on the map, so the live document draws the same pixels as the sprite that `mlym emit` exports. SDF images are unchanged.
- dced079: A source's `loading:` block is now deprecated, because it never did anything. No per-source loading overlay was ever drawn. It still validates, so existing documents keep working, but validation now warns that `"loading:" has no effect`. The warning is a deprecation, so `mlym validate --strict` does not fail on it. You can remove the block. While a map starts, `<ml-map>` already shows "Loading map…" (and sets `aria-busy`), and a data file that fails to load is reported in the notice on the map. The JSON Schema describes the keys as deprecated, so editors say so too.
- 50c9ced: When `mlym emit --strict` refuses a document because a construct such as `markers` or `fitTo` needs a fallback, the message now says to export without `--strict`, which applies the fallback and prints a warning. Before, it said to re-run with `--with-fallbacks`, which is already the default and is an error next to `--strict`. The message comes from core's `projectStyle`: in its default `with-fallbacks` mode, called without the fallback step, it now names the step to run first (`lowerMarkers`, `lowerFitTo`).
- 82640da: `hover.highlight` now works on GeoJSON loaded from `url:`. Feature-state needs feature ids, and the library turned on `generateId` for a highlighted layer's inline `data:` only; a file loaded by `url:` (a GeoJSON file in `public/`, the most common setup), a named `sources:` entry, or a FlatGeobuf or GeoParquet file decoded to GeoJSON got a "needs feature ids" console warning and no highlight. Every GeoJSON source a highlighted layer draws from now gets `generateId: true`, without a warning, unless the author set `generateId` or `promoteId` — and an authored `generateId: false` is now respected rather than overridden, for data whose own numeric ids should be kept. Generated ids stay stable across `merge` refreshes, which keep each feature in place.
- 5ae85d3: Validation now warns about keys that the schema accepts but nothing acts on. They are deprecated, and existing documents still validate. `fetchStrategy: build` and `fetchStrategy: hybrid` have no effect, because a source's data is always fetched in the browser when the map loads. A multi-page document's `config.dataFetching` and `config.theme` have no effect, because nothing reads them; a story's own `theme:` still works. Multi-page documents themselves (`pages:`, with `content`, `mixed` and `map-fullpage` blocks) validate, but no maplibre-yaml package renders them yet, so they get one warning per document. These warnings are deprecations, so `mlym validate --strict` still passes; `--strict-deprecations` turns them into errors. The JSON Schema and the generated YAML reference describe each of these keys as "No effect (deprecated)". Each one will be either implemented or removed in a later minor release.
- 8b89359: Live-data `updateStrategy: merge` no longer empties the map when features lack the `updateKey` property. A feature without `properties[updateKey]` is now matched by its top-level GeoJSON `id`, so feeds that keep their id outside `properties` (the USGS earthquake feeds, for one) update in place with `updateKey: id` instead of dropping every feature on the first poll. Features with neither are kept rather than dropped: each update's keyless features replace the previous update's (so a re-polled feed doesn't pile up copies), and the source warns once, in the console and in the map's author notes while developing, naming the source, the key, and some of the properties the data does have. `MergeResult` gains an optional `unkeyed` count.
- e7e1756: A `$ref` that points at a source or layer that doesn't exist now fails validation at the `$ref` line, with a "did you mean" over the defined names. Before, `source: { $ref: "#/sources/quake" }` in a story passed `mlym validate` and the story's map then showed a "Source reference not found" error card. In a map or multi-page document it failed with no line number, and only after every other error was fixed. The message is the same text the map shows, so `mlym validate` and `<ml-map>` now agree. The check covers v1 maps, stories, and multi-page root documents, where a `$ref` looks only at the root `sources:` (a `$ref` to a block's own source now says to write `source: name` instead). A `$ref` of the wrong kind is also an error at its line: a layer's source pointing at `#/layers/…`, or a `layers:` entry `$ref` in a map or story, which has no root `layers:` record to point into. A reference written as a plain string, `source: "#/sources/quakes"`, is never resolved, and it is now an error on every layer type, including raster layers.
- 61aed35: A source with `refresh: { refreshInterval: … }` now fetches its URL on every tick. Before, each tick read through the data cache, which is on by default with a 5-minute lifetime, so a poll faster than every 5 minutes kept showing the first response until the cache expired, unless the source also set `cache: { enabled: false }`. Refresh ticks now always ask the server, and the new response replaces the cached copy. `DataFetcher.fetch()` gains a `revalidate` option that does the same for your own calls: it ignores a fresh cached copy, goes to the network, and caches the result. A `skipCache` fetch no longer copies the response's `ETag` or `Last-Modified` onto the older cached copy, which could have made a later conditional request return that older copy.
- 3a9b718: Several schema descriptions were wrong, and they are now corrected. Editors show these descriptions from the JSON Schema, and the generated YAML reference prints them. `showMarkers` turns on the chapter rail beside the story; it does not put markers on the map. `fitTo.source` can name any source the camera can frame, which is GeoJSON, FlatGeobuf, GeoParquet or COG, not only GeoJSON. A `params:` entry whose `type` isn't recognized shows a read-only row with the parameter's current value instead of rendering nothing. The flat `refreshInterval`, `updateStrategy` and `updateKey` on a GeoJSON source are now described as deprecated in favor of the `refresh:` block, which validation already warned about.
- 8536da4: Importing `@maplibre-yaml/core/register` or `@maplibre-yaml/core/components` during server-side rendering (Next.js, SvelteKit, Nuxt, Astro) no longer throws `ReferenceError: HTMLElement is not defined`. The modules now load in Node, and `<ml-map>` and `<ml-scrollytelling>` register in the browser as before. A server-evaluated module can import these entry points without a client-only workaround.
- 7993849: Streamed GeoJSON sources now get validation advice that matches what the map does. A source with only `stream:` is still refused, and the error now says how to start empty (`data: { type: FeatureCollection, features: [] }`). A `stream:` without a `refresh:` block now gets a warning, because the stream only connects when `refresh:` (or the legacy `refreshInterval:`) is next to it. Before, such a source validated cleanly and never connected.
- 417ce32: A layer whose `source:` names a source that doesn't exist now fails validation. Before, a mistyped name passed both `mlym validate` and `<ml-map>`, and the layer then failed on the page. The error is reported at the layer's `source:` line with a "did you mean" over the defined source names. When the cause is an inline source's `id:` (which names nothing) or a layer id used as a source name, the error says how to share the source instead. The check covers v1 `sources:`, v2 `style.sources:`, story layers, and multi-page root documents. In a root document, a block's layers can use the root's `sources:`, and the root `layers:` entries can use a source any block defines. Names that could be one of the basemap style's own sources still validate: those on a layer with `source-layer:`, on a raster layer, or in an inline style object or Protomaps basemap. For those, a near miss warns as before, and a missing one is still reported in the notice on the map, naming the layer and the source.

## 0.9.0

### Minor Changes

- 009fbf3: The on-page notice now separates what failed from hints for the author. Failures (a data file that didn't load, a layer MapLibre rejected) always show, as before: one plain line for visitors with the fix under "Details for the site's author". Author hints — did-you-mean suggestions, keys nested under `config:`, a `fitTo` typo, coordinates that look written [latitude, longitude], a chapter naming a missing layer, a value starting with the reserved `=` — now show only while you develop: on `localhost`/`127.0.0.1`/`[::1]`/`file:` pages (and `0.0.0.0`/`[::]`, the addresses a dev server started with `--host` prints) and in bundler dev builds (`astro dev`, `vite`), so visitors to a published site no longer see them. A new `debug` attribute on `<ml-map>` and `<ml-scrollytelling>` (and `debug` prop on the Astro `Map`, `FullPageMap` and `Scrollytelling` components) shows them anywhere, for checking a deploy; `quiet` still hides everything, and the console keeps every hint. A notice holding only hints reads "Notes for this map's author". `showAuthorHints()` / `authorHintsDecision()` (from `@maplibre-yaml/core/components`) expose the rule.
- 009fbf3: `config.bounds` accepts both of MapLibre's forms: four numbers `[west, south, east, north]` and two corners `[[west, south], [east, north]]` (which used to fail with "config.bounds.0: Expected number, got array"). `maxBounds`, format v2's `runtime.map.bounds`/`maxBounds` and a story chapter's `fitBounds` action take both too. A value in neither form is reported once, at its line, with the order spelled out; when the numbers only fit with latitude and longitude swapped, the message gives the swapped value to copy, and an in-range swap far from the map's own places gets an on-page did-you-mean warning, as `center` does. Values that previously validated but crashed MapLibre (a latitude beyond ±90, three numbers) are now validation errors; longitudes past ±180 (bounds crossing the antimeridian) stay allowed.
- dc16ded: Thematic maps from YAML: a layer's new `classify:` block makes a choropleth, graduated symbols or a category map without hand-writing a `step`/`match` expression. Give explicit `breaks:` (MapLibre `step` convention: n breaks make n + 1 classes, and a value equal to a break takes the class above), or `method: quantile | equal | jenks` with `classes:` to compute breaks from a GeoJSON source's data when it loads, or `categories:` for a `match` with an `other:` colour (a `value: colour` map keeps the order you wrote, numeric codes included). Map a rate instead of a count with `normalize:` (and `multiply:`, e.g. `100000` for "per 100,000"): the division is guarded, so a missing, zero or non-numeric divisor counts as no data rather than Infinity, and breaks and legend labels are in the rate's units. Colours come from a named palette (the ColorBrewer set, `viridis`, `cividis`, `okabe-ito`; case-insensitive, with a did-you-mean that prefers the palette a short name starts) or a `colors:` list; `radius:` sizes circles per class. Missing, empty and non-numeric values draw a `noData:` colour (light grey by default) or are hidden, instead of the black MapLibre paints when a `step` input is null or a string; numeric strings from CSV-derived GeoJSON are read as numbers. `hover.highlight` works on classified layers like on any other.

  Computed breaks need the whole dataset, so vector tile sources and FlatGeobuf or GeoParquet sources read by view take explicit `breaks:`. Validation explains why for tiles and for `load: viewport` in any form. A FlatGeobuf or GeoParquet file large enough to switch itself to reading by view draws in its no-data colour, with a notice asking for `breaks:`, rather than classes computed from the features in view. When the loaded data has no usable value for `field:` or `normalize:` (a misspelt or differently capitalized name, or text under numeric classes), the console and, while you develop, the map's author notes name the field, suggest the closest property name and list the data's properties.

  A map or story with a classified layer gets a legend automatically, even without a `legend:` block (`legend: false` turns it off). It lists each class with its real edges, formatted with the shared `formatNumber` (MapLibre `number-format` option names, the page's language by default), and "No data"/"Other" lines that only appear when they occur, translatable as `maplibre-yaml.Classify.NoData`/`.Other` in `locale:`. A legend block with its own `items:` lists them first and the generated classes after them; validation and the author notes point out the combination, since hand-written items usually describe the colours a layer had before it was classified. The Astro `FullPageMap` no longer warns that such a map has no legend entries. `classify:` compiles to plain MapLibre (class `exports`) and records the classes in the layer's `metadata["maplibre-yaml:classify"]`, in v1 and v2 alike; `mlym emit` bakes computed breaks into the style, loading a `url:` source's data at export (a FlatGeobuf or GeoParquet file too, recognized by its extension or the source's `format:`) and failing clearly when it cannot. `<ml-map>` fires `ml-map:layer-classified` with the classes as drawn.

- 87cbabb: PMTiles, FlatGeobuf, GeoParquet and Cloud Optimized GeoTIFF (COG) files now work from YAML alone, with no page JavaScript — in plain HTML from the CDN, under Vite and Astro, in `<ml-map>` and `<ml-scrollytelling>`, and in v1 and v2 documents. A full basemap can come from a single `.pmtiles` file too.

  **Pointing a source at a file.** Keep `type:` as the MapLibre source type and point `url:` at the file; add `format:` only for a URL without a telling extension.
  - `.pmtiles` (or `pmtiles://`) on a `vector`, `raster` or `raster-dem` source
  - `.fgb`, `.parquet` or `.geoparquet` on a `geojson` source
  - `.tif`/`.tiff` (or `cog://`) on a `raster` or `raster-dem` source

  Core registers the `pmtiles://` and `cog://` protocols once on the maplibre-gl module it renders with, before any map is created, and keeps a page's own registration. So a basemap style loaded from a URL can use `pmtiles://` too, and relative URLs inside such a style (the file inside `pmtiles://`, TileJSON, tiles, sprite and glyphs) resolve against the style.json itself.

  **Where the files can live.** Any static host with HTTP range requests: your own site on GitHub Pages, Netlify or the like, raw.githubusercontent.com, fastly.jsdelivr.net, S3, R2, and locally `npx serve`, `astro dev` and `astro preview`. Hosts that answer a request for the end of a small file with 416 (GitHub Pages, raw.githubusercontent.com, fastly.jsdelivr.net, `npx serve`), or that don't let a page on another site read `Content-Range` (GitHub Pages), are handled, and a 416 that remains says the file was found rather than to check its name. cdn.jsdelivr.net sometimes answers range requests from a compressed copy of the file: GeoParquet is then read whole, and PMTiles and FlatGeobuf read by view get a notice that says so (use fastly.jsdelivr.net, or serve the file from your own site).

  **Protomaps basemap shorthand.** `mapStyle: { pmtiles: data/nyc.pmtiles, flavor: dark, lang: es }` builds the Protomaps basemap style in the page around a Protomaps `.pmtiles` extract — no API key, no tile server. It is also accepted as `basemap:` in v2, as `defaultMapStyle`, and by the Astro map builders' `mapStyle` option.
  - A basemap written as just the file, `mapStyle: data/nyc.pmtiles` (or a `pmtiles://` URL), is the same Protomaps basemap with its defaults — the light flavor, labels in the page's language — and validation notes how it is read.
  - Flavors: `light`, `dark`, `white`, `grayscale`, `black`, in any case.
  - Labels in `lang:`, or else in the page's language. Arabic, Hebrew, Persian and Urdu labels are drawn right to left: maplibre-gl 6.9 and later do it themselves; with an older maplibre-gl, core sets MapLibre's right-to-left text plugin, downloaded from unpkg.com the first time such a label is drawn.
  - OpenStreetMap and Protomaps attribution.
  - Protomaps' hosted fonts and icons, unless `glyphs:` and `sprite:` name your own copies. When the fonts, the icons or both can't load, the map's notice says which, names the host (or your path) and the fix; on maplibre-gl 4, whose basemap draws nothing without its fonts, the labels are left out so the rest of the basemap draws.
  - A Protomaps file cut with the older tile schema (before late 2024), which would draw only land and water, gets a notice to cut a new extract.
  - The document's layers draw on top; `before:` and story chapters can name the basemap's layers by id.

  **FlatGeobuf and GeoParquet** are read into an ordinary GeoJSON source, so popups, legends, `classify:`, `fitTo` and clustering work unchanged.
  - `load: viewport` reads only the features in view from a large file — one with a FlatGeobuf spatial index, or a GeoParquet `bbox` covering column and location-sorted row groups.
  - Size guards keep a too-big file from freezing the tab, also when the server doesn't say how big the file is.
  - GeoParquet reads only the columns the document uses — its layers, popups, labels (`{Site Name}` tokens included), filters, `classify:` and a story's chapter actions; `columns:` chooses them, `columns: all` reads every one. It usually opens a file with one request (a host that answers 416 for a small file costs a second), and reads WKB geometry from snappy, zstd, gzip, lz4 or brotli files.
  - A misspelt `classify:` field on a GeoParquet source still gets the did-you-mean and the file's column names, and a column that `columns:` leaves out is named as such.

  **COG.**
  - On a `raster` source a COG draws as imagery; on a `raster-dem` source it is elevation for `hillshade` layers and 3D `terrain:`.
  - A single band of values (a vegetation index, a temperature) is coloured with `colorRamp: { palette, min, max }`, using the `classify:` palette names or your own `colors:`; `classes:` draws flat classes, along your `colors:` too.
  - `fitTo` frames a COG's own extent, already on the first frame: `<ml-map>` reads the file's header while the page starts, within the same `fitTo` wait as a GeoJSON file (`MLMap.fitToWaitMs`, 1.5 seconds), and the reader reuses that read, so a COG's first 64 KB are requested once.
  - COGs must be in Web Mercator (EPSG:3857): a file in another projection is refused with the `gdalwarp` command that converts it, also when its header lies at the end of the file. A GeoTIFF that isn't cloud-optimized still draws, with an author hint giving the `gdal_translate -of COG` command.
  - COGs need maplibre-gl 4.5 or later.

  **GitHub Pages project sites.** `base` now applies to the file inside a `pmtiles://` or `cog://` URL and to the basemap shorthand's `pmtiles:`, `glyphs:` and `sprite:`, so relative paths work there.

  **When a file fails**, the map's notice says why in plain words, and the rest of the map still draws:
  - a server without range requests (`python -m http.server`), or CORS;
  - a wrong path that returned a web page, or a missing file;
  - a GeoParquet or FlatGeobuf file whose name doesn't say what it is (a `.pq` file, read as JSON), with the fix: rename it or add `format:`;
  - a host that compresses the parts of files it sends (cdn.jsdelivr.net);
  - a file in the wrong projection;
  - a Zstandard-compressed FlatGeobuf;
  - GeoArrow-encoded GeoParquet geometry (with the command that rewrites it as WKB), or a Parquet file without geometry metadata;
  - a PMTiles file that isn't a Protomaps basemap, or a basemap's reader that couldn't be downloaded (the map still loads);
  - a file too large to read whole;
  - a Content Security Policy that refuses the COG reader's `blob:` workers (the notice names `worker-src 'self' blob:`).

  **Validation** reports each of these with the fix: `type: pmtiles` / `flatgeobuf` / `geoparquet` / `cog` / `mbtiles`; a format on the wrong source type; live data (`refresh:` / `stream:`) on a FlatGeobuf or GeoParquet source; `format: parquet` (did you mean `geoparquet`); a misspelt basemap flavor, key, language or palette; a basemap `pmtiles:` that isn't a `.pmtiles` file; a GeoParquet `columns:` list that leaves out a property the map uses (a popup, label, filter, `classify:` or chapter action), naming each one; a qualitative palette (`okabe-ito`, `Set1` …) used as a smooth `colorRamp:`, a `colorRamp:` whose `max` isn't above `min` (with `reverse: true` for high-to-low colours), and a COG `tileSize` the reader doesn't draw; and, in a v2 document, a maplibre-yaml source key (`colorRamp:`, `format:`, `load:`, `columns:`) written outside the source's `runtime:`.

  **`mlym emit`**
  - writes PMTiles sources as `pmtiles://` URLs, a Protomaps basemap as the full style it generates, and COG sources as `cog://` URLs (with `#dem`, the `colorRamp:` as `#color:`, and `tileSize: 256`); the exported style then needs those protocols registered;
  - converts FlatGeobuf and GeoParquet files to inline GeoJSON, and classify breaks computed at export read both.

  **Size.** The readers are bundled inside core, so there is nothing extra to install, but they are not part of core's main script: a page downloads a reader only when a map uses its format (see the entry on on-demand format readers). Cloud-native support adds about 24 KB gzip to `register.browser.js`. Across the whole 0.9 release (including thematic maps, translatable UI strings and number formatting), `register.browser.js` grows from about 125 KB to about 175 KB gzip (+50 KB) since 0.8.1.

- 009fbf3: `fitTo` on a `url:` source now opens already framed, with no jump. `<ml-map>` starts fetching the file as soon as it reads the document and builds the map with the data's bounds, so the first frame is on the data instead of the authored `center`/`zoom` followed by a jump (and a second set of basemap tiles). The file is still requested once — the map's source reuses the same download and the source's `cache:` settings — and `base` applies as before. Story maps and the Astro components get the same. While the file loads, the map waits before its first paint, for up to 1.5 seconds, so that the first frame is already framed. On slow data that wait is visible as a short delay before the basemap appears. If the file takes longer than 1.5 seconds, the map is built at `center`/`zoom` and frames the data when it lands, as in 0.8; `MLMap.fitToWaitMs` changes the wait (`0` turns it off). For hosts that build a `MapRenderer` themselves, the new `sourceData` option hands over a load already in flight.
- c70afac: Popup numbers are now formatted with `Intl.NumberFormat` in the reader's language. A popup item's `format:` accepts MapLibre's `number-format` options — `locale`, `currency`, `unit`, `min-fraction-digits`, `max-fraction-digits` — e.g. `format: { currency: EUR, max-fraction-digits: 0 }`, so the vocabulary is the one authors already use for label `text-field`s. Without a `locale`, numbers follow the page's language (the nearest `lang`, on `<ml-map>` or `<html>`), then the browser's. A tag written with an underscore (`lang="en_US"`, `locale: de_DE`) is read as `en-US` / `de-DE`, and a locale or option that `Intl` rejects falls back in steps: the same options in the default locale, then in the browser's, then grouping and decimals alone, so the number is never shown bare unless nothing else works. A number stored as text (`"54000"`, as CSV data or a text column written by `ogr2ogr` carries it) is formatted like the number, the way `classify:` reads it; text that isn't a number is shown as stored. The older d3-style string (`format: ",.0f"`) keeps working but now follows the page's language too instead of always using US English: on a `lang="de"` page it gives `8.336.817`. The formatter is exported as `formatNumber(value, options, defaultLocale)` for hosts and generated legend labels; the params panel's slider readout uses it as well.
- 3c09355: A layer's own legend entry (`legend: { label, color }`) now makes the map show a legend, even without a `legend:` block — as a classified layer already does in 0.9. Before, the entry was silently ignored unless the document also had a `legend:` block, so a map that described its layers for the legend showed none. The automatic legend uses the defaults (top-left, open, headed "Legend"); a `legend:` block still places and titles it, and `legend: false` turns it off. Stories get the same in their pinned legend.
- 4383762: The CDN build now loads format readers on demand, from files next to `register.js`. The PMTiles, FlatGeobuf, GeoParquet and COG readers and the Protomaps basemap style generator are not inside `dist/register.browser.js` (about 175 KB gzip). They are separate files in `dist/chunks/`, which the browser fetches relative to the script only when a map uses that format: `pmtiles.js` (about 8 KB gzip), `flatgeobuf.js` (about 12 KB), `geoparquet.js` (about 23 KB), `geoparquet-brotli.js` (about 68 KB, only for a brotli-compressed GeoParquet file), `cog.js` (about 132 KB), and `protomaps-basemap.js` (about 7 KB). Four more files hold image codecs for COGs, `cog-deflate.js`, `cog-jpeg.js`, `cog-lerc.js` and `cog-zstd.js` (about 5 to 48 KB each); they load only when an image is decoded outside the COG reader's background workers, so drawing a COG normally fetches none of them. A page without such a map downloads nothing extra, and on a map that uses one, only that format's sources wait for its reader: the rest of the map draws without it. Loading from unpkg or jsDelivr needs no change. If you host maplibre-yaml yourself, copy the whole `dist/` folder rather than a single file: when a reader can't be downloaded (a missing file, offline, a content blocker), the map's notice names the file and says what to do, and every other layer still draws; `reload()`, or the next tile the map asks for, downloads the reader again. The npm build splits the same way (`dist/formats/`, with shared code in `dist/shared/`), so Vite, Astro and webpack apps get the readers as lazy chunks of their own build; Node use (`mlym emit`, server rendering) works as before. `mlym preview` serves the reader files next to the bundle.
- c70afac: Behaviour change for plain-map legends: the legend's collapsible header now always reads "Legend" (or its translation, `maplibre-yaml.Legend.Title`), matching story legends, and a custom `legend.title` is shown as a heading inside the panel instead of replacing the header. A title of "Legend", or none, adds no heading. Documents need no change; a screen reader now announces every legend the same way ("Legend, expanded"). CSS that styled `.legend-title` as the author's title should target the new `.legend-heading`.
- df0ea66: A slow map now says it is loading. While `<ml-map>` starts it carries `aria-busy="true"`, and if the map hasn't drawn after about a second a small, muted "Loading map…" appears in its middle (`role="status"`); both go away as soon as the basemap draws, or when an error card replaces the map. A fast map never shows it. It applies to story maps too, and `quiet` doesn't hide it, since it isn't a notice; a page with its own loading UI hides it with `ml-map .ml-map-loading { display: none; }`. The text is translatable as `maplibre-yaml.Loading` in `locale:`. The "Accessibility & languages" guide also shows an `ml-map:not(:defined)` rule for the moment before the script has loaded.
- c70afac: Maps can now be named and described for screen readers. A document's new top-level `title:` replaces MapLibre's generic "Map" as the canvas's accessible name, and `description:` (the map's alt text: what it shows and what it means) is linked to the canvas with `aria-describedby` through a visually hidden element. Both keys work the same in v1 and v2 documents and in stories (where they name the story's map). MapLibre's own `role="region"` and keyboard handling are kept; without a `title`, the name stays MapLibre's `locale["Map.Title"]`. On export, `title` becomes the style's root `name` and `description` is kept in `metadata["maplibre-yaml:description"]`.
- 009fbf3: Strings starting with `=` in style values are now warned about, as the format reserves them for a future expression shorthand. `text-field: "=upper({name})"` used to validate silently and draw the text as written; it now gets a positioned warning — in `mlym validate`, the browser console, and the on-page notice while developing — suggesting a MapLibre expression (`["upcase", ["get", "name"]]`). The check covers `paint:`, `layout:` and `filter:` values and story `setPaintProperty`/`setLayoutProperty` values, in format v1 and v2; prose is never checked, and MapLibre's `==` operator never warns. Text that really starts with `=` is written `["literal", "=…"]`, which never warns.
- c70afac: Every piece of text the library puts on a map can now be translated through the same `locale:` table MapLibre reads for its controls (`config.locale`, or `runtime.map.locale` in v2). The library's keys start with `maplibre-yaml.` — `maplibre-yaml.Legend.Title`, `maplibre-yaml.Notice.Title`, `maplibre-yaml.Story.Chapters`, and so on — so one table translates MapLibre's zoom buttons and the legend, the "part of this map couldn't load" notice, error-card titles, the height hint, the params panel's notice, and a story's chapter rail, legend button and missing-image note. English stays the default and the only bundled language; the new "Accessibility & languages" guide lists every key. A misspelt `maplibre-yaml.*` key is reported by validation with a did-you-mean, and also in the map's author notes while you develop. The table is exported as `DEFAULT_STRINGS` / `createStrings()`, and `<ml-map>` gains `uiString(key)` so host chrome can use the document's text. Astro's `<FullPageMap>` labels its zoom and reset buttons from the same table (MapLibre's `NavigationControl.ZoomIn`/`ZoomOut` and `maplibre-yaml.FullPageMap.ResetView`).

### Patch Changes

- 7481a5e: A layer whose `before:` names a layer the map doesn't have — a typo such as `before: places_subplaces`, or a layer id from a different basemap — is now drawn on top of the map instead of being dropped. Before, MapLibre refused the layer and the data disappeared with only a console error. While you develop, the map's author notes say what happened and suggest the closest layer id from the document or the basemap. A story chapter that names a missing layer now also gets suggestions from the basemap's layer ids.
- bdad6ab: On a narrow map, a legend and the layer panel in the two top corners (or the two bottom corners) no longer overlap. When both corners on one edge are in use, each takes at most half the map's width and wraps its text; a corner on its own keeps the full width.
- b8c7715: `mlym emit` (and core's `projectStyle`) now writes a GeoJSON source given by `url:` the way the MapLibre style spec expects it, as `data: <url>`, for named sources and for inline sources on a layer. Before, the source was copied as `{type: geojson, url: …}`, and maplibre-gl rejected the whole emitted style over the unknown `url` property. Because the emitted source now loads its URL, a live `url:` source (`refresh:`, `stream:`) is reported as a `contract` warning (the live updates don't carry over) instead of `lossy`, so `--strict` accepts it.
- b345024: `fitTo` now keeps a margin around the data when `padding:` isn't given, so the circles and icons at the data's edges are drawn whole and the bottom one isn't hidden under MapLibre's attribution on a phone. The margin is 8% of the map's shorter side, between 12 and 48 pixels (48 on a desktop window, about 30 on a phone, so the data doesn't shrink on a small screen), with the room MapLibre's bottom controls take added at the bottom — measured on the map, with the attribution counted expanded, so tapping its (i) button on a phone doesn't cover the data. Before, `fitTo` framed the data's exact extent. An explicit `padding:` is used as given; `padding: 0` frames the exact extent as before. `mlym emit` computes the exported camera with the same default.
- 377e4d7: `fitTo: tracts` (just the source name) now works as shorthand for `fitTo: { source: tracts }`. Before, it stopped the map with "Expected object, got string". A misspelt name in the shorthand gets the same did-you-mean warning as the object form.
- 10b7101: A layer can now say `legend: false` to stay out of the legend; on a classified layer this also leaves out its generated classes. Before, `legend: false` on a layer stopped the whole map or story with "Expected object, got boolean". It works in v1 maps, stories and a v2 layer's `runtime:`. When every classified layer opts out, no automatic legend is added.
- dd2f167: On a phone, a story's pinned legend no longer covers the map's notice ("Part of this map couldn't load", and the author notes while you develop). When the legend button or its open panel reaches into the notice's place at the top of the map, the notice moves beside the legend or, without room, below it. A page can position the notice itself through the `--ml-map-notice-top`, `--ml-map-notice-left`, `--ml-map-notice-transform` and `--ml-map-notice-max-width` custom properties.
- 5f95ed6: Validation (and `mlym validate`) now warns when a map has no basemap (`config.mapStyle` in v1, `style.basemap` in v2). `<ml-map>` refuses such a map with an error card, so the warning brings validation in line with what the page shows. It is a warning, not an error, because the Astro builders can fill the basemap in from a site-wide `defaultMapStyle`.

## 0.8.1

### Patch Changes

- 10f3435: When `base` is set on `<ml-map>` or `<ml-scrollytelling>` and a file under it is not found, the error card (and the data notice) now explains `base` instead of giving page-relative path advice that does not apply. Previewing a GitHub Pages site with `base="/my-repo/"` from inside the repo folder (so the page is at `/`) now says the page is outside `/my-repo/` and to either remove `base` while developing or serve the folder one level up and open `/my-repo/`, noting that the folder must be named like the base (a GitHub "Download ZIP" folder is called `my-repo-main`). A page served at the base without its trailing slash (`/my-repo`, as `astro dev` and `npx serve` do) counts as inside it. With `base="/"` (what the Astro components pass on a site at the root) the card says paths start at the site root (`public/`) rather than quoting `base="/"`, and a base on another site gets no local-preview advice.
- 41b3bcd: The console no longer blames your YAML for icons the basemap is missing. On OpenFreeMap Liberty at street zoom, every map logged `[maplibre-yaml] layer references image "office" but no images: entry, sprite, or addImage call supplies it.` for POI icons the basemap's own sprite lacks (`office`, `running`, `swimming_pool` …), which the document could do nothing about. That warning now appears only for image names your document uses: in its layers (`icon-image`, `*-pattern`, including every branch of `match`/`case`/`step`/`coalesce`) and in a story's `setLayoutProperty`/`setPaintProperty` chapter actions. If a layer builds its icon name from feature data (an expression or a legacy `"{icon}-15"` token string), a missing name gets a softer note that says it may be a basemap icon. `MapRenderer` gains `noteImageReference(property, value)` for names a page sets at runtime. This is an additive change; existing code needs no action.
- 45fa5e7: Keys nested one level too deep under `config:` are no longer ignored silently. `markers`, `legend`, `state`, `popups`, `images`, `controls`, `terrain`, a story's `theme` and the other document-root keys now warn `"markers" belongs at the top level, next to config:, not inside it`, with the line number. A `config:` key that is neither a maplibre-yaml option nor a MapLibre map option warns `Unknown key "fooBar" in config`, with a did-you-mean when one is close (`maxZom` → `maxZoom`). Real MapLibre options (`cooperativeGestures`, `zoomSnap`, `canvasContextAttributes`, …) are still passed through without a warning.
- 45fa5e7: Two chapters with the same `id` are now a validation error that names both lines: `Two chapters have id "the-met" (lines 96 and 144). Each chapter needs its own id: rename this one.` Copying a chapter and forgetting to change its `id` used to validate, then fly the copy to the original chapter's camera and send its rail dot back to the original. The error shows on the page's error card, in `maplibre-yaml validate`, and in the Astro loaders.

  Two layers with the same `id` still render, as in 0.8.0: the first one is drawn and the repeat is skipped. Validation now warns about it (`Two layers have id "walk" (lines 40 and 52): the first one is drawn and this one is skipped`), and the map's notice says the same in place of MapLibre's "already exists" error. Before, the repeat could also add a second copy of its source.

- e4f8760: A `config.fitTo.source` that names no source (a typo such as `source: place` for `places`) is now reported on the map, not only in the console: the notice says `fitTo.source "place" names no source in sources: — did you mean "places"? The map keeps its own center and zoom.` The console warning gains the same did-you-mean. Hosts using `MapRenderer` directly receive it through `onError` with the new context `{ kind: "fit", sourceId, suggestion }` (non-fatal). This is an additive change (a new `MapErrorContext` kind); existing code needs no action.
- 45fa5e7: Plainer wording for common YAML and validation errors. An indentation slip no longer reads "Nested mappings are not allowed in compact mappings" at the line above the mistake. It now names the line to fix and both columns: `YAML indentation error: Line 97 is indented differently from line 96 above it: "title:" starts in column 6, but "id:" starts in column 5…`. A value containing `: ` is told to use quotes. A missing required key says so and shows what to add (`Chapter 4 ("brooklyn-bridge") is missing center: — add center: [longitude, latitude].`) instead of `Expected array, got undefined`. Every error inside a chapter now names the chapter as the author counts it, from 1 and by id. The error `path` (`chapters.3.center`) is unchanged for tools.
- 79f1211: A data file that holds a single GeoJSON `Feature` or a bare geometry (what geojson.io, a tutorial or a copied feature often gives you) now loads, read as a one-feature collection, instead of showing "it isn't GeoJSON". JSON that really isn't GeoJSON now says "it is JSON but not GeoJSON (expected "type": "FeatureCollection")", and a CSV file (a `.csv` path, a Google Sheet published as CSV, or a text/csv response) says "CSV files aren't supported — convert it to GeoJSON (e.g. geojson.io or QGIS)" with a link to the docs, instead of "it isn't JSON".
- 187108e: A label layer (`type: symbol` with `text-field`) that doesn't set `text-font` now uses the basemap's own font. MapLibre's default font stack ("Open Sans Regular, Arial Unicode MS Regular") doesn't exist on OpenFreeMap and most other basemaps, so every such layer filled the console with glyph 404s and a warning per character. The layer now borrows the basemap's "Regular" font (Noto Sans Regular on OpenFreeMap Liberty), or, if the basemap has none, the font its labels use most. If the basemap names no font at all, the console says once which layer needs a `text-font` and how to add one. A `text-font` you set is never changed.
- 8dd3cec: More validation errors are worded in plain language, the same in the browser's error card and in `maplibre-yaml validate`:

  - `center: -73.982, 40.743` (no brackets) says `center needs square brackets: center: [-73.982, 40.743]`, not `Expected array, got string`. The same goes for a marker's `at:`.
  - A value outside a fixed list (`alignment: middle`) lists the allowed values and suggests the likely one: `"middle" is not one of left, right, center, full. Did you mean "center"?`.
  - A `"` inside a `"…"` value is explained at its line (it ends the value early; use single quotes around the value, or write `\"`). It used to read `Unexpected scalar at node end`.
  - A document whose `type:` line is missing says `The document is missing type: at the top — add type: scrollytelling` (or `type: map`, going by the document's shape) wherever it is checked.
  - Astro's build-time validation error (`loadScrollytellingConfig`, `loadMapConfig`, `loadFromGlob`) prints `Chapter 3 ("summit"): …` without repeating the `chapters.2.centre` path, as `maplibre-yaml validate` does. The structured `path` on each entry is unchanged.
  - One mistake gives one message. A `centre:` typo is reported once, not again as an unknown `config:` key.

  Code that shows errors to readers can use the new `displayPath()` helper. It leaves out the 0-based `chapters.3` path when the message already names the chapter (`Chapter 4 ("brooklyn-bridge") …`); the `path` itself is unchanged for tools. This is an additive change; existing code needs no action.

- c6daeec: The on-map notice now reads well to a site's visitors as well as its author. It leads with one plain line, "Part of this map couldn't load". The fix (file paths, folders, did-you-mean) sits in a "Details for the site's author" section below it, so it no longer fills the map on a published page. That section starts open while the page is served from your own computer (`localhost`, `127.0.0.1` or a `file://` page) and closed on a published site, where a click opens it. The notice stays dismissible, and `quiet` still keeps it, and the zero-height hint, off the page.
- 45fa5e7: Validation now warns about three mistakes that used to pass silently. A chapter's `layers.show` / `layers.hide` or an action's `layer:` that is a near miss of one of the story's layers (`walking` for `walk`, `place` for `places`) gets a did-you-mean; names unlike any document layer are left alone, since they may be basemap layers. A `fitTo.source` that names no source under `sources:` says the map will keep its center and zoom, and suggests the closest name. A source whose `url:` or `data:` is a CSV file (`data/places.csv`, a Google Sheets `output=csv` link) says CSV isn't supported and to convert it to GeoJSON.
- bd78c8b: On phone-width maps, the scale bar (`controls: { scale: true }`) is no longer hidden under MapLibre's attribution text. MapLibre opens its compact attribution expanded across the bottom edge until the first drag; 0.8.0 started it collapsed only when a legend or slot sat in the bottom-left corner. Any MapLibre control in that corner, such as the scale bar, now counts too. The (i) button still opens the attribution.
- d08185d: Valid MapLibre expression operators added in recent maplibre-gl versions (`split`, `join`, `elevation`, `semiliteral`, …) no longer warn as unknown. The list of known operators was written by hand and had fallen behind; `maplibre-yaml validate` turns warnings into errors when it runs in CI, so a valid document using one of them failed validation and builds. The operator list, and the list of operators that may take no arguments (`["elevation"]`), now come from the MapLibre style specification itself, so operators MapLibre adds later are recognised too. A typo still gets a "did you mean" hint.
- 9434721: Stories now always show the chapter you are reading. After scrolling back a little and forward again near a chapter boundary (a trackpad overshooting and correcting), the previous chapter could stay active, with the wrong camera and layers and the current card faded, until the reader scrolled into the next chapter. And on phones the map moved to the next chapter while its card was still below the screen. The active chapter is now worked out from the page's scroll position on every scroll: the chapter whose card is on screen and nearest the middle. This applies to `<ml-scrollytelling>` and the Astro `<Scrollytelling>`.
- 3cdc4a2: Story chapter cards no longer hide what the chapter is about. On wide screens a centre-aligned chapter (the default) put its card over the middle of the map, right on the chapter's `center`; the camera is now offset so that point shows above the card, as it already did beside left/right cards and on phones.
- 84cddc7: A story's legend is now pinned above the chapter cards and never moves while the story scrolls. Before, cards passing over a corner covered the legend, on phones for most of each chapter. The legend sits top-left by default, opposite the chapter rail, or top-right on a wide screen whose cards are all `alignment: left`; a `legend.position` you set still wins. With the new `legend.collapsed: auto` (the story default) it is a compact button labelled "Legend" (the legend's own title heads the open panel) on phones and wherever cards pass its corner, and open everywhere else; `true` and `false` fix it either way. The button is a real button: it opens the legend as a panel above the cards, Escape closes it and returns focus to the button, a tap outside closes it on a phone, and focus is never trapped, so the map stays usable. A long legend scrolls inside the panel, and the panel does not animate under reduced motion. A `slot="legend"` child (also from Astro's `Scrollytelling`) fills the same panel. The rest of the map's chrome (scale bar, attribution, zoom buttons, corner slots, the params panel, the on-map notice) also stays put in its corner, under the cards; on phones the attribution stays a compact (i) button. Plain `<ml-map>` legends are unchanged.

  On a phone on its side (a short landscape screen), cards are narrow and short and sit on the left, with the chapter's subject beside them. Before, desktop cards were taller than the screen and a centred one covered the subject. Chapter photos and videos are capped at 40% of the screen height, so a full-width card's photo no longer fills the map, and full-width cards keep the chapter's `center` above them as centred cards do.

- 220f079: A chapter's `fitBounds` action now always frames its bounds, even under a tall centred card. The card's camera offset and the action's own `padding` were added together, so with `padding: 100` under a centred card the total could be taller than the map: MapLibre refused ("Map cannot fit within canvas") and the camera stayed put. The card offset is now reduced as needed so the bounds always get at least a fifth of the map.
- 75649c0: Reading a story with the keyboard now goes one chapter at a time. While a story is on screen, PageDown and Space (PageUp and Shift+Space back) scroll to the next (or previous) chapter and centre its card. Before, a screen-high page jump skipped the first chapter and left some cards cut off at the screen edges. Before the first chapter and after the last, and whenever focus is in a field, button or link, the keys scroll the page as usual. A chapter taller than the screen is read a screen at a time, from its top going forward and from its end going back, before the keys move on. Several quick presses step one chapter each, even while the page is still scrolling from the previous press.
- fc9e64c: Stories gain two optional settings for authors who want to manage layout themselves. Nothing changes unless you set them. `cameraOffset: false` (story level) centres each chapter in the whole map instead of offsetting the camera to keep `center` clear of the card. A chapter's own `padding:` (a number, or `{ top, right, bottom, left }` in pixels) is used as written for that chapter's camera. These are additive keys; existing stories need no change.
- f9f5526: The narrow side-card layout for a phone on its side applies to touch screens only, so a short desktop browser window or an embedded frame keeps the `alignment` the story asks for.
- 3ce86ed: More mistakes are now explained on the page, not only in the console. A document-level key written inside `config:` (for example `markers:` or a story's `theme:`) is listed in the map's notice with its line. A chapter whose `layers.show`/`layers.hide` or action names a layer the map doesn't have says so, with a did-you-mean, when the chapter runs; before, the layer silently never appeared. A chapter image or video that fails to load is replaced by a short note. Visitors read one plain line ("This chapter's image couldn't load."). The file name and the reminder that capital letters count sit under "Details for the site's author", which is open while the page is served from your own computer and closed on a published site. `ValidationWarning` gains an optional `onPage` flag (warnings that are also shown on the page); this is an additive change and needs no action.
- c832382: `<ml-scrollytelling quiet>` now works like `<ml-map quiet>`. It hides the story map's "Part of this map couldn't load" notice and a chapter's "image didn't load" note, and every message stays in the console. Before, a story ignored the attribute. The image note now refers to "most web servers" for the case-sensitive file name, not a particular host. A chapter image that had already loaded before the story started is no longer reported as missing just because it has no intrinsic size, as some SVGs don't.
- e1c5ceb: The chapter rail's dots (`showMarkers: true`) now stand out on any basemap. They are white with a dark outline, and the current chapter's dot is larger and filled dark with a white ring, so it is marked by size and fill and not by colour alone. Before, every dot was `#3FB1CE` with a white border, which disappeared on water, teal and pale basemaps. Keyboard focus on a dot shows a dark ring with a white halo. `markerColor` still fills the dots with your own color and now keeps the dark outline; it no longer has a default value.
- 75649c0: Rotating a phone, or resizing the window, in the middle of a story now keeps the reader's place and the right camera. The chapter being read stays on screen; before, the page kept its scroll offset in pixels while every chapter changed height, so the reader landed chapters away. The map is resized before the chapter's camera is worked out, so the camera lands on the active chapter with the new layout's offset; before, a rotation that changed the chapter could leave the map at the previous chapter's place. A chapter with `rotateAnimation` or `spinGlobe` keeps turning from where it was through any number of resizes and rotations, with its new offset.
- 26badbc: A map whose `center` is written latitude first (`center: [40.75, -73.98]`, the order many web maps display) now says so on the map instead of opening on an empty spot with no hint. Once the document's data has loaded (inline or from a file), if the center is far from it (further than the data is spread out) and the swapped pair lands on it, the notice says: "`center` is [40.75, -73.98], but this map's data is around [-73.98, 40.75]. Coordinates are [longitude, latitude]: did you mean center: [-73.98, 40.75]?" Maps framed by `fitTo` or `bounds` aren't checked, since their center isn't used. `MapErrorContext` gains a `"center"` kind with `center` and `swapped` fields; this is an additive change and needs no action.
- 8dd3cec: A `center:` written latitude first is now flagged. `center: [40.75, -73.98]` (the order map sites show) used to validate and open a blank map thousands of kilometres from the data. When the swapped pair lands on the document's own data, markers or other centers and the written pair is far from all of them, validation and the map's notice now say `center is [40.75, -73.98] — coordinates are [longitude, latitude]; did you mean [-73.98, 40.75]?`. The same applies to a story chapter's `center:`. A latitude beyond about ±85, which a web map can't show, warns too. Places that are simply far apart (a world tour, or one chapter on another continent) are not flagged.

## 0.8.0

### Minor Changes

- c354c2c: When part of a map fails but the rest works, `<ml-map>` now says so on the map. A small dismissible notice at the top of the map lists each problem by name. For example: "Layer `cities` didn't draw: Source "citeis" doesn't exist. Did you mean "cities"?", "Data file `data/x.geojson` didn't load (404 Not Found), so layer `quakes` has no data. The browser looked for https://…/data/x.geojson", or a colour MapLibre rejected inside an expression, with a did-you-mean. Before, the basemap showed, the layer was simply missing, and the reason (if any) was only on the console. It covers layers MapLibre rejects, a `source:` naming a source that doesn't exist, GeoJSON data files that fail to load (now also logged as `console.error`), `images:` entries and marker icons. Basemap tile and glyph errors stay off the page. The notice uses `role="status"`.

  A layer that can't be added no longer fails the whole document. The other layers draw, `ml-map:load` fires and `mapReady()` resolves; the failure is dispatched as a non-fatal `ml-map:error` against that layer. Before, `load` never fired and `mapReady()` rejected.

  New `quiet` attribute (and `quiet` property): keeps this notice and the zero-height hint off the page, for production sites. Problems are still logged and dispatched as events, and the error card for a map that can't render at all is always shown.

- c6ad0fc: New `base` attribute (and `base` property) on `<ml-map>` for sites published under a subpath, such as a GitHub Pages project site at `https://<user>.github.io/my-repo/`. With `base="/my-repo/"`, the paths to your own files in the document load from under it on every page: `/data/cities.geojson`, `data/cities.geojson` and `./data/cities.geojson` all load `/my-repo/data/cities.geojson`, so the YAML no longer needs the repo name written into every path. It applies to `src` and to every URL field of the document: `mapStyle`/`style.basemap` (and an inline style's `sprite`, `glyphs` and sources), source `url`, `tiles`, video `urls`, a GeoJSON `data` path and `stream.url`, `images:`, marker `icon:`, and popup `href` links. Full URLs (`https://…`, `//…`, `blob:`, `data:`) are never changed, and a path that already starts with the base is not doubled. Without `base`, nothing changes. When a `/…` path 404s on a page under a subpath and no base is set, the map's notice (and the error card for a `src` that 404s) now suggests the `base` to add. The resolver is exported as `resolveDocumentUrl`, `applyDocumentBase` and `normalizeDocumentBase` for hosts that render documents themselves.
- 81e8809: Story maps now work without a build step: `@maplibre-yaml/core/register` (and the CDN bundle) defines `<ml-scrollytelling>`, which shows a `type: scrollytelling` document as a scroll-driven story in any HTML page. Give it the story as `src="story.yaml"`, an inline `<script type="text/yaml">`, or a `story` property; it renders a sticky `<ml-map>` (slots, legend and the map's own error handling included) with the chapter cards scrolling over it, and runs the chapters: camera moves, `layers.show`/`hide`, every chapter action, the marker rail, themes, alignment and the footer, dispatching `ml-scrollytelling:chapter`, `ml-scrollytelling:action` and a new `ml-scrollytelling:error`. Astro's `<Scrollytelling>` now renders this same element (same props, same classes and events), so a story behaves identically in an Astro site and a plain page. `@maplibre-yaml/astro` 0.6 therefore requires `@maplibre-yaml/core` 0.8 or later (its peer range is now `>=0.8.0`): upgrade both together. The engine is also importable on its own, DOM-free, from `@maplibre-yaml/core/scrollytelling`, with its stylesheet at `@maplibre-yaml/core/scrollytelling.css`. Fixed along the way, on both paths: the chapter rail's dots take mouse clicks (the chapter column used to cover them) and arrow keys; on phones the camera is offset so a chapter's subject shows above its card, and the rail no longer sits on the card; a `fitBounds` action frames top-down at the chapter's own pitch and bearing instead of keeping the previous chapter's tilt; under reduced motion every chapter camera move and camera action is instant on every supported maplibre-gl major; a `src` story no longer flashes `<ml-map>`'s "No configuration provided" while it loads; and a story that fails shows one error card, with line numbers and did-you-mean hints, instead of two. The story map's own pan/zoom gestures now start off (the wheel and touch scroll the story, which they effectively did before) so the rail, legend, markers and popups on the map are clickable; set `scrollZoom: true` or `dragPan: true` in the story's `config:` to turn one back on.
- b7a8f09: Stories work on a site published under a subpath, such as a GitHub Pages project site. `<ml-scrollytelling base="/my-repo/">` (attribute or `base` property, same meaning as `<ml-map base>`) resolves the story's `src`, every path in its map document (data, images, marker icons, a site-hosted style) and chapter `image`/`video` paths under the base, and hands it to the story's map. Astro's `Scrollytelling` passes the site's `base` by default (`/` included), as `Map` and `FullPageMap` do, so `/stories/tour.yaml` and `/images/photo.jpg` from `public/` load under `/<repo>/` with no change to the YAML; a standalone `Chapter`'s media does the same, and `base={false}` opts out. A story `src` that fails to load now shows the same advice as `<ml-map src>` (file not found, an HTML page instead of YAML, a page opened from disk, a missing base), in the story's single error card.
- 8144227: A scrollytelling story now takes every map-level key a `type: map` document does — `sources:`, `markers:`, `legend:`, `state:` and `parameters:` (the params panel), `popups:`, `images:`, `controls:`, `terrain:`, `sky:`, `projection:`, `light:` — validated with the same schema and passed to the story's map. Before, a story's map was `config:` + `layers:` only and these keys were rejected as unknown, so layers could not share a named source and a story could have no legend or markers.

### Patch Changes

- c354c2c: Source URLs and scrollytelling chapter `image`/`video` now accept bare relative paths such as `data/cities.geojson` or `cities.geojson`. Before, validation rejected them and required `./` or `/` in front, even though the browser loads them the same way. Relative paths resolve against the page, not the YAML file, and this is now documented. When a data file doesn't load, the on-map notice shows the full URL the browser tried. If the YAML came from another folder, the notice also gives the path to write instead. Non-path schemes stay as they were: chapter media still rejects `javascript:` and `data:`.
- c354c2c: A `mapStyle` (or v2 `style.basemap`) that won't load now shows an error card on the page instead of an empty white box. The card names the URL and says what went wrong: 404 Not Found, 401/403 (keyed styles such as MapTiler need your API key), a network or CORS failure, a URL that returned a web page, or a file that isn't a MapLibre style. It also says how to check the URL. `mapReady()` now rejects and `ml-map:error` fires with `fatal: true`. Before, `mapReady()` never settled. Embedders get the same classification through a new optional third argument to `MapRendererOptions.onError`, a `MapErrorContext` of `{ kind: "style" | "layer" | "source", … }`.
- c354c2c: Colour values are now checked against the CSS colour names maplibre-gl knows. `circle-color: "bleu"` used to validate and then drop the whole layer at runtime, with the reason only on the console. It is now a validation error: `"bleu" is not a colour name. Did you mean "blue"?`. A colour pasted with curly quotes (`“#ef4444”`) says to retype them as straight quotes. Four-digit hex (`#rgba`) is now accepted, as maplibre-gl does. Other CSS functions (`var(--accent)`, `oklch(…)`) are still accepted in the fields that render as CSS, such as legend swatches and marker pins.
- 1ce286a: A bottom-left legend (or other bottom-left chrome) is readable on phones again. On narrow maps MapLibre opens its compact attribution expanded until the first drag, and it spread across the bottom of the map over the legend, so only the legend's title showed. When the bottom-left corner holds a legend, parameters panel or slot, the attribution now starts collapsed to its (i) button, as MapLibre leaves it after a drag. Tapping the button still opens it.
- 6750a12: The npm READMEs are rewritten for 0.8 as short orientations that match the docs site: what the package is, how to install it, one working example per way of using it (copied from the docs and run as printed), the main features, supported versions, and links to the docs pages for everything else. The core README now pins the CDN example to `@maplibre-yaml/core@0.8`, uses the `MapRenderer.fromModel` API the docs teach, covers `<ml-scrollytelling>`, `base`, slots and the on-page error card, and includes maplibre-gl 6's `setWorkerUrl` bundler setup (the effects README and guide gained it too: without it, an effects page built with Vite failed with _Worker failed to load_). The CLI README explains when `npx maplibre-yaml`, `npx @maplibre-yaml/cli` and `mlym` work. Each package's `homepage` now points at its docs page, and the descriptions and keywords say what the package does.
- c354c2c: When `<ml-map src="…">` can't load its YAML, the error card now says what to do. On a page opened straight from disk (`file://`) it says the page must be served by a local web server and suggests `npx serve .` or VS Code's Live Server, instead of "Failed to fetch". The same applies when maplibre-gl 6 can't start its worker on a `file://` page, where the old card's `setWorkerUrl()` advice was wrong. A 404 or other HTTP error shows the full URL the browser requested, so a path that resolved against the wrong folder is visible. A wrong path that a dev server or host answers with its HTML index page (status 200) is reported as "src= points at an HTML page, not a YAML file — the path is probably wrong", not as a YAML syntax error about `<!doctype html>`. Error cards now show the YAML line number of each validation error and keep a syntax error's code excerpt readable. They also use `role="alert"`.
- 8144227: GeoJSON sugar (`location:`, `locations:`, `region:`, `route:` on a `type: geojson` source) now works in scrollytelling stories, on layer sources and in a story's `sources:`, wherever a story is parsed: `parseScrollytellingBlock`/`safeParseScrollytellingBlock`, the new `safeParseScrollytellingBlockValue` (for a story object), and stories inside a `pages:` document. Before, it failed with "GeoJSON source requires at least one of: url, data, or prefetchedData".
- c354c2c: Validation messages for the most common YAML mistakes now name the field and the fix, both on the error card and in `mlym validate`:

  - A misspelled required key is reported as the typo: `config.centre: Unknown key "centre" — did you mean "center"?` instead of `config.center: Expected array, got undefined`. Letter-case slips (`Zoom`) and one-letter typos (`zom`) work too. Separate `lat:`/`lng:` keys get the `center: [longitude, latitude]` form. A British-spelling or letter-case variant of an optional `config` key (`mapstyle`, `bearIng`) now warns.
  - An unquoted hex colour (`circle-color: #ef4444`, which YAML reads as a comment) reports `Colours starting with # must be quoted: circle-color: "#ef4444"` at its line. In a flow map, where it is a YAML syntax error, the error gets the same hint.
  - A failure inside a layer reports the inner field instead of `layers.0: Value does not match any of the expected formats`. For example: `layers.0.paint.circle-radius: Expected number or array, got string. Write a plain number, without quotes or units: 10`.
  - Swapped coordinates (`center: [39, -98]`) suggest `[-98, 39]`. `type: Map` says values are case-sensitive.
  - A layer `source:` that almost names a declared source (`citeis` for `cities`) warns with a did-you-mean.

- c354c2c: A map with no height is now always flagged, including when `<ml-map>` has slot children. Before, a slot child such as `<div slot="bottom-left">` gave the element a little height while the check ran, so a map that was invisible gave no warning at all. The check now runs once the map has loaded and measures the map itself. Besides the console warning, the element shows a short note on the page saying to give it a height, for example `<ml-map style="display:block; height:400px">`. The note removes itself once the map has a height, and the `quiet` attribute turns it off.

## 0.7.1

### Patch Changes

- a6ced0f: The "MapLibre GL CSS does not appear to be loaded" console warning no longer fires on every map under `astro dev` (or with an asynchronously loaded stylesheet). The check now runs once the map has loaded, waits for stylesheets that are still loading, and looks in the element's own document, so it only warns when the CSS is really missing. The warning now suggests importing the stylesheet from the installed maplibre-gl package, or a CDN URL pinned to the same version.
- a6ced0f: Astro (and other bundled) sites on maplibre-gl 6 no longer show blank maps when `@maplibre-yaml/core/register` ends up in a shared chunk. A bundler may evaluate `register` before the code that sets maplibre-gl 6's worker URL, and `<ml-map>` used to build its map in that moment, so every map on the site failed with "Worker failed to load". `<ml-map>` now waits until the page's module and deferred scripts have run (DOMContentLoaded) before it constructs the map; elements created after that, and maplibre-gl 4/5, behave as before. `mapReady()` simply resolves a little later. A map whose worker still cannot load now replaces itself with an on-page "Map Error" card that says how to call `setWorkerUrl()`, and `mapReady()` rejects, instead of leaving an empty box with the explanation only on the console.
- 70967e7: Popup link items now render the way they read. An item with both `str` and `href` (`- str: "Wikipedia"` plus `href: "https://…"`) is a link with `str` as its text; before, the text rendered and the URL was silently dropped. `target` (`_blank`, the default, or `_self`, `_parent`, `_top`) is now part of the popup item schema: it no longer logs `Unknown key "target"`, editors offer its values, and any other value fails validation with `target must be one of: _blank, _self, _parent, _top` on that key. `href` also accepts relative paths (`/about`, `./notes.html`, `#top`) as well as absolute URLs. The builder already rendered these, but validation rejected them as "Invalid URL format". Unsafe schemes such as `javascript:` still render as plain text, and `_blank` links still get `rel="noopener noreferrer"`. A link item wrapped in `a:`, or an image item wrapped in `img:`, now renders one element instead of an extra empty `<a>`/`<img>`.
- a6ced0f: Scrollytelling chapter `image` and `video` accept a path to a file on your site, such as `/images/fuji.jpg` for a photo in an Astro or Vite `public/` folder (also `./` and `../` paths). Before, these failed validation with "Invalid URL format" even though the story renderer displayed them. `javascript:`, `data:` and other non-http(s) schemes are now rejected, which `.url()` used to let through. Validation errors from a field with its own message, such as a source `url` or chapter media, now show that message ("Must be an absolute URL … or a path that resolves against the page …") instead of the generic "Invalid string format: regex".

## 0.7.0

### Minor Changes

- 83016bc: New `light:` document key: the style-spec root light that shades `fill-extrusion` faces (`anchor`, `position`, `color`, `intensity`, each also accepting a zoom expression). It sits at the document root in v1 and in the `style:` half in v2. Live, it is applied with `map.setLight`. On export it compiles verbatim to the emitted style's `light`, replacing any basemap light, under the export class `exports`. The object is closed, so a misspelled key is a validation error rather than a silently ignored setting.
- 536742f: maplibre-gl 6 is now supported: the `maplibre-gl` peer range is `^3.0.0 || ^4.0.0 || ^5.0.0 || ^6.4.1` (core), `^4.0.0 || ^5.0.0 || ^6.4.1` (astro) and `^5.0.0 || ^6.4.1` (effects), so `npm install @maplibre-yaml/core maplibre-gl` no longer hits a peer conflict now that v6 is npm's `latest`. The v6 range starts at 6.4.1 because that is the first release patched for GHSA-jrc7-96c5-q579 (MapLibre's attribution sanitizer), and v6 is the recommended line for new projects; v4 and v5 keep working unchanged and stay in CI next to v6. v6 is ESM-only, so the documented import maps now point at `https://unpkg.com/maplibre-gl@6/dist/maplibre-gl.mjs` (with the CSS on `@6`), and under a bundler MapLibre needs to be told where its worker is: the `@maplibre-yaml/astro` components do that themselves, core exports `setWorkerModuleUrl()` from `@maplibre-yaml/core/maplibre` (a no-op before v6, and it never overrides a URL you set), and a map whose worker fails to load now says how to fix it in its `ml-map:error`. Map `error` events reach `onError` as real `Error` objects on every major (v6 reports plain `{ message }` objects), core no longer triggers a `"default" is not exported` warning in v6 builds, and the effects backend keeps its wall texturing seamless on v6, whose re-encoded overzoom tiles move vertices by a few units.
- d90d219: `<ml-map>` gains named slots: a child with `slot="top-left" | "top-right" | "bottom-left" | "bottom-right"` is mounted into that corner of the map on load, stacking with the built-in legend and params panel instead of overlapping them, and `slot="legend"` replaces the built-in legend. The element also stops wiping its children when it renders or shows an error card; it now removes only its own map container and error card. Slot children, the inline `<script type="text/yaml">` and any other author markup survive `reload()`, a config change, and an error-then-fix cycle. As a result, `reload()` now works for inline-YAML documents, where the script used to be destroyed on first render. If you placed non-slot content inside `<ml-map>` expecting it to be cleared, it now stays. `FullPageMap`'s zoom/reset buttons and legend now work. They previously read a `.map` property the element never had. The buttons ride the `top-right` slot, and `showLegend` now adds core's legend (a default `legend:` at `legendPosition` when a `config` document has none). With `src`, the document is loaded by `<ml-map>` itself, and `showLegend` has no effect, so declare `legend:` in the YAML.
- 4558008: Plain-language terminology: turning a document into a plain MapLibre `style.json` is now called **exporting** (it was "ejecting"), everywhere you see it — API names, warning text, CLI help and docs. The export-class API that is new in 0.7 is renamed before release: `EjectClassRegistry` → `ExportClassRegistry`, `ejectClasses` → `exportClasses`, `EjectClass` → `ExportClass`, `EjectClassDefinition` → `ExportClassDefinition`, `EjectContext` → `ExportContext`, `EjectLowering` → `ExportLowering`; a definition's `eject()` hook is now `export()`, and the `EmitWarning.ejectClass` field is now `exportClass`. The three class values are now `exports`, `exports-with-fallback` (was `fallback`) and `no-export` (was `declared-absence`). None of these names shipped in 0.6, so no released API changes. `mlym emit` keeps its name and its `--strict` / `--with-fallbacks` flags; its help text and the strict-mode failure ("Export failed in strict mode: … could not be exported to style.json …") use the new wording, as does the `lossy` warning for effects. In `@maplibre-yaml/effects` only documentation and error wording changed (a `fallback()` returning `null` means the layer doesn't export); no fields were renamed. The docs page "Eject Classes" moved to `/guides/export-classes/` (the old URL redirects), and the examples gallery badges now name what you write: YAML, YAML + JavaScript, YAML + plugin, and JavaScript.
- e28d149: maplibre-gl v5 foundations. `maplibre-gl` is no longer a runtime `dependency`
  of core — it was pinned `^4.1.0` alongside the peer declaration, so package
  managers could install a second, private v4 copy next to your v5; it is now
  peer (+ dev) only, matching the documented architecture. A document's `state:`
  block now actually reaches the live map: defaults are applied via
  `setGlobalStateProperty` on load (maplibre-gl ≥ 5.6), so `global-state`
  expressions in filters and paint read the declared values instead of null; on
  older runtimes a declared `state:` warns once instead of silently doing
  nothing. The flat WebGL context keys (`antialias`, `preserveDrawingBuffer`,
  `failIfMajorPerformanceCaveat`) are handed to MapLibre in both the v4 shape
  and v5's `canvasContextAttributes`, so they keep working across the peer
  range. Validation allowlists regenerate from style-spec 26.4.4, adding six
  newer spec keys (`fill-layer-opacity`, `line-layer-opacity`, `resampling`,
  `fill-extrusion-rounded-corner-distance`, `symbol-height-anchor`,
  `symbol-height-offset`) that no longer trip unknown-key warnings.
- 0582994: New, **experimental**: shader effects. A layer can now carry `effect: { type, ...params }` (v1 on the layer, v2 under its `runtime:`) naming a registered effect that enhances it at runtime, while the layer itself stays the effect's static fallback. The new `@maplibre-yaml/effects` package ships `registerEffect()` (a public, experimental contract: zod params, inferred uniforms, document-image textures, a GLSL `effect_color(EffectInput)` fragment, and a mandatory `fallback()`), the `extrusions` backend for `fill-extrusion` layers — tile meshes built in a worker from MapLibre's own tile bytes, heights evaluated from the layer's own `fill-extrusion-height`/`-base` expressions (any schema), seamless wall texturing across tile edges, no repaint while idle, mercator only — and two built-ins, `tonal-hatch` (the Mapzen/Tangram crosshatch) and `blueprint`. `import "@maplibre-yaml/effects/register"` validates effect params at parse time (positioned errors) and makes `<ml-map>` attach effects after load and detach them on reload/removal; core never imports the package, so documents without effects pay nothing. Without it, `effect:` validates with one `unimplemented` warning and renders statically. `layer.effect` exports with a fallback (class `exports-with-fallback` in the export-class registry): `mlym emit` reports one `lossy` warning per effect, `--strict` refuses, `--with-fallbacks` ships the static layer. Everything about effects may change in a minor release while experimental.
- a780274: Three gaps from the MapLibre examples gallery can now be expressed in YAML.

  - `config.fitTo: { source, padding?, maxZoom? }` fits the initial camera to a GeoJSON source's data. In format v2 it lives at `runtime.fitTo`. Inline `data:` is framed when the map is constructed, so the camera never jumps. A `url:` source is framed once its first fetch lands; refreshes don't re-fit. Tiled sources keep the authored `center`/`zoom` and log one warning. The new `ml-map:camera-fit` event fires when the fit applies. On export `fitTo` falls back: `mlym emit --with-fallbacks` computes `center`/`zoom` from inline data for a 1024×768 reference viewport and reports it as lossy, so `--strict` refuses `fitTo` documents.
  - Root `popups:` (v2: `runtime.popups`) opens popups at coordinates, with no layer and no marker. Content goes through the same `PopupBuilder` trust gate as other popups. Each entry accepts `closeButton`, `closeOnClick` and `maxWidth`. Popups don't export (class `no-export`).
  - The `color-relief` layer type (maplibre-gl 5.6 or later) joins the layer union with `color-relief-color` and `color-relief-opacity`. On older runtimes `<ml-map>` skips these layers with one warning instead of letting MapLibre reject the document. `mlym emit --target` below 5.6 reports the layer as lossy.

  Export classes are registered for `fitTo`, `popups` and `color-relief`. `ExportContext` gains an optional `model`, and `ExportLowering` gains an optional `camera`.

- 7a71f7c: Map-level 3D authoring: documents can now declare `terrain:` (`{ source, exaggeration }` over a `raster-dem` source), `sky:` (sky, horizon, fog, and globe `atmosphere-blend`), and `projection:` (`mercator` | `globe`) at the document root (v2: under `style:`), each in the style spec's own shape. Live, `<ml-map>` applies them with `setTerrain` / `setSky` / `setProjection`. Every setter is feature-detected: a runtime that lacks one (globe needs maplibre-gl 5.0.0, sky 4.5.0) logs one warning and keeps rendering, so on 4.x a globe document renders in mercator rather than failing. On export all three compile verbatim to the style.json root (class `exports`), and the document's value wins over the basemap's. A terrain source that resolves to no `raster-dem` source is dropped with a lossy warning rather than shipped invalid, and a declared `--target` below a key's floor reports the difference as lossy. New `controls.globe` and `controls.terrain` add MapLibre's globe and terrain toggles. This reverses the earlier declared non-goal on map-level terrain; the new `TERRAIN_RUNTIME_FLOOR`, `SKY_RUNTIME_FLOOR`, and `GLOBE_RUNTIME_FLOOR` constants are exported beside `STATE_RUNTIME_FLOOR`.
- d3fc9b7: Two new routes for page JavaScript. `@maplibre-yaml/core/maplibre`
  re-exports the maplibre-gl module core renders with — `addProtocol` (pmtiles,
  COG, custom schemes) finally registers on the module instance the document's
  requests actually go through, instead of a copy the map never consults. The
  subpath re-exports named runtime values off the interop-resolved namespace, so
  it works under real Node ESM where `export * from "maplibre-gl"` silently
  loses every named export. And `<ml-map>` gains `mapReady(): Promise<Map>` —
  resolves with the live map once loaded (immediately if already loaded),
  rejects on `ml-map:error` — replacing the load-listener + `getMap()`
  null-guard boilerplate in every page-code snippet.
- 9054069: React typings for `<ml-map>` ship from core: add `/// <reference types="@maplibre-yaml/core/react" />` (or `import "@maplibre-yaml/core/react"`) once and `tsc` accepts `<ml-map>` in JSX, replacing the hand-written declaration the docs used to ask for. The entry is types only (an empty module at runtime) and works with `@types/react` 18 and 19, adapting to the one installed: `src`, `config`, a `ref` typed as `MLMap`, slot children and an inline YAML `<script>` on both; on React 19 an object `config` and `onml-map:*` event props typed with each event's `detail`; on React 18 an object `config` is a type error, since React 18 would stringify it to `"[object Object]"`. The new `MLMapEventMap` type (exported from `@maplibre-yaml/core/register`) names every `ml-map:*` event with its `detail`, and `MLMap#addEventListener` is now typed by it, so `el.addEventListener("ml-map:layer-click", (e) => e.detail.layerId)` needs no cast in any framework.
- 4558008: Every construct in the format now declares its export class — what happens to it when you
  export to style.json: `exports`, `exports-with-fallback`, or `no-export` — in
  a closed-world registry (`exportClasses`, exported). `mlym emit` reports
  constructs that don't export instead of
  silently dropping them: chrome that previously vanished from emitted styles
  with no trace (`controls:`, `legend:`, layer `interactive:`/`toggleable:`,
  `parameters:`, stripped `x-*` extension blocks) now arrives as `contract`
  warnings naming the construct and what emit did with it.

  Consumer-visible changes to `EmitResult.warnings`: warnings are now emitted
  **per construct** (path `layers.<id>.<key>`, `sources.<name>.<key>`) instead
  of one grouped warning per layer/source, and registry-driven warnings carry
  two new machine-readable fields — `construct` (e.g. `"layer.interactive"`)
  and `exportClass` — so programmatic consumers no longer parse message prose.
  Schema-default keys the author never wrote (`toggleable: true`,
  `fetchStrategy: "runtime"`, `interactive: true`) no longer generate warning
  noise. An inline live source with no compile-time data is now `lossy` (fails
  `--strict`), matching its named-source twin. Unknown runtime keys in
  passthrough positions warn and never throw; the one new throw
  (`EmitError`) fires only when a key from core's own closed runtime lists is
  missing its registration — a code bug, not a document condition. Documented
  at `/guides/export-classes/`, with drift tests binding the docs table (names
  AND classes) and the model's runtime-key boundaries to the registry.

- ac9c677: The sprite/asset pipeline — shared infrastructure for every construct
  that exports via generated raster assets (marker pins, pattern presets, effect
  fallbacks). Core describes: deterministic SVG asset descriptors with
  content-hashed names (`fx-hatch-45-8-a1b2c3d4`), a name-sorted sprite-index
  layout (duplicate names dedupe when identical, throw when they'd alias
  different images), seamless hatch tiles (requested angle/spacing snap to the
  nearest periodic lattice so strokes never jog at tile boundaries), and
  `attachSpriteAssets()`/`finalizeSpriteBaseUrl()` declaring the document
  sprite under the fixed `mlym` id in the spec's array form. `EmitResult`
  gains an optional `assets` field; `ExportLowering.assets` now shares the same
  `EmitAsset` vocabulary (the earlier placeholder asset-descriptor type is gone
  before anything consumed it).

  The CLI rasterizes: `mlym emit --out` writes the standard four-file sprite
  set (`mlym.png`/`mlym.json` + `@2x`) beside the style (sharp, pinned exact,
  loaded lazily). MapLibre rejects relative sprite URLs, so asset-bearing
  documents require `--sprite-base <url-prefix>` (the deployed location) and
  `--out` — emitting a style whose sprite could never resolve now fails loudly
  instead of shipping broken. Rasterization runs before anything is written,
  so a sharp failure never leaves a style referencing missing files. Basemap
  sprite merging is fixed in the process: basemap icons survive under
  `default` while document assets ride `mlym` (id collisions warn as lossy) —
  previously a document sprite silently clobbered the basemap's entire icon
  set. cli's `engines.node` floor rises to match sharp's
  (`^18.17.0 || ^20.3.0 || >=21`).

- e05add1: `markers:` — standalone map pins as first-class YAML, and the format's
  first construct that _exports with a fallback_. Live, each entry is a real
  `maplibregl.Marker` DOM pin: `at:` position, `color:`/`size:` on the default
  pin, `icon:` swapping in any image URL (a failed load or unsafe URL scheme
  falls back to the pin with one console note), and `popup:` carrying the same
  trust-gated structured content as layer popups. Authored at the v1 document
  root or v2 `runtime.markers` — the two normalize identically. `<ml-map>`
  surfaces marker lifecycle as `ml-map:markers-added`, `ml-map:marker-click`,
  and `ml-map:marker-icon-error` events (mirroring the layer events), and
  `MarkerSchema`/`MarkersSchema`/`MarkerConfig` are exported from the schemas
  barrel. `color:` validates as a real color, not any string.

  On export, `mlym emit --with-fallbacks` lowers markers to a symbol layer
  ("mlym-markers") with generated pin sprites through the sprite pipeline,
  reported as a `lossy` warning; `--strict` refuses marker documents, because a
  DOM marker and a symbol layer are close but not identical. Icon URLs are not
  embedded yet (that arrives with `images:`) — the emitted style substitutes
  the default pin and says so. The export-class registry carries the lowering as its `export()` hook. Three gallery examples (default marker, custom icons, marker popup) are now plain YAML.

- 42189d3: `images:` — named images for symbol layers and patterns, the format's
  first style-half construct that exports through the sprite pipeline. Each
  entry (`name: url` or `{url, sdf?, pixelRatio?}`, at the v1 document root or
  under the v2 style half) loads via `map.addImage` BEFORE layers are added,
  so `icon-image`/`*-pattern` references resolve on first render; failures
  warn once per name (with an `ml-map:image-error` event) and never kill the
  document, and an unknown referenced name gets a warn-once
  `styleimagemissing` note instead of MapLibre's per-render spam.

  On export the construct fully compiles — class `exports`, so `--strict`
  accepts it: `mlym emit` fetches every image at compile time (the pipeline's
  second networked step, beside basemap resolution), merges it into the
  document sprite next to generated assets (SDF flags carried into the sprite
  index), and rewrites literal image references to `mlym:<name>`. Marker
  `icon:` URLs ride the same pipeline, lifting the markers' icon limitation: exported
  icon markers now render their images instead of substituting default pins.
  `EmitResult` widens with `images?` (fetch-at-emit refs) for programmatic
  consumers. Reference rewriting is expression-position-aware (match labels,
  `["get"]` arguments, and operators survive name collisions); dynamic
  references and relative URLs are reported instead of silently diverging
  (relative URLs are lossy — `--strict` refuses them). Emit fetches are
  bounded (30s timeout, 20MB/1024px ceilings, batched concurrency), live
  image loads time out after 10s instead of stalling `mapReady()`, and
  `--strict` now also refuses lossy warnings added by the basemap merge.
  Three more gallery examples (add an icon, fallback image, polygon pattern) are now plain YAML.

- a1b280c: Hover popups join click popups as a built-in: `hover.popup` shows a
  chromeless preview while hovering a feature — deduped per feature entered,
  not per mousemove — and dismisses when the pointer leaves. Coexistence is
  part of the contract: with both `hover.popup` and `click.popup` on one
  layer, a click pins the popup (close button included) and hover previews are
  suppressed until it's dismissed. Touch devices never see hover popups (no
  layer mousemove on touch); a tap opens the `click.popup`. Sources without
  feature ids still work, keyed by geometry with a one-time console hint
  (`generateId: true` gives exact tracking). For interaction hosts and
  `attachInteractions` consumers, `InteractionDeps` gains `hidePopup` and
  `showPopup` accepts `ShowPopupOptions` (`closeButton`/`closeOnClick`/`kind`)
  — the pinned-vs-hover popup slot both built-in hosts now implement.
- 81fc5a0: The params/toggle panel — the first reader of `parameters:`. Declaring
  `parameters:` renders a control panel (default top-right): `range`, `select`
  (alias `enum`), and `toggle` controls, each seeded from its `state:` default
  and writing live via `setGlobalStateProperty`; unrecognized types degrade to
  a labeled read-only row. Layers with an authored `label:` get a visibility
  checkbox (consuming `toggleable:` — set it false to opt out); layer toggles
  are plain visibility and work on every supported runtime, while parameter
  controls need maplibre-gl ≥ 5.6 and show a one-time notice below it instead. The legend, the panel, and `<ml-map>` slots share one
  overlay-chrome corner system: four corners, same-corner occupants stack,
  `pointer-events` pass through empty chrome. **Legend DOM shape change:**
  the auto-built `.ml-map-legend` no longer positions itself as a direct
  child of the host — it now sits inside a positioned
  `.ml-map-chrome-<corner>` container; CSS that overrode the legend's own
  `top`/`left` should target the corner container instead. Panel writes are
  observable: `parameter:change` and `layer:visibility` renderer events,
  forwarded as `ml-map:parameter-change` / `ml-map:layer-visibility`.
  Toggles made before the layer chain settles are deferred and applied when
  layers land. On export nothing changes: parameters don't export, and below the runtime floor their `state:` defaults are inlined. Three more gallery examples (time slider, global-state symbol filter, color buttons) are now plain YAML.

### Patch Changes

- 87e80b6: Maps now render under `astro dev` when installed from npm. Every `@maplibre-yaml/astro` component used to fail in the dev server with "Failed to create map: Map is not a constructor", while `astro build` worked. The cause: Vite never pre-bundles maplibre-gl when only a dependency's `.astro` file imports it, so the browser got the raw UMD file, which exposes no ES exports. Core now falls back to the `maplibregl` global that the UMD file sets. On earlier versions, add `vite: { optimizeDeps: { include: ["maplibre-gl"] } }` to `astro.config.mjs`.
- dabadd0: Hillshade layers now validate MapLibre's multidirectional lighting (maplibre-gl ≥ 5.5). Set `hillshade-method` to `standard`, `basic`, `combined`, `igor` or `multidirectional`. `hillshade-illumination-direction`, `hillshade-illumination-altitude`, `hillshade-highlight-color` and `hillshade-shadow-color` each accept one value per light as a list, for example `hillshade-illumination-direction: [270, 315, 0, 45]`. Before this release a direction list failed validation, so a multidirectional hillshade document could not be authored.
- 674351b: The built-in legend now looks like a legend. Core ships no stylesheet, so the legend used to render as bare text on the map, and every colour swatch was an empty 0×0 element. Swatches now have a size and a shape (circle, square or line), and the legend sits in the same white panel as the parameters panel. The styles are inline, like the parameters panel's, so there is nothing extra to load. To replace the legend's look entirely, use `<ml-map>`'s `slot="legend"`.
- b096d61: A legend with no entries no longer renders an empty "Legend" box. Entries come from layers' `legend:` fields or the legend block's own `items:`; when neither exists, no box is shown and `<ml-map>` logs one warning naming what to add. `FullPageMap`'s `showLegend` also warns at build time when the document has no legend entries.
- 74961c9: The "layer references image … but no images: entry, sprite, or addImage call supplies it" warning no longer fires when the page's own `styleimagemissing` handler supplies the image. Generating icons on demand — MapLibre's documented pattern for data-driven icon names — now runs warning-free: the renderer checks `hasImage` after every listener has had its turn, and warns only for images that are still missing.
- acfeaf7: `<ml-map>` is now known to TypeScript's DOM typings: importing
  `@maplibre-yaml/core/register` declares `HTMLElementTagNameMap["ml-map"]` as
  `MLMap`, so `document.querySelector("ml-map")` and
  `document.createElement("ml-map")` come back typed, and `mapReady()` / `getMap()` type-check without an `as MLMap` cast.
  Type-only; no runtime change.
- 83016bc: `fill-pattern`, `line-pattern`, `fill-extrusion-pattern` and `background-pattern` now accept expressions, as the style spec allows. A data-driven pattern such as `fill-pattern: [match, [get, class], sand, earth, landuse]` used to fail validation; it now validates, renders, and exports cleanly. Every literal output is rewritten into the document sprite. Emit also no longer warns that such a pattern "computes image names from data" just because its `match` input reads a feature property. Only a name computed at an output position still warns.
- ec6c965: Popups now open above the map's corner chrome (the legend, the params panel, slot content) and above MapLibre's own control corners. Previously a click, hover, marker or standalone popup opened near a corner panel rendered underneath it and could be half hidden. Markers stay below the chrome as map content.
- 83016bc: Fix: vector sources with same-origin tile paths (`tiles: ["/tiles/{z}/{x}/{y}.pbf"]`) now render. The schema has accepted such paths, but MapLibre fetches vector tiles inside its web worker, where a relative URL cannot resolve, so the map silently drew nothing. Core now resolves the template against the page before handing it to MapLibre and keeps the `{z}/{x}/{y}` placeholders intact.
- 0cb1474: Security fix: attribution text is now sanitized before it reaches MapLibre's attribution control. MapLibre renders attribution as HTML behind a sanitizer that can be bypassed in every maplibre-gl release up to 6.4.0 (GHSA-jrc7-96c5-q579). That includes every 3.x, 4.x and 5.x release in core's peer range (6.4.1 and later are patched upstream), so on those versions a document from an untrusted author could inject markup into the page through a source's `attribution:`, `customAttribution`, or the attribution of a basemap style or TileJSON it points at. All of those routes now pass through an allowlist: plain text, character references such as `&copy;`, and `<a>` links with `http:`, `https:` or `mailto:` URLs (keeping only `href`, `target` and `rel`) survive, and any other markup shows as literal text. This applies under every capability policy, trusted included, because the unsafe sink is MapLibre's rather than ours. Ordinary attribution renders exactly as before. The renderer now adds the default attribution control itself, right after constructing the map, instead of letting MapLibre add it; the result is the same control with the same defaults, and `attributionControl: false` still turns it off. `mlym emit` applies the same rule to the `style.json` it writes, including attribution merged in from a basemap, and reports a `contract` warning for each source whose attribution it changed.
- 4476d6d: Every user-facing schema key now carries a description, so editor hover docs (via the published JSON Schema) and the new generated YAML reference on the docs site are never blank. Newly described: the GeoJSON source's `tolerance`, `buffer`, `lineMetrics`, `generateId`, and `promoteId`; `promoteId` on vector sources and `volatile` on vector/raster/raster-dem sources; `interactive.click.flyTo.center`/`zoom`/`duration` (whose `zoom` previously inherited the unrelated "Minimum zoom level" text); and the legacy `interactive.mouseenter`/`mouseleave` triggers. `parameters.<key>.type` now lists the control kinds the params panel understands (`enum`/`select`, `range`, `toggle`) and how it infers one when omitted. Validation behavior is unchanged.
- e856b60: Scrollytelling documents no longer get false "not implemented" warnings. The chapter fields `spinGlobe`, `rotateAnimation` and `callback`, and the chapter actions `fitBounds`, `custom`, `flyTo` and `easeTo`, all run in `@maplibre-yaml/astro`'s `<Scrollytelling>` as of this release, but validation still warned that each was accepted by the schema and had no effect, which told authors to remove working fields. Those warnings are gone, and the `spinGlobe` schema description and docs now say what it does.
- 9054069: `<ml-map>` handles a `config` set from a framework correctly. A `config` property assigned before the element connects (what React 19, Vue and Svelte do) is now validated and given its schema defaults like every other path, so an invalid document shows the "Configuration Error" card instead of failing inside the renderer. An element that connects with no configuration waits until the end of the next frame before reporting "No configuration provided.", so a `config` assigned right after `import "@maplibre-yaml/core/register"` or from a React 18 effect no longer fires a spurious `ml-map:error` or flashes the error card, and a `mapReady()` called in between waits instead of rejecting; a `config` set before the element was defined is no longer silently ignored. Assigning a config equal to the current one (compared by its JSON) no longer tears down and rebuilds the map, so a fresh-but-identical object on every render keeps the camera and the map instance. Also fixed: the "MapLibre GL CSS does not appear to be loaded" console warning fired on every maplibre-gl 5 page, CSS or not, because 5.x dropped the canary rule it probed for.

## 0.6.0

### Minor Changes

- 2692ab0: Add GeoJSON authoring sugar (`location`, `locations`, `region`, `route`) on
  `type: geojson` sources. A source may carry one of these in place of `data:`/
  `url:`, and it expands to a `Feature`/`FeatureCollection` immediately after
  parse — format-wide (v1 and v2, standalone map blocks and multi-page
  documents), so a sugar document renders through `<ml-map>` and normalizes
  identically in both formats. The expander is exported from `@maplibre-yaml/core`
  (`expandGeoSugar`, `project`, `detectSugarKey`, `SUGAR_KEYS`) so
  `@maplibre-yaml/astro`'s builders share the same base-Feature shape. Malformed
  sugar reports a clear error re-anchored to the authored sugar key rather than a
  synthesized `data.*` path.
- 8e850aa: `emit` is now a hover interaction as well as a click one (ml-fn9). A layer's
  `hover: { emit: { event, payload } }` dispatches the named host event once per
  feature _entered_ — per-feature deduped (mirroring `highlight`), driven by
  `mousemove`, so it fires when the pointer enters a new feature rather than on
  every pointer move. It shares the exact trust gate and closed-world
  host-handler resolution as click-emit (one `dispatchEmit` seam), so an untrusted
  document's `hover.emit` is denied just like `click.emit`, and — like all `emit`
  — it is inert under `<ml-map>` until the deferred trust-surface follow-up. Hover
  dedupe needs a feature id; a source without one gets a one-time warning pointing
  at `generateId`/`promoteId` rather than a per-move firehose.
- 8455c47: Converge the two interaction-binding code paths onto one shared per-layer core
  (ml-wx2). The renderer's `EventHandler` and the standalone `attachInteractions`
  were hand-maintained copies of the `map.on` binding + dispatch + cursor logic;
  they now share a single `bindLayerInteractions` core, so a change to what is
  bound or how it dispatches is made once. `attachInteractions` gains an optional
  raw-event callback hook (its public, additive surface change). As a consequence,
  the `emit` interaction's trust gate is now honored on the shared path under the
  renderer too.

  No `<ml-map>` behavior change: `MapRenderer` still supplies the default
  untrusted policy and no host handlers, so `click.emit` remains inert under
  `<ml-map>` exactly as before (fail-closed, pinned by a regression test). Making
  `click.emit` live under `<ml-map>` — an embedder trust surface plus a DOM
  `CustomEvent` bridge — is a tracked follow-up.

  One API-level behavior change to note (not reachable through `<ml-map>`): because
  the `emit` trust gate is now honored on the shared path, a consumer that
  constructs `MapRenderer`/`EventHandler` directly with a **trusted** `capabilities`
  policy and a `click.emit` will now see it act — dispatching to a registered host
  handler, or logging a one-time missing-handler warning when none is registered —
  where before it was unconditionally inert. `<ml-map>` never sets a trusted policy,
  so this affects only direct programmatic embedders.

- 0972d93: Interactions ship as a registry-backed module with a standalone
  `attachInteractions` entry point (ml-cbm, PR #73). The declarative interactions
  (popup, highlight, zoom-to-feature, emit) can now be wired onto **any**
  `maplibregl.Map` — a bare compiled `style.json`, or a map the host already owns
  — not just a map the library rendered. Because the emitter strips the runtime
  half, a compiled style renders but is inert; `attachInteractions` reattaches the
  behavior over it, so interactions survive eject. Popup `!html` stays
  capability-gated and emit stays trust-gated and closed-world.
- 0972d93: Make the library's canonical YAML parse options a supported public export
  (ml-0fg, PR #74). `YAML_PARSE_OPTIONS` and `htmlTag` are now exported (frozen)
  from `@maplibre-yaml/core` so a consumer that parses YAML itself parses exactly
  as the library does instead of re-declaring the options and drifting.
- 43dbb14: Warn on malformed inline GeoJSON `data` under format v1 (ml-ldv). v1 keeps
  `source.data` as permissive (`z.any()`) for byte-for-byte compatibility —
  MapLibre tolerates loosely-conformant geometry — so genuinely broken inline
  GeoJSON used to pass validation silently. It now surfaces a validation
  **warning** that names the RFC 7946 problem; the document still parses and
  renders. The check is self-gating on the field schema, so format v2 (where the
  same data is already a hard error) never double-reports it.

  Note: like other non-deprecation warnings, this promotes to an error under
  `mlym validate --strict` / CI, so upgrading may surface a CI failure for a
  document that already contained malformed inline geometry — the fix is to
  correct the geometry (or move it to a fetched `url:`).

- d595a87: Compile format-v2 `style.metadata` through to the emitted `style.json` root
  (ml-tay). The v2 schema accepted `style.metadata` but the reader had no model
  slot for it and dropped it silently — a never-drop-discipline gap. It now lands
  on the model's style half and the emitter writes it to the style-spec root
  `metadata` property, so authored style metadata survives eject. It has no v1
  surface (v1 `config.metadata` is a `Map` option under `runtime.map`), so it is
  not an AE2 pair and cannot cause a v1/v2 divergence.
- 0972d93: Parse format-v2 documents into the internal model (ml-dsu, PR #72). A second
  parser front end reads a `version: 2` document — the explicit `style:` /
  `runtime:` split, per-source and per-layer `runtime:` blocks, and the v2 renames
  (`basemap`, root-level camera, `runtime.container.style`) — into the same
  `MapModel` a v1 document produces. A `toModel(result)` dispatcher selects the v1
  or v2 front end by the detected version, so the renderer, emitter, and extension
  registry are untouched: a v2 document is indistinguishable from its v1 twin
  downstream (AE2). Inline `source.data` is now validated as real RFC 7946 GeoJSON
  (a hard error under v2, still lenient under v1). `mlym validate` accepts and
  strictly validates v2 documents through the same path.

### Patch Changes

- 8d5c7c3: `background` layers now render under `<ml-map>`. The renderer
  unconditionally resolved a source for every layer, but background layers
  are sourceless by spec — so a schema-valid (and correctly emitting)
  background layer threw during source resolution and took the whole
  document down with it. Background layers now skip source resolution
  entirely, and removing one no longer touches any source. Found by the
  examples-gallery capability census.
- 25a98cc: Renderer/schema contract audit: schema-valid documents now render or fail
  loudly, never silently. Four observable changes: (1) legend `collapsed:`
  is implemented — the legend renders as a native `<details>` with the title
  as its toggle, starting closed when `collapsed: true` (the field previously
  did nothing; an untitled legend gets a "Legend" summary). (2) Schema-accepted
  fields the engine does not implement yet (scrollytelling `spinGlobe`,
  `rotateAnimation`, `callback`, and the `fitBounds`/`custom`/`flyTo`/`easeTo`
  chapter actions) now emit `kind: "unimplemented"` warnings — visible in
  `mlym validate` output but never promoted to errors, since the document is
  not wrong. (3) `<ml-map>` logs render errors to the console in addition to
  dispatching `ml-map:error`, so a document failure is visible without a
  listener; a throw during named-source registration is now routed to that
  error path instead of being swallowed inside MapLibre's load handler.
  (4) A layer whose source object the renderer cannot resolve (an unresolved
  `$ref` passed programmatically, or an unknown source shape) throws a clear
  error naming the layer instead of silently adding nothing.
- 2545477: Inline and url-fetched GeoJSON layer sources now forward `lineMetrics`,
  `tolerance`, `buffer`, `maxzoom`, and `attribution` (and the url path also
  `generateId`/`promoteId`) to MapLibre. The renderer built these source
  specs from a hand-picked field list, so schema-accepted options were
  silently dropped — most visibly, `line-gradient` never rendered because its
  source lost `lineMetrics`. Found by the gallery gradient-line pages.
- d484c10: Block-level named `sources:` entries with `url:` now actually load under the
  renderer. Previously the YAML-only `url` key was passed straight through to
  MapLibre's `addSource` — whose geojson sources take `data`, not `url` — so
  style validation threw and the _entire_ document render silently aborted:
  no sources, no layers, an empty basemap. Named url sources now route through
  the same DataFetcher path as inline layer sources (initial empty data added
  synchronously so referencing layers can attach, the fetch resolving into
  `setData`, caching honored, and `layer-data-loading/loaded/error` events
  fired with the source id as their subject, matching the refresh pipeline).
  Inline sources and named sources with inline `data:` were unaffected.
- 0420dd8: Valid style-spec paint/layout keys outside the curated schema shapes no
  longer produce "unknown key" warnings — and therefore no longer fail
  `mlym validate --strict` (the CI default). The warning walker now consults
  key inventories generated from `@maplibre/maplibre-gl-style-spec` (v5-era
  keys like `hillshade-method`, `text-variable-anchor-offset`, and
  `visibility` on any layer's `layout` included), so correct documents stop
  erroring while typos still warn — with did-you-mean hints now drawn from
  the full spec pool, not just the curated subset. The generated inventory is
  pinned to the installed spec package by a unit test, so it cannot silently
  drift again.

## 0.6.0-alpha.1

### Minor Changes

- 8e850aa: `emit` is now a hover interaction as well as a click one (ml-fn9). A layer's
  `hover: { emit: { event, payload } }` dispatches the named host event once per
  feature _entered_ — per-feature deduped (mirroring `highlight`), driven by
  `mousemove`, so it fires when the pointer enters a new feature rather than on
  every pointer move. It shares the exact trust gate and closed-world
  host-handler resolution as click-emit (one `dispatchEmit` seam), so an untrusted
  document's `hover.emit` is denied just like `click.emit`, and — like all `emit`
  — it is inert under `<ml-map>` until the deferred trust-surface follow-up. Hover
  dedupe needs a feature id; a source without one gets a one-time warning pointing
  at `generateId`/`promoteId` rather than a per-move firehose.

### Patch Changes

- 8d5c7c3: `background` layers now render under `<ml-map>`. The renderer
  unconditionally resolved a source for every layer, but background layers
  are sourceless by spec — so a schema-valid (and correctly emitting)
  background layer threw during source resolution and took the whole
  document down with it. Background layers now skip source resolution
  entirely, and removing one no longer touches any source. Found by the
  examples-gallery capability census.
- 25a98cc: Renderer/schema contract audit: schema-valid documents now render or fail
  loudly, never silently. Four observable changes: (1) legend `collapsed:`
  is implemented — the legend renders as a native `<details>` with the title
  as its toggle, starting closed when `collapsed: true` (the field previously
  did nothing; an untitled legend gets a "Legend" summary). (2) Schema-accepted
  fields the engine does not implement yet (scrollytelling `spinGlobe`,
  `rotateAnimation`, `callback`, and the `fitBounds`/`custom`/`flyTo`/`easeTo`
  chapter actions) now emit `kind: "unimplemented"` warnings — visible in
  `mlym validate` output but never promoted to errors, since the document is
  not wrong. (3) `<ml-map>` logs render errors to the console in addition to
  dispatching `ml-map:error`, so a document failure is visible without a
  listener; a throw during named-source registration is now routed to that
  error path instead of being swallowed inside MapLibre's load handler.
  (4) A layer whose source object the renderer cannot resolve (an unresolved
  `$ref` passed programmatically, or an unknown source shape) throws a clear
  error naming the layer instead of silently adding nothing.
- 2545477: Inline and url-fetched GeoJSON layer sources now forward `lineMetrics`,
  `tolerance`, `buffer`, `maxzoom`, and `attribution` (and the url path also
  `generateId`/`promoteId`) to MapLibre. The renderer built these source
  specs from a hand-picked field list, so schema-accepted options were
  silently dropped — most visibly, `line-gradient` never rendered because its
  source lost `lineMetrics`. Found by the gallery gradient-line pages.
- d484c10: Block-level named `sources:` entries with `url:` now actually load under the
  renderer. Previously the YAML-only `url` key was passed straight through to
  MapLibre's `addSource` — whose geojson sources take `data`, not `url` — so
  style validation threw and the _entire_ document render silently aborted:
  no sources, no layers, an empty basemap. Named url sources now route through
  the same DataFetcher path as inline layer sources (initial empty data added
  synchronously so referencing layers can attach, the fetch resolving into
  `setData`, caching honored, and `layer-data-loading/loaded/error` events
  fired with the source id as their subject, matching the refresh pipeline).
  Inline sources and named sources with inline `data:` were unaffected.
- 0420dd8: Valid style-spec paint/layout keys outside the curated schema shapes no
  longer produce "unknown key" warnings — and therefore no longer fail
  `mlym validate --strict` (the CI default). The warning walker now consults
  key inventories generated from `@maplibre/maplibre-gl-style-spec` (v5-era
  keys like `hillshade-method`, `text-variable-anchor-offset`, and
  `visibility` on any layer's `layout` included), so correct documents stop
  erroring while typos still warn — with did-you-mean hints now drawn from
  the full spec pool, not just the curated subset. The generated inventory is
  pinned to the installed spec package by a unit test, so it cannot silently
  drift again.

## 0.6.0-alpha.0

### Minor Changes

- 2692ab0: Add GeoJSON authoring sugar (`location`, `locations`, `region`, `route`) on
  `type: geojson` sources. A source may carry one of these in place of `data:`/
  `url:`, and it expands to a `Feature`/`FeatureCollection` immediately after
  parse — format-wide (v1 and v2, standalone map blocks and multi-page
  documents), so a sugar document renders through `<ml-map>` and normalizes
  identically in both formats. The expander is exported from `@maplibre-yaml/core`
  (`expandGeoSugar`, `project`, `detectSugarKey`, `SUGAR_KEYS`) so
  `@maplibre-yaml/astro`'s builders share the same base-Feature shape. Malformed
  sugar reports a clear error re-anchored to the authored sugar key rather than a
  synthesized `data.*` path.
- 8455c47: Converge the two interaction-binding code paths onto one shared per-layer core
  (ml-wx2). The renderer's `EventHandler` and the standalone `attachInteractions`
  were hand-maintained copies of the `map.on` binding + dispatch + cursor logic;
  they now share a single `bindLayerInteractions` core, so a change to what is
  bound or how it dispatches is made once. `attachInteractions` gains an optional
  raw-event callback hook (its public, additive surface change). As a consequence,
  the `emit` interaction's trust gate is now honored on the shared path under the
  renderer too.

  No `<ml-map>` behavior change: `MapRenderer` still supplies the default
  untrusted policy and no host handlers, so `click.emit` remains inert under
  `<ml-map>` exactly as before (fail-closed, pinned by a regression test). Making
  `click.emit` live under `<ml-map>` — an embedder trust surface plus a DOM
  `CustomEvent` bridge — is a tracked follow-up.

  One API-level behavior change to note (not reachable through `<ml-map>`): because
  the `emit` trust gate is now honored on the shared path, a consumer that
  constructs `MapRenderer`/`EventHandler` directly with a **trusted** `capabilities`
  policy and a `click.emit` will now see it act — dispatching to a registered host
  handler, or logging a one-time missing-handler warning when none is registered —
  where before it was unconditionally inert. `<ml-map>` never sets a trusted policy,
  so this affects only direct programmatic embedders.

- 0972d93: Interactions ship as a registry-backed module with a standalone
  `attachInteractions` entry point (ml-cbm, PR #73). The declarative interactions
  (popup, highlight, zoom-to-feature, emit) can now be wired onto **any**
  `maplibregl.Map` — a bare compiled `style.json`, or a map the host already owns
  — not just a map the library rendered. Because the emitter strips the runtime
  half, a compiled style renders but is inert; `attachInteractions` reattaches the
  behavior over it, so interactions survive eject. Popup `!html` stays
  capability-gated and emit stays trust-gated and closed-world.
- 0972d93: Make the library's canonical YAML parse options a supported public export
  (ml-0fg, PR #74). `YAML_PARSE_OPTIONS` and `htmlTag` are now exported (frozen)
  from `@maplibre-yaml/core` so a consumer that parses YAML itself parses exactly
  as the library does instead of re-declaring the options and drifting.
- 43dbb14: Warn on malformed inline GeoJSON `data` under format v1 (ml-ldv). v1 keeps
  `source.data` as permissive (`z.any()`) for byte-for-byte compatibility —
  MapLibre tolerates loosely-conformant geometry — so genuinely broken inline
  GeoJSON used to pass validation silently. It now surfaces a validation
  **warning** that names the RFC 7946 problem; the document still parses and
  renders. The check is self-gating on the field schema, so format v2 (where the
  same data is already a hard error) never double-reports it.

  Note: like other non-deprecation warnings, this promotes to an error under
  `mlym validate --strict` / CI, so upgrading may surface a CI failure for a
  document that already contained malformed inline geometry — the fix is to
  correct the geometry (or move it to a fetched `url:`).

- d595a87: Compile format-v2 `style.metadata` through to the emitted `style.json` root
  (ml-tay). The v2 schema accepted `style.metadata` but the reader had no model
  slot for it and dropped it silently — a never-drop-discipline gap. It now lands
  on the model's style half and the emitter writes it to the style-spec root
  `metadata` property, so authored style metadata survives eject. It has no v1
  surface (v1 `config.metadata` is a `Map` option under `runtime.map`), so it is
  not an AE2 pair and cannot cause a v1/v2 divergence.
- 0972d93: Parse format-v2 documents into the internal model (ml-dsu, PR #72). A second
  parser front end reads a `version: 2` document — the explicit `style:` /
  `runtime:` split, per-source and per-layer `runtime:` blocks, and the v2 renames
  (`basemap`, root-level camera, `runtime.container.style`) — into the same
  `MapModel` a v1 document produces. A `toModel(result)` dispatcher selects the v1
  or v2 front end by the detected version, so the renderer, emitter, and extension
  registry are untouched: a v2 document is indistinguishable from its v1 twin
  downstream (AE2). Inline `source.data` is now validated as real RFC 7946 GeoJSON
  (a hard error under v2, still lenient under v1). `mlym validate` accepts and
  strictly validates v2 documents through the same path.

## 0.5.0

### Minor Changes

- 328661a: Add the v2 internal model, enable YAML merge keys, and accept `state:`/`parameters:`.

  **YAML-native reuse.** Merge keys (`<<: *base`) now resolve, at every map-document parse site in core and in the Astro loader. Previously the `<<` key survived parsing as a literal, so the anchored content never merged and the stray key tripped unknown-key validation — a silent wrong answer for standard YAML. Anchors and aliases already worked and are now documented, in a new "Reusing values and blocks" guide covering the shallow-merge behavior that surprises people.

  Merge fan-out is bounded. The YAML library's alias-expansion budget does not count merge keys, so enabling them opened an expansion vector: measured, a 338-byte document took 13 seconds and grew exponentially. Fan-out is now refused in both spellings — a sequence value (`<<: [*a, *b]`) and the merge key repeated in one mapping — while single-alias chains, which are linear and are what the guide teaches, stay legal to any depth.

  **`state:` and `parameters:` are authorable** at the document root, where format v2 places them, so early adopters have nothing to move later. `state` is a style-spec root property that compiles through; `parameters` carries the label/type/range metadata a control UI needs and does not. `global-state` is registered as a known expression operator — without it the first document to use the feature would warn on every expression, and `mlym validate` promotes warnings to errors under CI.

  **A new internal model** (`normalizeMapBlock` and friends, exported from the package root) splits a document into the half that compiles to `style.json` and the half that does not. `<ml-map>` renders through it. This is the shape the forthcoming `style.json` emitter is written against; it changes no rendering behavior.

  **Also fixed:** an anchor-expansion attack previously escaped `safeParse*` as an uncaught exception rather than returning errors, on every entry point including the one `mlym validate` and the preview server use — for an API whose contract is "returns errors, never throws", on the input class most likely to be hostile.

## 0.4.1

### Patch Changes

- 95ea3f1: Harden every HTML sink: shared attribute-safe escaping, a popup tag allowlist, and URL scheme guards.

  A document may be authored by someone other than the person whose browser renders it, and feature properties come from fetched data that is never trusted. Escaping was applied unevenly across the sinks, and three vectors were live.

  **New `escapeHtml` / `safeUrl` in core** (exported from the package root). One escaper, attribute-safe — quotes included — and DOM-free, so it works during SSR where the previous `document.createElement` approach did not. It replaces two divergent private copies: the popup builder's regex version escaped quotes, the `<ml-map>` error card's `textContent` version did not, which is exactly the difference between safe and unsafe in attribute position.

  **Popup builder.** Three fixes:
  - _Tag allowlist._ Popup content is `z.record(...)`, so the tag is a YAML **key** and nothing constrained it: `script:` emitted a real `<script>` block, and a key carrying attributes (`img src=x onerror=...`) injected them wholesale. Only the documented tags render now; anything else is dropped with a console warning. `iframe` is deliberately excluded — the builder never emitted one with a `src`, so nothing that worked stops working.
  - _URL scheme guards._ `javascript:alert(1)` contains no character escaping touches, and zod's `.url()` accepts it as well-formed, so it reached `href` intact and executed on click. `href` and `src` now pass through a scheme allowlist (http, https, mailto, tel, plus scheme-less relative references); an unsafe link degrades to its text, an unsafe image is dropped. The guard strips control characters first, because browsers do the same before resolving a scheme — `java\nscript:` navigates as `javascript:`.
  - _`target` and `rel`._ `target` is passthrough in the schema and was raw-interpolated into the attribute, so `_blank" onmouseover="…` broke out. It is now allowlisted to the four legal values, and `_blank` links carry `rel="noopener noreferrer"`.

  **Astro components.** The `Map`, `FullPageMap`, and `Scrollytelling` error cards interpolated validation messages and thrown-error text into `innerHTML` completely unescaped. Scrollytelling additionally interpolated chapter `title`, `id`, `image`, and `video` into markup and attributes. All escaped; media URLs get the scheme guard. These inline scripts carry a small deliberate copy of the escaper rather than importing it — they are `is:inline`, and the only import route sits inside the very `try` whose `catch` renders the error card.

  **CLI preview.** The debug panel rendered event type and payload — which carry feature properties from fetched sources — into `innerHTML` unescaped.

  Not addressed here, and deliberately so: `chapter.description` and `footer` are documented as HTML-bearing (`"HTML/markdown supported"`, `"Footer content (HTML)"`). Escaping them would break documented behavior, and choosing between an allowlist sanitizer and a trusted-author contract is a product decision, tracked separately. Both sites are now commented to say so.

- f4c4bab: Accept same-origin paths in every source URL field (GH #39). `url: "/data/points.geojson"` validates now.

  Source URLs were validated with `z.string().url()`, which demands a fully-qualified URL and therefore rejected `/data/points.geojson` — self-hosting data alongside the page, an ordinary setup that works perfectly at runtime, since the data layer passes the string straight to `fetch()` and MapLibre resolves source URLs relative to the document. A real consumer hit this deploying.

  The fix is one shared predicate, `isFetchableReference`, applied to **every** source URL field rather than only the GeoJSON one the report named: `geojson.url`, the TileJSON `url` on vector/raster/raster-dem, `image.url`, `video.urls`, and the stream endpoint. They all had the identical defect, and fixing one would have left four near-identical reports to file. Absolute URLs, root-relative (`/x`), and explicitly-relative (`./x`, `../x`) references pass; a bare word like `data.geojson` or `example.com/data.geojson` still does not, so the field keeps a meaningful check. Tile templates continue to validate with `{z}/{x}/{y}` placeholders substituted, and now share the same predicate.

  Two consequences worth knowing:
  - The published JSON Schema carries `pattern` for these fields instead of `format: "uri"`, so editors and agents validate against the rule that actually applies rather than flagging valid same-origin paths. The rule is expressed as a regex rather than a `new URL()` refinement partly for this reason, and partly because a refinement yields a `ZodEffects` whose larger type — multiplied across seven fields inside the layer discriminated union — pushes that union past TypeScript's declaration-serialization limit (TS7056).

    This is a DX guard, not a security boundary: `.url()` accepted `javascript:` all along, since `new URL()` considers it well-formed. Scheme safety is enforced at the render sinks — see the HTML-hardening changeset.

  - The `source.data` rejection message for source-directory paths now recommends `url: "/data/..."`. It previously recommended `data:` _because_ `url:` could not accept root-relative paths — the workaround the message encoded is no longer needed, and `data:` for inline GeoJSON versus `url:` for anything fetched is the distinction that was always intended. `data: "/data/..."` remains legal; MapLibre treats a `data` string as a URL.

## 0.4.0

### Minor Changes

- 141d3f1: Make `controls.attribution` render a real attribution control (schema-truthfulness U3). Previously the field validated but did nothing at runtime — the first of the "accepted but dead" fields the 0.4.0 truthfulness work closes.

  `ControlsManager` gains an attribution branch (default position `bottom-right`) that constructs MapLibre's `AttributionControl`, exported through the maplibre-gl interop shim. When `controls.attribution` is configured, the map is constructed with `attributionControl: false` so MapLibre's built-in attribution does not double-render; the default still appears when the control is absent. An explicit `config.attributionControl: true` conflicting with `controls.attribution` resolves in favor of the control with a console warning.

  The attribution control config now accepts `compact` and `customAttribution` passthrough options (previously stripped as unknown keys), so they reach the constructed control.

- 141d3f1: Wire `click.flyTo` to the camera (schema-truthfulness U4). The field has been in the layer schema — with a documented example — since interactivity shipped, but the click handler never read it: configuring `flyTo` validated cleanly and did nothing. Clicking an interactive layer now animates the camera, defaulting the center to the clicked point and honoring `center`, `zoom`, and `duration`.

  Click dispatch is now **registry-shaped**, in a new internal `renderer/interactions.ts`: interactions are named entries (`popup`, `flyTo`) pairing a `select` (where the config lives) with a `run` (what it does), dispatched in registry order rather than through a chain of `if` branches in the click handler. Popup runs before flyTo, so a layer configuring both opens the popup at the clicked point and lets it travel with the camera. Adding an interaction means adding an entry, and the module is scoped so the planned interactions-package extraction moves it wholesale.

  An interaction is considered configured only when its selected config is truthy, so a present-but-disabled value (the shape `hover.highlight: false` takes) does not run. `flyTo` omits `zoom`/`duration` when unset so MapLibre's defaults apply, and both accept `0` as a meaningful value.

  These symbols are internal — deliberately absent from the package barrel. Extensibility remains eject-to-JS plus slots, not a plugin registry.

  Multi-feature clicks continue to resolve to the topmost feature, and the `layer:click` event still fires for every click regardless of which interactions are configured.

- 141d3f1: Add a deprecation warning channel, and deprecate the interaction `action` fields (schema-truthfulness U8).

  `click.action`, `mouseenter.action`, and `mouseleave.action` are accepted by the schema but have never been dispatched at runtime. Rather than remove them and break existing documents, they now emit a deprecation warning naming the event to listen for instead, and are scheduled for removal in v2. The config still parses.

  **core:** `ValidationWarning` gains `kind: "deprecation"`. The hardcoded legacy-refresh check is replaced by a deprecation table — `field` plus an `applies` predicate — so deprecating a field is a data change rather than another special case in the walk; the legacy top-level `refreshInterval`/`updateStrategy`/`updateKey` warnings fold into it unchanged and now carry the new kind. The rules are scoped to `interactive.{click,mouseenter,mouseleave}.action`, so scrollytelling chapter actions, which share the field name, are untouched.

  **cli:** deprecations are exempt from strict promotion. `mlym validate` promotes warnings to errors under CI, and without this exemption 0.4.0 would hard-fail the build of every existing user of `click.action` on the release that deprecates it — defeating the point of a warning window. A new `--strict-deprecations` flag opts back in. The exemption is narrow: unknown-key and expression warnings still promote under CI exactly as before. The kind survives into both JSON output and the SARIF property bag, so deprecations are distinguishable in code-scanning results rather than only in message text.

- 141d3f1: Implement `hover.highlight` (schema-truthfulness U5). The field validated and did nothing: hovering a feature now visibly highlights it.

  Highlighting is driven by `mousemove` rather than `mouseenter`, because MapLibre fires `mouseenter` once when the pointer enters a layer, not once per feature — so it cannot tell which feature is under the cursor as you move across them. The hovered feature gets `{ hover: true }` feature-state, the previous one is unset, and state is released on mouseleave, `detachEvents`, and `destroy`, so nothing stays lit.

  **Paint is rewritten so the state is visible.** Feature-state alone changes nothing on screen, so the layer's primary colour (`circle-color`, `line-color`, `fill-color`, `fill-extrusion-color`, `text-color`) is wrapped in a `case` on `["feature-state", "hover"]`. Only a plain literal colour is rewritten: an authored expression is left untouched and warned about, since overwriting it would silently discard data-driven styling. Layer types with no per-feature colour warn that highlight does not apply.

  **Sources without ids opt into generated ids.** Feature-state is addressed by feature id, so a geojson source with neither `generateId` nor `promoteId` has `generateId` enabled with a warning noting that generated ids are not stable across data refreshes and that `promoteId` is the durable choice.

  The interaction registry introduced for `click.flyTo` grows to carry state: an interaction now builds a per-`EventHandler` runtime, so `highlight` owns its tracked-feature bookkeeping and its own cleanup instead of leaking either into the event handler. `popup` and `flyTo` are unchanged in behavior.

  Known caveat: feature-state is per source, so two layers sharing one source share highlight state — highlighting a feature in one can restyle it in the other if both use feature-state paint.

- 141d3f1: Publish the YAML contract as machine-readable JSON Schema and ship the agent- and editor-facing affordances built on top of it. The Zod schemas already carried rich `.describe()` annotations; this converts and publishes them so authors get in-editor autocomplete and validation for free, and agents get a stable contract to generate against.

  **core: emit per-block JSON Schema at build time.** A new build step (`scripts/emit-json-schema.ts`, run by `pnpm build` after `tsup`) converts the Zod source into draft-07 JSON Schema documents — `map.schema.json` (`MapBlockSchema`), `scrollytelling.schema.json`, `root.schema.json` (the `pages:` document), and `any.schema.json` (a `oneOf` over the three, mirroring the Phase-1 `safeParseAny` dispatcher). `root.schema.json` emitted cleanly (~157 KB pretty-printed; the recursive `MixedBlock` is handled by `$ref` reuse, not inlined), so nothing was deferred. Per decision D7 these are generate-on-build: `packages/core/schemas/*.json` is git-ignored and regenerated by CI/build, never committed. They ship in the npm package (added to `files`) and are importable via a new `"./schemas/json/*"` export (e.g. `@maplibre-yaml/core/schemas/json/map.schema.json`).

  Per decision D8 the emitted schemas describe the **strict** shape — enumerated object nodes get `additionalProperties: false` plus a `patternProperties: {"^x-": {}}` escape hatch, so editors flag typo'd keys while `x-*` extensions stay legal. The Zod `.passthrough()` objects (`MapConfigSchema`'s arbitrary MapLibre options and the source schemas) are kept permissive to match the runtime, so the JSON Schema never rejects what `mlym validate` accepts; they tighten automatically when the validation-ergonomics work flips passthrough to warn-on-unknown. JSON Schema is advisory authoring assistance — `mlym validate` (Zod) remains the source of truth, since `.refine()`/`.superRefine()` cross-field rules do not convert.

  **cli: new `mlym schema [map|scrollytelling|root|any]` command.** Prints the JSON Schema resolved from the _installed_ `@maplibre-yaml/core` package, guaranteeing it matches the version `mlym validate` enforces; `--out <file>` writes it (creating parent directories). This is the offline / air-gapped path and the natural hook for future migration tooling.

  **Editor integration (zero-install).** Every CLI scaffold template and every canonical config in the docs now carries a `# yaml-language-server: $schema=...` modeline as its first line, so opening one in any `yaml-language-server`-backed editor (VS Code's Red Hat YAML extension, Neovim, JetBrains) gives autocomplete, hover docs, and inline validation with no project setup. New docs pages cover the modeline convention, the VS Code `yaml.schemas` settings-block alternative, and the generate → `mlym validate -f json` → repair agent loop with its structured `{ path, message, line, column }` error contract.

  **Agent resources.** The docs build now generates stable schema URLs (`/schema/latest/<block>.schema.json` plus versioned `/schema/v<major.minor>/`) and `llms.txt` / `llms-full.txt` from the same sources as the human docs, so they can never go stale. The content states explicitly the three things agents got wrong: `<ml-map src>` expects a `type: map` block (not a `pages:` root document), popups use the tag-array DSL (with a complete example), and named sources are referenced by bare name.

  Guarding all of it: snapshot tests over the generated schemas (regenerate with `pnpm --filter @maplibre-yaml/core test -- -u`) and a round-trip converter-fidelity test that validates every docs config and CLI template against _both_ the Zod parser and the generated JSON Schema via `ajv`.

- 0a605d1: Make named sources first-class: live refresh, shared `updateData`, and `$ref` resolution in standalone blocks (schema-truthfulness U7).

  **Named sources now refresh.** `MapRenderer` used to call `map.addSource` directly for block-level `sources:`, which bypassed every piece of refresh machinery — a named source could declare `refresh:` and never poll — and leaked YAML-only keys (`refresh`, `cache`, `prefetchedData`, the legacy top-level refresh fields) straight into the spec MapLibre validates. Registration moves to `LayerManager`, which scrubs those keys and owns one pipeline per source id, reference-counted: two layers over one source poll once, removing one keeps it running, removing the last stops it. `data-loaded`/`data-error` still fire per referencing layer, so a consumer listening on its own layer sees what it always did.

  **`updateData` reaches named sources.** It resolved a hardcoded `<layerId>-source`, which does not exist for a layer over a named source — so the update silently did nothing. It now resolves through the layer→source map. Updating through one layer is visible to every layer sharing that source; that is documented behaviour, not an accident. `pauseRefresh`, `resumeRefresh`, `refreshNow`, and `disconnectStream` stay layer-keyed and resolve to the shared pipeline, so callers never need to know which source shape they configured.

  **`$ref` sources resolve in standalone blocks.** `{$ref: "#/sources/x"}` in a `type: map` block — the flagship `<ml-map src>` path — survived parsing untouched, so the renderer saw a source with no `type` and silently added nothing: a config that validated and drew no layer. Standalone blocks now resolve refs against their own `sources:` record. Nested recursive `$ref` remains out of scope.

- 141d3f1: Add the `raster-dem` source type (schema-truthfulness U6). `hillshade` has always been a valid layer type, but there was no valid source to feed it — the elevation-tile source MapLibre requires was missing from the union, so a hillshade map could not be expressed at all.

  `RasterDEMSourceSchema` mirrors the raster source (url-or-tiles requirement, `tileSize`, zoom/bounds/attribution) plus `encoding: terrarium | mapbox | custom`, defaulting to `mapbox` to match MapLibre. Custom encodings carry `redFactor`/`greenFactor`/`blueFactor`/`baseShift` through passthrough. Map-level 3D `terrain:` configuration remains out of scope; this covers hillshade sourcing only.

  Registered everywhere the source union fans out: `LayerSourceSchema`, `markOpenSchema`, `SOURCE_TYPES`, and a `raster-dem` branch in `LayerManager.addSource`. Because `SOURCE_TYPES` grew, the "Unknown source type" message now reads `geojson, vector, raster, raster-dem, image, video`, and did-you-mean resolves `raster-dme` to `raster-dem`. Emitted JSON Schemas gain the new union member; snapshots updated deliberately alongside the behavior change.

  The docs gain a Raster DEM section with a complete hillshade map example, plus a `hillshade-demo.yaml` config fixture that is validated against both the Zod parser and the emitted JSON Schema.

  **Also fixes tile URL templates in the published JSON Schema.** Tile arrays were typed `z.string().url()`, which emitted `format: "uri"` — and `{z}/{x}/{y}` placeholders are not legal URI characters, so every standard XYZ tile template was reported invalid by editors and by agents generating configs, including the templates in our own documentation. The parser had always accepted them, making this a schema-vs-runtime disagreement of exactly the kind this release is closing. `tiles` entries now validate as URLs with placeholders substituted, and emit as plain strings. Affects `vector`, `raster`, and `raster-dem`.

- ff94d4f: Bring the published contract in line with what the renderer now does (schema-truthfulness U10).

  **Deprecated fields are annotated.** The emitted JSON Schemas mark `click.action`, `mouseenter.action`, `mouseleave.action`, and the legacy top-level `refreshInterval`/`updateStrategy`/`updateKey` with `deprecated: true`, driven by the same constants the runtime validator uses so the two cannot drift. Editors grey these out and agents generating configs can avoid them — until now nothing in the published contract distinguished a field that works from one that is accepted and does nothing.

  **The interactivity docs described the opposite of reality.** The page stated that "the schema doesn't explicitly define event handlers (as they're runtime JavaScript)" and showed readers how to hand-author `feature-state` paint expressions "when implemented in the runtime renderer". The schema has always defined `interactive.click.popup` and `hover.cursor`, and this release added `click.flyTo` and `hover.highlight` — which writes that paint expression for you. Rewritten to document the real `interactive:` block, including the id requirements `highlight` carries, the deprecated `action` fields and the events that replace them, and how to keep authoring your own highlight paint if you want the control.

  Also documents the `attribution` control's `compact` and `customAttribution` options, live refresh on a named source (one poll shared across referencing layers, and what `updateLayerData` does to siblings), and `$ref` source references.

- fda8aad: Validate the JSON-attribute and programmatic config paths (schema-truthfulness U9).

  `<ml-map>` validated configs that arrived as YAML — from an inline `<script>` or a `src` URL — but not those that arrived as an object. The `config` attribute and the programmatic `.config` setter went straight from `JSON.parse` to the renderer, so a well-formed object that failed the schema produced a broken map with no error card, no console warning, and no clue as to why. That is the same accepted-but-doesn't-work shape the rest of this release closes, on the entry paths least likely to be exercised in testing.

  Both now route through `YAMLParser.safeParseMapBlockValue`, so every entry point produces the same diagnostics: schema failures render the error card, unknown keys get did-you-mean suggestions, and deprecated fields warn. Positions are omitted for object input, since a line number would refer to text the caller never wrote.

  One consequence worth noting: **schema defaults now apply on these paths**, as they always have on YAML. A `legend:` supplied via the `config` attribute comes back with `collapsed: false` filled in. The two entry points previously produced different configs from identical input; they no longer do.

- 141d3f1: Validation now delivers what it promised: real source positions, actionable type errors, and a warn-first typo channel.

  **Line/column positions, end to end.** The parser now reads YAML through the `yaml` document API with a `LineCounter`, so every error carries `{ line, column }`. YAML syntax errors copy the library's `linePos`; Zod errors map each issue `path` back to a source position via `doc.getIn(path, true)` → node range → `LineCounter` (falling back to the nearest ancestor node, and finally the document root, when a node is missing — e.g. a missing required key). Positions flow through the parser `ParseError`, the CLI human formatter (`at line 12, column 7`), and JSON/SARIF output (`region.startLine`/`startColumn`).

  **Discriminated layer union with did-you-mean.** The layer schema is now a `z.discriminatedUnion("type", …)`, so `type: circl` yields `Unknown layer type "circl". Valid types: circle, line, fill, symbol, raster, fill-extrusion, heatmap, hillshade, background. Did you mean "circle"?` instead of "Value does not match any of the expected formats". The same treatment covers unknown **source** types and the block-type dispatcher (`safeParseAny`). Suggestions use a small hand-rolled Levenshtein (distance ≤ 2, no new dependency).

  **Warn-first unknown-key detection (new `warnings` channel).** `ParseResult` gains a `warnings: ValidationWarning[]` channel alongside `errors`. After normal validation, a schema-aware walk diffs authored keys against each schema's known keys and emits **warnings** (never hard errors) for unknowns, with did-you-mean suggestions — so `circle-radis: 8` is finally caught. `x-*`-prefixed keys are always exempt at every level (the extension escape hatch). The intentional MapLibre `config` passthrough is not flagged. This is additive and warn-only; it does not flip to hard-strict by default.

  **Deprecation warning for the legacy refresh fields.** Using top-level `refreshInterval` / `updateStrategy` / `updateKey` on a GeoJSON source now emits a deprecation warning pointing at the `refresh:` block equivalent. The legacy fields still work; docs now teach only the nested form.

  **Bounded expression validation.** The expression operator (first array element) is checked against the known MapLibre operator list with did-you-mean, and obvious arity-zero mistakes are flagged — both as warnings. Full expression type-checking remains out of scope.

  **Root-level `$ref` sources are reachable.** A layer's `source:` now accepts `{ $ref: "#/sources/name" }`, resolved against the root `sources:` map at parse time; a dangling reference errors with a did-you-mean suggestion and the list of defined sources.

  **`<ml-map>` developer diagnostics.** Parser warnings are logged to `console.warn` (never the on-map error card). Two classic silent-blank-map failures are also detected on the console: a zero-height host element, and a missing MapLibre stylesheet (probed via the `.maplibregl-canary` technique).

  **CLI: CI-strict by default.** `mlym validate` now promotes warnings to errors automatically when `CI` is truthy (overridable with `--no-strict`); `--strict` still forces promotion anywhere. Warnings are printed in human, JSON, and SARIF output with line/column, as `warning`-level results.

### Patch Changes

- f012d2c: Clear `hover.highlight` when a layer's data is replaced.

  Feature-state is keyed by feature id and survives `setData`, but ids are only meaningful within a single dataset — MapLibre's generated ids in particular are reassigned on every load. A highlight id retained across a refresh therefore lit up whichever feature happened to inherit that id, which is a different feature.

  Both paths that replace data now drop the tracked highlight first: the polling/stream refresh, and the public `updateLayerData`. The next pointer movement re-applies the highlight under the cursor.

## 0.3.1

### Patch Changes

- 67b7451: Minify the browser/CDN bundle. `register.browser.js` (served raw from unpkg for the zero-build `<script type="module">` path) was shipping unminified; the tsup browser pass now runs with `minify: true`, substantially shrinking the payload with no API or behavior change.

## 0.3.0

### Minor Changes

- 8511427: The CLI now validates and previews every block type it scaffolds, and preview renders with the locally installed core instead of a stale CDN pin.

  **core: new `YAMLParser.safeParseAny(yaml)` block dispatcher (also exported as `safeParseAny`).** Core exposed `safeParseMapBlock` / `safeParseScrollytellingBlock` / `safeParse` but no "detect `type:` and validate" entry point, so every consumer had to guess which schema a document needed. `safeParseAny` dispatches on the document's top-level `type:` field (`map` → MapBlockSchema, `scrollytelling` → ScrollytellingBlockSchema, no `type:` but `pages:` → RootSchema) and returns a discriminated `{ blockType, result }`. An unrecognized `type:` produces a clear error listing the valid values instead of a cryptic literal mismatch. Never throws.

  **cli: `validate` accepts everything `init` scaffolds.** `mlym validate story.yaml` on the CLI's own story template (`type: scrollytelling`) failed with a type-literal error because the validator called `safeParseMapBlock` unconditionally; root `pages:` documents were equally unsupported. Both now validate via `safeParseAny`. Exit-code semantics are unchanged.

  **cli: `preview` serves the locally installed core.** The preview page's import map hardcoded `https://esm.sh/@maplibre-yaml/core@0.1.2/dist/register.js` — preview rendered with a core two minors behind the one that validated the config. Preview now resolves the installed `@maplibre-yaml/core` and serves its browser register bundle through the dev server; only if local resolution fails does it fall back to esm.sh pinned to the _installed_ version read from the package's own package.json. Previewing a non-map document (e.g. the story template) now shows "visual preview currently supports only `type: map` blocks" instead of a misleading validation error, and the error overlay reflects the latest reload instead of the first load.

  **cli: SARIF output reports the real CLI version.** `--format sarif` hardcoded `version: '0.1.0'`; it now reads the version from the CLI's package.json like the `--version` flag does.

  **cli: astro template accuracy.** The template is described as what it is — an Astro project rendering the `<ml-map>` web component — its `@maplibre-yaml/core` dependency is pinned to `^0.2.0` instead of `latest`, and `init` next-steps text now matches what each template actually supports.

### Patch Changes

- ab8ba89: The documented CDN path now actually loads in a plain browser, and maplibre-gl v5 support is real.

  **Top-level `register.js` now re-exports `dist/register.browser.js`.** The unpkg shim previously pointed at the Node build, whose bare `import "yaml"` / `import "zod"` specifiers a plain `<script type="module">` cannot resolve — the documented CDN quick start was a guaranteed console error. It now points at the browser build (yaml + zod inlined), whose only bare specifier is `maplibre-gl`, provided by the import map in the updated docs snippets. The browser build is also compiled with `platform: "browser"` now: it previously bundled yaml's Node CJS entry, which threw `Dynamic require of "process" is not supported` the moment a browser loaded it. A `"./register.browser"` export was added to `package.json` for explicit access, and `verify-alpha-publish.sh` now fetches the served module (following the shim's re-export) and fails if any bare specifier other than `maplibre-gl` appears, so reachable-but-unresolvable can't ship again.

  **maplibre-gl v5 named-export compatibility, for real this time.** `MapRenderer`, `EventHandler`, and `ControlsManager` used the default-export namespace (`maplibregl.Map`, `maplibregl.Popup`, `maplibregl.NavigationControl`, ...) despite the peer range advertising `^5.0.0` and the 0.2.1 changelog claiming named imports had landed. They now consume named exports (`Map`, `Popup`, `NavigationControl`, `GeolocateControl`, `ScaleControl`, `FullscreenControl`) through a small interop module (`src/renderer/maplibre-interop.ts`) that resolves the constructors from `default ?? namespace` at runtime. The interop exists because maplibre-gl ships a CJS bundle whose named exports Node's cjs-module-lexer cannot detect — direct named imports crash every Node ESM consumer (the CLI's `validate`, Astro's content loader), which is what forced the previous revert. With the interop, the package works against maplibre-gl v4 and v5, in Node, bundlers, and browser import maps alike, making the documented `^3.0.0 || ^4.0.0 || ^5.0.0` peer range honest.

- 4ed6c5e: `controls:` and `legend:` blocks now render in `<ml-map>`; missing `mapStyle` shows a helpful error instead of a MapLibre crash.

  **`controls:` and `legend:` actually render.** `MapRenderer` constructed `ControlsManager`/`LegendBuilder` but never invoked them, and `<ml-map>` dropped both keys when extracting the parsed block — so YAML that validated cleanly rendered nothing. `<ml-map>` now threads `controls` and `legend` through to `MapRenderer`, which applies them on map `load` (the same lifecycle point layers use). The legend renders into a positioned `.ml-map-legend` container inside the map element. Manual `addControls()`/`buildLegend()` calls still work and are guarded against double-application.

  **Missing `mapStyle` gets a friendly error card.** `mapStyle` is schema-optional because the Astro builders resolve it from `globalConfig.defaultMapStyle`, but a standalone `<ml-map>` has no global config — an omitted `mapStyle` passed validation and died inside MapLibre with an opaque runtime error. `<ml-map>` now surfaces the existing error card stating that `mapStyle` is required for standalone maps, with a copy-pasteable example and a note that `defaultMapStyle` inheritance is an Astro-builder feature.

- 1daaee2: Two fixes for documented usage patterns that were broken:

  **Reject path-like strings in GeoJSON `source.data` with an actionable error.** Closes #32.

  Writing `data: "./src/data/foo.geojson"` in a map YAML schema-validated fine but failed silently in deployed sites — MapLibre treats string `data` as a URL, and `src/` isn't served at runtime by Astro / most static frameworks, so layers 404 and the map renders only its basemap. The schema now rejects strings starting with `./`, `../`, `src/`, or `/src/` in `data:` at parse time with a message that recommends the working pattern: move the file to `public/` and use `data: "/data/<filename>.geojson"`. Inline GeoJSON objects in `data:` and remote URLs in `data:` continue working unchanged.

  Note: the message recommends `data:` (not `url:`) intentionally — `url:` is currently schema-validated with `z.string().url()`, which requires a fully-qualified URL and rejects root-relative paths like `/data/foo.geojson`. Until that's relaxed in a future release, `data: "/path"` is the working pattern for files served from `public/`. A round-trip test (the rejection message recommends a pattern that itself validates) guards against this kind of dead-end going forward.

  **Add `register.js` at the package root so the documented unpkg URL works.** Closes #33.

  Our published docs (vanilla-js, web-components, quick-start integration guides) recommend:

  ```html
  <script
    type="module"
    src="https://unpkg.com/@maplibre-yaml/core/register"
  ></script>
  ```

  This URL returned 404 with no CORS headers because unpkg doesn't honor the package.json `exports` field for subpath resolution — it serves files at the literal path, and our `./register` export mapped to `./dist/register.js`. A thin top-level `register.js` re-exports `./dist/register.js` so the bare CDN URL now resolves with proper CORS. npm / Vite / Webpack consumers continue using the `exports`-field mapping and never touch this file.

  After 0.2.3 ships, no doc changes are required — every documented `<script src="https://unpkg.com/@maplibre-yaml/core/register">` snippet starts working.

- 291f852: Internal cleanup in core: removed the dead legacy refresh path and fixed abort-signal handling in the data fetcher.
  - **`LayerManager`**: deleted the superseded legacy refresh implementation (`refreshIntervals` map, the never-populated `abortControllers` map, and `startRefreshInterval` / `stopRefreshInterval` / `clearAllIntervals`). Polling is handled by `PollingManager`, which `addLayer` wires up automatically; the legacy `refreshInterval` YAML field keeps working through that path. Only the dead code is gone — no schema fields changed.
  - **`DataFetcher`**: `options.signal` is now honored correctly. The internal per-request controller (which also carries the timeout) aborts immediately if the caller's signal is already aborted, aborts (with the caller's reason) when the caller's signal fires, and the abort listener is removed from the external signal once the request settles so long-lived signals don't accumulate listeners across retries. Previously the code contained a no-op ternary (`options.signal ? new AbortController() : new AbortController()`) and never handled pre-aborted signals or listener cleanup.

- d87a7c5: Global config inheritance now actually flows into built map configs.

  **Astro map builders respect `globalConfig.defaultZoom`.** All six builders (`buildPointMapConfig`, `buildMultiPointMapConfig`, `buildPolygonMapConfig`, `buildRouteMapConfig`, `buildMultiPolygonMapConfig`, `buildMultiLineStringMapConfig`) previously hardcoded a zoom fallback (`zoom ?? location.zoom ?? 12`, or a literal `10`/`12`) that fired _before_ `resolveMapConfig` could apply the global default — so setting `defaultZoom` in your global config had no effect on built maps. Zoom now resolves as: explicit option > `location.zoom` (point builder) > `globalConfig.defaultZoom` > builder default. Behavior without a global config is unchanged: the builders' built-in defaults (12 for point/polygon, 10 for bounds-fitted builders) still apply as the last resort, so no existing call site starts throwing. `defaultCenter` and `defaultMapStyle` inheritance continue to be handled by core's `resolveMapConfig`, with explicit values always winning.

  **Core `resolveMapConfig` no longer uses an unsafe `as MapConfig` cast.** The return value is now structurally verified by TypeScript via narrowed locals after the missing-fields guard, so if a new required field is ever added to `MapConfig`, the resolver fails to compile instead of silently passing invalid data. Runtime behavior (resolution precedence, `ConfigResolutionError` on missing `mapStyle`/`center`/`zoom`) is unchanged.

- f716577: README corrections: fix the core JavaScript API example to use `YAMLParser.parseMapBlock` and the real `MapRenderer` constructor signature (`container, config, layers, options, sources`), replace the fictional `interactions:`/HTML-string popup format with the actual `interactive.click.popup` tag-array DSL, and fix the astro README scrollytelling example to use flat chapter `center`/`zoom` (matching `ChapterSchema`) instead of a nested `location:` object. Source `url` examples now use absolute URLs, which is what the schema validates.

## 0.2.2

### Patch Changes

- a053545: Revert the named-import change from 0.2.1 and update tests

  ### Bug fixes
  - **`@maplibre-yaml/core`**: reverted `map-renderer`, `controls-manager`, and `event-handler` from named `maplibre-gl` imports back to the default `maplibregl` import (e.g. `new maplibregl.Map(...)`), because the named-import build broke existing consumers. The maplibre-gl v5 peer range widening from 0.2.1 remains in place.
  - Updated the renderer, component, and integration tests to match the reverted import style.

## 0.2.1

### Patch Changes

- c24084a: Fix maplibre-gl v5 compatibility and peer dependency ranges

  ### Bug fixes
  - **`@maplibre-yaml/core`**: replaced default imports of `maplibre-gl` with named imports in `map-renderer`, `controls-manager`, and `event-handler`. maplibre-gl v5 removed the default export, which caused `SyntaxError: The requested module 'maplibre-gl' does not provide an export named 'default'` for consumers on v5. Named imports work for both v4 and v5.
  - **`@maplibre-yaml/core`**: widened `maplibre-gl` peer range from `^3.0.0 || ^4.0.0` to `^3.0.0 || ^4.0.0 || ^5.0.0`.
  - **`@maplibre-yaml/astro`**: peer dependency on `@maplibre-yaml/core` was pinned to the exact version `0.1.3-beta.1` because of `workspace:*` resolution at publish time. Changed to `workspace:^` so it resolves to a caret range (`^0.2.0`) and accepts current and future minor versions of core.
  - **`@maplibre-yaml/astro`**: widened `maplibre-gl` peer range from `^4.0.0` to `^4.0.0 || ^5.0.0`.

  These changes resolve `ERESOLVE` errors, `unmet peer dependency` warnings, and the `register.js` syntax error for projects using maplibre-gl v5.

## 0.2.0

### Minor Changes

- 937738a: Add block-level named sources to MapBlockSchema and MapFullPageBlockSchema

  ### New Feature: Named Sources

  Sources can now be defined at the map block level and referenced by string ID across multiple layers, rather than being inlined on each layer. This enables source reuse and cleaner YAML when multiple layers share the same data.

  ```yaml
  sources:
    boundary:
      type: geojson
      url: "/data/boundary.geojson"
  layers:
    - id: boundary-fill
      type: fill
      source: boundary # string reference
    - id: boundary-outline
      type: line
      source: boundary # same source, different layer
  ```

  - Added optional `sources` field to `MapBlockSchema` and `MapFullPageBlockSchema`
  - `MapRenderer` now accepts named sources and adds them to the map before processing layers
  - `LayerManager` correctly resolves string source references and avoids removing shared sources when individual layers are removed
  - Inline sources on layers continue to work as before — the two approaches can be mixed

## 0.1.0

### Minor Changes

- e7e1126: "add docs"
