---
title: A module the vitest setup file reaches is bound to the real seam before a test file's vi.mock registers
date: 2027-01-01
category: test-failures
module: packages/core tests (vitest 1.6 setup file, formats/decoders seam mocks)
problem_type: test_failure
component: testing_framework
symptoms:
  - "A test's vi.mock of formats/decoders injects a fake grid chunk, yet the real grid chunk runs and fetches the test's fake https://data.test/... URL (a `cors` FormatError through onSourceError)"
  - "vi.mocked(getDecoder).mock.calls records the calls of some modules (renderer/grid-sources) but not of others (formats/reader-plugin)"
  - "Importing the module first in the test file, ahead of everything else, changes nothing"
root_cause: test_isolation
resolution_type: test_fix
severity: medium
tags: [vitest, vi-mock, setup-files, module-cache, decoders-seam, reader, test-isolation]
---

# A module the vitest setup file reaches is bound to the real seam before a test file's `vi.mock` registers

## Problem

Reader U3 (ml-0vdf.9) moved the grid chunk's loading from `packages/core/src/renderer/grid-sources.ts` into the formats reader (`packages/core/src/formats/reader-plugin.ts`, reached through `packages/core/src/formats/register-reader.ts`). Six `packages/core/tests/renderer/flow-layers.test.ts` cases that inject a fake `grid` chunk through `vi.mock("../../src/formats/decoders", …)` started loading the real chunk instead.

## Symptoms

- The grid source failed with "The browser couldn't read `https://data.test/wind.png` … (CORS)": the real `grid` chunk's `loadGrid` fetched the fake URL.
- `vi.mocked(getDecoder).mock.calls` showed `["grid"]` from `grid-sources`, but no call from the reader module.
- Printing `String(getDecoder)` at the reader module's evaluation showed the real seam's body (`function getDecoder(name) { let pending = loading.get(name); …`), not a `vi.fn` spy.

## What Didn't Work

- **Importing the reader module first in the test file**, ahead of `LayerManager`, so it would bind to the mock. It was already in the module cache.
- **Tracing static imports from `packages/core/src/formats/decoders.ts`** for a cycle back to the reader. There is none: the real seam's graph is six modules. The path runs through the setup file.

## Solution

`packages/core/vitest.config.ts` runs `packages/core/tests/helpers/register-extensions.ts` before every test file. It imports `parser/source-checks`, which re-exports `resolveStacSources` from `data/resolve-stac`, which imports `formats/register-reader`, which imports `formats/reader-plugin` and `formats/cloud-readers`. Those are evaluated, and bound to the real `formats/decoders`, before the test file's hoisted `vi.mock` exists. Modules the test file loads later (`renderer/grid-sources`) get the mock. Both then share the reader instance the setup created.

The fix routes the real module instance through the same fake. Capture the real function first so the fake's fall-through doesn't recurse (`tests/renderer/flow-layers.test.ts`):

```ts
vi.mock("../../src/formats/decoders", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../src/formats/decoders")>();
  const realGetDecoder = real.getDecoder;
  const getDecoder = vi.fn(async (name: string) => {
    if (name === "grid") return fx.gridChunk;
    // … other fakes …
    return realGetDecoder(name as never);
  });
  // The formats reader loads the grid chunk itself, and the setup file already
  // loaded it bound to the real seam, before this mock existed: route the real
  // seam through the same fake.
  vi.spyOn(real, "getDecoder").mockImplementation(getDecoder as typeof real.getDecoder);
  return { ...real, getDecoder, prefetchDecoder: vi.fn((name: string) => void getDecoder(name).catch(() => undefined)) };
});
```

`importOriginal` hands back the cached real module the setup file's graph already uses, so the spy reaches the modules bound to it. The test's assertions didn't change.

## Why This Works

vitest 1.6 registers a test file's `vi.mock` when that file starts. A module already in the cache keeps the bindings it was evaluated with, so the mock reaches only later importers. Spying on the real module's export changes what those earlier importers see: they call through the module object, the way vite-node transforms imports.

## Prevention

- Before relying on a `vi.mock` of a shared seam, check whether the module under test is reachable from `tests/helpers/register-extensions.ts`, directly or through the modules it registers (`classify/extension`, `parser/source-checks`, `components/messages`, `sun/extension`, the `formats/wording/*` modules). If it is, the mock won't reach it.
- To diagnose, log `String(fn)` at the consuming module's evaluation: a real body means the binding predates the mock.
- To fix, spy on the real module's export inside the mock factory, capturing the original first. Moving the import earlier doesn't help, and neither does changing the production wiring for the test.

## Related Issues

- `docs/solutions/transport-collapse-prove-neutral-on-old-code-with-a-strict-mock.md` (reader U2): the mock-server side of proving these refactors neutral.
- PR #360 (decoders split step 3, unmerged as of this writing) records a related vitest 1.6 behaviour: the modules a mock factory's `importOriginal` loads bind to unmocked dependencies.
