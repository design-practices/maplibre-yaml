/**
 * @file Leave yaml's writer out of the CDN build (ml-7qa.5 U5)
 * @module @maplibre-yaml/core/scripts/yaml-stringify-stub
 *
 * @description
 * The CDN build reads YAML and never writes it, but `yaml`'s writer (the
 * modules under `yaml/browser/dist/stringify/`, about 5 KB gzip) stays in a
 * bundle that reads: `Document#toString`, `Node#toString` and the schema
 * tags reference it. So `register.browser.js` and its chunks load each of
 * those modules as a stub (esbuild `onLoad`) whose exports all throw one
 * plain error naming the CDN build: a call nobody found fails loudly rather
 * than quietly. The npm build, `index.browser.js` and the CLI keep the real
 * writer.
 *
 * Core itself does not write YAML to read a value: the value entry points
 * build a YAML document from the value (`valueDocument` in
 * src/parser/yaml-parser.ts), and a key that is a list or a mapping, which
 * `yaml` turns into text with its writer, gets its text from the source
 * first (`keysAsWritten`).
 *
 * Shared by `tsup.config.ts` (the esbuild plugin) and `vitest.config.cdn-yaml.ts`
 * (the same stubs for the corpora, through a Vite plugin).
 */

import { readFileSync } from "node:fs";

/** A module of yaml's writer, as the browser build resolves it. */
export const YAML_STRINGIFY_FILE = /[\\/]yaml[\\/]browser[\\/]dist[\\/]stringify[\\/][^\\/]+\.js$/;

/** The plain words every stub throws. */
export const YAML_STRINGIFY_STUB_ERROR =
  "maplibre-yaml's CDN build (register.browser.js) reads YAML but does not write it";

/** The names a module of yaml's writer exports (its `export { … }` lists and declarations). */
function exportedNames(source: string): string[] {
  const names: string[] = [];
  for (const [, list] of source.matchAll(/^export\s*\{([^}]*)\}/gm)) {
    for (const spec of list!.split(",")) {
      const name = spec.trim().split(/\s+as\s+/).pop();
      if (name) names.push(name);
    }
  }
  for (const [, name] of source.matchAll(/^export\s+(?:function|const|let|var|class)\s+([\w$]+)/gm)) names.push(name!);
  return names;
}

/**
 * The stub for one module of yaml's writer: every name the real module
 * exports, each a function that throws {@link YAML_STRINGIFY_STUB_ERROR}
 * with the name called. A module that exports nothing recognisable fails
 * the build (yaml changed its layout; update this file).
 */
export function yamlStringifyStub(path: string, source = readFileSync(path, "utf8")): string {
  const names = exportedNames(source);
  if (names.length === 0) {
    throw new Error(`yaml-stringify-stub: found no exports in ${path}; yaml's layout changed, update scripts/yaml-stringify-stub.ts`);
  }
  const fns = names.map(
    (name) =>
      `const ${name} = () => { throw new Error(${JSON.stringify(`${YAML_STRINGIFY_STUB_ERROR}: yaml's ${name} was called. Write YAML with the npm build (@maplibre-yaml/core) or the yaml package.`)}); };`
  );
  return `${fns.join("\n")}\nexport { ${names.join(", ")} };\n`;
}

/** The esbuild plugin: yaml's writer modules load as stubs. */
export const yamlStringifyStubPlugin = {
  name: "maplibre-yaml-yaml-stringify-stub",
  setup(build: {
    onLoad: (o: { filter: RegExp }, cb: (args: { path: string }) => { contents: string; loader: "js" }) => void;
  }) {
    build.onLoad({ filter: YAML_STRINGIFY_FILE }, (args) => ({ contents: yamlStringifyStub(args.path), loader: "js" }));
  },
};
