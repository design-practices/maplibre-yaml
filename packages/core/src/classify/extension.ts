/**
 * @file The `classify` chunk: everything `classify:` does beyond reading a record (ml-7qa.5 U2)
 * @module @maplibre-yaml/core/classify/extension
 *
 * @description
 * A core-code chunk (`CORE_LOADERS.classify` in formats/decoders.ts): the
 * `classify:` schema and checks, the category-order fix-up, the compiler
 * that lowers a block into paint, the palettes (which a COG `colorRamp:`
 * reads too), the legend lines, and the live runtime that computes breaks
 * when fetched data lands. The CDN entry reaches it through the `classify`
 * slot (extension-slots.ts), filled when a document needs it; Node and the
 * npm root entry register it at import (extensions-eager.ts).
 *
 * Nothing here is imported by the entry: what every map reads about a
 * record is classify/record.ts.
 */

export { ClassifySchema } from "../schemas/classify.schema";
export { checkClassify, checkClassifiedLegendItems } from "./checks";
export { restoreCategoryOrder } from "./category-order";
export { lowerClassifyInModel } from "./lower";
export { resolveClassify, classifyLegendEntries } from "./compile";
export { findPalette, paletteColors, paletteSizes, suggestPalette } from "./palettes";
export { ClassifyRuntime } from "../renderer/classify-runtime";
