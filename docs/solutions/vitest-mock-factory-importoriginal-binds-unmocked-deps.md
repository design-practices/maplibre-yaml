---
title: A vi.mock factory's importOriginal binds to unmocked dependencies, so one spy cannot stand in for a delegating module
date: 2027-01-01
tags: [vitest, mocking, seam, chunks, adr-002]
modules: [packages/core/src/formats/decoders.ts, packages/core/src/formats/document-loaders.ts, packages/core/tests/helpers/toml-reader-gate.ts]
---

# Problem

Step 3 of the ADR-002 decoders split moved the `toml` and `convert` loaders
from `formats/decoders.ts` (runtime side) to a second seam file,
`formats/document-loaders.ts` (document side). For one release
`decoders.getDecoder("toml")` keeps working by delegating to the document
seam, so the runtime caller (`components/document-ingest.ts`, which
prefetches the reader for a `.toml` URL) did not change.

Six tests spied on `getDecoder` from `formats/decoders` to hold or fail the
TOML reader. The obvious retarget — spy on `formats/document-loaders`
instead — broke one test: `<ml-map src="a.toml">` asked for the reader
"alongside the fetch", but the document-seam spy recorded **no call**,
although production code clearly reached it through the delegation.

# What is going on

Under vitest 1.6 (`vi.mock(path, async (importOriginal) => ({ ...await
importOriginal(), getDecoder: vi.fn(actual.getDecoder) }))`), the module
instance that `importOriginal()` returns has its **own dependency graph,
bound to the unmocked modules**. So `actual.getDecoder` inside the
`decoders` mock factory calls the *real* `document-loaders.getDecoder`, not
the `vi.fn` the test installed on the mocked `document-loaders`. A call that
enters through module A's original implementation is invisible to a spy on
module B, even though both modules are mocked in the same test file.

A 20-line scratch test confirmed it: mock both modules, call
`decoders.getDecoder("toml")`, and the `document-loaders` spy's
`mock.calls` stays `[]`.

Consequences for a test that holds or fails a lazy chunk:

- A gate on the **document** spy only holds the parser's read; the runtime
  prefetch (`document-ingest.ts` -> `decoders.getDecoder`) downloads the real
  chunk. The test may still pass, but it proves a path production does not
  take (for a failed `.toml` src the card comes from the rejected prefetch;
  the parse never runs).
- A gate on the **runtime** spy only holds the prefetch; the parser reads
  the real chunk through the document seam.

# Solution

Install every gate on **both** spies and read each assertion from the seam
its call enters through. The helper `packages/core/tests/helpers/
toml-reader-gate.ts` does this for the TOML reader:

```ts
const reader = tomlReaderGate([vi.mocked(getDecoder), vi.mocked(getDocumentDecoder)]);
afterEach(reader.restore);
reader.block();          // offline: both seams reject "toml" with the chunk FormatError
const release = reader.hold(); // or: both seams wait for release()
```

For the `src` path, assert on the runtime spy (`expect(vi.mocked(getDecoder))
.toHaveBeenCalledWith("toml")`) and, when the prefetch was rejected, that the
document spy was **not** called (the parse never ran). For a `config`/
`story` text path, assert on the document spy.

And prove the delegation itself where no mock is involved:
`tests/formats/decoders.test.ts` asserts `decoders.getDecoder("toml")` is the
same promise as `documentLoaders.getDecoder("toml")` (one cache, one download)
and that `chunkFailure`/`foreignChunk` for `toml`/`convert` equal the
document seam's own.

# When this applies next

Any time a mocked module delegates to another mocked module and a test wants
to observe or gate the delegated call — step 4 of the decoders split
(`classify`, `source-checks`, `sun` moving document-side while
`extension-needs.ts` still serves the runtime's `extras`/`messages`) has the
same shape. Decide per call site which module the call enters through, and
mock that one; never assume a spy "downstream" of a mocked module sees the
traffic.

# References

- Design note: `docs/plans/2026-12-28-004-import-graph-baseline.md`, "The decoders split", step 3.
- Branch `mariogiampieri/split-seam-document` (commits 32fac7e0, d8acbb3c, c3178514).
