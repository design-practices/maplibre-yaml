/**
 * @file A feature property's value as `classify:` reads it
 * @module @maplibre-yaml/core/classify/values
 *
 * @description
 * The two readings the compiled expressions use (`to-number`, `to-string`),
 * small enough for the CDN entry, where popups format numbers with them.
 * The rest of `classify:` is the `classify` chunk (ml-7qa.5 U2);
 * `./breaks` re-exports these.
 */

/**
 * A feature property's numeric value, read the way the compiled guard reads
 * it: a finite-or-infinite number, or a non-empty string MapLibre's
 * `to-number` converts (CSV-derived GeoJSON carries `"15"`). Anything else —
 * null, missing, `""`, `"n/a"`, `NaN`, a boolean, an array — is no data.
 */
export function numericValue(raw: unknown): number | undefined {
  if (typeof raw === "number") return Number.isNaN(raw) ? undefined : raw;
  if (typeof raw === "string") {
    if (raw === "") return undefined;
    const n = Number(raw);
    return Number.isNaN(n) ? undefined : n;
  }
  return undefined;
}

/**
 * A feature property's category label, read the way the compiled `match`
 * reads it (`to-string`): null, missing and `""` are no data.
 */
export function categoryValue(raw: unknown): string | undefined {
  if (raw === null || raw === undefined) return undefined;
  if (typeof raw === "string") return raw === "" ? undefined : raw;
  if (typeof raw === "number" || typeof raw === "boolean") return String(raw);
  // to-string of an array/object is its JSON — never a listed category.
  return JSON.stringify(raw);
}
