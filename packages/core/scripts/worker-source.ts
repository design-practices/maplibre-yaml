/**
 * Worker scripts inlined as strings (large GeoJSON, ml-37r.18 U10).
 *
 * `import SOURCE from "./x?worker-source"` — in a chunk's source — resolves
 * to `./x.ts` bundled on its own (its dependencies with it) into one
 * minified classic script, and imports that script's text. The chunk starts
 * it from a `blob:` URL, so the worker is no file of its own: every build
 * that carries the chunk (the CDN `chunks/`, the npm `formats/`, the
 * one-file tooling bundle) carries its worker, and a page that serves
 * `dist/` serves it.
 *
 * The vitest configs resolve the same imports to an empty string
 * ({@link workerSourceStub}): the suites test the worker's code directly
 * (formats/lib/geojson-tiler-core), never a started worker.
 */
import { dirname, resolve } from "node:path";
import { existsSync } from "node:fs";

const SUFFIX = /\?worker-source$/;

interface EsbuildLike {
  build(options: Record<string, unknown>): Promise<{ outputFiles?: { text: string }[]; metafile?: { inputs: Record<string, unknown> } }>;
}

/** The worker entry a `?worker-source` import names. */
function entryOf(spec: string, importer: string): string {
  const base = resolve(dirname(importer), spec.replace(SUFFIX, ""));
  return existsSync(`${base}.ts`) ? `${base}.ts` : base;
}

/** The esbuild plugin (tsup's builds). */
export const workerSourcePlugin = {
  name: "maplibre-yaml-worker-source",
  setup(build: {
    esbuild: EsbuildLike;
    onResolve: (o: { filter: RegExp }, cb: (args: { path: string; importer: string }) => unknown) => void;
    onLoad: (o: { filter: RegExp; namespace: string }, cb: (args: { path: string }) => unknown) => void;
  }) {
    build.onResolve({ filter: SUFFIX }, (args) => ({ path: entryOf(args.path, args.importer), namespace: "worker-source" }));
    build.onLoad({ filter: /.*/, namespace: "worker-source" }, async (args) => {
      const result = await build.esbuild.build({
        entryPoints: [args.path],
        bundle: true,
        format: "iife",
        platform: "browser",
        target: "es2020",
        minify: true,
        write: false,
        metafile: true,
        // The libraries' licences: THIRD_PARTY_NOTICES.md.
        legalComments: "none",
      });
      const text = result.outputFiles?.[0]?.text ?? "";
      return {
        contents: `export default ${JSON.stringify(text)};`,
        loader: "js",
        watchFiles: Object.keys(result.metafile?.inputs ?? {}).map((f) => resolve(f)),
      };
    });
  },
};

/** The vitest (vite) plugin: every `?worker-source` import is an empty script. */
export const workerSourceStub = {
  name: "maplibre-yaml-worker-source-stub",
  enforce: "pre" as const,
  resolveId(id: string): string | undefined {
    return SUFFIX.test(id) ? "\0worker-source" : undefined;
  },
  load(id: string): string | undefined {
    return id === "\0worker-source" ? 'export default "";' : undefined;
  },
};
