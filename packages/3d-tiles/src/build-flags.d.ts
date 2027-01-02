/**
 * This package's `version` from package.json: tsup's and vitest's `define`
 * (tsup.config.ts, vitest.config.ts; ml-0vdf.12), which src/slot.ts puts on
 * its plugin-slot registration. Read it as `typeof __MAPLIBRE_YAML_3D_TILES_VERSION__ === "string" ? … : …`,
 * so a bundle of the source without the define still runs.
 */
declare const __MAPLIBRE_YAML_3D_TILES_VERSION__: string | undefined;
