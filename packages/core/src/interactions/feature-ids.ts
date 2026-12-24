/**
 * @file Which layers need feature ids (ml-aot.142, ml-o30)
 * @module @maplibre-yaml/core/interactions/feature-ids
 *
 * @description
 * Two hover interactions are addressed by feature id: `hover.highlight`
 * writes feature-state, which MapLibre keys by id, and `hover.emit` fires
 * once per feature entered, deduping by id. A feature without one is skipped
 * (with a warning). So a GeoJSON source such a layer draws from gets
 * `generateId: true` unless its author chose an id strategy — at render time
 * (`LayerManager`, the live-update differ) and in the emitted style.json
 * (`projectStyle`), from this one rule.
 *
 * Imports nothing, so the emitter and the renderer share it without either
 * pulling in the other.
 */

/** Whether a layer's interactions need its features to carry ids: `hover.highlight` or `hover.emit`. */
export function needsFeatureIds(layer: unknown): boolean {
  const hover = (layer as { interactive?: { hover?: { highlight?: unknown; emit?: unknown } } } | null)?.interactive?.hover;
  if (!hover || typeof hover !== "object") return false;
  return hover.highlight === true || (typeof hover.emit === "object" && hover.emit !== null);
}

/**
 * Put `generateId: true` on a GeoJSON source spec whose features need ids,
 * unless the author set `generateId` (`false` included) or `promoteId`.
 * Mutates and returns `spec`.
 */
export function withGeneratedIds(spec: Record<string, unknown>): Record<string, unknown> {
  if (spec["type"] === "geojson" && spec["generateId"] === undefined && spec["promoteId"] === undefined) {
    spec["generateId"] = true;
  }
  return spec;
}
