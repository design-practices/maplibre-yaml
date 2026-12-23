/**
 * @file The basemap value: a style URL, an inline style, or a Protomaps
 * basemap built from a `.pmtiles` file (0.9, ml-cnv.7)
 * @module @maplibre-yaml/core/schemas/basemap
 *
 * @description
 * `config.mapStyle` (v1) and `style.basemap` (v2) take one of three things,
 * told apart by shape alone:
 *
 * | Value | Meaning |
 * | --- | --- |
 * | a string naming a `.pmtiles` file (or a `pmtiles://` URL) | the Protomaps basemap shorthand with its defaults: `data/nyc.pmtiles` is `{ pmtiles: data/nyc.pmtiles }` |
 * | any other string | a style URL (`https://…/style.json`, or a path) |
 * | an object with `version`, `sources` or `layers` | an inline MapLibre style |
 * | any other object | the Protomaps basemap shorthand: `{ key or pmtiles, flavor?, lang?, glyphs?, sprite? }` |
 *
 * Every MapLibre style has `version`, `sources` and `layers`; the shorthand
 * has none of them, so the two can never be confused. An object with style
 * keys AND `key:` or `pmtiles:` is refused rather than guessed at.
 *
 * The style is generated in the page from `@protomaps/basemaps` (loaded on
 * demand). Its tiles come from one of two places (ml-wvt):
 *
 * - `pmtiles:` — a `.pmtiles` file read directly (no API key), from the site
 *   itself or any server that supports HTTP range requests;
 * - `key:` — Protomaps' hosted tiles (`api.protomaps.com`, the v4 tile
 *   schema the bundled `@protomaps/basemaps` draws), with a Protomaps API key.
 *
 * Exactly one of the two. A shorthand with neither is valid but warned
 * ({@link protomapsKeyWarning}): the page may supply the key — the
 * `protomaps-key` attribute on `<ml-map>`, `protomapsKey` on the Astro
 * components — so the key stays out of shared YAML. The element checks the
 * rule again once that key is applied ({@link withPageProtomapsKey}); a page
 * with no key refuses the map then. The key itself is never written into a
 * message.
 *
 * ```yaml
 * mapStyle:
 *   pmtiles: data/nyc.pmtiles   # or https://…/x.pmtiles, or pmtiles://…
 *   # key: <your Protomaps API key>   (instead of pmtiles:)
 *   flavor: dark                # light (default), dark, white, grayscale, black
 *   lang: es                    # label language (default: the page's, else en)
 * ```
 */

import { z } from "zod/v3";
import { suggest } from "../utils/suggest";

/** The named Protomaps flavors (`@protomaps/basemaps` `namedFlavor`). */
export const PROTOMAPS_FLAVORS = ["light", "dark", "white", "grayscale", "black"] as const;

/** A named Protomaps flavor. */
export type ProtomapsFlavor = (typeof PROTOMAPS_FLAVORS)[number];

/**
 * The label languages a Protomaps basemap has (`@protomaps/basemaps`
 * `language_script_pairs`; a unit test keeps the two in step).
 */
export const PROTOMAPS_LANGUAGES = [
  "ar", "cs", "bg", "da", "de", "el", "en", "es", "et", "fa", "fi", "fr", "ga", "he", "hi",
  "hr", "hu", "id", "it", "ja", "ko", "lt", "lv", "ne", "nl", "no", "mr", "mt", "pl", "pt",
  "ro", "ru", "sk", "sl", "sv", "tr", "uk", "ur", "vi", "zh-Hans", "zh-Hant",
] as const;

/** The shorthand's keys, in the order messages list them. */
export const PROTOMAPS_BASEMAP_KEYS = ["key", "pmtiles", "flavor", "lang", "glyphs", "sprite"] as const;

/** The Protomaps basemap shorthand, as written. */
export interface ProtomapsBasemap {
  /**
   * A Protomaps API key: the tiles come from Protomaps' hosted API. The
   * alternative to `pmtiles:` (exactly one of the two).
   */
  key?: string;
  /**
   * The `.pmtiles` file: a path (relative to the page, `base` applied), a URL,
   * or `pmtiles://…`. The alternative to `key:` (exactly one of the two).
   */
  pmtiles?: string;
  /** Color scheme. Default `light`. */
  flavor?: ProtomapsFlavor;
  /** Label language. Default: the page's language when the basemap has it, else `en`. */
  lang?: string;
  /** Glyph URL template (`…/{fontstack}/{range}.pbf`). Default: Protomaps' hosted fonts. */
  glyphs?: string;
  /** Sprite URL (no extension). Default: Protomaps' hosted sprite for the flavor. */
  sprite?: string;
}

/** Keys only a MapLibre style object has. */
const STYLE_KEYS = ["version", "sources", "layers"] as const;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Whether `value` is an inline MapLibre style object (by its own keys). */
export function isInlineStyle(value: unknown): value is Record<string, unknown> {
  return isPlainObject(value) && STYLE_KEYS.some((key) => key in value);
}

/**
 * Whether a basemap value is the Protomaps shorthand (an object that is not
 * a style object). Says nothing about validity; the schema does that.
 */
export function isProtomapsBasemap(value: unknown): value is ProtomapsBasemap {
  return isPlainObject(value) && !isInlineStyle(value);
}

/** A `.pmtiles` path or URL (query/fragment ignored), or a `pmtiles://` URL. */
export function isPmtilesReference(value: string): boolean {
  if (/^pmtiles:\/\/./i.test(value)) return true;
  return /\.pmtiles$/i.test(value.replace(/[?#].*$/, ""));
}

/**
 * Whether a string basemap names a `.pmtiles` file: the Protomaps shorthand
 * written short. A style URL returns style JSON, which a `.pmtiles` file
 * never is, so the two can't be confused.
 */
export function isPmtilesBasemapString(value: unknown): value is string {
  return typeof value === "string" && isPmtilesReference(value.trim());
}

/**
 * The Protomaps shorthand a basemap value stands for — the object as written,
 * or `{ pmtiles }` for a string naming a `.pmtiles` file — else `undefined`.
 */
export function protomapsBasemapOf(value: unknown): ProtomapsBasemap | undefined {
  if (isPmtilesBasemapString(value)) return { pmtiles: value.trim() };
  return isProtomapsBasemap(value) ? value : undefined;
}

/** Protomaps' hosted tiles: TileJSON for the v4 tile schema the bundled `@protomaps/basemaps` draws. */
export const PROTOMAPS_TILEJSON = "https://api.protomaps.com/tiles/v4.json";

/** What `mlym emit` writes in place of the key unless asked to include it. */
export const PROTOMAPS_KEY_PLACEHOLDER = "YOUR_PROTOMAPS_KEY";

/** The hosted TileJSON URL for a key (the key URL-encoded). */
export function protomapsTileJsonUrl(key: string): string {
  return `${PROTOMAPS_TILEJSON}?key=${encodeURIComponent(key)}`;
}

/**
 * `text` with every Protomaps key in it replaced by `…`: the `key=` query
 * parameter of a hosted URL, and `key` itself wherever it appears (MapLibre
 * quotes the URL it failed on). For every message, warning and error that
 * could carry a key: a key is never logged.
 */
export function redactProtomapsKey(text: string, key?: string): string {
  let out = text.replace(/(api\.protomaps\.com\/[^\s"'`)]*?[?&]key=)[^&#\s"'`)]+/gi, "$1…");
  if (key) {
    for (const form of new Set([key, encodeURIComponent(key)])) {
      if (form.length >= 4) out = out.split(form).join("…");
    }
  }
  return out;
}

/** The checks `key:` gets. Its value is never quoted back: it is a credential. */
function checkKey(key: unknown, ctx: z.RefinementCtx): void {
  if (typeof key !== "string") {
    const got = Array.isArray(key) ? "a list" : typeof key === "object" ? "an object" : `a ${typeof key}`;
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["key"],
      message: `key: expected your Protomaps API key, as text (got ${got}).`,
    });
  } else if (key.trim() === "") {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["key"],
      message:
        "key: is empty. Give your Protomaps API key, or leave key: out when the page supplies it " +
        "(the protomaps-key attribute on <ml-map>, protomapsKey on the Astro components).",
    });
  } else if (/^[a-z][a-z0-9+.-]*:\/\/|[/?&=\s]/i.test(key)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["key"],
      message:
        "key: takes the key alone, not a URL: the basemap builds the tiles URL " +
        `(${PROTOMAPS_TILEJSON}?key=…) itself. A style URL is written in place of the whole block instead.`,
    });
  }
}

/**
 * The checks the shorthand gets, as zod issues relative to the value. Shared
 * by the schema refinement below and by anything that validates a value
 * outside a document.
 */
function checkShorthand(value: Record<string, unknown>, ctx: z.RefinementCtx): void {
  const allowed: readonly string[] = PROTOMAPS_BASEMAP_KEYS;
  const unknown = Object.keys(value).filter((key) => !allowed.includes(key) && !key.startsWith("x-"));
  const hasKey = value["key"] !== undefined;
  const hasPmtiles = value["pmtiles"] !== undefined;

  if (hasKey && hasPmtiles) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: [],
      message:
        "This Protomaps basemap has both key: and pmtiles:. Use key: for Protomaps' hosted tiles " +
        "(your Protomaps API key), or pmtiles: for a .pmtiles file — not both.",
    });
  }
  if (hasKey) checkKey(value["key"], ctx);
  // Neither is valid: the page may supply the key. The parser warns instead
  // (protomapsKeyWarning), and the element refuses the map when the page
  // has no key either.

  if (!hasPmtiles) {
    // Nothing more to check.
  } else if (typeof value["pmtiles"] !== "string") {
    ctx.addIssue({
      code: z.ZodIssueCode.invalid_type,
      expected: "string",
      received: Array.isArray(value["pmtiles"]) ? "array" : (typeof value["pmtiles"] as z.ZodParsedType),
      path: ["pmtiles"],
    });
  } else if (!isPmtilesReference(value["pmtiles"])) {
    const file = value["pmtiles"];
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["pmtiles"],
      message:
        `pmtiles: "${file}" is not a PMTiles file. Give the path or URL of a .pmtiles ` +
        "file (for example data/basemap.pmtiles), or a pmtiles:// URL." +
        (/\.mbtiles$/i.test(file.replace(/[?#].*$/, ""))
          ? " An .mbtiles file converts with `pmtiles convert in.mbtiles out.pmtiles`."
          : " A style URL is written in place of the whole block instead (mapStyle: https://…/style.json)."),
    });
  }

  for (const key of unknown) {
    const hint = suggest(key, PROTOMAPS_BASEMAP_KEYS);
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: [key],
      message:
        `Unknown key "${key}" in the Protomaps basemap` +
        (hint ? ` — did you mean "${hint}"?` : ".") +
        ` It takes ${PROTOMAPS_BASEMAP_KEYS.map((k) => `${k}:`).join(", ")}` +
        " (a MapLibre style object needs version:, sources: and layers:).",
    });
  }

  // Any case (`Dark`), as palette names are.
  const flavor = value["flavor"];
  const flavorName = typeof flavor === "string" ? flavor.toLowerCase() : flavor;
  if (flavor !== undefined && !(PROTOMAPS_FLAVORS as readonly unknown[]).includes(flavorName)) {
    ctx.addIssue({
      code: z.ZodIssueCode.invalid_enum_value,
      options: [...PROTOMAPS_FLAVORS],
      received: flavor as string,
      path: ["flavor"],
    });
  }
  const lang = value["lang"];
  if (lang !== undefined && !(PROTOMAPS_LANGUAGES as readonly unknown[]).includes(lang)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["lang"], message: unknownLanguageMessage(lang) });
  }
  for (const key of ["glyphs", "sprite"] as const) {
    if (value[key] !== undefined && typeof value[key] !== "string") {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [key],
        message: `${key}: expected a URL string.`,
      });
    }
  }
}

/**
 * The label language a `lang:` value most likely meant: the same code in
 * another case (`AR`, `zh-hans`), or a language tag's language (`es-MX` →
 * `es`, `zh-TW` → `zh-Hant`, `nb` → `no`) — never a code that is merely a
 * letter away: between two-letter codes that is noise ("xx" is not "ar").
 */
export function closestBasemapLanguage(value: string): string | undefined {
  const known: readonly string[] = PROTOMAPS_LANGUAGES;
  const tag = value.trim().replace(/_/g, "-").toLowerCase();
  const same = known.find((code) => code.toLowerCase() === tag);
  if (same) return same;
  if (tag === "zh" || tag.startsWith("zh-")) return /^zh-(hant|tw|hk|mo)\b/.test(tag) ? "zh-Hant" : "zh-Hans";
  const primary = tag.split("-")[0]!;
  const mapped = primary === "nb" || primary === "nn" ? "no" : primary;
  return known.includes(mapped) ? mapped : undefined;
}

/** The message for a `lang:` the basemap has no labels in. */
function unknownLanguageMessage(value: unknown): string {
  const close = typeof value === "string" ? closestBasemapLanguage(value) : undefined;
  return (
    `lang: ${JSON.stringify(value)} isn't a label language of the Protomaps basemap` +
    (close ? ` — did you mean "${close}"?` : ".") +
    ` It has ${PROTOMAPS_LANGUAGES.join(", ")}. Without lang:, labels follow the page's language when the basemap has it.`
  );
}

/**
 * The shorthand alone, for editors (JSON Schema) and documentation. Runtime
 * validation goes through {@link MapStyleSchema}, whose refinement gives the
 * plain-language messages.
 */
export const ProtomapsBasemapSchema = z
  .object({
    key: z
      .string()
      .optional()
      .describe(
        "A Protomaps API key: tiles from Protomaps' hosted API. Instead of pmtiles: (exactly one of the two; " +
          "leave both out when the page supplies the key)"
      ),
    pmtiles: z
      .string()
      .optional()
      .describe(
        "The .pmtiles file: a path (relative to the page), a URL, or pmtiles://…. Instead of key: (exactly one of the two)"
      ),
    flavor: z.enum(PROTOMAPS_FLAVORS).optional().describe("Color scheme (default light)"),
    lang: z
      .enum(PROTOMAPS_LANGUAGES)
      .optional()
      .describe("Label language (default: the page's language when the basemap has it, else en)"),
    glyphs: z
      .string()
      .optional()
      .describe("Glyph URL template ({fontstack}/{range}.pbf). Default: Protomaps' hosted fonts"),
    sprite: z.string().optional().describe("Sprite URL. Default: Protomaps' hosted sprite for the flavor"),
  })
  // Unknown keys are kept, so the refinement below can name them (a
  // stripping object would drop `flavour:` silently).
  .passthrough()
  .describe("A Protomaps basemap: Protomaps' hosted tiles (key:) or a .pmtiles file (pmtiles:)");

/**
 * `config.mapStyle` / `style.basemap`: a style URL, an inline style object,
 * or the Protomaps basemap shorthand — as an object, or as a string naming a
 * `.pmtiles` file, which parses to the object (see the file header for how
 * they are told apart).
 */
export const MapStyleSchema = z
  // The shorthand's option matches no inline style: with key: and pmtiles:
  // both optional, a style object would otherwise match it, and the
  // unknown-key walker would read its version:/sources:/layers: as typos.
  .union([z.string().url(), ProtomapsBasemapSchema.refine((value) => !isInlineStyle(value)), z.any()])
  .superRefine((value, ctx) => {
    if (isInlineStyle(value)) {
      const shorthand = (["key", "pmtiles"] as const).find((key) => key in value);
      if (shorthand) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message:
            `This basemap has both MapLibre style keys (version:, sources:, layers:) and ${shorthand}:. ` +
            "Use a style object, or the Protomaps basemap shorthand (key: or pmtiles:, flavor:, lang:), not both.",
        });
      }
      return;
    }
    if (isProtomapsBasemap(value)) checkShorthand(value as unknown as Record<string, unknown>, ctx);
  })
  // `mapStyle: data/nyc.pmtiles` is the shorthand with its defaults (light,
  // labels in the page's language): every reader downstream sees one form.
  .transform((value: unknown) => {
    if (isPmtilesBasemapString(value)) return { pmtiles: value.trim() };
    // `flavor: Dark` is `dark` (any case is accepted above).
    if (isProtomapsBasemap(value) && typeof value.flavor === "string" && value.flavor !== value.flavor.toLowerCase()) {
      return { ...value, flavor: value.flavor.toLowerCase() as ProtomapsFlavor };
    }
    return value;
  });

/**
 * The shorthand with the page's Protomaps key applied (ml-wvt): the key
 * the embedder supplies (`protomaps-key` on `<ml-map>`, `protomapsKey` on
 * the Astro components) replaces the document's `key:` — the page wins —
 * and fills in one a shorthand without `pmtiles:` leaves out. A `pmtiles:`
 * shorthand keeps its file (the page key is for maps on the hosted tiles),
 * so a site-wide key never breaks a map on a file. The rule that the
 * shorthand has exactly one of `key:`/`pmtiles:` is checked on the result
 * ({@link protomapsSourceMissing}).
 */
export function withPageProtomapsKey(
  spec: ProtomapsBasemap,
  pageKey: string | null | undefined
): ProtomapsBasemap {
  const key = typeof pageKey === "string" ? pageKey.trim() : "";
  if (key === "" || spec.pmtiles !== undefined) return spec;
  return { ...spec, key };
}

/**
 * The message for a shorthand that has neither `key:` nor `pmtiles:` once
 * the page's key is applied (the element's error card); `undefined` when it
 * has one. `name` is `mapStyle` (v1) or `basemap` (v2).
 */
export function protomapsSourceMissing(spec: ProtomapsBasemap, name = "mapStyle"): string | undefined {
  if (spec.key !== undefined || spec.pmtiles !== undefined) return undefined;
  return (
    `The Protomaps basemap (${name}:) has neither key: nor pmtiles:, and this page supplies no key. ` +
    "Add key: (your Protomaps API key, for Protomaps' hosted tiles) or pmtiles: (the path or URL of a " +
    ".pmtiles file) to it, or give the page the key: the protomaps-key attribute on <ml-map>, or " +
    "protomapsKey on the Astro components."
  );
}

/** Words of {@link protomapsKeyWarningMessage} that {@link isProtomapsKeyWarning} reads. */
const KEYLESS = "Protomaps basemap has neither key: nor pmtiles:, so it draws only on a page";

/**
 * The validation warning for a shorthand with neither `key:` nor `pmtiles:`
 * (`mlym validate`, the parser): valid where the page supplies the key,
 * refused anywhere else. `name` is `mapStyle` (v1) or `basemap` (v2).
 */
export function protomapsKeyWarningMessage(name: string): string {
  return (
    `${name}: this ${KEYLESS} that supplies the key — the protomaps-key attribute on <ml-map>, ` +
    "or protomapsKey on the Astro components. Anywhere else, add key: (your Protomaps API key, " +
    "for Protomaps' hosted tiles) or pmtiles: (the path or URL of a .pmtiles file)."
  );
}

/**
 * Whether a basemap value is a shorthand that needs the page's key: neither
 * `key:` nor `pmtiles:`, and no misspelling of either (that is an error
 * already, with its did-you-mean).
 */
export function needsPageProtomapsKey(value: unknown): boolean {
  if (!isProtomapsBasemap(value)) return false;
  const record = value as Record<string, unknown>;
  if (record["key"] !== undefined || record["pmtiles"] !== undefined) return false;
  const known: readonly string[] = PROTOMAPS_BASEMAP_KEYS;
  return !Object.keys(record).some((name) => !known.includes(name) && suggest(name, ["key", "pmtiles"]) !== undefined);
}

/** Whether a validation warning is {@link protomapsKeyWarningMessage}'s (an element drops it: it checks the rule itself). */
export function isProtomapsKeyWarning(warning: { message: string }): boolean {
  return warning.message.includes(KEYLESS);
}
