import { defineConfig } from "tsup";

/**
 * Two builds of the same three entries, mirroring the effects package:
 *
 * - `index.js` / `register.js` / `scene.js` for bundlers (unminified);
 * - `index.browser.js` / `register.browser.js` / `scene.browser.js` for a
 *   plain `<script type="module">` with an import map (minified).
 *
 * `scene` is the lazy part (three.js and 3d-tiles-renderer): an entry with a
 * stable name, so the host's `import("./scene")` links to it rather than to
 * a hashed chunk, and a page that never draws a tileset never fetches it.
 *
 * Every peer stays a bare specifier — `three`, `three/addons/…`,
 * `3d-tiles-renderer`, `3d-tiles-renderer/plugins`, `maplibre-gl` — for the
 * page's bundler or import map to resolve; core is never imported at run
 * time (the host slot is spoken directly, `slot.ts`), only its types.
 */
const banner = { js: "// @maplibre-yaml/3d-tiles (EXPERIMENTAL) - OGC 3D Tiles for maplibre-yaml" };
const external = ["maplibre-gl", /^three(\/.*)?$/, /^3d-tiles-renderer(\/.*)?$/, /^@maplibre-yaml\//];

export default defineConfig([
  {
    entry: { index: "src/index.ts", register: "src/register.ts", scene: "src/scene.ts" },
    format: ["esm"],
    dts: { entry: { index: "src/index.ts", register: "src/register.ts" } },
    clean: true,
    sourcemap: true,
    splitting: true,
    treeshake: true,
    external,
    esbuildOptions(options) {
      options.banner = banner;
    },
  },
  {
    entry: { "index.browser": "src/index.ts", "register.browser": "src/register.ts", "scene.browser": "src/scene.ts" },
    format: ["esm"],
    platform: "browser",
    dts: false,
    clean: false,
    sourcemap: true,
    splitting: true,
    treeshake: true,
    minify: true,
    external,
    esbuildOptions(options) {
      options.banner = banner;
      options.chunkNames = "browser-[name]-[hash]";
    },
  },
]);
