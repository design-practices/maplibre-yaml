/**
 * @file The `allowedOrigins` prop as `<ml-map>`'s `allowed-origins` attribute
 * @module @maplibre-yaml/astro/utils/allowed-origins
 *
 * @internal
 */

/**
 * `allowedOrigins` as the attribute value: the entries space-separated (the
 * element normalises each to its origin and warns about any without a
 * scheme), a string passed through, and `undefined` — no attribute, no
 * limit — when the prop is absent. An empty list is `""`: a limit to the
 * site's own origin, not the absence of one.
 */
export function allowedOriginsAttribute(value: readonly string[] | string | undefined): string | undefined {
  if (value === undefined || value === null) return undefined;
  return typeof value === "string" ? value : value.join(" ");
}
