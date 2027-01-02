---
title: "RFC: one plugin slot and a reader interface (ADR-002 prerequisite)"
type: rfc
date: 2026-12-28
status: accepted 2026-12-28 (maintainer concurred with the recommendations; bead ml-0vdf.3). Implementation waits for the 0.12 tag.
companions: 2026-12-28-001-adr-002-package-split-and-naming.md, 2026-12-28-002-package-map-and-upstream.md
measured_on: main at fce47ca6
---

# RFC: one plugin slot and a reader interface

ADR-002 splits `core` into a document package and a runtime, and makes formats and effects standalone plugins that import nothing from this repo. Two contracts have to exist for that to hold: a way for plugins to register, and a way for the document package to read remote bytes without owning any network code. This RFC designs both on paper, against the code as it is today, so the design can be argued before 0.12 ships and built after. Nothing here moves a file.

## 1. What exists today: three seams and a registry

### 1a. The effects host (`core/src/effects-host.ts`, `effects/src/host.ts`)

A realm-global slot, `globalThis[Symbol.for("@maplibre-yaml/effects-host")]`, holding one `EffectsHost` with `apiVersion: 1` and the methods `types()`, `validate(effect, layerType)`, `attach(map, layers, options)`, `lower(effect, layer)`, and the optional, additive `validateScene(scene)` and `attachScene(map, scene)`. Core reads it in six places: the layer and map schemas, `parser/effect-checks.ts`, `parser/validation-utils.ts`, `emitter/lower-effects.ts`, and `<ml-map>`, which also subscribes with `onEffectsHost` so a host that loads after the map still attaches. The effects package installs it from `effects/register`. The slot is on `globalThis` because core ships several bundles and a page can load two; a module variable would exist twice.

What works: zero bytes without effects, late registration, fallback by construction, optional additive methods. What is ad hoc: the version is a literal `1` nobody checks (no `apiVersion` read exists in core), the `EffectsHost` type is declared twice and kept in step by hand, and the slot knows only one kind of plugin.

### 1b. Extension slots and the decoder seam (`extension-slots.ts`, `formats/decoders.ts`, `formats/host-link.ts`)

Two mechanisms for core's own lazy code, both internal:

- **Extension slots** hold core modules that only some documents need (`classify`, `source-checks`, `extras`, `messages`, `sun`). The synchronous parse throws `ExtensionPending` naming the empty slots a document needs; `parseDocumentText` loads them through `getDecoder` and retries, up to three times.
- **The decoder seam** is a table of lazy imports in two groups: third-party reader chunks (`pmtiles`, `flatgeobuf`, `geoparquet`, `cog`, `grid`, `flow`, `proj`, `stac`) and core-code chunks (`story`, `classify`, `extras`, `messages`, `sun`, `update`, `toml`, `convert`, `live`). Reader chunks register their failure wording on load. In the CDN build, core-code chunks reach the entry's module instances through the **host link**, a second realm-global registry keyed by the exact core version, so a chunk from another version fails with a "copy the whole dist/" notice.

These are not plugins. They are how one package loads its own code late. The split keeps them as internal mechanisms of whichever package owns each module.

### 1c. The reader host interfaces (`renderer/cloud-host.ts`, `grid-host.ts`, `stac-host.ts`)

Each reader chunk declares what it needs from its host, and the renderer implements it: `CloudHost` (format errors, decoder access, size limits from the document's load mode, `openWhole`, a small `http` object with `fetchTail`, `fetchWhole`, range-reply checks, console wording, property-name recording), `CogHost` (header read sharing), `PmtilesHost` (range checks, MLT docs link), `GridLoadHost` (whole fetch with a byte cap, URL resolution and safety), `StacHost` (`fetchJson` with a byte cap, URL resolution, limits). The renderer builds `cloudHost` and `gridHost` as module constants; `resolveStacSources` builds a `StacHost` from its options; the CLI passes its own `fetchJson` and its own range reader into `resolveStacSources` and `readCogHeader`.

This is already the shape of a reader interface, inverted: the reader declares, the host supplies. The CLI proves the pattern works in Node. What is ad hoc: the interfaces live in the renderer, so the formats code imports runtime types; limits and wording are mixed into the same objects as transport; and the parse-time checks that need bytes (`source-checks`, `stac-checks`, `cog-checks`, `format-checks`) each find their reader differently.

### 1d. The `x-*` extension registry (`extensions/registry.ts`)

A host registers a namespace with a zod schema; blocks in that namespace are validated before any consumer sees them and dropped otherwise. This is document-level extensibility for hosts such as map-party. It is not a code plugin and this RFC leaves it alone, with one note in §6.

## 2. Goals and non-goals

Goals: one registration mechanism for every plugin kind; an integer protocol version that is actually checked; the document package declares every contract and imports no network or GL code; plugins import nothing from this repo; the CLI and the runtime supply the same reader shape; editors get JSON Schema for plugin params; late registration keeps working; a page with two bundles keeps working.

Non-goals: changing what effects do; changing how core's own lazy chunks load; redesigning `x-*` namespaces; supporting more than one registered plugin per kind at once.

## 3. The plugin slot

### 3a. Shape

One realm-global registry, `globalThis[Symbol.for(SLOT_KEY)]`, owned by the document package:

```ts
interface PluginSlot {
  readonly protocol: 1;                      // the slot's own protocol
  readonly kinds: Map<PluginKind, Registered>;
  readonly listeners: Map<PluginKind, Set<(p: Registered) => void>>;
}

type PluginKind = "effects" | "reader" | (string & {});   // "models" later

interface Registered<I = unknown> {
  kind: PluginKind;
  protocol: number;              // integer, per kind
  name: string;                  // package name, for messages
  version: string;               // package version, for messages
  impl: I;
  paramSchemas?: Record<string, ZodType>;        // by type name, for parse-time validation
  jsonSchema?: Record<string, JsonSchema>;       // by type name, for editors (§5)
}

function registerPlugin(entry: Registered): void;
function plugin<K>(kind: K): Registered<ImplOf<K>> | undefined;
function onPlugin<K>(kind: K, listener: (p: Registered<ImplOf<K>>) => void): () => void;
```

`SLOT_KEY` is `"@maplibre-yaml/plugins"` while the packages carry their current names and becomes the new brand's key at the rename. The transition is a one-line constant, and the old effects key is read as a fallback for one minor so an older effects package still attaches.

### 3b. Protocol rules

- Each kind has an integer protocol. The document package declares the current one per kind (`EFFECTS_PROTOCOL = 1`, `READER_PROTOCOL = 1`) and the range it accepts.
- Registration with a protocol outside the accepted range is refused with one console error naming both packages and both numbers. Validation then proceeds as if no plugin were present, which is today's fallback path, so a mismatch degrades to "static layer, one warning" and never to a broken map.
- Additive methods stay optional on the interface, as `attachScene` is today. A new required method is a new protocol number.
- The slot's own `protocol` guards the registry object itself: a newer document package finding an older slot object on the page upgrades it in place; an older package finding a newer one uses only the fields it knows.

### 3c. The `effects` kind

`impl` is today's `EffectsHost` unchanged: `types`, `validate`, `attach`, `lower`, `validateScene?`, `attachScene?`. `paramSchemas` is new and optional: the effect registry already holds a zod schema per effect type, so the effects package can hand them over, and the document package can validate `effect:` params in its own diagnostics path instead of calling `validate()` across the boundary. Both routes stay valid under protocol 1; `paramSchemas` is preferred when present.

The six core call sites become `plugin("effects")?.impl` and `<ml-map>`'s wait becomes `onPlugin("effects", …)`. The effects package's `host.ts` keeps `createEffectsHost` and replaces `installEffectsHost` with a `registerPlugin` call. The duplicate `EffectsHost` type moves to one place: the document package publishes it, and the effects package copies it under a test that diffs the two declarations, since the plugin may not import the framework.

### 3d. The `reader` kind

`impl` is a factory, not a reader: `createReader(transport: Transport, options: ReaderOptions): Reader`. The formats plugin registers it. The runtime and the CLI call it with their own transport (§4). The document package never calls it; it only receives the resulting `Reader`.

## 4. The reader interface

### 4a. Two layers, by who knows what

The network belongs to the host, because the host owns origin policy, timeouts, CORS, caching and console wording. Format knowledge belongs to the plugin. So:

```ts
// Declared by the document package. Implemented by the runtime (fetch + capabilities policy) and the CLI (Node fetch + file: URLs).
// Amended 2027-01-01 (see "Amendments" below): ranged reads come back as the public `AsyncBuffer`
// (`{ byteLength, slice(start, end?) }`, hyparquet's shape, which core's facts readers take and the CLI
// already implements) in place of the `fetchRange`/`fetchTail` pair this RFC first proposed.
interface Transport {
  open(url: string, options?: { signal?: AbortSignal }): Promise<AsyncBuffer>;       // ranged reads
  fetchWhole(url: string, options: { maxBytes: number; signal?: AbortSignal }): Promise<ArrayBuffer>;
  fetchJson(url: string, options: { maxBytes: number; signal?: AbortSignal }): Promise<unknown>;
  absoluteUrl(href: string, base?: string): string;
  allowsUrl(url: string): Error | undefined;      // the capabilities policy, today renderer.refuseUrl
}

// Declared by the document package. Implemented by the formats plugin on top of a Transport.
// Amended 2027-01-01: `options` is optional where every member of the options type is
// (readFeatures, resolveStac); decodeGrid's stays required (its `spec` is).
interface Reader {
  probe(url: string, hint?: { format?: CloudFormat; type?: string }): Promise<Probe>;
  readFeatures(url: string, options?: ReadOptions): Promise<FeatureCollection>;
  resolveStac(ref: StacRef, options?: StacOptions): Promise<StacResolution>;
  decodeGrid(url: string, options: GridOptions): Promise<GridField>;
}

// Amended 2027-01-01: `header` is `unknown` on the document side (the plugin types it; see
// "Amendments"), and `columns` is read-only.
interface Probe {
  format: CloudFormat;
  header: unknown;            // the plugin's own header type: PmtilesHeader | CogHeader | ParquetFooter | FgbHeader
  crs?: string;
  columns?: readonly string[];
  size?: number;
  encoding?: "mvt" | "mlt";
}
```

`ReadOptions` carries what today's `CloudHost` reads from the document on the reader's behalf: `columns` (from `columns.ts`), `limits` (from `sizeLimits` and `loadModeOf`), `byView` bounds, and the callbacks of `FlatGeobufCallbacks`. The reader receives options; it never sees a document.

### 4b. Failures cross as codes

The plugin throws `FormatFailure { code, detail?, cause? }` with the codes that `describeFailure` already distinguishes (range-unreadable, body-too-large, whole-file-too-large, chunk, foreign-chunk, not-cloud-optimized, unsupported-crs, and so on). The document package owns the wording (`wording/*`, `student-messages`, `i18n`) and maps codes to messages. The reader chunk's habit of registering wording on load (`registerFailureWording`) ends; the plugin ships no words.

### 4c. What validation does without a reader

Validation is two phases, which is already how the CLI behaves:

1. **Offline**, synchronous: schema, sugar expansion, `classify:` compilation, reserved prefixes, effect params through `paramSchemas`, format detection from scheme and extension, column selection, Protomaps shorthand. Always runs. This is what `parseDocumentText` already is: the parser is network-free, and nothing here changes it.
2. **Checked**, asynchronous, given a `Reader`: PMTiles header (MLT encoding, int64 floor), COG header (bands, CRS, tiling), GeoParquet columns against the selection, STAC resolution, grid geometry. *Amended 2027-01-01:* not a parser mode but one document-side function, `checkRemote(document, reader)`, that the CLI's `validate --resolve` and `emit` call in place of their per-check code and that an editor integration may call with a reader of its own. Without a reader it returns a single `info` diagnostic, "not checked: no reader", once per document, so an integration that cannot fetch is honest rather than silent.

The runtime and the CLI always supply a reader. `mlym validate` keeps `--resolve` for the STAC walk because it is the one check that can be slow.

### 4d. Who builds what

| Piece | Today | After |
|---|---|---|
| `renderer/cloud-sources.ts` `cloudHost` | one object with transport, limits, wording, decoder access | a `Transport` built from the capabilities policy, plus runtime callbacks passed in `ReadOptions` |
| `renderer/grid-sources.ts` `gridHost` | same pattern | same `Transport`; grid limits in `GridOptions` |
| `data/resolve-stac.ts` | builds a `StacHost` from `options.fetchJson` | calls `reader.resolveStac` |
| `cli/lib/cog-refs.ts`, `cli/lib/stac.ts`, `cli/lib/data-loader.ts` | three private fetch wrappers | one Node `Transport`, one `Reader` |
| `parser/{source,stac,cog,format}-checks.ts` | find bytes through `getDecoder` and the host objects | take a `Reader` argument in the checked phase |

## 5. JSON Schema for plugin params

The document package generates `schemas/json/*` from zod today. With `jsonSchema` on the registration, the `schema` command and the published schemas merge the fragments of the plugins installed in that environment: `effect.type` becomes an enum of registered types and each type's params a `oneOf` branch. Without plugins, `effect` stays an open object with a `type` string, as today. The effects package produces its fragments from the same zod schemas with the generator the document package already uses, so the two cannot drift. Fragments are data; no plugin imports the generator.

## 6. What this does not touch, and why

- **Core's own lazy chunks** keep `extension-slots.ts` and the decoder table, split by owner: `classify`, `source-checks`, `sun`, `toml`, `convert` with the document package; `story`, `extras`, `messages`, `update`, `live`, `flow`, and the reader chunks with the runtime. The host link stays a CDN-build mechanism of the runtime.
- **The `x-*` registry** stays as it is. A later protocol could let a plugin register namespaces through the slot, which would let the effects plugin own `x-effects` keys without core knowing them; that is a separate RFC.
- **`capabilities.ts`** stays in the document package as policy; the runtime's `Transport.allowsUrl` is where policy meets the network.

## 7. Migration inside `core`, before any package exists

1. Add `plugins.ts` with the slot, the `effects` kind wrapping today's `EffectsHost`, and the fallback read of the old effects key. Switch the six call sites. The effects package registers through both keys for one minor. Tests: two bundles on one page share the slot; a wrong protocol is refused and the fallback path runs; a host registered after `<ml-map>` still attaches.
2. Add `Transport`, `Reader`, `Probe`, `FormatFailure` types and codes under the document side. Build the runtime `Transport` from the capabilities policy and the Node `Transport` in the CLI. Make `cloudHost`, `gridHost` and `resolveStacSources` consume them. Tests: the CLI and the browser produce the same diagnostics for the same PMTiles, COG and GeoParquet fixtures.
3. Give the parse-time checks a `Reader` parameter and the "not checked: no reader" diagnostic. Move wording registration out of the reader chunks.
4. Register the `reader` kind from the formats code and delete the three `*-host.ts` interfaces in the renderer.
5. Only now do the boundary lint rules for formats pass in error mode.

## 8. Decisions (maintainer, 2026-12-28)

The five questions were put to the maintainer with a recommendation each; the maintainer concurred with all five.

1. **One plugin per kind is the behaviour, a list is the shape.** The slot stores an array per kind from the first protocol, so a second effects registry on one page can be allowed later without a protocol bump. Until then the document package reads the first entry and warns once if a second arrives.
2. **`Probe` is public API, marked experimental until the formats plugin's first release.** `mlym prepare` and future tooling target it. From the plugin's 1.0 it carries the same stability promise as the rest of the plugin surface.
3. **A plugin declares the document version range it understands.** `Registered` gains `documentVersions: { min: number; max?: number }`. The document package warns when a document's `version:` is outside the range and treats the plugin as absent for that document. Added now because it is cheap now and awkward later.
4. **Emit proceeds when a check could not run.** The offline pass is enough to write `style.json`; a skipped checked-phase emits one `info` diagnostic. This follows the escape-hatch rule in ADR-002: anything authored can always be lowered to plain MapLibre.
5. **Slot key during the transition: `"@maplibre-yaml/plugins"`, with the old effects key read as a fallback for one minor.** The key becomes the new brand's at the rename, as a one-line constant change, with the same one-minor fallback.

## 9. What happens next

Implementation is bead-tracked under ml-0vdf and deferred until the 0.12 tag (§7 gives the order inside `core`). Before the tag, the only RFC-related work is keeping this document true as 0.12 units change the seams it describes, which the read-only import-graph check (ml-0vdf.5) will surface.

## Amendments (2027-01-01, from the implementation plan in PR #355)

The implementation plan (`docs/plans/2027-01-01-001-reader-interface-plan.md`, bead ml-0vdf.9) measured the code on 2027-01-01 and corrected two assumptions above. Its §7 put three questions to the maintainer; U1 (`packages/core/src/formats/reader.ts`) is built on the working answers below, each **provisional until the maintainer confirms or overturns it**, and each a small edit to that one module if overturned.

1. **Transport ranged reads are the public `AsyncBuffer`** (§4a, amended in place): `open(url) → AsyncBuffer` replaces `fetchRange`/`fetchTail`. The shape is already exported, already hyparquet's, and already what the CLI's `openFileBuffer`/`openUrlBuffer` return; the static-host workarounds live inside each host's `open`. If overturned, `Transport.open` is the one member that changes.
2. **The checked phase is a function, `checkRemote(document, reader)`** (§4c, amended in place), not a parser mode: the parser is network-free today and stays so. If overturned, the U4 unit changes; U1's types do not.
3. **`checkRemote` is exported in U4, marked `@experimental` like `Probe`** (RFC §8.2): useful to editor integrations and the future Python package. If overturned, U4 keeps it internal; nothing in U1 depends on the answer.

Smaller things U1 found, for the same review:

- `Probe.header` cannot be the union §4a first wrote (`PmtilesHeader | CogHeader | ParquetFooter | FgbHeader`) in a document-side declaration, because those types belong to the format libraries the document package must not name; U1 declares it `unknown`, narrowed by `Probe.format`, and the plugin types it (§4a amended in place). Only `CogHeader` is public today; the plugin will have to export a header type per format before `Probe` leaves experimental.
- `readFeatures` and `resolveStac` take their options optionally, since every member of `ReadOptions` and `StacOptions` is optional; `decodeGrid`'s stay required because `GridOptions.spec` is. `Probe.columns` is `readonly string[]` (§4a amended in place).
- §4b's example code names (`range-unreadable`, `body-too-large`, `whole-file-too-large`, `foreign-chunk`, `unsupported-crs`) were illustrative; the codes are the `FormatFailureCode` names `formats/errors.ts` has carried since 0.9 (`no-range`, `too-large`, `chunk`, `crs`, …), listed as a value in `FORMAT_FAILURE_CODES` and pinned to the wording by a test.
- The result and option types the formats side declares today (`GridField`, `StacResolution`, the limits) are declared a second time on the document side, pinned equal by a type test, since the plugin keeps its own copy after the split (as `@maplibre-yaml/effects` keeps a copy of `Registered`). The plan spells the policy hook `refuse` where this RFC and U1 keep `allowsUrl`.
- `READER_PROTOCOL = 1` joins the protocol constants in U1; the kind enters the slot's accepted range in U3 with the registration, because listing it changes what the exported `registerPlugin` does for a `reader` registration and so carries a changeset.

### From U3 (2027-01-01, the reader kind; ml-0vdf.9)

U3 registers core's reader (`formats/reader-plugin.ts`) under the `reader` kind and lists the kind in the slot's accepted range. What the code said while doing it, for the same review:

- **The cloud readers' host is not built from a `Transport`, and cannot be without changing requests.** §4d and the plan's U3 say `cloudHost` becomes "a `Transport` built from the capabilities policy". The FlatGeobuf and GeoParquet chunks read a 512 KiB footer tail (`Transport.open` reads 64 KiB), stream a whole-file `GET` and cancel it once the header counts more features than a whole read takes (`openWhole`), probe a host's compressed copy with a `HEAD`, and send their own ranged `fetch` for every later slice. None of that is expressible through `open`/`fetchWhole` without a different first request or a buffered whole read, so it would not be behaviour-neutral. U3 moves the host, its loader, the size guards and the first requests to the formats side (`formats/cloud-readers.ts`, built from `formats/http` as before; the renderer re-exports every name), and the map's whole and by-view reads stay on it. The `Reader`'s own `probe` and `readFeatures` do read through the transport. **Decision for the maintainer:** either `Transport` grows the prefix and suffix reads this RFC first proposed (`fetchRange`/`fetchTail`, with the caller's length), or a later unit moves the chunks onto `open` and accepts different requests (a behaviour change with a changeset).
- **`Transport.rangesUnreadable?(url)`**, optional and additive: the `HEAD` today's GeoParquet reader asks before its whole-file retry. A reader whose ranged read came back as the wrong magic number asks it, then reads the file whole once; a transport without it gets no retry. The runtime's answers from `formats/http`'s `rangeRepliesUnreadable`; the CLI's has none yet (Node's `fetch` reaches the same hosts, so it could).
- **One registration per page, one reader per bundle.** Core registers only when the slot holds no reader, so a second core bundle on a page adds no "second plugin" warning; `hostReader` builds with another package's reader when one registered first, and with the bundle's own copy when the registered one is core's (from any bundle), because a reader's errors must be the bundle's own `FormatError` class for the notice path.
- **The reader's chunks still load through the runtime's seam** (`formats/decoders.ts`): the formats side's one import across to the runtime, until the formats plugin bundles its own chunks.
- **`readFeatures` reads whole.** `byView` is rejected (`read`): reading by view is the layer manager's data providers, which track the map.
- **No default timeout on the runtime transport** (left by U2): adding one would fail requests that succeed today, so it is not in U3. STAC resolution keeps its own 20 s (`StacLimits.timeoutMs`).
- **The formats side imports the document side as types only** (coordinator direction, 2027-01-01). The few document-side values the formats files use (the failure factory, format detection, the URL scheme check, console wording, the property-name record) reach them through a holder, `formats/document-side.ts`, filled with `formats/document-side-values.ts` (document side) by the runtime and by `formats/register-reader.ts`, the one formats file with value imports from the document side (those and the slot's `registerPlugin`). At extraction the plugin keeps its own copy of that contract, kept in step by a diff test.
- **The map reads through the registered reader, and the bytes are in the CDN entry** (maintainer, 2027-01-01: code right first, size audited after the split). `<ml-map>`'s grid sources and `resolveStacSources` build their reader with `hostReader(transport)`, so the reader and its registration are in `register.browser.js`; the entry and story-page budgets were raised to the measured values in the same PR.
- **A reader asks its own transport's policy before a page-wide cache answers.** The `stac` chunk fetches each document once per page and the `grid` chunk caches fields per page, so a document or field another transport read first would reach a reader whose policy refuses it. The reader checks the catalog and the resolved asset (STAC) and the file (grid) first. The walk's intermediate hops are still served from the memo without this reader's check.
- **`probe` on a host without ranges** falls back to one whole read under the read cap, as the map's readers do; over the cap it is `no-range` (or `encoded-range` after the compressed-copy retry) with the size.
- **Open decision: a reader registered after core's is never used.** Core's built-in reader registers when the package or the map loads, so a third-party reader that imports core is always second: it is kept in the list, reported once, and unused, and `hostReader`'s preference for another package's reader only applies when that reader registered first. Either core's reader becomes a fallback outside the slot (registered only when none is), or a non-core registration may replace core's entry without the "second" report. Neither is behaviour-neutral for the slot today, so U3 leaves it.

### From U5 (2027-01-01, codes not words across the boundary; ml-0vdf.9)

U5 took the words out of the reader chunks (§4b). What the code said while doing it, for the same review:

- **The words load on demand, beside the reader, not in the entry.** A `FormatError`'s message is built as the error is, and `ml-map:layer-data-error` hands listeners the error in the same turn, so the words must be on the page before a reader can raise anything; the `messages` chunk, which loads on a page's first problem, comes too late. The document side's wording (`formats/wording/`, now also `notes.ts` for the hints and console lines) is one core-code chunk, `reader-words` (`formats/wording/reader-words.ts`), which the runtime seam loads beside the first reader chunk a page asks for and registers before it hands the reader over. The entry carries none of it (all of it in the entry would be about 6 KB gzip of failure wording alone, on every page); a page with a reader makes one more request, in parallel. A words chunk that can't be downloaded is the reader's `chunk` notice, naming that file.
- **Notes cross as codes too.** The plan named failures; the chunks also wrote hints (`onHint`) and console lines from the large-data helpers. Those are now `ReaderNote`s (`formats/errors.ts`, codes in `READER_NOTE_CODES`), worded by the host's new `describe` and written under the library's prefix by its `log`. The runtime's `onHint(message)` contract is unchanged. A chunk still sends `FormatFailure.detail` in its own words where the library's fact needs them (the COG worker-policy refusal, the PMTiles hidden-size refusal, a malformed FlatGeobuf index): facts, not catalogue wording.
- **A chunk from another version is told apart by a contract number.** The seam used to treat a reader chunk without `describeFailure` as foreign; now every reader chunk exports `chunkProtocol` (2), which the seam checks against `READER_CHUNK_PROTOCOL` (`formats/host-link.ts`). The formats side keeps its own copy (`formats/lib/chunk-protocol.ts`), pinned equal by a test, so a chunk imports nothing from the document side. Chunks from ml-7qa.5 U4 to reader U4, which word themselves, are refused with the foreign-chunk notice like older ones.
- **Load order no longer decides a message, in one direction.** Before U5, a failure the entry built for a format whose chunk hadn't loaded read generically unless that format's own chunk was in. Now any reader chunk brings every reader's words. The consumer test compares the messages of a page with every reader loaded, byte for byte, on the old and new wiring.

### From U6 (2027-01-02, retire; ml-0vdf.9, ml-0vdf.16)

U6 did §7 step 4's deletion. What the code said while doing it:

- **§1c's `renderer/{cloud,grid,stac}-host.ts` are gone.** The host types live in `formats/*-host.ts`, and every importer names that file, mostly through `renderer/cloud-sources.ts` for the cloud readers.
- **Runtime code and the public re-exports stay on the formats-side declarations.** The document-side copies in `formats/reader.ts` are `@experimental`, while `GridField`, `StacHost` and `StacLimits` are stable public exports. A runtime import of a copy can surface the tag on a stable method through a shared `.d.ts` chunk. This leaves 8 `GridField` type edges from runtime code, which close once the copies of already-public types drop `@experimental` (a decision for the maintainer).
- **§7 step 5 does not follow from step 4.** After step 4 the lint reports 49 formats ↔ runtime warnings, against 41 before it. The shims were hiding 12 type edges behind three runtime-side files. What remains is the seam (`formats/decoders.ts`, the decoders split), the npm root's public re-exports, the map's protocol registrations and COG prefetch, the map's cloud reads on `cloudHost` (the U3 open decision), and the grid field's type above. The implementation plan's "as built" section lists them edge by edge. Error mode waits on those, not on the reader interface.
- **`resolveBasemap` reads through `Pick<Transport, "fetchJson">`** (`BasemapTransport`). It reads whole, with `maxBytes: Infinity`, as before. The function form (`BasemapFetcher`) stays for one minor as a deprecated alias, and with no transport the plain `fetch` is unchanged. `mlym emit` still passes none: moving it onto the CLI's transport would change its failure words ("404 Not Found" becomes "the server answered 404 Not Found"), which is not neutral.
