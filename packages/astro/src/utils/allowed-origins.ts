/**
 * @file The `allowedOrigins` prop as `<ml-map>`'s `allowed-origins` attribute
 * @module @maplibre-yaml/astro/utils/allowed-origins
 *
 * @internal
 */

/** What an entry may contain once normalised: an origin's characters, and nothing that could end the attribute. */
const ORIGIN_CHARS = /^[A-Za-z0-9.:\-[\]/*]+$/;

/**
 * `allowedOrigins` as the attribute value: the entries (an array's, or a
 * string's, split on whitespace) space-separated, each with a scheme
 * normalised to its origin (`https://a.org/tiles` → `https://a.org`), and
 * `undefined` — no attribute, no limit — when the prop is absent. An empty
 * list is `""`: a limit to the site's own origin, not the absence of one.
 *
 * @remarks
 * Astro writes an attribute value that parses as an http(s) URL and has an
 * `&` in it without escaping it, so an entry could otherwise close the
 * attribute and open a tag. An entry is kept only when, normalised, it is
 * made of an origin's characters (`A-Z a-z 0-9 . : - [ ] /`, and `*` so a
 * wildcard reaches the element's warning); anything else is dropped. An
 * entry without a scheme (`tiles.example.com`) is kept as written, so the
 * element's console warning names it.
 */
export function allowedOriginsAttribute(value: readonly string[] | string | undefined): string | undefined {
  if (value === undefined || value === null) return undefined;
  const entries = (typeof value === "string" ? [value] : Array.from(value)).flatMap((entry) => String(entry).split(/\s+/));
  return entries
    .map((entry) => {
      try {
        const origin = /^[a-z][a-z\d+.-]*:\/\//i.test(entry) ? new URL(entry).origin : "null";
        return origin === "null" ? entry : origin;
      } catch {
        return entry;
      }
    })
    .filter((entry) => ORIGIN_CHARS.test(entry))
    .join(" ");
}
