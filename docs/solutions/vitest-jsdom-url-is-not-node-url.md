---
title: Under vitest's jsdom environment the global URL is jsdom's, so fs rejects new URL(rel, import.meta.url)
date: 2027-01-01
category: test-failures
module: packages/core/tests
modules: [packages/core/tests/runtime-extensions.test.ts, packages/core/tests/lazy-chunks.test.ts, packages/core/vitest.config.ts]
problem_type: test_failure
component: testing_framework
symptoms:
  - "TypeError [ERR_INVALID_URL_SCHEME]: The URL must be of scheme file, from readFileSync(new URL(\"../src/index.ts\", import.meta.url))"
root_cause: wrong_api
resolution_type: test_fix
severity: low
tags: [vitest, jsdom, url, import-meta-url, fs, tests]
---

# Under vitest's jsdom environment the global URL is jsdom's, so fs rejects new URL(rel, import.meta.url)

## Problem

A core test that reads a source file next to itself, written the usual Node ESM
way, fails before it asserts anything:

```ts
const index = readFileSync(new URL("../src/index.ts", import.meta.url), "utf8");
// TypeError [ERR_INVALID_URL_SCHEME]: The URL must be of scheme file
```

Found while adding `packages/core/tests/runtime-extensions.test.ts` (ADR-002
decoders split step 4, bead ml-0vdf.13), which checks that `packages/core/src/index.ts`
imports both eager-registration halves.

## Symptoms

- `ERR_INVALID_URL_SCHEME` from `node:fs`, although `import.meta.url` is a
  `file:///…` URL.

## What Didn't Work

- Reading the error at face value ("the URL isn't `file:`") and checking
  `import.meta.url`: it *is* `file:///…`, so the input looked correct.

## Solution

Resolve a **path**, not a URL, the way `packages/core/tests/lazy-chunks.test.ts`
already does for its `PKG_ROOT`:

```ts
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const index = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../src/index.ts"), "utf8");
```

(Importing `URL` explicitly from `node:url` would also work; the path form
matches the rest of the suite.)

## Why This Works

`packages/core/vitest.config.ts` runs the suite with `environment: "jsdom"`,
which replaces the global `URL` with jsdom's implementation. A probe in this
suite printed, for the same test file:

- `import.meta.url` → starts with `file:///`
- `URL === (await import("node:url")).URL` → `false`
- `new URL("x", import.meta.url).protocol` → `"http:"`
- `new URL("x", import.meta.url) instanceof NodeURL` → `false`

So the global constructor yields a non-Node URL object that does not resolve as a
file URL, and `fs` rejects it. `fileURLToPath` is Node's own function: it
parses the `file:///` string directly, and `join`/`dirname` never involve the
global `URL`.

## Prevention

- In `packages/core/tests` (jsdom), resolve files next to a test with
  `fileURLToPath(import.meta.url)` plus `node:path`. Never pass
  `new URL(rel, import.meta.url)` to `fs`.
- When a test needs a URL object for a Node API, import `URL` from `node:url`
  explicitly rather than using the global.

## Related Issues

- `docs/solutions/vitest-mock-factory-importoriginal-binds-unmocked-deps.md`: the
  other vitest surprise met in the same decoders split (different cause).
