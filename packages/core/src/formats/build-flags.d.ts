/**
 * `true` in the npm build (`dist/`, what bundlers rebundle), `false` in the
 * browser builds (`dist/chunks/`, the CDN): tsup's `define`
 * (tsup.config.ts). Undefined under vitest, so read it as
 * `typeof __MAPLIBRE_YAML_NPM__ !== "undefined" && __MAPLIBRE_YAML_NPM__`.
 * The decode worker reads it (formats/lib/decode-worker, ml-xe2c).
 */
declare const __MAPLIBRE_YAML_NPM__: boolean | undefined;

/**
 * This package's `version` from package.json, in every build and under
 * vitest: tsup's and vitest's `define` (ml-0vdf.12). Read it as
 * `typeof __MAPLIBRE_YAML_CORE_VERSION__ === "string" ? … : …`, so a
 * bundle of the source without the define still runs.
 */
declare const __MAPLIBRE_YAML_CORE_VERSION__: string | undefined;
