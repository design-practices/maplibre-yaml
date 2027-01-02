---
title: Forcing a below-5.6 maplibre-gl code path on every browser-matrix leg with a vendor wrapper route
date: 2027-01-01
category: best-practices
module: e2e browser verification (Playwright, e2e/server.mjs vendor shims)
problem_type: best_practice
component: testing_framework
severity: medium
applies_when:
  - "A browser spec must exercise UI that only renders on an old maplibre-gl (the params panel's declared-absence notice, below 5.6) and the matrix runs 4.7.1 to 6.19"
  - "A spec needs to hide or stub one maplibre-gl API for a page without editing the page or the server"
  - "Registering an extra page.route next to an existing catch-all route in a spec helper"
tags: [playwright, page-route, maplibre-gl, browser-matrix, declared-absence, e2e, vendor-shim]
---

# Forcing a below-5.6 maplibre-gl code path on every browser-matrix leg with a vendor wrapper route

## Context

The params panel shows one declared-absence notice in place of parameter controls when the
running maplibre-gl has no `setGlobalStateProperty` (below 5.6).
`packages/core/src/renderer/map-renderer.ts` decides that from the map instance:
`stateSupported: typeof setState === 'function'`, where `stateSetter()` reads
`this.map.setGlobalStateProperty`. A browser spec that checks the notice (ml-djax.11's hostile-page
test in `e2e/chrome-sheet.spec.ts`) would otherwise run only on the matrix legs below 5.6 (4.7.1 among them),
and never on a developer's default install (6.x). A `test.skip` on the version would leave most
legs and every local run without coverage.

## Guidance

Serve the page a maplibre-gl without the method. Route the import map's module,
`/vendor/maplibre-gl.esm.js`, to a three-statement wrapper that imports the real module under a
query string, deletes the method from the prototype and re-exports everything:

```ts
await page.route("**/vendor/maplibre-gl.esm.js", (route) =>
  route.fulfill({
    contentType: "text/javascript",
    body:
      'import m from "/vendor/maplibre-gl.esm.js?with-state"; delete m.Map.prototype.setGlobalStateProperty;' +
      ' export * from "/vendor/maplibre-gl.esm.js?with-state"; export default m;',
  })
);
```

Why each piece holds:

- **The query string breaks the loop.** Playwright matches the glob against the full URL,
  query included, so `...esm.js?with-state` is not intercepted and falls through to the
  catch-all. `e2e/server.mjs` dispatches on the pathname, so it serves the real shim for it.
- **Every major has a default export with `Map`.** The v4/v5 shim (`UMD_ESM_SHIM`) exports
  `globalThis.maplibregl` as default, and the v6 shim (`V6_ESM_SHIM`) exports the namespace as
  default. `export *` never re-exports `default`, so the wrapper adds it explicitly. Below 5.6
  the `delete` does nothing and the notice draws anyway.
- **Register the route after the catch-all.** Playwright tries the most recently registered
  route first. `chrome-sheet.spec.ts`'s `open()` registers a local-only `**/*` catch-all that
  calls `route.continue()`. A route registered before `open()` is never reached, and the page
  loads the real module, so `toBeVisible()` on the notice times out. `open()` and `openMap()` take
  an optional `routes` hook that runs after the catch-all and before `goto`.
- **Type the hook callback as a block body.** `page.route()` returns `Promise<Disposable>` in
  Playwright 1.62, which does not satisfy a `Promise<void>` hook. Presubmit's typecheck does not
  cover `e2e/`, so only `tsc -p tsconfig.json` catches this. Write
  `async (p) => { await p.route(...); }`.

## Why This Matters

The check runs on every leg and on every local run, and it reaches the notice through the same
`stateSupported` branch a real old runtime takes, not through a stubbed panel. It fails loudly if
the mechanism breaks. A route that never applies leaves no notice, and the `toBeVisible()` fails.
A wrapper that intercepted its own import would throw when the module graph loads.

## When to Apply

- Any spec for UI gated on a maplibre-gl capability check (`typeof map.X === 'function'`).
- Not for behaviour that differs by version in other ways (rendering, the worker, v6's ESM-only
  build). Those need the real leg (`VERIFY_MAPLIBRE_DIR`).

## Examples

`e2e/chrome-sheet.spec.ts`, `openWithoutState()` and the test "the declared-absence notice: a
part of its own, shielded from a hostile page (ml-djax.11)". It passed locally on maplibre-gl
4.7.1, 5.6.0 and 6.12.0 (`VERIFY_MAPLIBRE_DIR` pointing at a scratch install). The throwaway
computed-style dump that proved ml-djax.11 neutral used the same wrapper to compare the notice
across builds (see `prove-inline-style-move-neutral-with-computed-dump.md`).
