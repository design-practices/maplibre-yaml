---
title: Lazy loading the main bundle - Plan
type: perf
date: 2026-12-06
origin: bead ml-7qa.5 (measured 2026-12-06)
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: legacy-requirements
execution: code
---

# Lazy loading the main bundle - Plan

## Goal Capsule

- **Objective:** a plain `<ml-map>` page downloads about 126 KB gzip of maplibre-yaml instead of 186 KB, by moving code that only some documents use behind the existing lazy-chunk seam, without changing what any document renders.
- **Authority:** this plan, then the measurement on bead ml-7qa.5 (2026-12-06), then `CLAUDE.md`.
- **Decisions (maintainer, 2026-12-06):** units U0 to U5 are in 0.11; chunks reach core code through a build plugin and a versioned registry (U0), which also delivers the chunk/entry version check (ml-7qa.8); popups and interactions stay in the main bundle (the 2026-10-28 decision stands).
- **Constraints:** each unit is its own PR with its own test and re-records `size-baseline.json` at merge; nothing changes for bundler (npm) consumers except that `import()` boundaries move; no document renders differently; the CDN, import-map, unpkg and jsDelivr paths keep resolving chunks.
- **Stop conditions:** stop and ask if U0 cannot keep module instances shared between entry and chunks, if U2 needs an async parse for documents that use no extension, or if U4's event timing change breaks a map-party contract test.

## Measurements (2026-12-06, main + STAC + reprojection, real rebuilds, GNU gzip -9)

| Candidate | Saving on a plain page | Chunk size | Documents that use it |
|---|---:|---:|---:|
| Story element (engine, render, CSS, story legend) | 14.4 KB | 14.8 KB | 6.5% |
| Classify (palettes 4.4 KB of it) | 15.7 KB | 16.0 KB | 2.9% |
| Cloud parse checks, grid checks, STAC entry code | 2.8, 2.5, 1.3 KB | joins existing chunks | few |
| Extras: legend, params, images, markers, 3D, controls | 5.8 KB | 5.9 KB | ~25–30% |
| Protomaps style code | 2.3 KB | joins `protomaps-basemap` | protomaps basemaps |
| Message catalogue + error UI | 11.9 KB | 12.5 KB | problem pages |
| yaml stringify (build-time alias) | 5.1 KB | none | every page |

## Implementation Units

### U0. Host link: a versioned registry for core-code chunks
- **Build:** a tsup/esbuild plugin used for core-code chunks rewrites each value import of an entry-owned module into a read from `globalThis[Symbol.for("maplibre-yaml/core@<version>")]["<module>"]`; the CDN entry publishes exactly those modules under the same key. The npm build keeps plain `import()` (esbuild splitting).
- **Version check (ml-7qa.8):** a chunk from another version finds no registry and fails into the existing "copy the whole dist/" notice.
- **Tests:** `tests/lazy-chunks.test.ts` asserts core-code chunks import core only through the host link; a foreign-version chunk shows the notice; module identity is shared (`instanceof` across entry and chunk).
- **Size:** +0.1 to 0.3 KB on the entry.

### U1. Story element as a chunk (−14.4 KB)
- A small synchronous `<ml-scrollytelling>` shell stays in the entry (`customElements.define` and `/register` stay synchronous); on connect it loads `chunks/story.js` and starts the `src` fetch in parallel. Public members wait or queue until the implementation loads.
- Docs: a `modulepreload` snippet for `chunks/story.js` (ml-7qa.7).
- **Tests:** story markers absent from `register.browser.js`; every scrollytelling e2e passes unchanged; a plain map page requests no chunk; a blocked story chunk shows a card.

### U2. Parse extensions on first use (−22.2 KB)
- Classify, grid checks, STAC checks and cloud checks register into placeholder slots. A document that uses none parses synchronously as today; one that does returns "not yet" from the synchronous read and is re-parsed once its chunk arrives (the TOML pattern). A cheap text scan only starts the download early; correctness never depends on it.
- The render side (classify runtime, legend, highlight paint, columns) reads the same registry.
- **Tests:** palette names absent from the entry; classify, grid, STAC and cloud e2e pass; a blocked classify chunk shows the chunk notice; parse corpora agree with the stubbed and real paths; JSON-schema emission registers classify first.

### U3. Extras chunk and protomaps style (−8.1 KB)
- One `extras` chunk (legend, params, images, markers, 3D setters, controls), prefetched when the model shows the feature and awaited where it is used. Protomaps style code moves into the existing `protomaps-basemap` chunk (no new request).
- **Tests:** legend, params, images, markers and 3D e2e pass; a plain page makes no chunk request; a protomaps page still makes one.

### U4. Messages and error UI (−11.9 KB)
- First step: cloud, STAC and grid wording moves into the reader chunks (−4.7 KB, no timing change). Then the catalogue, error card, notice and author hints become a `messages` chunk; a first-line set (file:// page hint, chunk-failure text, a bare fetch-failed card) stays in the entry for offline pages.
- **Risk:** `ml-map:error` and `ml-map:layer-data-error` carry message text and would dispatch one chunk later. Before merging, run map-party's tests against the branch build and note the timing change in the changeset.
- **Tests:** catalogue sentences absent from the entry; error-card e2e; an offline `file://` page still shows a card.

### U5. yaml stringify trim (−5.1 KB, build-time)
- Validate object configs and TOML values without stringify-and-reparse; alias yaml's stringify modules to a stub in the CDN build only.
- **Tests:** no stringify marker in the CDN entry; parity and error corpora pass under the alias in vitest.

## Verification Contract
- Each unit: `pnpm presubmit` and the docs build exit 0; affected e2e specs on maplibre-gl 4.7.1, 5.24.1 and 6.12.0; `size-baseline.json` re-recorded at the unit's measured size with the 3,072 B allowance kept.
- After U1: per-chunk budgets in `size-baseline.json` (ml-7qa.1) and a story-page check (entry + story chunk ≤ 186,066 B).

## Sequencing
U0 first; then U1, U2, U3 in that order (largest clean boundary first, parse semantics second, cheapest third); U4 after its wording-only first step; U5 last, once the chunk units have proven the gate.

## Residuals
- **Story-only exports in entry modules (from U1 review, not a regression).** A few names the story chunk links live in modules the entry owns but only the story uses (`noteStoryImageRefs` in utils/image-refs, `storyColumns` in formats/columns): the registry keeps them alive in the entry (~0.2 KB). Moving them into story-only modules would put them in `chunks/story.js` instead.
- **Parse extensions as built (U2).** Two core-code chunks, `classify` and `source-checks` (the cloud/COG/grid/STAC checks with the STAC resolver), fill module-level slots (`src/extension-slots.ts`); the parser decides from the parsed value (`parser/extension-needs.ts`), a text scan only prefetches. The npm root entry, the parser barrel and `/schemas` register at import, so every synchronous API is unchanged outside the CDN entry and `/register`.
- **Cloud-format documents wait for `source-checks` before their reader (from U2, a timing change).** The reader chunk is requested when the renderer is built, after the parse that waited for `chunks/source-checks.js`: one more round trip on the first cloud-format map of a page. Prefetching the reader from the text scan would overlap them, at the risk of a false positive downloading a large reader (COG is 142 KB).
- **A COG `colorRamp:` loads all of `classify` for its palettes (from U2).** The palettes are 4.4 KB of the 16 KB chunk; a palettes chunk of their own, read through the slot by both, would save the rest for those pages.
- **Extras as built (U3, after review).** One core-code chunk, `extras` (`renderer/extras.ts`: legend, params panel, images loader, markers, the controls but the attribution), a third slot in `src/extension-slots.ts`. The renderer decides from the document (`renderer/extras-needs.ts`, held to the renderer's own use over every corpus document by `tests/renderer/extras-needs.test.ts`; a host-slotted legend needs nothing) and starts the download when it is built (`<ml-map>` right after the parse; a classified text beside `classify` unless it says `legend: false`). Only the chrome waits: sources, state, 3D (`scene-3d` stays in the entry), popups, fit, layers and `load` go on; controls, legend, panel, host slot children and markers apply together when the file is in, in their usual order (corners measure the controls there at their first mount), and the configured attribution control (`renderer/attribution-control.ts`, entry) is added at style load and re-added after the other controls. `parameters:` seeds (`parameterSeed`) are written by the entry. An `images:` document holds all its layers until the file and its images (it held them for the images before): chosen over moving the loader into the entry (~1.1 KB) or holding only the layers that name an image (reordering). A failed download is one non-fatal notice (`kind: "extras"`, one line per element with the story legend's), and updates still apply. The story legend reads `LegendBuilder` through the slot; the Protomaps generator, checks and loader are the `protomaps-basemap` core-code chunk. Measured: entry 154,887 → 150,576 B (−4.3 KB), `chunks/extras.js` 5,280 B; a page using the extras downloads 155,856 B (+1.0 KB, one more request).
- **A classified map waits for `extras` for its automatic legend's chrome (from U3).** `<ml-map>` starts `chunks/extras.js` beside `chunks/classify.js` when the text names `classify`, so the two overlap; a classified document given as an object starts it only after the parse.
- **Messages as built (U4).** Two steps. (1) The reader chunks word the failures they raise (`formats/wording/`): each exports `describeFailure`, which the seam registers as the chunk loads (`formats/describe-failure.ts`), so a `FormatError`'s message stays whole and synchronous and no event waits; the entry words only what it raises (a chunk that didn't download, a reader that couldn't start, an unknown format, CORS on its own read). The npm root and the vitest setup register every reader's wording. Entry 150,596 → 145,944 B; reader chunks +0.8 (pmtiles) to +3.1 KB (geoparquet). (2) A `messages` core-code chunk (`components/messages.ts`: the catalogue, `createErrorCard`, `MapNotice`), a fourth slot, loaded through `components/messages-slot.ts`. The first-line set stays in the entry (`components/first-line.ts`, `chunk-cards.ts`): the `file://` hint and worker card, a network-refused `src` card, a bare card for an HTTP/HTML `src` failure, the chunk-failure cards and the live-updates line, a bare card and a bare notice (`appendMessage` with them). Events: a parse error's `ml-map:error` and every renderer event stay in the same turn (their text needs no catalogue); only a `src` that answered (HTTP error, web page) waits, inside `fetchDocument`, before its `ml-map:error`/`update-rejected` — nothing else can fire for that cause meanwhile, so order is kept without holding events. Cards: the map is taken down at once, the card mounts when the chunk settles (a newer render drops it). Notice: lines are kept at once as keyed lazy lines (dedupe, withdrawal, rejection hints by key) and rendered when the chunk is in, or bare (with each line's fallback) when it can't load; author hints prefetch the chunk at parse. Entry 145,944 → 141,929 B (150,596 before U4: −8.7 KB); `chunks/messages.js` 6,639 B.
- **A `src` that answered with an error waits for `chunks/messages.js` (from U4).** Its card and `ml-map:error` come one download later; a first-line-worded HTTP card (`srcBareCard` plus the status hint) would make it immediate at ~0.3 KB of entry.
- **U4 review fixes.** A reader chunk without `describeFailure` (one from before U4: it reads `CloudHost.messages`, which is gone) is another version's: the seam rejects it with `foreignChunk` (`WORDED_READERS` in formats/decoders.ts). `loadMessages()` gives up after 4 s (`MESSAGES_WAIT_MS`) so a stalled `chunks/messages.js` shows the bare card and notice and an answered `src` still fires; while bare, a rebuild asks for nothing and only a new problem asks again; a quiet map's console line asks for nothing; the bare card keeps "(line N)" and a how-to-configure line, the bare notice dedupes, caps at six, dismisses and reads `--ml-map-notice-*`; an image's and a marker icon's lines are first-line. Entry 142,522 B; `chunks/messages.js` 6,587 B. A GeoParquet or FlatGeobuf page: −5.0 KB with no problem, +1.6 KB (one more request) with one.
- **yaml stringify as built (U5).** The value entry points (`safeParseMapBlockValue`, `safeParseScrollytellingBlockValue`, the TOML path's new `safeParseAnyValue`) validate a YAML document built from the value (`valueDocument`: `new Document(value)`, the same construction `stringify` used) instead of writing it out and reading it back; a `BigInt` still reads as a number and a symbol or function is still refused in the writer's words. A key whose value is not text (a list or a mapping, a `!html` key, an alias of one), which `yaml` turned into text with its writer as it materialized, gets one line of text first (`keysAsWritten`, every build): a flow collection or an alias as written (`[a, b]` where it read `[ a, b ]`), a `!html` key as its tag and text (`!html foo`; it read `[object Object]`, and threw under the stubs), a block collection as JSON. `tests/fixtures/odd-keys.ts` holds the expectations both vitest projects assert. The CDN entry and its chunks load `yaml/browser/dist/stringify/*` as stubs that throw a plain error (`scripts/yaml-stringify-stub.ts`, the esbuild plugin and the host-link analysis); the npm build, `index.browser.js` and the CLI keep the writer. A second vitest project (`vitest.config.cdn-yaml.ts`, in `vitest.workspace.ts`) runs the parity, error and extension corpora on yaml's browser build with the same stubs; `tests/parser/value-documents.test.ts` holds the new value path to the old one over both corpora (as values and as TOML) and over program-built values. Measured: entry 150,576 → 146,050 B after review (−4.5 KB; the 5.1 KB measured removing the writer outright, while `addPairToJSMap`'s key-writing branch and its warning stay reachable, and the new code and the stubs are in the entry).
- **Known differences from the round trip (U5).** `safeParseMapBlockValue(undefined)` reports a value that is not a map (it threw from inside the parser); a `Map` with an object key names it as JSON (`sources.{"a":1}`, where the writer gave `sources.: 1`).

