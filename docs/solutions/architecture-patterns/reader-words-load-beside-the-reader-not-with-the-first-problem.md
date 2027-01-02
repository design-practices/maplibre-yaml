---
title: A reader's words must be on the page before it can raise, so they load beside the reader chunk, and the foreign-chunk check runs before the words are awaited
date: 2027-01-02
category: architecture-patterns
module: packages/core formats (seam, wording, reader chunks)
problem_type: architecture_pattern
component: tooling
severity: medium
applies_when:
  - "Moving student-facing wording out of an on-demand chunk while the errors it words are built synchronously"
  - "Adding a companion chunk that a seam loads beside another, with a version check on the first"
  - "Proving a refactor left every message byte-identical with a consumer snapshot"
tags: [reader, wording, seam, chunks, foreign-chunk, snapshot, adr-002, reader-u5]
---

# A reader's words must be on the page before it can raise: load them beside the reader chunk, and check the chunk's version before awaiting them

## Context

Source paths below are relative to `packages/core/src/`; test paths to `packages/core/`.

Reader U5 (ml-0vdf.9) took the words out of the file-format reader chunks (`packages/core/src/formats/lib/*`). RFC 2026-12-28-003 §4b says the plugin ships no words and the document side words codes. The plan expected the words to land in the `messages` chunk, the one `<ml-map>` loads on its first problem.

That cannot work, for two reasons:
- A `FormatError`'s message is built in its constructor, by `describeFormatFailure` (`formats/errors.ts`).
- `<ml-map>` dispatches `ml-map:layer-data-error` with the error in the same turn it is reported (`components/ml-map.ts`, the `layer:data-error` handler).

A listener therefore reads `error.message` before any lazy chunk could answer. Putting the words in the CDN entry instead costs about 6.1 KB gzip of failure wording alone, on every page, and it would reverse ml-7qa.5 U4's move of that wording out of the entry.

## Guidance

### Load the words with the thing that raises

The words are a document-side core-code chunk, `reader-words` (`formats/wording/reader-words.ts`, listed in `CORE_LOADERS` in `formats/decoders.ts`). The runtime seam loads it beside each reader chunk and registers its `describeFailure` and `describeNote` before it hands the reader module over. This is `createSeam(loaders, readers)` and `withWords` in `formats/seam.ts`. The effect:
- a reader never raises unworded;
- the entry carries none of the words;
- a page with no cloud-native source downloads nothing new.

The cost is one more request, in parallel, on a page that uses a reader.

### Notes cross as codes, worded by the host

The chunks also wrote hints and console lines from the large-data helpers. Each of these became a `ReaderNote` (a code and its facts, `formats/errors.ts`). The host words a note with `describe` and writes a console line with `log` (`formats/cloud-host.ts`). The runtime's `onHint(message)` contract did not change.

### Check the chunk's version before awaiting its companion

Each reader chunk exports `chunkProtocol`. The first draft checked it after `Promise.all([reader, words])`, and review found the flaw. The stale folder this check exists for is a self-hosted `chunks/` from before U5, and that folder has no `reader-words.js`. So the words import 404s, `Promise.all` rejects first, and the student reads "couldn't be downloaded" instead of "this chunks/ folder is from another maplibre-yaml version".

The fix awaits the reader, checks its protocol, and only then awaits the words. It attaches a no-op `catch` to the words promise, so a rejection that arrives first isn't reported as unhandled:

```ts
words.catch(() => undefined);
const joined = loaded
  .then(async (library) => {
    if (library?.chunkProtocol !== READER_CHUNK_PROTOCOL) throw foreignChunk(name);
    const { describeFailure, describeNote } = await words;
    registerFailureWording(describeFailure);
    registerNoteWording(describeNote);
    return library;
  })
  .catch((error) => {
    evict();
    throw error;
  });
```

`tests/renderer/stale-chunks.test.ts` pins this with a reader chunk from before U5 and a `reader-words` import that throws. The test fails on the `Promise.all` version.

### Prove byte-identical on the old code, by checking the base's `src/` out over the branch

`tests/formats/reader-words-consumers.test.ts` calls only what both wirings expose: the loaders, whole-file reads, the seam, `FormatError`, `mltNotice` and the decode worker. It writes every message to a file snapshot (`toMatchFileSnapshot`). To record on the old wiring:

1. `git checkout <base> -- packages/core/src packages/core/tests/helpers/register-extensions.ts`. The setup file registers the wording, so it must match the sources.
2. Delete the snapshot and run the test without `CI`, which writes it. Under `CI` vitest compares and never writes.
3. Copy the recording aside.
4. `git checkout HEAD -- packages/core/src packages/core/tests/helpers/register-extensions.ts`.
5. Run the test again, then `cmp` the snapshot against the copy.

A scenario added later must be recorded the same way. Recording it on the new code proves nothing about neutrality.

## Why This Matters

Synchronous error messages fix where the words can live. Anything the message constructor reads has to be registered by the time a reader can throw. A companion chunk changes a version check's failure order: the check that tells a student what to do must run before anything whose absence is itself a symptom of the version mismatch.

## When to Apply

- Moving wording, or any data a synchronous constructor reads, out of a lazily loaded chunk.
- Giving a seam-loaded chunk a companion chunk.
- Any refactor claimed as behaviour-neutral on user-facing text.

## Examples

- U4's `mltNotice` in `parser/check-remote.ts` had to load the `pmtiles` chunk to reach its words, which cost a document → formats edge (`docs/solutions/test-failures/reader-wording-copied-to-the-document-side-trips-the-lazy-chunks-markers.md`). After U5 it reads `describeReaderNote` from `formats/wording/notes.ts` directly, and the edge is gone.
- The same old-code proof pattern is in `docs/solutions/transport-collapse-prove-neutral-on-old-code-with-a-strict-mock.md` (U2) and in #370's `validate --resolve` pin (U4).
