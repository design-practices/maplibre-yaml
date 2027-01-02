---
title: "Reader interface: implementation plan (RFC 2026-12-28-003 §4; bead ml-0vdf.9)"
type: plan
date: 2027-01-01
status: draft for maintainer review
depends_on: "#353, #354 (decoders split steps 1 and 2) merged"
measured_on: main after #351
---

# Reader interface: implementation plan

The accepted RFC (`docs/plans/2026-12-28-003-rfc-plugin-slot-and-reader.md`) designed the reader in two layers: a `Transport` the host supplies and a `Reader` the formats plugin implements, with failures crossing as codes and validation split into an offline and a checked phase. The slot half shipped in #339. This plan turns §4 into units against the code as it stands on 2027-01-01, and corrects two assumptions the RFC made.

## 1. What the code says now

- **The parser is network-free already.** No file under `parser/`, `schemas/`, `model/` or `classify/` fetches anything. The RFC's "the parser already does I/O" (§1c and ADR-002 Context item 3) was about the lazy *code* loads through `getDecoder`, not network reads; the decoders split (#353, #354 and the two steps after them) separates those. Network reads happen in three places only:
  1. **The runtime**: the reader chunks (`formats/lib/*`) through the hosts in `renderer/cloud-sources.ts` (`cloudHost`), `renderer/grid-sources.ts` (`gridHost`), and `data/resolve-stac.ts` (a `StacHost` built from options); plus `ml-map.ts`'s COG header prefetch (`readCogHeaderAhead`).
  2. **The CLI**: `lib/cog-refs.ts` (a private ranged `fetch` for COG headers on emit), `lib/stac.ts` (a private `fetchJson` for STAC on validate and emit), `lib/data-loader.ts` (whole-file fetch for classify breaks), and `lib/file-buffer.ts` (`openFileBuffer`, `openUrlBuffer` for `mlym prepare`).
  3. **The emitter, once**: `emitter/basemap.ts` `resolveBasemap` fetches a basemap style, through an injectable `BasemapFetcher`.
- **A byte-source shape already exists and is public.** Core's facts readers (`readGeoParquetFacts`, `readFlatGeobufFacts`, exported from `index.ts`) take an `AsyncBuffer` (`{ byteLength, slice(start, end?) }`), which is hyparquet's own shape. The CLI implements it for local files and for URLs by `Range:` requests, with typed failure codes (`closed`, `no-range`, `http`, `short-read`, `timeout`).
- **The host types are on the formats side** (`formats/{cloud,grid,stac}-host.ts`, #340), with `renderer/*-host.ts` left as type-only re-exports (retirement: ml-0vdf.16).

## 2. Corrections to the RFC

1. **§4c, "validation becomes two phases".** The offline phase is what `parseDocumentText` already is. The checked phase is not a new parser mode: it is what the CLI's `validate --resolve` and `emit` already do, plus what the runtime does at load. The plan keeps the RFC's user-facing promise (one `info` line, "not checked: no reader", never silent) but puts the checked phase in one document-side function, `checkRemote(document, reader)`, that the CLI calls and that editors may call with a reader of their own. The parser itself is unchanged.
2. **§4a, the Transport shape.** Reuse the existing public `AsyncBuffer` for ranged reads instead of inventing `fetchRange`/`fetchTail`, following the no-unnecessary-divergence rule: it is already the ecosystem's shape (hyparquet), already exported, and already implemented by the CLI. The Transport becomes:

```ts
interface Transport {
  open(url: string, options?: { signal?: AbortSignal }): Promise<AsyncBuffer>;        // ranged reads
  fetchWhole(url: string, options: { maxBytes: number; signal?: AbortSignal }): Promise<ArrayBuffer>;
  fetchJson(url: string, options: { maxBytes: number; signal?: AbortSignal }): Promise<unknown>;
  absoluteUrl(href: string, base?: string): string;
  refuse(url: string): Error | undefined;                                              // capabilities policy; today renderer.refuseUrl
}
```

The static-host workarounds (Fastly's 416 on oversized suffix ranges, GitHub Pages hiding `Content-Range`) live inside the runtime's and the CLI's `open`, where `fetchTail` and `openUrlBuffer` already handle them. `BasemapFetcher` becomes `Transport.fetchJson` in a later unit; it stays as it is until then.

## 3. Units

Each is one PR, behaviour-neutral unless marked, with the boundary count before and after.

**U1. Types and codes, document side.** `Transport`, `Reader`, `Probe`, `FormatFailure` codes in a new document-side module. `Reader` per RFC §4a: `probe`, `readFeatures`, `resolveStac`, `decodeGrid`. No callers yet. Count unchanged.

**U2. Two transports.** The runtime `Transport` built from the capabilities policy and the existing `formats/http.ts` helpers, inside `renderer/` (or the runtime side of the seam after the decoders split). The Node `Transport` in the CLI, built from `openFileBuffer`, `openUrlBuffer`, and the fetch wrappers in `cog-refs.ts`, `stac.ts` and `data-loader.ts`, which collapse into it. Tests: the same fixtures read through both transports give byte-identical results. The CLI's three private wrappers go away.

**U3. The reader kind.** The formats side registers `{ kind: "reader", protocol: 1, impl: { createReader(transport, options) } }` through the plugin slot (#339). `cloudHost`, `gridHost` and `resolveStacSources` build their hosts from a `Transport` instead of module constants; their public behaviour is unchanged. `READER_PROTOCOL = 1` joins the other protocol constants. This is the unit that removes most of the remaining formats → runtime edges.

**U4. `checkRemote(document, reader)`.** One document-side function for the checked phase: PMTiles header (MLT encoding, the int64 floor), COG header (bands, CRS, tiling), GeoParquet columns against the document's selection, STAC resolution, grid geometry. The CLI's `validate --resolve` and `emit` call it in place of their per-check code; without a reader it returns the single `info` diagnostic. Tests: the CLI's current outputs for the fixture documents are unchanged.

**U5. Codes, not words, across the boundary.** The reader chunks throw `FormatFailure { code, detail }`; `describeFailure` and `formats/wording/*` map codes to the student catalogue on the document side; the reader chunks stop calling `registerFailureWording` and stop importing `brand.ts` (the seven warnings #345 surfaced). This is the "wording → codes" knot family. Size: words leave the reader chunks, so chunk sizes should fall; the messages chunk may grow.

**U6. Retire.** `renderer/*-host.ts` re-exports removed (ml-0vdf.16); `BasemapFetcher` folded into `Transport.fetchJson` with the old option kept as an alias for one minor (public API: changeset).

## 4. Order and dependencies

```
#353 → #354 → decoders step 3 → step 4
                 │
                 └─→ U1 → U2 → U3 → U4
                              └─→ U5 → U6
```

U1 can start as soon as #354 merges. U2 and U3 are the largest; U4 and U5 can run in parallel after U3. The boundary lint should reach about zero formats ↔ runtime warnings after U5.

## 5. Public surface and changesets

- U1 to U3 add exports (`Transport`, `Reader`, `Probe`, `READER_PROTOCOL`): `minor` on core, in one changeset on the PR that first exports them.
- `Probe` is public but experimental until the formats plugin's first release (RFC decision 2).
- U6 deprecates `BasemapFetcher` and the renderer host paths: `minor` with the deprecation named.
- The CLI's behaviour is unchanged throughout; its refactor needs no changeset unless a message changes.

## 6. Size

The CDN entry should not grow: the runtime `Transport` replaces the module-constant hosts, and readers load in chunks as today. Each PR reports the entry, the reader chunks and the npm closure against main, under the rule on the epic (no budget changes; report the number).

## 7. Open questions for the maintainer

1. Confirm the Transport correction in §2: `AsyncBuffer` for ranged reads instead of the RFC's `fetchRange`/`fetchTail`.
2. Confirm that the checked phase is a function the CLI and editors call (`checkRemote`) rather than a parser mode.
3. Whether `checkRemote` should be exported in U4 (useful to editor integrations and the future Python package) or kept internal until the split.

## Reader interface: as built (2027-01-02, after U6)

The six units shipped as six PRs, each proven behaviour-neutral by a consumer test recorded on the old wiring and byte-identical on the new. The RFC's Amendments (`2026-12-28-003`, "From U3", "From U5", "From U6") hold the detail; this is the summary.

| Unit | PR | What shipped |
|---|---|---|
| U1 types and codes | #361 | `formats/reader.ts` (document side): `Transport`, `Reader`, `Probe`, the options, `FORMAT_FAILURE_CODES`; `READER_PROTOCOL = 1`. Result types declared a second time document-side, pinned equal by a `tsc`-compiled fixture (`tests/fixtures/reader-types`). |
| U2 two transports | #363 | The runtime `Transport` (`renderer/transport.ts`) and the CLI's (`cli/src/lib/transport.ts`). The CLI's three private fetches (`cog-refs`, `stac`, `data-loader`) call it with their messages unchanged. The CLI keeps `fetchHead` beyond the contract for the COG header read. |
| U3 reader kind | #368 | Core's reader registered under the slot's `reader` kind (`formats/reader-plugin.ts`, `register-reader.ts`; `ACCEPTED` gains `reader`, core minor). Grid sources and `resolveStacSources` read through `hostReader(transport)`. The formats side imports the document side as types only, through the `formats/document-side.ts` hand-over. `Transport.rangesUnreadable?` added. |
| U4 checked phase | #370 | `checkRemote(document, reader, options)`, exported `@experimental`: stac, pmtiles, cog, columns, grid. With no reader, one "not checked: no reader" note per check. `mlym validate --resolve` runs it with `['stac']`. |
| U5 codes, not words | #373 | Reader chunks raise `FormatFailure` and `ReaderNote` codes. Their words are the document side's, in the on-demand `reader-words` chunk the seam loads beside the first reader. `chunkProtocol` 2 tells a foreign chunk apart. No chunk imports `brand.ts`. |
| U6 retire | this PR (stacked on #373) | The `renderer/{cloud,grid,stac}-host.ts` shims are deleted (ml-0vdf.16). Every importer, `index.ts` included, names `formats/*-host.ts` directly, so the published declarations are unchanged. `resolveBasemap` reads through `BasemapTransport` (`Pick<Transport, "fetchJson">`); the function form `BasemapFetcher` is deprecated from 0.13.0, kept through 0.13.x and removed in 0.14.0 (core minor). The CLI's `NodeTransport` now `extends` core's exported `Transport`. |

**Deviations from the RFC:**
- Ranged reads are the public `AsyncBuffer` (`Transport.open`), not `fetchRange`/`fetchTail`.
- The checked phase is a function, not a parser mode.
- `Probe.header` is `unknown`.
- The policy hook is `allowsUrl`.
- The failure codes are the long-standing `FormatFailureCode` names.
- The cloud readers' host (`cloudHost`) is not built from a `Transport`. The by-view and whole-file reads would need different first requests (RFC "From U3"; open).
- A reader registered after core's is never used (open).
- The words load in one on-demand chunk, not the entry or the `messages` chunk.
- Hints and console lines cross as codes too.
- Runtime code and the public re-exports name the formats-side `GridField`, `StacHost` and `StacLimits`, not the document-side copies. The copies are `@experimental` with the rest of the reader contract; the public types are not. Which runtime type lands in a shared `.d.ts` chunk is the bundler's choice, so a runtime import of a copy can surface `@experimental` on a stable method such as `<ml-map>`'s `getGrid` (U6 review).
- `document-ingest` is not wired to `checkRemote`; it runs no byte checks today.

**The boundary lint did not reach about zero formats ↔ runtime warnings.** After U6, `pnpm lint:boundaries` reports 100 warnings. Before U5 it reported 114, and after U5 92. Of the 100, 49 are formats ↔ runtime: runtime → formats 14 static and 28 type-only, and formats → runtime 5 static and 2 type-only. Formats → document is 11 static and 27 type-only.

U6 adds 8. The shims were hiding 12 runtime → formats type edges behind three runtime-side files. Deleting them removes the 3 shim edges and makes the 12 real ones visible, a net +9. Folding `cloud-sources.ts`'s two statements into one takes 1 back.

The 49 that remain are five families, none of them a gap in the reader interface:
1. **The seam**, 17 edges. `formats/decoders.ts` is runtime-side and names the COG chunk's types (10 type edges). The four formats files that load chunks through it (`cloud-readers`, `cog-protocol`, `pmtiles`, `reader-plugin`) and the two host types that name `Decoders` make 6 more. `cog-runtime.ts` → `cog-header` makes 1. These go with the decoders split (ml-0vdf.13), or when the formats plugin bundles its own chunks.
2. **The npm root's public re-exports**, 9 edges in `index.ts`: `register-reader`, `readCogHeader` and `CogHeader`, `decodeGrid`, `resolveStacSources` and its types, `StacHost`/`StacLimits`, the STAC result types, and `GridField`. These move at extraction, when the formats plugin exports them itself.
3. **The map's protocols and the COG prefetch**, 7 edges: `ml-map.ts` (2), `map-renderer.ts` (2), `cloud-protocols.ts` (2) and `protomaps-basemap.ts` (1). The runtime registers the `pmtiles://` and COG protocol handlers that the formats side implements. This is a plugin registration hook the RFC does not describe yet.
4. **The map's cloud reads and the reader wiring**, 8 edges.
   - `cloud-sources.ts` makes 5: the U3 open decision on `cloudHost`, plus the chunk and host types it re-exports to the layer manager.
   - `grid-sources.ts` → `register-reader` and `transport.ts` → `formats/http` make 2. The runtime transport is built from the formats side's static-host workarounds.
   - `data/resolve-stac.ts` → `renderer/transport.ts` makes 1. STAC resolution is formats-side and builds the page's transport.
5. **The grid field's type in runtime code**, 8 edges. `ml-map.ts`, `ml-scrollytelling.ts`, `story-element.ts`, `flow-layers.ts`, `grid-sources.ts`, `layer-manager.ts`, `map-renderer.ts` and `formats/lib/flow/host.ts` name `formats/grid-host.ts`'s `GridField`. They could name the document-side copy and cross nothing, once that copy stops being `@experimental`. That is a decision for the maintainer: drop the tag from the document-side copies of types that are already public (`GridField` and its parts, `StacLimits`, `ColumnChoice`).

**For the size audit (ml-0vdf.21):**
- The CDN entry is 155,280 gzip-9, +509 over its raised 0857a8f0 baseline of 154,771. The reader routing U3 put in the entry (the transport, core's reader, the slot registration, the host builders) is about 2.5 KB.
- `reader-words` is one chunk of 7.9 KB that every reader page loads. It could be one chunk per format (#373's open decision).
- The npm `index.js` closure is 341,858, raised to measured in U6. It includes U4's `checkRemote` (about 2.7 KB) and U6's basemap transport (+72). `index.browser.js` (741,964) and the `.d.ts` total (1,345,456) were raised in U6 as well; `size-budgets.json` notes each.
- Chunks over their records but inside their allowances, all of them already so on the U6 base: `extras` +507 (5 bytes to spare), `story` +272, `messages` +261, `3d-tiles` +177 (1 of it U6 hash churn).
- Every source edit changes the build id in the entry and the hashed shared-module names in the chunks (1 to 3 bytes gzip each), so a record at zero headroom flaps on an edit that changes no code.

**Folded into ml-0vdf.22 (error messages and codes):**
- The remaining library-fact `detail` strings in the reader chunks: the COG worker-policy refusal, the PMTiles hidden-size refusal, a malformed FlatGeobuf index, and the GeoParquet column-scan cap.
- One words chunk or one per format.
- The wording `checkRemote` added: missing columns, the MLT int64 floor, timeout.
- Whether the codes are stable public surface for the plugin's README.
- `resolveBasemap`'s failure words, which differ by transport (pinned for the CLI's transport by `cli/test/basemap-transport.test.ts`). The default `fetch` says "404 Not Found"; the CLI's transport, if `mlym emit` were moved onto it, says "the server answered 404 Not Found".
