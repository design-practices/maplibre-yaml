/**
 * @file A source's `{key}` URL templates and the `type: time` parameters that fill them (ml-nb1.4)
 * @module @maplibre-yaml/core/utils/time-templates
 *
 * @description
 * The document side of time in source URLs (ADR-002, package map §2: the
 * `renderer/time-sources.ts` split). Pure over a source spec and a
 * `parameters:` block: the parser's time checks read {@link templateKeys},
 * `mlym emit` fills the templates with the frame the map opens on
 * ({@link fillTemplates}, {@link timeParameters}), and the renderer's
 * re-targeting (renderer/time-sources.ts) uses the same three, so every
 * reader agrees on what a template is.
 *
 * Only a key the caller answers fills; any other `{word}` (MapLibre's `{z}`,
 * `{x}`, `{y}` and the rest, or an author's typo) stays as written. The
 * value goes in verbatim, not URL-encoded.
 */

type Spec = Record<string, unknown>;

/** A `{word}` in a URL template. */
const WORD = /\{([^{}]+)\}/g;

/** The URL strings of a source spec a template can sit in: `url` and each `tiles` entry. */
export function urlsOf(spec: Spec): unknown[] {
  return [spec["url"], ...(Array.isArray(spec["tiles"]) ? spec["tiles"] : [])];
}

/** Every `{word}` in a source's `url` and `tiles`, MapLibre's tokens among them. */
export function templateKeys(spec: Spec): Set<string> {
  const keys = new Set<string>();
  for (const url of urlsOf(spec)) if (typeof url === "string") for (const m of url.matchAll(WORD)) keys.add(m[1]!);
  return keys;
}

/**
 * `spec` with each `{word}` of its `url` and `tiles` that `value` answers
 * replaced by the answer; the very `spec` when none is. Adds no key the
 * spec lacks.
 */
export function fillTemplates<T>(spec: T, value: (key: string) => string | undefined): T {
  const s = spec as Spec;
  const fill = (url: unknown) => (typeof url === "string" ? url.replace(WORD, (m, key: string) => value(key) ?? m) : url);
  let out: Spec | undefined;
  const url = fill(s["url"]);
  if (url !== s["url"]) out = { ...s, url };
  const tiles = s["tiles"];
  if (Array.isArray(tiles)) {
    const filled = tiles.map(fill);
    if (filled.some((t, i) => t !== tiles[i])) out = { ...(out ?? s), tiles: filled };
  }
  return (out ?? spec) as T;
}

/** The `type: time` entries of a `parameters:` block: key → its values. */
export function timeParameters(parameters: Record<string, unknown> | undefined): Map<string, unknown[]> {
  const out = new Map<string, unknown[]>();
  for (const [key, meta] of Object.entries(parameters ?? {})) {
    const values = (meta as { values?: unknown } | null)?.values;
    if ((meta as { type?: unknown } | null)?.type === "time" && Array.isArray(values) && values.length > 0) out.set(key, values);
  }
  return out;
}
