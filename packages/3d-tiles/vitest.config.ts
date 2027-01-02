import { readFileSync } from "node:fs";
import { defineConfig } from "vitest/config";

const { version } = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as { version: string };

export default defineConfig({
  // The build's version define (tsup.config.ts, ml-0vdf.12).
  define: { __MAPLIBRE_YAML_3D_TILES_VERSION__: JSON.stringify(version) },
  test: {
    globals: true,
    environment: "node",
    include: ["tests/**/*.test.ts"],
  },
});
