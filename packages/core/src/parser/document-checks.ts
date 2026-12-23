/**
 * @file Whole-document checks the schemas cannot express
 * @module @maplibre-yaml/core/parser/document-checks
 *
 * @description
 * Common authoring mistakes that validated silently and then
 * misbehaved (0.8.1 pass-2 check, ml-aot.46/.48/.51): a copied chapter that
 * kept its `id`, keys nested one level too deep under `config:`, a chapter
 * that shows a layer by a misspelled name, a `fitTo.source` typo, a CSV file
 * where GeoJSON is expected. Each needs the document as a whole (ids across
 * chapters, names across `layers:` and `sources:`), so they run after the
 * schema, on the materialized value, with the YAML document for positions.
 *
 * A duplicate chapter id is an error (the second chapter is unusable); a
 * duplicate layer id warns (the first layer is drawn, as in 0.8.0). The rest
 * are warnings: the document still renders, and some names (a basemap layer
 * in `layers.show`) can only be checked at runtime, so a reference warns only
 * when it is a near miss of a name the document declares.
 */

import type { Document, LineCounter } from "yaml";
import { positionForKey, positionForPath, type ValidationWarning } from "./validation-utils";
import { suggest, spellingVariantOf } from "../utils/suggest";
import { boundsOfPoints, swappedCenter as swappedPair } from "../utils/swapped-center";
import { toFlatBounds } from "../utils/bounds";
import { MapBlockSchema, MapConfigSchema } from "../schemas/map.schema";
import { isPmtilesBasemapString, needsPageProtomapsKey, PROTOMAPS_KEYLESS_MESSAGE } from "../schemas/basemap.schema";
import { ScrollytellingBlockSchema } from "../schemas/scrollytelling.schema";
import { DEFAULT_STRINGS, STRINGS_PREFIX } from "../i18n/strings";
import { localeOrigin } from "./normalize";

/** An error a check found (same shape as the parser's ParseError). */
export interface DocumentCheckError {
  path: string;
  message: string;
  line?: number;
  column?: number;
}

export interface DocumentCheckResult {
  errors: DocumentCheckError[];
  warnings: ValidationWarning[];
}

/** Positions, when the value came from YAML text (absent for value entry points). */
interface Positions {
  doc: Document;
  lineCounter: LineCounter;
}

/**
 * MapLibre `MapOptions` across the supported majors (4, 5, 6 through 6.18),
 * read from each release's type declarations. The map `config:` passes these
 * through to the `Map` constructor, so they are never "unknown". Plus
 * `customAttribution` (maplibre-gl 3's spelling, still honoured by the
 * renderer). `globalState` (6.14) and `transformStyle` (6.16, a function, so
 * only a JS host's config object carries it) are MapLibre's; `globalState`
 * draws its own warning, since `state:` is where a document declares it.
 */
export const MAPLIBRE_MAP_OPTIONS: ReadonlySet<string> = new Set([
  "anisotropicFilterPitch", "antialias", "aroundCenter", "attributionControl", "bearing",
  "bearingSnap", "bounds", "boxZoom", "cancelPendingTileRequestsWhileZooming",
  "canvasContextAttributes", "center", "centerClampedToGround", "clickTolerance",
  "collectResourceTiming", "container", "cooperativeGestures", "crossSourceCollisions",
  "doubleClickZoom", "dragPan", "dragRotate", "elevation", "experimentalZoomLevelsToOverscale",
  "fadeDuration", "failIfMajorPerformanceCaveat", "fitBoundsOptions", "globalState", "hash",
  "interactive", "keyboard", "locale", "localIdeographFontFamily", "logoPosition", "maplibreLogo",
  "maxBounds", "maxCanvasSize", "maxPitch", "maxTileCacheSize", "maxTileCacheZoomLevels", "maxZoom",
  "minPitch", "minZoom", "pitch", "pitchSpeed", "pitchWithRotate", "pixelRatio",
  "preserveDrawingBuffer", "reduceMotion", "refreshExpiredTiles", "renderWorldCopies", "roll",
  "rollEnabled", "rotateSpeed", "scrollZoom", "style", "terrainSkirtLength", "touchPitch",
  "touchZoomRotate", "trackResize", "transformCameraUpdate", "transformConstrain",
  "transformRequest", "transformStyle", "validateStyle", "zoom", "zoomLevelsToOverscale", "zoomSnap",
  "customAttribution",
]);

/**
 * The `MapOptions` that take a function: a document cannot express one, and
 * MapLibre calls the value as it is (`transformStyle: "x"` throws at style
 * load). The parser warns ({@link mapOptionsWarnings}) and the renderer drops
 * a non-function value before the constructor.
 */
export const MAPLIBRE_FUNCTION_OPTIONS: ReadonlySet<string> = new Set([
  "transformStyle", "transformRequest", "transformCameraUpdate", "transformConstrain",
]);

/**
 * Map options a document writes that MapLibre would read differently from
 * what the author meant (v1 `config`, v2 `runtime.map`, ml-vwz):
 *
 * - `globalState`: a `MapOptions` key (6.14), so not unknown — but a document
 *   declares its global state under `state:`, and the renderer hands THOSE
 *   defaults to the constructor (6.14+) or `setGlobalStateProperty`. A second
 *   copy would be a second source of truth, so the renderer drops it and the
 *   author is told where it belongs.
 * - a function-typed option ({@link MAPLIBRE_FUNCTION_OPTIONS}) with a value
 *   that is not a function (always, from YAML): dropped by the renderer.
 *
 * @param mapOptions - the options table (`config`, or `runtime.map`).
 * @param path - where the table sits, e.g. `["config"]`.
 */
export function mapOptionsWarnings(
  mapOptions: unknown,
  path: (string | number)[],
  positions?: Positions
): ValidationWarning[] {
  if (!isObject(mapOptions)) return [];
  const where = path.join(".");
  const warnings: ValidationWarning[] = [];
  if ("globalState" in mapOptions) {
    warnings.push({
      path: `${where}.globalState`,
      message:
        `globalState under ${where}: is not read; a document declares its global state at the ` +
        `top level as \`state: { key: { default: value } }\`. Move the keys there.`,
      ...atKey(positions, path, "globalState"),
      onPage: true,
    });
  }
  for (const key of MAPLIBRE_FUNCTION_OPTIONS) {
    if (!(key in mapOptions) || typeof mapOptions[key] === "function") continue;
    warnings.push({
      path: `${where}.${key}`,
      message:
        `${key} takes a function, which a document cannot express, so this value is ignored. ` +
        `Set it from JS on the map, or through the host's config object.`,
      ...atKey(positions, path, key),
    });
  }
  return warnings;
}

/** Keys the map `config:` schema itself lists. */
function configKeys(): string[] {
  return Object.keys((MapConfigSchema as any)._def.shape());
}

/** Keys of a block schema's root, i.e. siblings of `config:`. */
function rootKeysOf(schema: unknown): string[] {
  return Object.keys((schema as any)._def.shape());
}

/**
 * Document-root keys that do nothing when nested under `config:`. Built from
 * the block schemas (so a new root key is covered automatically), minus keys
 * that are also map options (`style`, `bounds` …) and the block's identity.
 */
export function misplacedRootKeys(kind: "map" | "scrollytelling"): Set<string> {
  const config = new Set([...configKeys(), ...MAPLIBRE_MAP_OPTIONS]);
  const keys = new Set<string>();
  for (const key of [...rootKeysOf(MapBlockSchema), ...rootKeysOf(ScrollytellingBlockSchema)]) {
    if (key === "type" || key === "id" || key === "config" || key === "className") continue;
    if (config.has(key)) continue;
    keys.add(key);
  }
  // Story-only keys belong at a story's root; in a map they are just unknown.
  if (kind === "map") {
    for (const key of rootKeysOf(ScrollytellingBlockSchema)) {
      if (!rootKeysOf(MapBlockSchema).includes(key)) keys.delete(key);
    }
  }
  return keys;
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v);

function at(pos: Positions | undefined, path: (string | number)[]) {
  const p = pos ? positionForPath(pos.doc, pos.lineCounter, path) : undefined;
  return p ? { line: p.line, column: p.column } : {};
}

function atKey(pos: Positions | undefined, objectPath: (string | number)[], key: string) {
  const p = pos ? positionForKey(pos.doc, pos.lineCounter, objectPath, key) : undefined;
  return p ? { line: p.line, column: p.column } : {};
}

/**
 * A `locale:` table's maplibre-yaml keys (`maplibre-yaml.*`) that the
 * library has no string for: a typo would silently leave the English text.
 * MapLibre's own keys are not checked here (MapLibre owns that list).
 *
 * @param locale - the table (v1 `config.locale`, v2 `runtime.map.locale`).
 * @param path - where the table sits, e.g. `["config", "locale"]`.
 */
export function checkLocaleKeys(
  locale: unknown,
  path: (string | number)[],
  positions?: Positions
): ValidationWarning[] {
  if (!isObject(locale)) return [];
  const known = Object.keys(DEFAULT_STRINGS);
  const warnings: ValidationWarning[] = [];
  for (const key of Object.keys(locale)) {
    if (!key.startsWith(STRINGS_PREFIX) || known.includes(key)) continue;
    const hint = suggest(key, known);
    // Positioned at the authored spelling, nested or dotted (normalize.ts).
    const authored = localeOrigin(locale, key);
    warnings.push({
      path: [...path, key].join("."),
      message:
        `"${key}" is not a maplibre-yaml string, so this translation is never shown.` +
        (hint ? ` Did you mean "${hint}"?` : " The docs list every key (Accessibility & languages)."),
      ...atKey(positions, [...path, ...authored.slice(0, -1)], authored[authored.length - 1]!),
      ...(hint ? { suggestion: hint } : {}),
      // The page shows the untranslated text with no reason otherwise: an
      // author hint on the map too (dev-only), not only the console.
      onPage: true,
    });
  }
  return warnings;
}

/** `Chapter 3 ("bridge")` — chapters counted from 1, named by id. */
export function chapterLabel(chapters: unknown, index: number): string {
  const chapter = Array.isArray(chapters) ? chapters[index] : undefined;
  const id = isObject(chapter) && typeof chapter["id"] === "string" ? chapter["id"] : undefined;
  return `Chapter ${index + 1}${id ? ` ("${id}")` : ""}`;
}

/** A near miss of one of `names`: edit distance, or one name inside the other. */
function nearMiss(input: string, names: string[]): string | undefined {
  const close = suggest(input, names);
  if (close) return close;
  const lower = input.toLowerCase();
  const contained = names.filter((n) => {
    const m = n.toLowerCase();
    return n !== input && Math.min(m.length, lower.length) >= 3 && (lower.includes(m) || m.includes(lower));
  });
  return contained.length === 1 ? contained[0] : undefined;
}

/**
 * Duplicate `id`s in an array of objects, one finding on every repeat.
 *
 * @remarks
 * A repeated chapter id is an error: the story cannot tell the chapters
 * apart (the copy flies to the original's camera, its rail dot jumps back).
 * A repeated layer id is a warning: 0.8.0 rendered such a document with the
 * first layer drawn and the repeat failing on its own, and documents pinned
 * to `@0.8` (or an `astro build`) must not start failing outright in a
 * patch. The renderer skips the repeat and says so on the map.
 */
function duplicateIds(
  items: unknown,
  arrayPath: (string | number)[],
  noun: "chapter" | "layer",
  pos: Positions | undefined,
  out: { errors: DocumentCheckError[]; warnings: ValidationWarning[] }
): void {
  if (!Array.isArray(items)) return;
  const first = new Map<string, number>();
  items.forEach((item, index) => {
    if (!isObject(item) || typeof item["id"] !== "string") return;
    const id = item["id"];
    const earlier = first.get(id);
    if (earlier === undefined) {
      first.set(id, index);
      return;
    }
    const here = at(pos, [...arrayPath, index, "id"]);
    const there = at(pos, [...arrayPath, earlier, "id"]);
    const where =
      here.line !== undefined && there.line !== undefined
        ? `lines ${there.line} and ${here.line}`
        : `${noun}s ${earlier + 1} and ${index + 1}`;
    const path = [...arrayPath, index, "id"].join(".");
    if (noun === "layer") {
      out.warnings.push({
        path,
        message:
          `Two layers have id "${id}" (${where}): the first one is drawn and this one is ` +
          `skipped. Give each layer its own id.`,
        ...here,
      });
      return;
    }
    out.errors.push({
      path,
      message: `Two ${noun}s have id "${id}" (${where}). Each ${noun} needs its own id: rename this one.`,
      ...here,
    });
  });
}

/** Whether a URL/path names a CSV file (a file name or a sheet's CSV export). */
export function looksLikeCsv(url: string): boolean {
  return (
    /\.csv(?:[?#]|$)/i.test(url) ||
    /[?&](?:output|format)=csv\b/i.test(url) ||
    /[?&]tqx=out:csv\b/i.test(url)
  );
}

/** Warn on CSV `url:`/`data:` in one source object. */
function csvSource(
  source: unknown,
  path: (string | number)[],
  pos: Positions | undefined,
  warnings: ValidationWarning[]
): void {
  if (!isObject(source)) return;
  for (const key of ["url", "data"] as const) {
    const value = source[key];
    if (typeof value !== "string" || !looksLikeCsv(value)) continue;
    warnings.push({
      path: [...path, key].join("."),
      message:
        `"${value}" is a CSV file. maplibre-yaml reads GeoJSON, not CSV, so layers using it ` +
        `get no data. Convert the table to GeoJSON (geojson.io, QGIS, or a ` +
        `spreadsheet's GeoJSON export) and point ${key}: at the .geojson file.`,
      ...at(pos, [...path, key]),
    });
  }
}

/** The highest latitude a web map shows (Web Mercator's limit). */
const MAX_MAP_LATITUDE = 85.06;

type Point = [number, number];

const isPair = (v: unknown): v is Point =>
  Array.isArray(v) &&
  v.length >= 2 &&
  typeof v[0] === "number" &&
  typeof v[1] === "number" &&
  Number.isFinite(v[0]) &&
  Number.isFinite(v[1]);

/** Every [x, y] position in an inline GeoJSON value (bounded, for huge data). */
function geojsonPoints(value: unknown, out: Point[], limit = 5000): void {
  if (out.length >= limit) return;
  if (isPair(value)) {
    out.push([value[0], value[1]]);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) geojsonPoints(item, out, limit);
    return;
  }
  if (!isObject(value)) return;
  if ("coordinates" in value) geojsonPoints(value["coordinates"], out, limit);
  if ("geometry" in value) geojsonPoints(value["geometry"], out, limit);
  if (Array.isArray(value["features"])) geojsonPoints(value["features"], out, limit);
  if (Array.isArray(value["geometries"])) geojsonPoints(value["geometries"], out, limit);
}

/** The document's own places: inline data, markers, and the given centers. */
function referencePoints(value: Record<string, unknown>): Point[] {
  const points: Point[] = [];
  const sources = isObject(value["sources"]) ? value["sources"] : {};
  for (const source of Object.values(sources)) {
    if (isObject(source) && isObject(source["data"])) geojsonPoints(source["data"], points);
  }
  for (const layer of Array.isArray(value["layers"]) ? value["layers"] : []) {
    const source = isObject(layer) ? layer["source"] : undefined;
    if (isObject(source) && isObject(source["data"])) geojsonPoints(source["data"], points);
  }
  for (const marker of Array.isArray(value["markers"]) ? value["markers"] : []) {
    if (isObject(marker) && isPair(marker["at"])) points.push([marker["at"][0], marker["at"][1]]);
  }
  // Plausible positions only: a pair that is itself out of range says nothing.
  return points.filter(([x, y]) => Math.abs(x) <= 180 && Math.abs(y) <= 90);
}

/**
 * A center written [latitude, longitude] -- the order map sites show -- puts
 * the map thousands of kilometres from its data, with nothing to say why
 * (ml-aot.65). Flag it when the swapped pair lands on the document's own
 * places and the written one is far off them (the shared rule in
 * utils/swapped-center: chapters merely far apart never count, ml-aot.71);
 * and flag a latitude past what a web map shows (±85), which can only be a
 * mistake.
 */
function swappedCenter(
  center: unknown,
  references: Point[],
  owner: string
): string | undefined {
  if (!isPair(center)) return undefined;
  const [lng, lat] = center;
  const written = `[${lng}, ${lat}]`;
  if (references.length > 0) {
    if (swappedPair(center, boundsOfPoints(references), references)) {
      return (
        `${owner} is ${written} — coordinates are [longitude, latitude]; ` +
        `did you mean [${lat}, ${lng}]?`
      );
    }
  }
  if (Math.abs(lat) > MAX_MAP_LATITUDE && Math.abs(lat) <= 90) {
    return (
      `${owner} is ${written}: a latitude of ${lat} is beyond what the map can show ` +
      `(about ±85). Coordinates are [longitude, latitude]` +
      (Math.abs(lng) <= MAX_MAP_LATITUDE ? `; did you mean [${lat}, ${lng}]?` : ".")
    );
  }
  return undefined;
}

/**
 * Run every whole-document check on a v1 map block or a scrollytelling block.
 *
 * @param value - The materialized document (after sugar expansion).
 * @param kind - Which block it is.
 * @param positions - The YAML document and line counter, when the value came
 *   from YAML text; omitted, messages count items instead of quoting lines.
 * @param existing - Errors and warnings already collected, so one mistake is
 *   reported once (ml-aot.63): a `centre:` typo that is already THE error is
 *   not reported again as an unknown config key.
 */
export function checkDocument(
  value: unknown,
  kind: "map" | "scrollytelling",
  positions?: Positions,
  existing: ReadonlyArray<{ path: string }> = []
): DocumentCheckResult {
  const errors: DocumentCheckError[] = [];
  const warnings: ValidationWarning[] = [];
  if (!isObject(value)) return { errors, warnings };

  const already = new Set(existing.map((w) => w.path));
  const layers = Array.isArray(value["layers"]) ? value["layers"] : [];
  const layerIds = layers
    .map((l) => (isObject(l) && typeof l["id"] === "string" ? l["id"] : undefined))
    .filter((id): id is string => id !== undefined);
  const sources = isObject(value["sources"]) ? value["sources"] : {};
  const sourceNames = Object.keys(sources);

  // ml-aot.46 — duplicate ids (layers warn, chapters fail; see duplicateIds).
  duplicateIds(value["layers"], ["layers"], "layer", positions, { errors, warnings });
  if (kind === "scrollytelling") {
    duplicateIds(value["chapters"], ["chapters"], "chapter", positions, { errors, warnings });
    // A story's basemap string naming a .pmtiles file (maps get this note
    // with their other basemap checks).
    const note = pmtilesBasemapNote(value, 1, positions);
    if (note && !already.has(note.path)) warnings.push(note);
    const keyless = protomapsKeyWarning(value, 1, positions);
    if (keyless && !already.has(keyless.path)) warnings.push(keyless);
  }

  // ml-aot.48 — keys under config: that belong at the root, and keys no one reads.
  const config = value["config"];
  if (isObject(config)) {
    const misplaced = misplacedRootKeys(kind);
    const known = [...configKeys(), ...MAPLIBRE_MAP_OPTIONS];
    // ml-vwz — `globalState` (state: is the place) and a function-typed option.
    const optionWarnings = mapOptionsWarnings(config, ["config"], positions);
    warnings.push(...optionWarnings);
    const warned = new Set(optionWarnings.map((w) => w.path));
    for (const key of Object.keys(config)) {
      const path = `config.${key}`;
      if (already.has(path) || warned.has(path) || key.startsWith("x-")) continue;
      if (misplaced.has(key)) {
        warnings.push({
          path,
          message:
            `"${key}" belongs at the top level, next to config:, not inside it. Move it ` +
            `out of config: (indent it like config:); inside config: it does nothing.`,
          ...atKey(positions, ["config"], key),
          onPage: true,
        });
        continue;
      }
      if (known.includes(key)) continue;
      const hint = spellingVariantOf(key, known) ?? suggest(key, known);
      warnings.push({
        path,
        message:
          `Unknown key "${key}" in config: it is not a map option maplibre-yaml or ` +
          `MapLibre knows, so it does nothing.` +
          (hint ? ` Did you mean "${hint}"?` : ""),
        ...atKey(positions, ["config"], key),
        ...(hint ? { suggestion: hint } : {}),
      });
    }

    // 0.9 — a `maplibre-yaml.*` string key the library doesn't have.
    warnings.push(...checkLocaleKeys(config["locale"], ["config", "locale"], positions));

    // ml-aot.51 — fitTo names a source the document does not declare.
    // `fitTo: name` is shorthand for `fitTo: { source: name }`.
    const fitTo = config["fitTo"];
    const fitName = typeof fitTo === "string" ? fitTo : isObject(fitTo) ? fitTo["source"] : undefined;
    if (typeof fitName === "string" && !sourceNames.includes(fitName)) {
      const name = fitName;
      const hint = nearMiss(name, sourceNames);
      warnings.push({
        path: "config.fitTo.source",
        message:
          `fitTo.source "${name}" is not a source declared under sources:` +
          (sourceNames.length > 0 ? ` (${sourceNames.join(", ")})` : " (there are none)") +
          `, so the map keeps its center and zoom.` +
          (hint ? ` Did you mean "${hint}"?` : ""),
        ...at(positions, typeof fitTo === "string" ? ["config", "fitTo"] : ["config", "fitTo", "source"]),
        ...(hint ? { suggestion: hint } : {}),
      });
    }
  }

  // ml-aot.65 — a center written [latitude, longitude].
  const places = referencePoints(value);
  const chapterList = kind === "scrollytelling" && Array.isArray(value["chapters"]) ? value["chapters"] : [];
  const chapterCenters = chapterList.map((c) => (isObject(c) && isPair(c["center"]) ? (c["center"] as Point) : undefined));
  const configCenter = isObject(config) && isPair(config["center"]) ? (config["center"] as Point) : undefined;
  if (configCenter && !already.has("config.center")) {
    const refs = [...places, ...chapterCenters.filter((c): c is Point => c !== undefined)];
    const problem = swappedCenter(configCenter, refs, "center");
    if (problem) {
      warnings.push({ path: "config.center", message: problem, ...at(positions, ["config", "center"]), onPage: true });
    }
  }
  chapterCenters.forEach((center, ci) => {
    if (!center || already.has(`chapters.${ci}.center`)) return;
    const refs = [
      ...places,
      ...(configCenter ? [configCenter] : []),
      ...chapterCenters.filter((c, j): c is Point => c !== undefined && j !== ci),
    ];
    const problem = swappedCenter(center, refs, `${chapterLabel(chapterList, ci)} center`);
    if (problem) {
      warnings.push({
        path: `chapters.${ci}.center`,
        message: problem,
        ...at(positions, ["chapters", ci, "center"]),
        onPage: true,
      });
    }
  });

  // ml-aot.76 — bounds written [latitude, longitude] whose numbers are in
  // range either way (out-of-range ones fail the schema with the same
  // did-you-mean): flagged by the center rule, on the middle of the box.
  const rawBounds = isObject(config) ? config["bounds"] : undefined;
  const flat = toFlatBounds(rawBounds);
  if (flat && !already.has("config.bounds")) {
    const refs = [
      ...places,
      ...(configCenter ? [configCenter] : []),
      ...chapterCenters.filter((c): c is Point => c !== undefined),
    ];
    const [w, s, e, n] = flat;
    const middle: Point = [(w + e) / 2, (s + n) / 2];
    if (refs.length > 0 && swappedPair(middle, boundsOfPoints(refs), refs)) {
      const corners = Array.isArray(rawBounds) && rawBounds.length === 2;
      const written = corners ? `[[${w}, ${s}], [${e}, ${n}]]` : `[${w}, ${s}, ${e}, ${n}]`;
      const meant = corners ? `[[${s}, ${w}], [${n}, ${e}]]` : `[${s}, ${w}, ${n}, ${e}]`;
      warnings.push({
        path: "config.bounds",
        message:
          `bounds is ${written}, far from this map's places, but it lands on them with ` +
          `latitude and longitude swapped. Bounds are [west, south, east, north] (or ` +
          `[[west, south], [east, north]]), longitude first: did you mean ${meant}?`,
        ...at(positions, ["config", "bounds"]),
        onPage: true,
      });
    }
  }

  // ml-aot.51 — CSV where GeoJSON is expected.
  for (const name of sourceNames) csvSource(sources[name], ["sources", name], positions, warnings);
  layers.forEach((layer, index) => {
    if (isObject(layer)) csvSource(layer["source"], ["layers", index, "source"], positions, warnings);
  });

  // ml-aot.51 — chapter layer references that miss a document layer by a little.
  if (kind === "scrollytelling" && Array.isArray(value["chapters"]) && layerIds.length > 0) {
    const chapters = value["chapters"];
    chapters.forEach((chapter, ci) => {
      if (!isObject(chapter)) return;
      const label = chapterLabel(chapters, ci);
      const toggles = chapter["layers"];
      if (isObject(toggles)) {
        for (const verb of ["show", "hide"] as const) {
          const names = toggles[verb];
          if (!Array.isArray(names)) continue;
          names.forEach((name, ni) => {
            if (typeof name !== "string" || layerIds.includes(name)) return;
            const hint = nearMiss(name, layerIds);
            if (!hint) return;
            const path = ["chapters", ci, "layers", verb, ni];
            warnings.push({
              path: path.join("."),
              message:
                `${label} ${verb}s layer "${name}", which is not a layer in this document. ` +
                `Did you mean "${hint}"? (If it is a basemap layer, ignore this.)`,
              ...at(positions, path),
              suggestion: hint,
            });
          });
        }
      }
      for (const phase of ["onChapterEnter", "onChapterExit"] as const) {
        const actions = chapter[phase];
        if (!Array.isArray(actions)) continue;
        actions.forEach((action, ai) => {
          if (!isObject(action) || typeof action["layer"] !== "string") return;
          const name = action["layer"];
          if (layerIds.includes(name)) return;
          const hint = nearMiss(name, layerIds);
          if (!hint) return;
          const path = ["chapters", ci, phase, ai, "layer"];
          const verb = typeof action["action"] === "string" ? action["action"] : "This action";
          warnings.push({
            path: path.join("."),
            message:
              `${label} ${verb} names layer "${name}", which is not a layer in this document. ` +
              `Did you mean "${hint}"? (If it is a basemap layer, ignore this.)`,
            ...at(positions, path),
            suggestion: hint,
          });
        });
      }
    });
  }

  return { errors, warnings };
}

/**
 * A basemap written as a string naming a `.pmtiles` file (`mapStyle:
 * data/nyc.pmtiles`): valid — it is the Protomaps basemap shorthand with its
 * defaults — and explained, since it reads like a style URL. A `note`, never
 * promoted to an error under `--strict`.
 *
 * @param version - 1 (`config.mapStyle`, maps and stories) or 2 (`style.basemap`).
 */
export function pmtilesBasemapNote(
  value: unknown,
  version: 1 | 2,
  positions?: Positions
): ValidationWarning | undefined {
  if (!isObject(value)) return undefined;
  const parentKey = version === 2 ? "style" : "config";
  const parent = value[parentKey];
  const key = version === 2 ? "basemap" : "mapStyle";
  if (!isObject(parent) || !isPmtilesBasemapString(parent[key])) return undefined;
  const file = String(parent[key]).trim();
  return {
    path: `${parentKey}.${key}`,
    message:
      `${key}: "${file}" names a .pmtiles file, so it is read as a Protomaps basemap (the light ` +
      `flavor, labels in the page's language). To choose a flavor or a language, write it as ` +
      `${key}: { pmtiles: ${file}, flavor: dark, lang: es }.`,
    kind: "note",
    ...atKey(positions, [parentKey], key),
  };
}

/**
 * A Protomaps basemap with neither `key:` nor `pmtiles:` (ml-wvt): valid on
 * a page that supplies the key (`protomaps-key` on `<ml-map>`,
 * `protomapsKey` on the Astro components), which keeps the key out of
 * shared YAML — so a note (never promoted under `--strict`), not an error. The renderer checks the rule
 * again once the page's key is applied, and without one the map gets the
 * same words as its notice.
 *
 * @param version - 1 (`config.mapStyle`, maps and stories) or 2 (`style.basemap`).
 */
export function protomapsKeyWarning(
  value: unknown,
  version: 1 | 2,
  positions?: Positions
): ValidationWarning | undefined {
  if (!isObject(value)) return undefined;
  const parentKey = version === 2 ? "style" : "config";
  const parent = value[parentKey];
  const key = version === 2 ? "basemap" : "mapStyle";
  if (!isObject(parent) || !needsPageProtomapsKey(parent[key])) return undefined;
  return {
    path: `${parentKey}.${key}`,
    message: PROTOMAPS_KEYLESS_MESSAGE,
    // A note: never promoted under `mlym validate --strict` (CI), since a
    // document that leaves the key to the page is deliberate.
    kind: "note",
    ...atKey(positions, [parentKey], key),
  };
}

/**
 * A standalone map with no basemap (ml-aot.97). The schema keeps it optional
 * because the Astro builders can inherit `defaultMapStyle`, but `<ml-map>`
 * has nothing to inherit and refuses the map with an error card; validation
 * says the same, as a warning (it is not wrong under the Astro builders).
 *
 * @param version - 1 (`config.mapStyle`) or 2 (`style.basemap`).
 */
export function missingBasemapWarning(
  value: unknown,
  version: 1 | 2,
  positions?: Positions
): ValidationWarning | undefined {
  if (!isObject(value)) return undefined;
  const parent = version === 2 ? value["style"] : value["config"];
  if (!isObject(parent)) return undefined;
  const key = version === 2 ? "basemap" : "mapStyle";
  if (parent[key]) return undefined;
  const path = version === 2 ? ["style"] : ["config"];
  return {
    path: [...path, key].join("."),
    message:
      `No ${key}: this map has no basemap. <ml-map> needs one and shows an error instead of the ` +
      `map; add ${key}: "https://demotiles.maplibre.org/style.json" (or another style URL) under ` +
      `${path[0]}:. Only the Astro builders can fill it in from a site-wide defaultMapStyle.`,
    ...atKey(positions, [], path[0]!),
  };
}
