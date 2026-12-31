/**
 * @file The framework's name, wherever a consumer can observe it (ml-0vdf.8)
 * @module @maplibre-yaml/core/brand
 *
 * @description
 * Every brand-bearing contract surface — the console prefix, the sentences
 * that name the library as the actor, the docs site, the `locale:` key
 * prefix, the `metadata` keys an emitted style carries, the chrome events'
 * prefixes — reads its value from here, so the rename to the framework's
 * next name (ADR-002, `docs/plans/2026-12-28-001-adr-002-package-split-and-naming.md`,
 * Naming; checklist in `…-002-package-map-and-upstream.md` §10) changes
 * these constants rather than four hundred files. Until that release every
 * value is exactly what it was before this module existed.
 *
 * Constants only. Three alias mechanisms the rename needs were built,
 * measured and deferred to the rename PR (ml-0vdf.17), because they have
 * no effect until the new names exist and the CDN entry's size budget has
 * no headroom for code that does nothing yet (together about 160 bytes
 * gzip in `register.browser.js`):
 *
 * - **i18n, accept both prefixes on read** (row 3b): `i18n/strings.ts`
 *   reads a key under {@link I18N_PREFIX} only. The rename adds the old
 *   prefix to an accepted list and makes `createStrings` look a library
 *   key up under each accepted prefix, canonical first — a document-format
 *   compatibility item, since authors write `locale:` tables with it.
 * - **metadata, write new and read both** (row 3c): `classify/record.ts`
 *   and `parser/extension-needs.ts` read {@link METADATA_KEY_CLASSIFY}
 *   only. The rename adds a spellings list per key (new first, then old)
 *   and reads every spelling; the emitter keeps writing the new one.
 * - **events, dispatch under both names** (row 3): the elements dispatch
 *   `${EVENT_PREFIX_*}:<name>` once. The rename adds one dispatcher that
 *   fires the new and the old name with the same `detail`, and moves
 *   `components/ml-map.ts`'s 61 dispatches onto it (where it pays for
 *   itself); the typed event maps then list both names.
 *
 * The other flips are plain: {@link BRAND_NAME} / {@link CONSOLE_PREFIX}
 * (no alias; a console line is not a contract) and {@link DOCS_BASE_URL}
 * (the old domain redirects path-for-path, and the schema files are
 * served at both, row 8). The link matcher in `components/first-line.ts`
 * stays a regex literal for the same budget reason and follows this
 * constant by hand.
 *
 * Document side: no imports, no DOM. Every on-demand chunk may carry a copy
 * (it is a leaf, like `formats/wording/labels.ts`; tests/lazy-chunks.test.ts).
 */

/** The framework's name, as a sentence names it ("maplibre-yaml loads it on demand…"). */
export const BRAND_NAME = "maplibre-yaml";

/** What every console line the library writes starts with. */
export const CONSOLE_PREFIX = `[${BRAND_NAME}]`;

/**
 * `console.warn` with the library's prefix: `consoleWarn("x")` writes
 * `[maplibre-yaml] x`. Every warning the runtime writes goes through here
 * (smaller at each site than the prefixed literal, which matters for the
 * CDN entry's size budget); messages built away from the call keep
 * {@link CONSOLE_PREFIX}.
 */
export function consoleWarn(message: string, ...rest: unknown[]): void {
  console.warn(`${CONSOLE_PREFIX} ${message}`, ...rest);
}

/** The docs site, without a trailing slash: links in hints and notices are `${DOCS_BASE_URL}/guides/…`. */
export const DOCS_BASE_URL = "https://docs.maplibre-yaml.org";

/**
 * The prefix every library key carries in a document's `locale:` table
 * (`maplibre-yaml.Legend.Title`), so none collides with MapLibre's own.
 */
export const I18N_PREFIX = `${BRAND_NAME}.`;

/** The prefix of every `metadata` key the emitted style carries for the library. */
export const METADATA_PREFIX = `${BRAND_NAME}:`;

/**
 * The `metadata` keys written into an emitted style — one constant each, so
 * the CDN entry carries only the one it reads (`classify`) and the emitter
 * the rest: the compiled classify record on a layer; the grid and 3D Tiles
 * source declarations and the document's description at the root; and the
 * name of Astro's dev-reload Vite plugin (`packages/astro/src/integration.mjs`,
 * which cannot import this module and repeats the value).
 */
export const METADATA_KEY_CLASSIFY = `${METADATA_PREFIX}classify`;
export const METADATA_KEY_GRID_SOURCES = `${METADATA_PREFIX}grid-sources`;
export const METADATA_KEY_TILES_SOURCES = `${METADATA_PREFIX}3d-tiles-sources`;
export const METADATA_KEY_DESCRIPTION = `${METADATA_PREFIX}description`;
export const METADATA_KEY_DEV_RELOAD = `${METADATA_PREFIX}dev-reload`;

/** The prefix of the map element's events (`ml-map:load`, `ml-map:error`, `ml-map:layer-click`, …). */
export const EVENT_PREFIX_MAP = "ml-map";

/** The prefix of the story element's events (`ml-scrollytelling:chapter`, `…:action`, `…:error`). */
export const EVENT_PREFIX_STORY = "ml-scrollytelling";
