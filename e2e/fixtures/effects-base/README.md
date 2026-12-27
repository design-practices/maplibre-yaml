# effects-base: the effects package before the effects contract

The browser build of `@maplibre-yaml/effects` as it was before the unified
effects contract's shared `i.*` assembly (ml-3mwb.7 U4), vendored so
`e2e/effects-looks-unchanged.spec.ts` can render the looks and the built-in
effects with it and with the working tree in one browser session, and
compare the pixels. Nothing else loads it.

- **Built from:** commit `a5aa4e36` (ml-3mwb.7 U3), whose effects runtime is
  that of `ce231954` with U1's byte-identical struct-from-data refactor.
  `pnpm build` at that commit, then the files below copied from
  `packages/effects/dist/` with their `//# sourceMappingURL=` comments
  removed (no source maps are vendored).
- **Files:** only what the two demo pages load in a browser:
  `register.browser.js` and `index.browser.js` (the entries they import),
  every `browser-chunk-*.js`, `backends/*.browser.js` (the lazy backends)
  and `mesh-worker.js` (the meshing worker, located relative to its chunk).
- **Size:** 341,736 bytes on disk (about 101 KB gzipped), 20 files.

The spec answers the pages' requests for
`/packages/effects/dist/register.browser.js` and `index.browser.js` with a
one-line module re-exporting the file here, so every import, lazy backend
and the worker of the base run resolve inside this folder.

Do not edit these files. When the comparison should move to a newer base,
rebuild at that commit and replace the folder, and update this README.
