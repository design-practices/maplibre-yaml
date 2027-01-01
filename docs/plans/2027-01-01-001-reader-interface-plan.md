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
