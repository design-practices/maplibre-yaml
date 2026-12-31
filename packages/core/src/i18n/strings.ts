/**
 * @file The one table of user-facing strings maplibre-yaml renders
 * @module @maplibre-yaml/core/i18n
 *
 * @description
 * Every word the library itself puts on a page — the legend's toggle, the
 * "part of this map couldn't load" notice, the story's chapter rail, the
 * params panel's notice — comes from {@link DEFAULT_STRINGS}, and a document
 * overrides any of them in the same `locale:` map MapLibre reads for its own
 * controls (`config.locale` in v1, `runtime.map.locale` in v2):
 *
 * ```yaml
 * config:
 *   locale:
 *     NavigationControl.ZoomIn: Acercar          # MapLibre's own key
 *     maplibre-yaml.Legend.Title: Leyenda         # ours, same table
 * ```
 *
 * Our keys all start with `maplibre-yaml.`, so they can never collide with
 * MapLibre's (`NavigationControl.ZoomIn`, `Map.Title`, ...), and MapLibre
 * ignores them. English is the only bundled language: a translation is a
 * `locale:` table the author writes (the docs list every key).
 *
 * Diagnostics written for the map's author — the reason a layer didn't draw,
 * the did-you-mean hints — stay in English; so does anything shown before a
 * document has been read (a `src` that didn't load, YAML that didn't parse),
 * since there is no `locale:` yet to read.
 *
 * Pure: no DOM, safe to import on a server (Astro frontmatter).
 */

/** The prefix every maplibre-yaml key carries in a `locale:` table: `I18N_PREFIX` in brand.ts, under its older name. */
export { I18N_PREFIX as STRINGS_PREFIX } from "../brand";

/**
 * maplibre-yaml's user-facing strings, in English. Keys are the names an
 * author writes in `locale:`; `{name}` marks a value filled in at runtime
 * (keep it in a translation). In messages, `` `backticks` `` mark code.
 */
export const DEFAULT_STRINGS = {
  // The legend's toggle (plain maps: the collapsible header; stories: the
  // button). A custom `legend.title` is a heading inside the panel instead.
  "maplibre-yaml.Legend.Title": "Legend",

  // The on-map notice when part of a document didn't load.
  "maplibre-yaml.Notice.Title": "Part of this map couldn't load",
  // The same notice when it holds only author hints (nothing failed; shown
  // only while the author is developing or with `debug`).
  "maplibre-yaml.Notice.HintsTitle": "Notes for the map's author",
  "maplibre-yaml.Notice.AuthorDetails": "Details for the map's author",
  "maplibre-yaml.Notice.Dismiss": "Dismiss this notice",
  "maplibre-yaml.Notice.More": "…and {count} more (see the browser console).",
  // A file read by view whose current view holds too many features to read
  // (ml-37r.17): shown over the map until the reader zooms in.
  "maplibre-yaml.Notice.ZoomIn": "Too many features to show here — zoom in to see them.",

  // Error cards that replace a document that was read but can't render.
  "maplibre-yaml.ErrorCard.HowToFix": "How to fix it:",
  // Titles say what happened, in sentence case (keys kept from 0.11).
  "maplibre-yaml.ErrorCard.ConfigurationError": "The map's document has a problem",
  "maplibre-yaml.ErrorCard.MapError": "The map couldn't start",
  "maplibre-yaml.ErrorCard.StyleNotLoaded": "The basemap style didn't load",
  "maplibre-yaml.ErrorCard.StyleHint":
    "Check {key}: open the URL in a new browser tab to see what it returns. A " +
    'MapLibre style is a JSON file with "version": 8, "sources" and "layers" — a ' +
    "tile URL, a GeoJSON file or a web page won't work. To test quickly, use " +
    '"https://demotiles.maplibre.org/style.json".',
  "maplibre-yaml.ErrorCard.LocalServer": "Open this page through a local web server",
  "maplibre-yaml.ErrorCard.LocalServerHint":
    "Start a local web server in this page's folder — for example, run " +
    '"npx serve ." in a terminal there, or use VS Code\'s "Live Server" ' +
    "extension — then open the http://localhost address it prints.",

  // Shown in the middle of a map that takes more than a second to draw.
  "maplibre-yaml.Loading": "Loading map…",

  // Shown on the page when `<ml-map>` has no height.
  "maplibre-yaml.HeightHint":
    "This map is invisible because the `<ml-map>` element has no height. Give it one, " +
    'for example `<ml-map style="display:block; height:400px">` — or in your CSS: ' +
    "`ml-map { display: block; height: 400px; }`",

  // The params panel (`state:` + `parameters:`) below maplibre-gl 5.6, in
  // place of its controls: {version} is the maplibre-gl the page runs.
  "maplibre-yaml.Params.StateUnsupported":
    "Parameter controls need maplibre-gl 5.6 or later (this page runs {version}), so they aren't shown.",

  // `controls.playback`: its buttons', speed menu's and jump menu's accessible names.
  "maplibre-yaml.Playback.Play": "Play",
  "maplibre-yaml.Playback.Pause": "Pause",
  "maplibre-yaml.Playback.StepBack": "Step back",
  "maplibre-yaml.Playback.StepForward": "Step forward",
  "maplibre-yaml.Playback.Speed": "Speed",
  "maplibre-yaml.Playback.Value": "Jump to",

  // Stories.
  "maplibre-yaml.Story.Chapters": "Story chapters",
  "maplibre-yaml.Story.GoToChapter": "Go to chapter {number}: {title}",
  "maplibre-yaml.Story.ImageMissing": "This chapter's image couldn't load.",
  "maplibre-yaml.Story.VideoMissing": "This chapter's video couldn't load.",
  "maplibre-yaml.Story.MediaMissingHint":
    '"{src}" didn\'t load. Check the file name and folder — capital letters count ' +
    "(Photo.JPG and photo.jpg are different files on most web servers).",
  "maplibre-yaml.Story.VideoUnsupported": "Your browser does not support the video element.",

  // Legend lines a `classify:` layer generates beside its classes.
  "maplibre-yaml.Classify.NoData": "No data",
  "maplibre-yaml.Classify.Other": "Other",

  // Astro's <FullPageMap> chrome (its zoom buttons use MapLibre's
  // NavigationControl.ZoomIn / NavigationControl.ZoomOut).
  "maplibre-yaml.FullPageMap.ResetView": "Reset view",
} as const;

/** A maplibre-yaml string key. */
export type StringKey = keyof typeof DEFAULT_STRINGS;

/**
 * MapLibre's English defaults for the few of ITS keys the library reads too
 * (the map's accessible name, the zoom buttons Astro's `<FullPageMap>` draws
 * itself), so a `locale:` that translates MapLibre's controls translates
 * these with them.
 */
export const MAPLIBRE_STRINGS = {
  "Map.Title": "Map",
  "NavigationControl.ZoomIn": "Zoom in",
  "NavigationControl.ZoomOut": "Zoom out",
} as const;

/** A MapLibre key the library reads. */
export type MapLibreStringKey = keyof typeof MAPLIBRE_STRINGS;

/** Values a string's `{placeholders}` are filled from. */
export type StringParams = Record<string, string | number>;

/** Looks a string up: the document's `locale:` first, then the English default. */
export type Strings = (key: StringKey | MapLibreStringKey, params?: StringParams) => string;

/** A document's `locale:` table, whatever was passed. */
function asTable(locale: unknown): Record<string, unknown> {
  return locale && typeof locale === "object" && !Array.isArray(locale)
    ? (locale as Record<string, unknown>)
    : {};
}

/** `{name}` → `params.name`; an unknown placeholder stays as written. */
export function fillPlaceholders(template: string, params?: StringParams): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : match
  );
}

/**
 * The lookup for one document's `locale:` table.
 *
 * @param locale - the document's `locale:` (v1 `config.locale`, v2
 *   `runtime.map.locale`); anything that isn't an object means "no overrides".
 * @returns a function from key (and placeholder values) to text. A key the
 *   table doesn't set, or sets to something other than a non-empty string,
 *   falls back to English.
 *
 * @example
 * ```ts
 * const t = createStrings({ "maplibre-yaml.Legend.Title": "Leyenda" });
 * t("maplibre-yaml.Legend.Title"); // "Leyenda"
 * t("maplibre-yaml.Notice.More", { count: 3 }); // "…and 3 more (see the browser console)."
 * ```
 */
export function createStrings(locale?: unknown): Strings {
  const table = asTable(locale);
  return (key, params) => {
    const own = table[key];
    const template =
      typeof own === "string" && own.trim() !== ""
        ? own
        : ((DEFAULT_STRINGS as Record<string, string>)[key] ??
          (MAPLIBRE_STRINGS as Record<string, string>)[key] ??
          key);
    return fillPlaceholders(template, params);
  };
}

/** The English strings (no overrides). */
export const defaultStrings: Strings = createStrings();

/**
 * The author's `legend.title`, as a heading inside the legend's panel — or
 * `""` when there is none, or it only repeats the toggle ("Legend", or the
 * toggle's translation), which would read "Legend / Legend".
 */
export function legendHeadingText(title: unknown, strings: Strings = defaultStrings): string {
  if (typeof title !== "string") return "";
  const text = title.trim();
  if (!text) return "";
  const lower = text.toLowerCase();
  if (lower === "legend" || lower === strings("maplibre-yaml.Legend.Title").trim().toLowerCase()) return "";
  return text;
}

/**
 * A map or story document's `locale:` table: `config.locale` (v1 and
 * stories) or `runtime.map.locale` (v2). `undefined` when it has none.
 */
export function documentLocale(doc: unknown): Record<string, unknown> | undefined {
  if (!doc || typeof doc !== "object") return undefined;
  const d = doc as {
    version?: unknown;
    config?: { locale?: unknown };
    runtime?: { map?: { locale?: unknown } };
  };
  const locale = d.version === 2 ? d.runtime?.map?.locale : d.config?.locale;
  return locale && typeof locale === "object" && !Array.isArray(locale)
    ? (locale as Record<string, unknown>)
    : undefined;
}

/**
 * The language an element is in: its nearest `lang` attribute (on the
 * element, an ancestor such as `<ml-map lang>`, or `<html lang>`), or
 * `undefined` when none is set — the browser's own language then applies.
 * Numbers are formatted for it unless a format names its own `locale`.
 * `en_US` is read as `en-US` ({@link normalizeLocale}).
 */
export function elementLanguage(element: Element | null | undefined): string | undefined {
  try {
    const lang = element?.closest?.("[lang]")?.getAttribute("lang");
    return normalizeLocale(lang);
  } catch {
    return undefined;
  }
}

/**
 * A language tag as `Intl` takes it: trimmed, with the POSIX `_` separator
 * (`en_US`, as server templates often write `lang`) turned into BCP 47's
 * `-`. `undefined` for an empty or missing tag.
 */
export function normalizeLocale(tag: unknown): string | undefined {
  if (typeof tag !== "string") return undefined;
  const trimmed = tag.trim().replace(/_/g, "-");
  return trimmed === "" ? undefined : trimmed;
}
