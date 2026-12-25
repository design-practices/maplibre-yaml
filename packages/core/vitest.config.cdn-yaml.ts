/**
 * The corpora under the CDN build's yaml (ml-7qa.5 U5): `yaml` resolves to
 * its browser build, as the CDN build bundles it, and its writer
 * (`yaml/browser/dist/stringify/*`) loads as the stubs the CDN build ships
 * (scripts/yaml-stringify-stub.ts). The parity and error corpora, and the
 * `*.cdn.test.ts` files, run here; any read that still reaches yaml's writer
 * throws the stub's error and fails them. One project of vitest.workspace.ts.
 */
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { defineProject } from "vitest/config";
import { YAML_STRINGIFY_FILE, yamlStringifyStub } from "./scripts/yaml-stringify-stub";
import { workerSourceStub } from "./scripts/worker-source";

// Core's own `yaml`, wherever the install put it (Node resolution, real path).
const yamlBrowser = join(dirname(createRequire(import.meta.url).resolve("yaml/package.json")), "browser/index.js");

export default defineProject({
  plugins: [
    workerSourceStub,
    {
      name: "maplibre-yaml-yaml-stringify-stub",
      enforce: "pre",
      load(id: string) {
        const path = id.split("?")[0]!;
        return YAML_STRINGIFY_FILE.test(path) ? yamlStringifyStub(path) : undefined;
      },
    },
  ],
  resolve: {
    // Every `import … from "yaml"` (core's and the tests'): the browser build, ESM.
    alias: [{ find: /^yaml$/, replacement: yamlBrowser }],
  },
  test: {
    name: "cdn-yaml",
    globals: true,
    environment: "jsdom",
    include: [
      "tests/parser/error-corpus.test.ts",
      "tests/parser/format-parity.test.ts",
      "tests/parser/extension-parity.test.ts",
      "tests/**/*.cdn.test.ts",
    ],
    setupFiles: ["tests/helpers/register-extensions.ts"],
    // Run yaml through Vite, so the alias and the stubs apply inside it.
    server: { deps: { inline: [/[\\/]yaml[\\/]browser[\\/]/] } },
  },
});
