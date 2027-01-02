import { readFileSync } from "node:fs";
import { defineConfig } from "tsup";

/**
 * This package's version as source reads it (src/build-flags.d.ts): the
 * plugin-slot registration names it (ml-0vdf.12), as core's build reads its
 * own package.json for the host link. vitest.config.ts defines the same.
 */
const define = { __MAPLIBRE_YAML_EFFECTS_VERSION__: JSON.stringify(JSON.parse(readFileSync("package.json", "utf8")).version) };

/**
 * Three outputs, mirroring core's split:
 *
 * - `index.js` / `register.js` for bundlers: zod external (shared with
 *   core), maplibre-gl external (the peer), everything else bundled.
 *   `backends/fills.js` is the fills backend's implementation, a lazy entry
 *   with a stable name (KTD14): the `backends.fills` stub in the entry
 *   dynamic-imports it on the first fill effect. `backends/extrusions.js`
 *   is the extrusions backend's, the same way: the `backends.extrusions`
 *   stub (which the built-ins import) loads it on the first extrusion
 *   effect or shadow-only caster. `backends/lines.js` is the line backend's
 *   (ml-3mwb U9), loaded by the `backends.lines` stub on the first line
 *   effect. `backends/tiles.js` is the 3D Tiles backend's (ml-3mwb.7.17),
 *   loaded by the `backends.tiles` stub on the first effect on a
 *   `3d-tiles` layer's mesh; it imports no three.js (the mesh's renderer,
 *   @maplibre-yaml/3d-tiles, applies the program it assembles).
 * - `mesh-worker.js`: the tile-mesh worker every backend shares (it
 *   dispatches on the request's `kind`), fully self-contained (the tile
 *   decoder, earcut and MapLibre's style-spec expression evaluator all run
 *   in it). Loaded with `new Worker(new URL("./mesh-worker.js",
 *   import.meta.url), { type: "module" })`, which bundlers like Vite follow
 *   and plain ESM resolves beside whichever file asked for it.
 *   `extrusions-worker.js` is the same build under its pre-U10 name, for
 *   pages that pass it as `workerUrl`.
 * - `backends/screen.js` (and `backends/screen.browser.js` for the CDN
 *   build): the screen backend's GL code, a stable-named entry each build's
 *   `import()` reaches only when a map has screen passes (ml-3mwb U8).
 * - `index.browser.js` / `register.browser.js` for a plain
 *   `<script type="module">` with an import map: zod inlined, so the only
 *   bare specifier left is `maplibre-gl` — and that is type-only here, so in
 *   practice none.
 *
 * - `contract-inputs-doc.js`: the effect contract's docs part (every
 *   input's units, frame and per-kind meaning), the
 *   `@maplibre-yaml/effects/contract-inputs-doc` subpath (ml-3mwb.7 U1).
 *   Prose, so no main entry reaches it (tests/size-budgets.test.ts checks).
 *   A build of its own, unsplit: it carries its own copy of the small
 *   runtime part it reads (contract-inputs.ts), so that module stays inside
 *   glsl.ts's chunk instead of becoming a shared chunk every main entry
 *   would fetch. npm build only.
 * - `portable.js`: the portable GLSL subset check, which the registry
 *   imports after an effect registers (it only warns, so it need not load
 *   first). A build of its own, unsplit and importing nothing, shared by
 *   the npm and CDN builds: the registry's `import("./portable.js")` stays
 *   external in both (`keepPortableExternal`). Were it an entry of the
 *   split builds, esbuild would move its runtime helpers into a chunk of
 *   their own, which every CDN closure would then fetch.
 *
 * - `backends/globe.js`: the globe projection (ml-chh.20, D5 as amended),
 *   which a layer backend imports on its first frame of a non-mercator
 *   projection variant, so a Mercator-only page never fetches it. Like
 *   portable.js: one unsplit, minified build both the npm and CDN builds
 *   import (`keepGlobeExternal` leaves each backend's
 *   `import("../shared/globe")` as `import("./globe.js")`, beside it in
 *   dist/backends/), importing nothing at run time (its pipeline helpers
 *   come from the backend: shared/globe.ts `GlobeOps`). As an entry of the
 *   split builds it would pull its runtime helpers into a chunk of their
 *   own that every CDN closure then fetches, and re-split the chunks
 *   around gl.ts and pipeline.ts.
 *
 * The ground-shadow pass (ml-3mwb U7) is a stable-named lazy entry in both
 * builds — `backends/extrusions-shadows.js` (npm) and
 * `backends/extrusions-shadows.browser.js` (CDN) — that `attachScene`
 * imports only when a document asks for shadows. Being an entry, esbuild
 * points the `import()` at it, and it reads the modules it shares with the
 * main entry from their shared chunk (nothing duplicated).
 */
const banner = { js: "// @maplibre-yaml/effects (EXPERIMENTAL) - shader effects for maplibre-yaml" };

/** The registry's `import("./portable.js")`, left as written: dist/portable.js is its own build. */
const keepPortableExternal = {
  name: "keep-portable-external",
  setup(build: { onResolve: (o: { filter: RegExp }, cb: (a: { path: string }) => { path: string; external: boolean }) => void }) {
    build.onResolve({ filter: /^\.\/portable\.js$/ }, (args) => ({ path: args.path, external: true }));
  },
};

/** A backend's `import("../shared/globe")`, as `./globe.js` beside it: dist/backends/globe.js is its own build. */
const keepGlobeExternal = {
  name: "keep-globe-external",
  setup(build: { onResolve: (o: { filter: RegExp }, cb: (a: { path: string }) => { path: string; external: boolean }) => void }) {
    build.onResolve({ filter: /^\.\.\/shared\/globe$/ }, () => ({ path: "./globe.js", external: true }));
  },
};

export default defineConfig([
  {
    // backends/screen (ml-3mwb U8, KTD14), backends/extrusions-shadows (U7),
    // backends/fills (U10) and backends/extrusions (KTD14): stable-named
    // lazy entries. A stub's
    // `import("./impl")` targets an entry point, so esbuild links it to this
    // file rather than a hashed chunk.
    entry: {
      index: "src/index.ts",
      register: "src/register.ts",
      "backends/extrusions": "src/backends/extrusions/impl.ts",
      "backends/extrusions-shadows": "src/backends/extrusions/shadow-layer.ts",
      "backends/screen": "src/backends/screen/impl.ts",
      "backends/fills": "src/backends/fills/impl.ts",
      "backends/lines": "src/backends/lines/impl.ts",
      "backends/tiles": "src/backends/tiles/impl.ts",
    },
    format: ["esm"],
    define,
    // Declarations for the public entries only: the lazy backends' types
    // are internal (their stubs are the API). contract-inputs-doc's are
    // emitted here, where `clean` runs, though its code is the last build's.
    dts: {
      entry: {
        index: "src/index.ts",
        register: "src/register.ts",
        "contract-inputs-doc": "src/contract-inputs-doc.ts",
      },
    },
    clean: true,
    sourcemap: true,
    splitting: true,
    treeshake: true,
    external: ["maplibre-gl", "zod"],
    esbuildPlugins: [keepPortableExternal, keepGlobeExternal],
    esbuildOptions(options) {
      options.banner = banner;
    },
  },
  {
    entry: {
      "mesh-worker": "src/backends/extrusions/worker.ts",
      "extrusions-worker": "src/backends/extrusions/worker.ts",
    },
    format: ["esm"],
    define,
    platform: "browser",
    dts: false,
    clean: false,
    sourcemap: true,
    splitting: false,
    treeshake: true,
    minify: true,
    noExternal: [/.*/],
    esbuildOptions(options) {
      options.banner = banner;
    },
  },
  {
    entry: {
      "index.browser": "src/index.ts",
      "register.browser": "src/register.ts",
      "backends/extrusions.browser": "src/backends/extrusions/impl.ts",
      "backends/extrusions-shadows.browser": "src/backends/extrusions/shadow-layer.ts",
      "backends/screen.browser": "src/backends/screen/impl.ts",
      "backends/fills.browser": "src/backends/fills/impl.ts",
      "backends/lines.browser": "src/backends/lines/impl.ts",
      "backends/tiles.browser": "src/backends/tiles/impl.ts",
    },
    format: ["esm"],
    define,
    platform: "browser",
    dts: false,
    clean: false,
    sourcemap: true,
    splitting: true,
    treeshake: true,
    minify: true,
    external: ["maplibre-gl"],
    noExternal: ["zod"],
    esbuildPlugins: [keepPortableExternal, keepGlobeExternal],
    esbuildOptions(options) {
      options.banner = banner;
      options.chunkNames = "browser-[name]-[hash]";
    },
  },
  {
    entry: { "backends/globe": "src/backends/shared/globe.ts" },
    format: ["esm"],
    define,
    platform: "browser",
    dts: false,
    clean: false,
    sourcemap: true,
    splitting: false,
    treeshake: true,
    minify: true,
    esbuildOptions(options) {
      options.banner = banner;
    },
  },
  {
    entry: { portable: "src/portable.ts" },
    format: ["esm"],
    define,
    platform: "browser",
    dts: false,
    clean: false,
    sourcemap: true,
    splitting: false,
    treeshake: true,
    minify: true,
    esbuildOptions(options) {
      options.banner = banner;
    },
  },
  {
    entry: { "contract-inputs-doc": "src/contract-inputs-doc.ts" },
    format: ["esm"],
    define,
    // its declarations come from the first build (a dts build here races
    // that build's `clean`)
    dts: false,
    clean: false,
    sourcemap: true,
    splitting: false,
    treeshake: true,
    esbuildOptions(options) {
      options.banner = banner;
    },
  },
]);
