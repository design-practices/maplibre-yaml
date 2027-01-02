---
title: Reader wording copied to the document side trips the lazy-chunks marker test; load it from the chunk instead
date: 2027-01-01
category: test-failures
module: packages/core (parser/check-remote.ts, formats/pmtiles.ts, tests/lazy-chunks.test.ts)
problem_type: test_failure
component: testing_framework
symptoms:
  - "tests/lazy-chunks.test.ts fails with `index.js has pmtiles: which maplibre-gl draws from version 6: expected true to be false`"
  - "The copied sentence passed its own equality test against the map's notice, and typecheck and the boundary lint were clean"
root_cause: wrong_api
resolution_type: code_fix
severity: medium
tags: [lazy-chunks, reader, wording, markers, adr-002, size, check-remote]
---

# Reader wording copied to the document side trips the lazy-chunks marker test

## Problem

Reader U4 (ml-0vdf.9) added `checkRemote(document, reader)` on the document side (`packages/core/src/parser/check-remote.ts`). Its `pmtiles` check reports MLT tiles that a given maplibre-gl version can't draw, and it should use the map's own notice, word for word. That sentence is `mltNotice` in `packages/core/src/formats/lib/pmtiles.ts`, which is reader-chunk code.

## Symptoms

- The first draft copied the sentence into `check-remote.ts` and pinned it equal to `mltNotice` with a test. That passed.
- The full presubmit then failed in `packages/core/tests/lazy-chunks.test.ts`: `index.js has pmtiles: which maplibre-gl draws from version 6`.

## What Didn't Work

- **Copying the words, pinned by a test.** `packages/core/tests/lazy-chunks.test.ts` keeps, per reader chunk, a list of marker strings that must never appear in an entry or shared module. The two MLT sentences are on that list ("holds MLT tiles with 64-bit integer columns", "which maplibre-gl draws from version 6"). The markers detect a reader leaking into an entry, and words count as the reader's. A copy on the document side lands in the npm entry (`packages/core/dist/index.js`, build output) and reads as a leak, because it duplicates what the chunk owns.
- **Rewording the sentence to dodge the markers.** That would break the "same words as the map" promise, and the two texts would drift.

## Solution

Take the notice from where the map takes it: the main-bundle async wrapper `mltNotice(url, runtime)` in `packages/core/src/formats/pmtiles.ts`. It loads the `pmtiles` chunk and returns the chunk's sentence, or `undefined` when the chunk can't load.

```ts
// parser/check-remote.ts
import { mltNotice } from "../formats/pmtiles";
// …after reader.probe(...) has loaded the pmtiles chunk:
const notice = await mltNotice(file, maplibreVersion);
return [{ warning: notice ?? `\`${file}\` holds MLT tiles, which maplibre-gl ${maplibreVersion} can't draw.` }];
```

The fallback sentence contains no marker. The test compares the warning to `await mltNotice(url, "5.24.0")` directly.

## Why This Works

- The wording stays in one place, the chunk, which is what the markers enforce.
- `packages/core/src/formats/pmtiles.ts` is already in both entries' closures, because the map uses it, so the import costs no bytes.
- The cost is one static document→formats edge in the boundary lint: 116 → 117, tracked. It disappears when reader U5 moves reader wording to the document side, as RFC §4b intends; then `check-remote.ts` imports the wording module instead.

## Prevention

- Before putting a sentence a reader chunk already says anywhere else, grep `packages/core/tests/lazy-chunks.test.ts` for it. If it is a marker, reach the chunk's words through the existing main-bundle wrapper (`packages/core/src/formats/pmtiles.ts`, `packages/core/src/formats/cog-protocol.ts`, and the like) rather than copying them.
- Two size budgets surfaced in the same unit. A new public API's doc comments count toward `size-budgets.json` `dts.total`, raw bytes, so a well-documented export can push it over. And on a stacked branch a budget may already be exceeded by the base; measure the base before attributing bytes in the budget note (see the U4 PR body for the method).

## Related

- `docs/solutions/transport-collapse-prove-neutral-on-old-code-with-a-strict-mock.md`: the U2 rule U4's neutrality proof follows.
- `docs/plans/2026-12-28-003-rfc-plugin-slot-and-reader.md` §4b: failures cross as codes, and the document package owns the wording.
