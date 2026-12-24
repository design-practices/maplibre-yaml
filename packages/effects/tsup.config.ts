import { defineConfig } from "tsup";

/**
 * Three outputs, mirroring core's split:
 *
 * - `index.js` / `register.js` for bundlers: zod external (shared with
 *   core), maplibre-gl external (the peer), everything else bundled.
 * - `extrusions-worker.js`: the tile-mesh worker, fully self-contained (the
 *   tile decoder, earcut and MapLibre's style-spec expression evaluator all
 *   run in it). Loaded with `new Worker(new URL("./extrusions-worker.js",
 *   import.meta.url), { type: "module" })`, which bundlers like Vite
 *   follow and plain ESM resolves beside whichever file asked for it.
 * - `index.browser.js` / `register.browser.js` for a plain
 *   `<script type="module">` with an import map: zod inlined, so the only
 *   bare specifier left is `maplibre-gl` — and that is type-only here, so in
 *   practice none.
 *
 * The ground-shadow pass (ml-3mwb U7) is a stable-named lazy entry in both
 * builds — `backends/extrusions-shadows.js` (npm) and
 * `backends/extrusions-shadows.browser.js` (CDN) — that `attachScene`
 * imports only when a document asks for shadows. Being an entry, esbuild
 * points the `import()` at it, and it reads the modules it shares with the
 * main entry from their shared chunk (nothing duplicated).
 */
const banner = { js: "// @maplibre-yaml/effects (EXPERIMENTAL) - shader effects for maplibre-yaml" };

export default defineConfig([
  {
    entry: {
      index: "src/index.ts",
      register: "src/register.ts",
      "backends/extrusions-shadows": "src/backends/extrusions/shadow-layer.ts",
    },
    format: ["esm"],
    dts: { entry: { index: "src/index.ts", register: "src/register.ts" } },
    clean: true,
    sourcemap: true,
    splitting: true,
    treeshake: true,
    external: ["maplibre-gl", "zod"],
    esbuildOptions(options) {
      options.banner = banner;
    },
  },
  {
    entry: { "extrusions-worker": "src/backends/extrusions/worker.ts" },
    format: ["esm"],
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
      "backends/extrusions-shadows.browser": "src/backends/extrusions/shadow-layer.ts",
    },
    format: ["esm"],
    platform: "browser",
    dts: false,
    clean: false,
    sourcemap: true,
    splitting: true,
    treeshake: true,
    minify: true,
    external: ["maplibre-gl"],
    noExternal: ["zod"],
    esbuildOptions(options) {
      options.banner = banner;
      options.chunkNames = "browser-[name]-[hash]";
    },
  },
]);
