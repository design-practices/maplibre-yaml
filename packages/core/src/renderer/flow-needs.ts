/**
 * @file Whether a document needs the `flow` chunk (flow and field layers U5)
 * @module @maplibre-yaml/core/renderer/flow-needs
 *
 * @description
 * The `flow` and `field` layer types are drawn by the `flow` on-demand chunk
 * (formats/lib/flow, KTD1). The renderer asks this module at source
 * registration, so the chunk downloads in parallel with the `grid` chunk
 * the layers' source needs, rather than after the grid is in. A document
 * without either layer type never asks for it. No maplibre-gl, no chunk
 * code: the entry carries this.
 */

/** The layer types the `flow` chunk draws as MapLibre custom layers. */
export type FlowLayerType = "flow" | "field";

/** Whether `type` is a layer type the `flow` chunk draws. */
export function isFlowLayerType(type: unknown): type is FlowLayerType {
  return type === "flow" || type === "field";
}

/** Whether any of `layers` is drawn by the `flow` chunk. */
export function flowNeededBy(layers: readonly { type?: unknown }[]): boolean {
  return layers.some((layer) => isFlowLayerType(layer.type));
}
