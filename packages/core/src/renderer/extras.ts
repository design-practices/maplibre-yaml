/**
 * @file The map's extras, loaded on first use (ml-7qa.5 U3)
 * @module @maplibre-yaml/core/renderer/extras
 *
 * @description
 * What only some maps draw: the legend, the params/toggle panel, `images:`,
 * `markers:` and the controls, `controls.playback` among them (but the attribution, which the entry adds:
 * renderer/attribution-control.ts). The 3D setters stay in the entry, so a
 * globe never waits for this file. The CDN entry doesn't carry them: this module is the `extras`
 * core-code chunk (`CORE_LOADERS` in formats/decoders.ts), which fills the
 * `extras` slot (extension-slots.ts). The renderer decides from the document
 * whether it needs them (renderer/extras-needs.ts), starts the download when
 * it is built, and applies them when it is here: the map's sources, layers
 * and `load` don't wait (but an `images:` document's layers wait for their
 * images); a story's pinned legend reads the slot too.
 *
 * The npm root entry registers it at import (extensions-eager.ts), so
 * `MapRenderer` and the managers stay synchronous there.
 */

export { LegendBuilder } from "./legend-builder";
export { ControlsManager } from "./controls-manager";
export { MarkersManager } from "./markers-manager";
export { ParamsBuilder } from "./params-builder";
export { loadDocumentImages } from "./images-loader";
