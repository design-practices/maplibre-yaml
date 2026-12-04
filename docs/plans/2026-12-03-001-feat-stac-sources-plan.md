---
title: STAC catalog-aware sources - Plan
type: feat
date: 2026-12-03
origin: docs/plans/2026-10-23-portolan-compat.md
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: legacy-requirements
execution: code
---

# STAC catalog-aware sources - Plan

## Goal Capsule

- **Objective:** a source may name a STAC catalog, collection or item instead of an object URL (`stac:`), and at load the asset that fits the source `type:` is resolved to an absolute `url`, after which the existing cloud-native path runs unchanged. The catalog's extent frames `fitTo` before any data is read, and its providers and license become the attribution.
- **Authority:** this plan, then the origin spike (section 6 design sketch, section 8 questions as answered 2026-12-03 on bead ml-37r.10), then `CLAUDE.md`.
- **Constraints carried from the maintainer:** extend MapLibre without unnecessary divergence; where MapLibre has no vocabulary, reuse the standard's own (STAC: `href`, `collection`, `item`, `asset`; Portolan: `version-YYYY-MM-DD` archive assets, `rel: pmtiles` links with `pmtiles:layers`). Nothing is fitted to the course or to Portolan alone: any static STAC 1.x catalog resolves.
- **Decisions (2026-12-03):** syntax A now (C, named `catalogs:`, later); static catalogs only (a direct href to a STAC API collection or item JSON works because the shape is the same; no API root lookups, no `/search`); `version:` pinning in v1; in scope: `fitTo` from catalog extent, attribution from providers and license, `mlym validate --resolve`, `mlym emit` resolution, and the Portolan/STAC docs page (ml-37r.14).
- **Stop conditions:** stop and ask if the resolver cannot live behind the lazy-chunk seam within the bundle budget, if resolution must change `MapRenderer`'s synchronous constructor contract, or if a schema change would alter the meaning of an existing key.
- **Execution profile:** units in dependency order, each a commit with its tests; `pnpm presubmit` and the docs build green before the PR; one changeset.
- **Tail ownership:** the maintainer merges; the PR body carries "Verify with these examples".

---

## Product Contract

### Summary

A `stac:` key on a geojson, vector, raster or raster-dem source (v1 inline, v2 under `runtime:`) points at a static STAC JSON document. Before the map is built, the host resolves it: it walks `child` links to a named collection, follows `item` links to a named item, picks an asset by the source type or by an explicit `asset:` key or role, honours `version:`, resolves the href against the JSON's own URL, reads the format from `format:`, else the asset media type, else the extension, and hands the source on with a plain `url`. The collection or item bbox becomes a known extent for `fitTo`; providers and license become the attribution unless the author set one. Failures are per-source notices in the usual voice and are retried by `reload()`. `mlym validate` stays offline unless `--resolve`; `mlym emit` always resolves because style JSON has no STAC.

### Problem Frame

Students and other authors copy 100-character object URLs out of `collection.json` into YAML (origin section 6). Re-publishing a collection or moving a bucket breaks every map, `fitTo` cannot frame PMTiles or COGs without reading them (ml-cnv.9), and attribution is retyped by hand. Everything needed is in static JSON that a Portolan catalog already serves with CORS.

### Requirements

**Declaration**

- R1. `stac:` is accepted on `geojson`, `vector`, `raster` and `raster-dem` sources, in a v1 document's `sources:` and inline layer sources, and under `runtime:` in v2. It is a string (the href of a catalog, collection or item JSON) or an object `{ href, collection?, item?, asset?, version? }`; `href` is required in the object form.
- R2. `url:` (or `tiles:` / `data:`) and `stac:` are mutually exclusive on one source, with a parse error that names both. A source with `stac:` satisfies the "requires url or data" rules.
- R3. `collection` is a STAC collection id (Portolan ids are POSIX paths such as `boundaries/us-counties`); `item` is an item id; `asset` is an asset key or a role name; `version` is a date `YYYY-MM-DD` (Portolan archive assets) or any asset-key suffix after `version-`.
- R4. The `stac` key is a source runtime key: v2 writes it under `runtime:`, the parser's v2 hint names it, emit treats it as a runtime key, and the document-base rebasing applies to `stac` and `stac.href` as it does to `url`.
- R5. Parse-time (offline) checks: shape, exclusivity, and type applicability (`stac:` only on `geojson`, `vector`, `raster` and `raster-dem` sources). Whether `item:` or `version:` has a parent to resolve against depends on what the href is (catalog, collection or item), which is not knowable offline: the resolver reports it (`--resolve`). *(Amended in review: the original "item without a resolvable parent is an error" check cannot be made without reading the href.)*

**Resolution**

- R6. Resolution fetches the href's JSON; if `collection:` is given and the document is a catalog, it walks `child` links breadth-first (each document fetched once, at most 64 documents) until a collection whose `id` matches is found; if the document is already a collection its `id` must match when `collection:` is given.
- R7. If `item:` is given, the collection's `item` links are tried, first those whose href path contains `/<item>.json` or `/<item>/`, then the rest in order (at most 200 fetches), until an item whose `id` matches is found.
- R8. Asset selection, in this order: an explicit `asset:` matching an asset key, then an asset whose `roles` include it; otherwise by source type: `geojson` takes a `data`-role asset whose media type is GeoParquet, then FlatGeobuf, then GeoJSON; `vector` takes the `rel: pmtiles` link, then a PMTiles asset with role `visual`, then `data`; `raster` and `raster-dem` take a COG asset with role `data`, then `visual` or `overview`. `version:` restricts the candidates to assets whose key is `version-<version>` (role `archive`), with the same type rules applied to that asset.
- R9. A collection that has items but no asset the type can use, and no `item:`, is an error that says how many items it has and that `item:` names one. A missing or ambiguous asset is an error that lists the assets the document has (key, format, roles), with did-you-mean on `asset:` keys.
- R10. The asset href is resolved against the URL of the JSON document that contains it. Only `http:` and `https:` results are accepted; `s3://` and other schemes are errors that say browsers cannot fetch them. *(Review: the same rule applies to every `child`, `item`, `collection` and `parent` link the walk follows, and the root document's own scheme is also accepted, so a local `file:` catalog in the CLI walks its own files and assets while a remote one cannot reach `file:`.)*
- R11. Format: `format:` wins; else the asset media type (`application/vnd.apache.parquet` → geoparquet, `application/vnd.pmtiles` → pmtiles, `image/tiff; application=geotiff; profile=cloud-optimized` → cog, `application/vnd.flatgeobuf` and `application/flatgeobuf` → flatgeobuf, `application/geo+json` → plain GeoJSON); else the href extension as today. The media type is matched on its essence and parameters, case-insensitively.
- R12. A `vector` source resolved from a `rel: pmtiles` link carries the link's `pmtiles:layers`; when the document's layers over that source lack `source-layer`, the notice names those layers.
- R13. Each absolute JSON URL is fetched at most once per page, shared by every source, map and story chapter; the memo is in memory only, revalidation is left to the browser's HTTP cache. Each JSON is capped at 8 MiB, and one resolution at 32 MiB of JSON in all (added in review). Resolution runs with an AbortSignal and a timeout, and a failure or timeout is the same non-fatal per-source notice as a missing file; `reload()` re-resolves failed sources; a live document update that changes `stac` re-resolves that source.
- R14. The resolver is a lazy chunk behind the formats seam (`LOADERS.stac`), loaded only when a document has a `stac:` source; it imports core as types only through a host object (fetch with cap and signal, URL resolution, error construction).

**Extent and attribution**

- R15. A resolved source carries a known extent: the item `bbox`, else the collection `extent.spatial.bbox[0]`. `fitTo` on that source frames the map before data loads, for geojson, vector (PMTiles) and raster alike; `fitTo` resolution accepts a known extent for a vector source instead of reporting it unsupported.
- R16. Unless the source sets `attribution:`, the resolved source gets one built from the collection's (or item's, then its collection's) `providers` with roles `producer` or `licensor`, and `license` when it is an SPDX id (the placeholders `proprietary`, `various` and `other` are left out; `license` links are not read — amended in review to match the implementation); the renderer's attribution sanitiser applies as today.

**Hosts, CLI, emit**

- R17. `<ml-map>` resolves every `stac:` source (named and inline) before constructing the renderer, on first render, on `update()`, and on `reload()`; `<ml-scrollytelling>` inherits this through its inner map. A `MapRenderer` handed an unresolved `stac:` source reports a per-source notice naming the exported helper instead of calling MapLibre with no url.
- R18. Core exports `resolveStacSources(document, options)`: an async, Node-safe helper that returns the document with `stac:` sources resolved (url, format when derived, attribution when derived) plus a map of known extents and the per-source failures, so JS hosts, the CLI and later the Astro loader use one implementation.
- R19. `mlym validate` does not touch the network by default and reports only R2 and R5; `mlym validate --resolve` resolves each `stac:` source and reports a resolution failure as an error with the resolver's message, and a media type that the source type cannot read as an error; `--strict` is unchanged.
- R20. `mlym emit` resolves `stac:` sources before projection and writes the resolved href (then the existing lowering: PMTiles → `pmtiles://`, GeoParquet and FlatGeobuf inlined as data, COG → `cog://`); without network access it fails with the resolver's message, and `--strict` refuses. The `source.stac` export class is "exports once resolved".

### Acceptance Examples

- AE1. `type: geojson` with `stac: https://host/boundaries/us-counties/collection.json` resolves to the `data` GeoParquet asset's absolute URL; the layer draws; `fitTo: counties` frames the collection bbox before the Parquet is read.
- AE2. `type: vector` with the same `stac:` resolves to the `rel: pmtiles` link; a layer without `source-layer` gets a notice naming `us-counties` from `pmtiles:layers`.
- AE3. `type: raster` with `stac: { href: https://host/catalog.json, collection: raster/sample-scenes, item: sample-scenes-r1c1 }` walks two child hops, finds the item, and resolves its COG; the attribution reads the producer and license.
- AE4. `stac: { href: …/collection.json, version: 2026-08-26 }` resolves to the `version-2026-08-26` archive asset; an unknown version lists the versions the collection has.
- AE5. `stac:` and `url:` on one source is a parse error naming both keys; `item:` on a bare collection href that has no such item is an error listing the first item ids.
- AE6. `mlym validate doc.yaml` passes offline; `mlym validate --resolve doc.yaml` against a catalog missing the asset exits 1 with the listing message; `mlym emit doc.yaml` writes a style whose source has the resolved `pmtiles://` URL.
- AE7. The catalog host is down: the map renders with the per-source notice, `reload()` recovers once the host answers.

### Scope Boundaries

- No STAC API root lookups or `/search`; a direct href to an API's collection or item JSON is fine because the shape is the same.
- No named `catalogs:` (option C); additive later.
- No auth or URL signing (ml-37r.13); documents are public files and never carry tokens.
- No `stac:` form for `mapStyle:` or importing a style asset's layers.
- No reprojection (ml-cnv.8, ml-37r.12 follow in the course track).
- `CapabilityPolicy.allowedOrigins` is not wired anywhere today (ml-k8l); the resolver goes through one host fetch so ml-k8l can gate it later, but does not fix ml-k8l.

---

## Planning Contract

### Key Technical Decisions

- KTD1. **Resolve before construction, in the host.** `MapRenderer`'s constructor is synchronous and registers PMTiles/COG protocols from the URLs present (`map-renderer.ts` `prepareProtocols`, `sourceIdsReading`), so `stac:` must become `url` before the renderer exists. `<ml-map>` does this where it already prefetches COG extents (`ml-map.ts` `startFitPrefetch` / `buildRenderer`), feeding `prefetchedExtents`. The same helper serves the CLI and JS hosts (R18).
- KTD2. **Chunk-resident resolver.** Bundle headroom is about 3.3 KB; the walker, asset rules and media-type map live in `formats/lib/stac.ts` behind `LOADERS.stac`, with a host object typed in `renderer/stac-host.ts` (the grid pattern). Main bundle gains only the schema and the host glue.
- KTD3. **One JSON fetch primitive.** `DataFetcher` forces GeoJSON, so the resolver uses `formats/http.ts` (`fetchWhole` with cap, `httpError`) through the host object, with a module-level `Map<url, Promise<json>>` memo in the chunk.
- KTD4. **`stac` is a source runtime key** in `model/normalize.ts` `SOURCE_RUNTIME_KEYS`, which gives the v1/v2 partition, the v2 omit mask, the emitter runtime warning path and the parser's v2 hint for free; `cloud-sources.ts` `FORMAT_SOURCE_KEYS` and `layer-manager.ts` `toMapLibreSourceSpec` strip it before MapLibre.
- KTD5. **Media type → format map lives in the chunk**, not in `detect.ts`, which keeps the main bundle flat; `detect.ts` continues to read `format:` and the URL after resolution.
- KTD6. **Known extents generalise `tile-bounds`.** `resolveFitTo` gets a `known` extent path so a vector PMTiles source can be framed from catalog bbox (partial ml-cnv.9); emit's `lower-fit-to.ts` gets the same bbox when resolution ran.
- KTD7. **Errors in the usual voice** through `FormatError` with a new failure format `"stac"` and codes `stac-fetch`, `stac-collection`, `stac-item`, `stac-asset`, `stac-version`, `stac-scheme`; the facts carry the listings (assets, items, versions) that the messages print.

### High-Level Technical Design

```
document ──parse──> model (stac on source) ──resolveStacSources(host)──> model' (url, format?, attribution?) + extents + failures
                                                     │
                                       chunks/stac.js: walk(child) → collection → item → pick asset → href → format
                                                     │
<ml-map>: before buildRenderer ────────────────────────┘    CLI emit: after bakeClassify    CLI validate --resolve: after parse
```

### Assumptions

- Static catalogs are served with CORS and relative hrefs resolve against the document URL (Portolan requires both).
- Item link hrefs usually contain the item id (Portolan writes `./<id>/<id>.json`); R7's fallback covers catalogs that do not.
- The hermetic fixture catalog reuses the existing cloud-native fixtures under `docs/public/gallery-assets/cloud-native/` as its assets.

### Sequencing

U1 and U2 are independent; U5's fixture catalog is independent and needed by U2's tests and U3's e2e; U3 needs U1 and U2; U4 needs U1 and U2; U6 last.

---

## Implementation Units

### U1. Schema, model and parse-time checks

- **Goal:** R1 to R5.
- **Files:** `packages/core/src/schemas/sources/shared.ts` (`StacSchema`: string `ResourceURLSchema` or object), `geojson.ts`, `vector.ts`, `raster.ts`, `raster-dem.ts` (add `stac`, extend the url/tiles/data refines, exclusivity error), `map-v2.schema.ts` (`SourceRuntimeSchema.stac`, `requireUrlOrTiles` and the geojson superRefine accept `runtime.stac`), `model/normalize.ts` (`SOURCE_RUNTIME_KEYS` += `stac`), `utils/document-base.ts` (rebase `stac` / `stac.href`), `parser/stac-checks.ts` (new, wired in `yaml-parser.ts` `withFormatChecks`), `renderer/cloud-sources.ts` `FORMAT_SOURCE_KEYS`, `layer-manager.ts` `toMapLibreSourceSpec`, `export/registrations.ts` (`source.stac`), `emitter/project.ts` `pushSourceRuntimeWarnings` special case, JSON-schema snapshot (regenerate via the test runner only).
- **Tests:** `tests/schemas/source.schema.test.ts` (both forms, all four types, exclusivity, v2 runtime placement, did-you-mean on `stac` object keys), `tests/parser/stac-checks.test.ts`, `tests/model/normalize` partition, document-base rebase, emitter runtime-warning test.
- **Verification:** core tests green; a document with `stac:` parses with no warnings in v1 and v2; `stac` + `url` errors.

### U2. Resolver chunk

- **Goal:** R6 to R14 as a pure, host-driven module.
- **Files:** `packages/core/src/formats/lib/stac.ts` (new chunk: `resolveStac(spec, host, signal)` returning `{ url, format?, attribution?, bbox?, pmtilesLayers? }`, the media-type map, selection rules, BFS walker, item lookup, memo), `renderer/stac-host.ts` (types only), `formats/decoders.ts` `LOADERS.stac`, `formats/errors.ts` (`FailureFormat` += `"stac"`, codes and facts), `tests/lazy-chunks.test.ts` (`LIBRARY_MARKERS.stac`, the sorted name list, the types-only import test).
- **Tests:** `tests/formats/stac.test.ts` driving the chunk with an in-memory host over the U5 fixture catalog (every AE, the fallbacks, the caps, the memo, aborts), plus `tests/bundle-size.test.ts` unchanged.
- **Verification:** chunk tests green; `lazy-chunks` green; main bundle growth reported.

### U3. Host integration

- **Goal:** R13, R15 to R18 in `<ml-map>`, `MapRenderer` and the exported helper.
- **Files:** `packages/core/src/renderer/stac-sources.ts` or `data/resolve-stac.ts` (the exported `resolveStacSources`: named and inline sources, concurrency, extents, failures), `components/ml-map.ts` (resolve before `buildRenderer`, on `updateDocument`, on `reload()`; failures → per-source notices; `prefetchedExtents` from bbox), `renderer/map-renderer.ts` (`resolveFitTo` known extent for vector; unresolved `stac` notice), `renderer/layer-manager.ts` (attribution injection point if needed), `update/diff.ts` (`stac` change → re-resolve, not `sourceSetUrl`), `src/index.ts` exports.
- **Tests:** `tests/renderer/` with a mock host and the fixture catalog served from memory; `tests/components/ml-map` resolution ordering (renderer constructed only after resolution; notice on failure; reload re-resolves); `fitTo` from extent for vector.
- **Verification:** core tests green; the U5 page shows the three AE maps.

### U4. Emit and CLI

- **Goal:** R19, R20.
- **Files:** `packages/cli/src/commands/emit.ts` (resolve after `bakeClassify`, Node fetch with timeout via `lib/data-loader.ts` helpers), `packages/core/src/emitter/lower-fit-to.ts` (bbox), `packages/cli/src/commands/validate.ts` and `lib/validator.ts` (`--resolve`), CLI docs reference (`docs/src/content/docs/cli/reference.mdx`), CLI README.
- **Tests:** `packages/cli/test/emit-stac.test.ts` and `validate-stac.test.ts` using a local HTTP fixture server (the CLI tests' existing pattern) over the U5 catalog, including the offline failure and `--strict`.
- **Verification:** CLI tests green; AE6 commands reproduce.

### U5. Fixture catalog, verification page and browser spec

- **Goal:** a hermetic static STAC catalog and the demo-as-test page.
- **Files:** `docs/public/gallery-assets/stac/` (`catalog.json` → `child` `boundaries/catalog.json` → `boundaries/districts/collection.json` with `data` Parquet asset, `visual` PMTiles asset, `rel: pmtiles` link with `pmtiles:layers`, a `version-2026-01-01` archive asset, providers and license; `raster/catalog.json` → `raster/imagery/collection.json` with items `r1` (COG `data` asset, bbox) and an `overview` asset; hrefs relative to the existing `cloud-native/*` files), `e2e/server.mjs` (`.parquet`, `.tif` MIME entries; nothing else), `examples/verification/stac-sources.html` (three maps: AE1, AE2, AE3; `?case=` for missing asset, bad version, host down via the `/nocors/` or `/missing/` hosting segments), `e2e/stac-sources.spec.ts` (hermetic; asserts resolved URLs through `getMap().getSource(...)`, the fitTo frame before data, the attribution text, the notices).
- **Verification:** spec green on the 6.12 and 6.19 installs.

### U6. Docs and changeset

- **Goal:** ml-37r.14 and the feature's reference.
- **Files:** `docs/src/content/docs/guides/stac.mdx` (new: what a catalog gives you, the `stac:` forms with the asset rules table, `fitTo` and attribution, `mlym validate --resolve` and emit, Portolan host settings: Range + CORS, bucket CORS JSON for S3, R2 and GCS, `npx serve --cors` locally, the prep Portolan does not do: EPSG:4326 vectors, EPSG:3857 COGs, 10k to 20k row groups, PMTiles on), `docs/astro.config.mjs` sidebar (Large data group), cross-links from `guides/data-sources.mdx` "Other kinds of data", `guides/large-data.mdx` "Which format?", `guides/cloud-native-data.mdx`, `guides/ai-agents.mdx` note, `schema/sources-and-layers.mdx` row; `.changeset/stac-sources.md` (`@maplibre-yaml/core` minor, `@maplibre-yaml/cli` minor).
- **Verification:** `pnpm docs:validate-snippets`; the docs build with its link validator.

---

## Verification Contract

- Unit: schema (both forms, four types, v1 and v2, exclusivity), parser checks, chunk resolution over the fixture catalog (every acceptance example and every error listing), host ordering, fitTo from extent, emit resolution, CLI `--resolve`.
- Browser: `e2e/stac-sources.spec.ts` on maplibre-gl 6.12 and 6.19 (hermetic; no network).
- Gates: `pnpm presubmit` exit 0; docs build with link validator exit 0; lazy-chunks and bundle-size tests green with the main-bundle number recorded in the PR.

## Definition of Done

All six units merged in one PR on `mariogiampieri/feat-stac-sources`; the PR body lists the verification page and CLI commands; beads ml-37r.10 and ml-37r.14 closed with the PR link, ml-cnv.9 commented (vector fitTo from extent now works for STAC-declared PMTiles); follow-ups filed unlabeled for option C and the Astro build-time resolve.

## Appendix

### Sources and research

- Origin spike: `docs/plans/2026-10-23-portolan-compat.md` (PR #203), sections 1, 3, 5, 6, 8.
- Portolan reference catalog (`portolan-sdi/portolan-spec`, `examples/catalog/portolan-reference`): root → `child` sub-catalogs → collections with path ids; `data` Parquet + `visual` PMTiles assets, `rel: pmtiles` link with `pmtiles:layers`; raster collections with `item` links to `./<id>/<id>.json` items carrying a `data` COG asset and `bbox`; providers with roles `producer`, `licensor`, `host`; SPDX `license`.
- Code seams: `ml-map.ts` fit prefetch and `buildRenderer`; `map-renderer.ts` `resolveFitTo`, `prefetchedExtents`, `prepareProtocols`; `model/normalize.ts` `SOURCE_RUNTIME_KEYS`; `formats/decoders.ts` `LOADERS`; `renderer/grid-host.ts` and `grid-sources.ts` host pattern; `emitter/project.ts`, `lower-formats.ts`; `cli/src/commands/emit.ts` `bakeClassify` pre-step; `cli/src/commands/validate.ts` `VALIDATE_ARGS`.
