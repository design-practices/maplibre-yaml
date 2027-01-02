import { readFileSync } from "node:fs";
import { configDefaults, defineConfig } from "vitest/config";
import { workerSourceStub } from "./scripts/worker-source";

const { version } = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as { version: string };

export default defineConfig({
  // The build's version define (tsup.config.ts `versionDefine`, ml-0vdf.12).
  define: { __MAPLIBRE_YAML_CORE_VERSION__: JSON.stringify(version) },
  // The tiler worker's inlined script (ml-37r.18): the suites test its code directly.
  plugins: [workerSourceStub],
  test: {
    globals: true,
    environment: "jsdom",
    include: ["tests/**/*.test.ts"],
    // `*.cdn.test.ts` run under the CDN build's yaml only (vitest.config.cdn-yaml.ts, ml-7qa.5 U5).
    exclude: [...configDefaults.exclude, "tests/**/*.cdn.test.ts"],
    // `classify:`, the source checks and the map's extras registered as `@maplibre-yaml/core` does at import (ml-7qa.5 U2, U3).
    setupFiles: ["tests/helpers/register-extensions.ts"],
    coverage: {
      provider: "v8",
      reporter: ["text", "json", "html"],
      include: ["src/**/*.ts"],
      exclude: ["src/**/*.d.ts", "src/**/index.ts"],
    },
  },
});
