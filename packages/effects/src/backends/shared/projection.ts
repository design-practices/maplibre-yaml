/**
 * @file Projection variants — which program draws this frame (ml-chh.20 U1)
 * @module @maplibre-yaml/effects/backends/shared
 *
 * @description
 * MapLibre hands a custom layer the projection it draws this frame in the
 * render arguments (globe.ts `probeProjection`): `shaderData` (the
 * variant's name, its vertex prelude and define) and `defaultProjectionData`.
 * A globe map draws the `mercator` variant once it renders flat — from
 * about zoom 12 up with the globe preset — and its own variant while the
 * sphere shows or the transition runs.
 *
 * **The street-zoom rule** ({@link isMercatorVariant}): a backend decides
 * by the variant, not by the map's projection type. On the `mercator`
 * variant it draws today's program, unchanged (KTD1), so an effect draws on
 * a globe map at street zoom as on a Mercator map. On any other variant
 * the extrusions, fills and lines backends draw through the lazy globe
 * chunk (globe.ts: a variant's program and per-tile projection, KTD1–KTD2,
 * Finding 3) — every layer kind's globe cell is built (U3–U5), so no
 * variant suspends a kind any more; only the guard's globe floor (5.24)
 * still decides at attach. The ground shadows draw on the `mercator`
 * variant only (D3).
 *
 * Lazy: only the extrusions, fills and lines backends and the shadow layer
 * import it (never the main entries or the screen backend, KTD3).
 */

/** True when MapLibre draws the flat variant this frame (or a render argument without shader data: maplibre-gl before 5). */
export function isMercatorVariant(renderArgs: unknown): boolean {
  const name = (renderArgs as { shaderData?: { variantName?: unknown } } | null)?.shaderData?.variantName;
  return name === undefined || name === "mercator";
}
