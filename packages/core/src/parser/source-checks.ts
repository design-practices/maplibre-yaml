/**
 * @file The `source-checks` chunk: the cloud-native, COG, grid and STAC source checks, and the STAC resolver (ml-7qa.5 U2)
 * @module @maplibre-yaml/core/parser/source-checks
 *
 * @description
 * A core-code chunk (`CORE_LOADERS["source-checks"]` in
 * formats/decoders.ts). The parser runs these checks on a document whose
 * sources name a cloud-native file, a `format:`, `load:`, `columns:`,
 * `stream:`, `stac:` or `colorRamp:`, a `type: grid` or `type: 3d-tiles`, and on one with
 * a `type: time` parameter (parser/extension-needs.ts); for any other document they find nothing,
 * so the CDN entry loads them only for one that has such a source. A
 * `stac:` source's resolver rides along: `<ml-map>` resolves it after the
 * parse that loaded this chunk.
 */

export { checkSourceFormats } from "./format-checks";
export { applyCogDefaults, checkCogSources } from "./cog-checks";
export { checkGridSources } from "./grid-checks";
export { checkStacSources } from "./stac-checks";
export { checkTimeParameters } from "./time-checks";
export { checkTilesSources } from "./tiles-checks";
export { resolveStacSources } from "../data/resolve-stac";
