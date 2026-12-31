/**
 * @file Project the model's style half into a spec-valid style.json
 * @module @maplibre-yaml/core/emitter
 *
 * @description
 * The export guarantee, implemented: everything under the model's style half
 * contributes to `style.json`, and nothing under its runtime half does.
 *
 * **This is a projection, not a strip.** The requirement reads from the
 * author's side — "`runtime:` is dropped" — but the implementation inverts it
 * and copies only what it recognizes. That inversion is what makes emit
 * fail-closed structurally rather than by a post-check: you cannot leak a key
 * you never copied. It also means the projection never recurses into an opaque
 * data payload, so a GeoJSON feature whose properties happen to include
 * `runtime` or `x-notes` survives untouched — those are author data, not
 * document structure.
 *
 * **No schema walk.** An earlier design had this reusing a visitor extracted
 * from the validator's schema-guided descent. That turned out unnecessary: the
 * validator walks the schema because it needs to know which keys the schema
 * *names*, whereas the model already carries the split — `layer.spec` and
 * `source.spec` are the partitioned result. Rediscovering the boundary here
 * would be a second implementation of it, and two implementations of one
 * boundary is how they drift.
 */

import { classifyRecordOf, isPending } from "../classify/record";
import type { MapModel, LayerModel } from "../model/types";
import type { EmitAsset, EmitImageRef } from "./assets";
import { DOCUMENT_SPRITE_ID, declareDocumentSprite } from "./assets";
import { exportClasses } from "../export";
import type { ExportClassDefinition } from "../export";
import { LAYER_RUNTIME_KEYS, SOURCE_RUNTIME_KEYS } from "../model/normalize";
import { sanitizeSourcesAttribution } from "../utils/attribution";
import { lowerEffectLayer, lightingWarning, screenEmitWarning } from "./lower-effects";
import { lowerLight } from "./lower-light";
import { fillTimeTemplates } from "./modes";
import { lowerSourceFormat, PMTILES_ON_EMIT, type EmitDataRef } from "./lower-formats";
import {
  GRID_SOURCES_METADATA_KEY,
  isGridSource,
  flowLayerWarning,
  layerOverGridWarning,
  lowerGridSource,
} from "./lower-grid";
import { lowerTilesLayer, lowerTilesSource, TILES_SOURCES_METADATA_KEY } from "./lower-3d-tiles";
import { isTilesSource } from "../schemas/source.schema";
import { isProtomapsBasemap, PROTOMAPS_KEY_PLACEHOLDER, PROTOMAPS_TILEJSON } from "../schemas/basemap.schema";
import { needsFeatureIds, withGeneratedIds } from "../interactions/feature-ids";
import { METADATA_KEY_DESCRIPTION } from "../brand";

/**
 * Sanitize every `sources.*.attribution` in an emitted style, in place on the
 * given sources map, warning (`contract`) for each one whose content was
 * stripped.
 *
 * @remarks
 * An emitted style.json is rendered by whatever maplibre-gl the consumer
 * runs, and every release up to 6.4.0 renders attribution through a
 * bypassable sanitizer (GHSA-jrc7-96c5-q579). So the artifact carries only
 * what the live renderer would show: text and http(s)/mailto links (see
 * utils/attribution.ts). A `contract` warning, not `lossy` — the attribution
 * is still there, minus markup no consumer could safely render.
 */
export function sanitizeEmittedAttribution(
  sources: Record<string, unknown>,
  warnings: EmitWarning[],
  origin: "document" | "basemap" | "grid" = "document",
  pathPrefix = "sources"
): Record<string, unknown> {
  const label =
    origin === "basemap" ? "Basemap source" : origin === "grid" ? "Grid source" : "Source";
  const cleaned = sanitizeSourcesAttribution(sources, (id) => {
    warnings.push({
      path: `${pathPrefix}.${id}.attribution`,
      kind: "contract",
      message:
        `${label} "${id}" attribution ` +
        "contained markup other than text and http(s)/mailto links; it was " +
        "escaped or removed, because maplibre-gl renders attribution as HTML.",
    });
  }) as Record<string, unknown>;
  return cleaned;
}

/** How unrepresentable content is handled. */
export type EmitMode = "strict" | "with-fallbacks";

/**
 * Why a piece of the document is not in the emitted style.
 *
 * @remarks
 * The distinction decides what `--strict` does. Dropping `runtime:` content is
 * the *contract* — it is what emit means, and erroring on it would reject
 * essentially every real document, including the reference one in this repo's
 * own plan. A `lossy` warning is different: something the author asked for
 * could not be represented, and its absence changes what the map shows.
 */
export type EmitWarningKind = "contract" | "lossy";

export interface EmitWarning {
  /** Dotted path into the emitted style, where one applies. */
  path: string;
  message: string;
  kind: EmitWarningKind;
  /**
   * The registered construct this warning is about (`layer.interactive`,
   * `controls`, `x-*`), when the warning is registry-driven. Machine-readable
   * — consumers should key on this, not parse `message`.
   */
  construct?: string;
  /** The construct's declared export class, when registry-driven. */
  exportClass?: "exports" | "exports-with-fallback" | "no-export";
}

/** Where a document layer wants to sit, by id. */
export interface LayerPlacement {
  id: string;
  /** Layer id this one is inserted ahead of; may name a basemap layer. */
  before?: string;
}

/** How {@link projectStyle} words what depends on the caller. */
export interface ProjectStyleOptions {
  /**
   * The caller writes a Protomaps basemap's `key:` into the style
   * (`resolveBasemap`'s `includeProtomapsKey`, `mlym emit --include-key`;
   * ml-wvt): the warning then says the style carries it. Default: the
   * placeholder's warning.
   */
  includeProtomapsKey?: boolean;
  /**
   * Write a `provider: google` 3D Tiles source's `key:` into the style's
   * metadata (`mlym emit --include-key`, which covers every provider's key;
   * ml-3mwb.7.17). Default: the `YOUR_GOOGLE_MAPS_KEY` placeholder.
   */
  includeGoogleMapsKey?: boolean;
}

export interface EmitResult {
  style: Record<string, unknown>;
  warnings: EmitWarning[];
  /**
   * Generated raster-asset descriptors (marker pins, pattern tiles) the
   * style's sprite references. Core describes; the CLI rasterizes and writes
   * them beside the style (KTD3). Absent when the document generates none.
   */
  assets?: EmitAsset[];
  /**
   * Fetch-at-emit image refs (`images:`, marker icons — U6). Core describes;
   * the CLI fetches each URL at compile time and merges the image into the
   * document sprite next to the generated assets. Absent when the document
   * declares none.
   */
  images?: EmitImageRef[];
  /**
   * FlatGeobuf / GeoParquet sources to convert (ml-cnv.3/.4). Core emits each as an empty
   * GeoJSON source and describes the file here; the CLI reads it and inlines
   * the features (`mlym emit`). A direct caller holds the same obligation.
   * Absent when the document has none.
   */
  data?: EmitDataRef[];
  /**
   * Placement intent for the document's own layers.
   *
   * @remarks
   * Carried alongside the style rather than resolved into it, because `before`
   * may name a layer the basemap supplies — which does not exist until the
   * merge step. Ordering therefore resolves once, at whichever point the whole
   * layer list is known: here when there is no basemap, at the merge otherwise.
   */
  placements: LayerPlacement[];
}

export class EmitError extends Error {
  readonly warnings: EmitWarning[];
  constructor(message: string, warnings: EmitWarning[] = []) {
    super(message);
    this.name = "EmitError";
    this.warnings = warnings;
  }
}

/** Keys that must never appear in emitted output, checked as an invariant. */
const FORBIDDEN_PREFIXES = ["x-"] as const;
const FORBIDDEN_KEYS = ["runtime"] as const;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Apply the layer transforms the style spec requires.
 *
 * @remarks
 * Three model keys contribute to `style.json` by transformation rather than by
 * passthrough, which is why R1 is a *contribution* claim and not an identity
 * one. `visible` becomes `layout.visibility`; `before` is consumed as ordering
 * (handled by the caller, which needs the whole layer list); `$ref` was already
 * resolved at parse.
 */
function transformLayer(layer: LayerModel): Record<string, unknown> {
  const spec = { ...layer.spec };

  if ("visible" in spec) {
    const visible = spec["visible"];
    delete spec["visible"];
    if (visible === false) {
      const layout = isPlainObject(spec["layout"]) ? { ...spec["layout"] } : {};
      layout["visibility"] = "none";
      spec["layout"] = layout;
    }
  }

  return spec;
}

/**
 * The layer properties whose string values name sprite images. Only these
 * are rewritten to the `mlym:` document-sprite namespace — a string that
 * happens to match an image name anywhere else (a label, a source id) is
 * not an image reference.
 */
const IMAGE_VALUED_PROPS = new Set([
  "icon-image",
  "fill-pattern",
  "line-pattern",
  "background-pattern",
  "fill-extrusion-pattern",
]);

/**
 * Operators whose arguments can never be image references — property names,
 * variable names, comparison inputs. Recursing into these would rewrite an
 * author's data vocabulary that merely collides with an image name.
 */
const NON_IMAGE_OPERATORS = new Set([
  "get",
  "has",
  "var",
  "let",
  "global-state",
  "feature-state",
  "properties",
  "concat",
  "literal",
]);

/**
 * Rewrite references to declared document images to `mlym:<name>` (KTD3).
 *
 * @remarks
 * Live, `map.addImage(name)` makes the bare name resolvable; in the emitted
 * style the image lives in the document sprite, whose entries are addressed
 * `mlym:<name>` under the array sprite form.
 *
 * The walk is POSITION-AWARE, not string-global: only positions that MapLibre
 * resolves as image names rewrite — a bare string value, `["image", <name>]`
 * arguments, and the output positions of `match`/`case`/`step`/`coalesce`
 * (labels, inputs, operators, and `["get", ...]` property arguments are the
 * author's data vocabulary and must survive a name collision untouched).
 * Operators without a known output shape do not rewrite; a dynamic reference
 * (`["get", ...]`, `concat`) cannot be rewritten at all — the caller reports
 * those (see the projection loop) so the divergence is never silent.
 */
function rewriteImageRefs(value: unknown, names: ReadonlySet<string>): unknown {
  if (typeof value === "string")
    return names.has(value) ? `${DOCUMENT_SPRITE_ID}:${value}` : value;
  if (!Array.isArray(value) || value.length === 0) return value;

  const op = value[0];
  if (typeof op !== "string") return value;
  const out = (v: unknown) => rewriteImageRefs(v, names);

  if (op === "image") return [op, ...value.slice(1).map(out)];
  if (op === "coalesce") return [op, ...value.slice(1).map(out)];
  if (op === "match") {
    // ["match", input, label, output, ..., default] — inputs and labels are
    // feature-data values, never image refs; outputs and the default are.
    return value.map((v, i) =>
      i >= 3 && (i === value.length - 1 || i % 2 === 1) ? out(v) : v
    );
  }
  if (op === "case") {
    // ["case", cond, output, ..., default] — conditions stay, outputs rewrite.
    return value.map((v, i) =>
      i >= 2 && (i === value.length - 1 || i % 2 === 0) ? out(v) : v
    );
  }
  if (op === "step") {
    // ["step", input, output0, stop, output, ...] — stops are numbers;
    // rewrite only the output positions (2, 4, 6, ...).
    return value.map((v, i) => (i >= 2 && i % 2 === 0 ? out(v) : v));
  }
  if (NON_IMAGE_OPERATORS.has(op)) return value;
  // Unknown operator: no known output shape — conservatively untouched.
  return value;
}

/**
 * True when an image-valued expression contains a dynamic name producer —
 * a reference the rewrite above cannot reach, which therefore resolves live
 * (bare `addImage` names) but misses the namespaced document sprite on export.
 */
function hasDynamicImageRef(value: unknown): boolean {
  if (!Array.isArray(value) || value.length === 0) return false;
  const op = value[0];
  if (op === "get" || op === "concat" || op === "var" || op === "feature-state")
    return true;
  if (op === "literal") return false;
  // Position-aware, mirroring rewriteImageRefs: only OUTPUT positions name
  // images. A `match`/`case`/`step` input or condition reading feature data
  // (`["get", "class"]`) selects among literal names — every output is
  // rewritable, so the reference is not dynamic (ml-gjf).
  const dyn = (v: unknown) => hasDynamicImageRef(v);
  if (op === "match")
    return value.some((v, i) => i >= 3 && (i === value.length - 1 || i % 2 === 1) && dyn(v));
  if (op === "case")
    return value.some((v, i) => i >= 2 && (i === value.length - 1 || i % 2 === 0) && dyn(v));
  if (op === "step") return value.some((v, i) => i >= 2 && i % 2 === 0 && dyn(v));
  if (op === "coalesce" || op === "image") return value.slice(1).some(dyn);
  // Unknown operator: no known output shape — conservatively any argument.
  return value.slice(1).some(dyn);
}

/**
 * Order layers, honoring `before`.
 *
 * @remarks
 * `before` names the layer this one is inserted ahead of — it is MapLibre's
 * second `addLayer` argument at runtime, and there is no style-spec equivalent,
 * so at compile time it can only be expressed as array position. A `before`
 * naming a layer that does not exist in the document is not an error here: the
 * basemap merge may supply it, so resolution is the merge step's problem and
 * an unresolved one simply leaves the layer in place.
 */
function orderLayers(
  layers: { id: string; spec: Record<string, unknown>; before?: string }[]
): Record<string, unknown>[] {
  const ordered: { id: string; spec: Record<string, unknown> }[] = [];
  const deferred: typeof layers = [];

  for (const layer of layers) {
    if (layer.before === undefined) {
      ordered.push(layer);
      continue;
    }
    const index = ordered.findIndex((l) => l.id === layer.before);
    if (index === -1) deferred.push(layer);
    else ordered.splice(index, 0, layer);
  }

  // A `before` naming a later layer resolves on this pass.
  for (const layer of deferred) {
    const index = ordered.findIndex((l) => l.id === layer.before);
    if (index === -1) ordered.push(layer);
    else ordered.splice(index, 0, layer);
  }

  return ordered.map((l) => l.spec);
}

/**
 * Strip extension namespaces from schema-known structure.
 *
 * @remarks
 * `x-*` keys ride passthrough — the schema admits them so a host can carry its
 * own data — and the emitter's job (R5) is to remove them, the same recursive
 * rule that drops `runtime:`. Descent stops at author payloads (`data`,
 * `properties`), because an `x-` *property name* inside a GeoJSON feature is the
 * author's data, not an extension block. This returns a cleaned copy rather
 * than mutating, so the model the caller holds is untouched.
 */
function stripExtensions(
  node: unknown,
  opaque: Set<string>,
  path = "",
  stripped?: string[]
): unknown {
  if (Array.isArray(node))
    return node.map((item, i) => stripExtensions(item, opaque, `${path}[${i}]`, stripped));
  if (!isPlainObject(node)) return node;

  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node)) {
    if (FORBIDDEN_PREFIXES.some((p) => key.startsWith(p))) {
      stripped?.push(path ? `${path}.${key}` : key);
      continue;
    }
    const childPath = path ? `${path}.${key}` : key;
    out[key] = opaque.has(key) ? value : stripExtensions(value, opaque, childPath, stripped);
  }
  return out;
}

/**
 * Assert no runtime or extension key survived into the output.
 *
 * @remarks
 * Under an allowlist projection this should be unreachable, which is exactly
 * why it is worth checking: it is an invariant on the projection itself, not a
 * cleanup pass. Emit fails closed rather than shipping a style carrying a key
 * that was supposed to be erased.
 *
 * Descent stops at `sources.*.data` and at any GeoJSON `properties`, because
 * those are author data. A feature property named `runtime` is not a leak.
 */
function assertClean(node: unknown, path: string, opaque: Set<string>): void {
  if (Array.isArray(node)) {
    node.forEach((item, i) => assertClean(item, `${path}[${i}]`, opaque));
    return;
  }
  if (!isPlainObject(node)) return;

  for (const key of Object.keys(node)) {
    const childPath = path ? `${path}.${key}` : key;
    if (FORBIDDEN_KEYS.includes(key as (typeof FORBIDDEN_KEYS)[number])) {
      throw new EmitError(
        `Emit produced a style containing a \`${key}\` key at ${childPath}. ` +
          "This is a projection bug: the style half should never carry one."
      );
    }
    if (FORBIDDEN_PREFIXES.some((p) => key.startsWith(p))) {
      throw new EmitError(
        `Emit produced a style containing the extension key "${key}" at ${childPath}. ` +
          "Extension namespaces are stripped on emit."
      );
    }
    if (opaque.has(key)) continue;
    assertClean(node[key], childPath, opaque);
  }
}

/**
 * Project a model into a MapLibre style object.
 *
 * @param model - the normalized document
 * @param mode - `strict` errors on content that cannot be represented;
 *   `with-fallbacks` degrades it and warns
 *
 * @remarks
 * The basemap is not merged here — that is a separate step with a network
 * dependency, and keeping it out means this function is pure. It is total
 * over every parseable document: author-side unknown runtime keys warn, never
 * throw. The two deliberate throw paths are invariants on the projection
 * itself — `--strict` with lossy degradation (EmitError, by design) and a
 * runtime construct from core's own closed key lists missing its export-class
 * registration (EmitError, a code bug the closed world refuses to ship).
 */
/**
 * The registry lookup for a construct core's own closed key boundary
 * produced. A miss here is a code bug (a runtime key added without an export
 * class), surfaced as an EmitError like the projection's other invariants.
 * Never call this with an author-supplied key — passthrough unknowns get the
 * generic warning in the loops below, not a throw (a schema-valid document
 * must never crash emit).
 */
function requireExportClass(construct: string): ExportClassDefinition {
  try {
    return exportClasses.require(construct);
  } catch (error) {
    throw new EmitError((error as Error).message);
  }
}

/**
 * Keys zod materializes onto every document via schema defaults. The author
 * never wrote them, so a no-export warning would attribute noise to
 * them; suppressed exactly at the default value (an explicit non-default is
 * an authored choice and reports normally).
 */
function isSchemaDefault(
  scope: "layer" | "source" | "map",
  key: string,
  value: unknown
): boolean {
  if (scope === "layer" && key === "toggleable" && value === true) return true;
  if (scope === "source" && key === "fetchStrategy" && value === "runtime") return true;
  if (scope === "map" && key === "interactive" && value === true) return true;
  return false;
}

/** One registry-driven live-data warning per source runtime key. */
function pushSourceRuntimeWarnings(
  warnings: EmitWarning[],
  basePath: string,
  runtime: Record<string, unknown>,
  hasData: boolean,
  spec?: Record<string, unknown>
): void {
  for (const key of Object.keys(runtime)) {
    if (isSchemaDefault("source", key, runtime[key])) continue;
    // `stac:` (ml-37r.10) is how the URL is found, not what is live. Resolved
    // (the spec carries a url or tiles — `mlym emit` resolves before
    // projection, R20): nothing to report, the emitted source is complete.
    // Unresolved: no URL at all, so the emitted source renders empty — lossy,
    // and --strict refuses.
    if (key === "stac") {
      const resolved = spec !== undefined && (spec["url"] !== undefined || spec["tiles"] !== undefined);
      if (resolved) continue;
      const definition = requireExportClass("source.stac");
      warnings.push({
        path: `${basePath}.${key}`,
        kind: "lossy",
        construct: "source.stac",
        exportClass: definition.class,
        message:
          `\`${key}\` — ${definition.onEmit} This source was not resolved before emit (mlym emit ` +
          "reads the catalog; without network access it cannot), so the emitted source has no URL " +
          "and renders empty.",
      });
      continue;
    }
    if (!(SOURCE_RUNTIME_KEYS as readonly string[]).includes(key)) {
      // A passthrough unknown (v2 runtime blocks accept forward-compat keys):
      // warn generically, never throw — the pre-doctrine posture for
      // author-side unknowns.
      warnings.push({
        path: `${basePath}.${key}`,
        kind: "contract",
        message: `\`${key}\` is not a recognized runtime construct and is absent from the emitted style.`,
      });
      continue;
    }
    const definition = requireExportClass(`source.${key}`);
    // `format:`/`load:`/`colorRamp:` (ml-cnv) say how the file is read, not what is live:
    // the format's own lowering reports what the emitted source carries.
    if (key === "format" || key === "load" || key === "colorRamp") {
      warnings.push({
        path: `${basePath}.${key}`,
        kind: "contract",
        construct: `source.${key}`,
        exportClass: definition.class,
        message: `\`${key}\` — ${definition.onEmit}`,
      });
      continue;
    }
    warnings.push({
      path: `${basePath}.${key}`,
      kind: hasData ? "contract" : "lossy",
      construct: `source.${key}`,
      exportClass: definition.class,
      message:
        `\`${key}\` — ${definition.onEmit}` +
        (hasData
          ? ""
          : " This source has no compile-time data — the emitted style renders it empty."),
    });
  }
}

/** A GeoJSON source given by `url:` — emitted as `data: <url>`. */
function hasGeoJSONUrl(spec: Record<string, unknown>): boolean {
  return spec["type"] === "geojson" && typeof spec["url"] === "string";
}

export function projectStyle(
  model: MapModel,
  mode: EmitMode = "with-fallbacks",
  options: ProjectStyleOptions = {}
): EmitResult {
  // A time parameter's `{key}` in a source URL exports as its default frame (ml-nb1.4 U6).
  const timed = fillTimeTemplates(model);
  model = timed.model;
  const warnings: EmitWarning[] = [...timed.warnings];
  const sources: Record<string, unknown> = {};
  // FlatGeobuf / GeoParquet sources the caller reads and inlines (ml-cnv; core describes).
  const dataRefs: EmitDataRef[] = [];
  // Grid sources (ml-nb1.2): not MapLibre sources, so never copied into
  // `sources`; their declarations ride the style's root `metadata` instead.
  const gridSources: Record<string, unknown> = {};
  // 3D Tiles sources (ml-3mwb.7.17): not MapLibre sources either; their
  // declarations ride `metadata` under their own key (lower-3d-tiles.ts).
  const tilesSources: Record<string, unknown> = {};
  // Named GeoJSON sources a `hover.highlight` / `hover.emit` layer draws
  // from need feature ids, as at render time (ml-o30): the emitted source
  // gets `generateId: true` unless its author chose an id strategy.
  const sourcesNeedingIds = new Set<string>();
  for (const layer of model.style.layers) {
    const source = layer.spec["source"];
    if (typeof source === "string" && needsFeatureIds({ interactive: layer.runtime["interactive"] })) sourcesNeedingIds.add(source);
  }

  for (const [name, source] of Object.entries(model.style.sources)) {
    let spec: unknown = isPlainObject(source.spec) ? { ...source.spec } : source.spec;
    if (isTilesSource(spec)) {
      requireExportClass("source.3d-tiles");
      const lowered = lowerTilesSource(name, spec, `sources.${name}`, options.includeGoogleMapsKey === true);
      tilesSources[name] = lowered.declaration;
      warnings.push(...lowered.warnings);
      continue;
    }
    if (isGridSource(spec)) {
      requireExportClass("source.grid");
      const lowered = lowerGridSource(name, spec, `sources.${name}`);
      gridSources[name] = lowered.declaration;
      warnings.push(lowered.warning);
      // Its runtime keys (`cache`, `loading`) are the renderer's, as on every
      // source — but "the emitted source renders empty" is the wrong report
      // when there is no emitted source at all. Contract, never lossy:
      // nothing visible depends on them.
      for (const key of Object.keys(source.runtime)) {
        if (isSchemaDefault("source", key, source.runtime[key])) continue;
        const known = (SOURCE_RUNTIME_KEYS as readonly string[]).includes(key);
        const definition = known ? requireExportClass(`source.${key}`) : undefined;
        warnings.push({
          path: `sources.${name}.${key}`,
          kind: "contract",
          ...(definition ? { construct: `source.${key}`, exportClass: definition.class } : {}),
          message:
            `\`${key}\` on grid source \`${name}\` is runtime behaviour; the emitted style ` +
            "carries no grid source for it to apply to.",
        });
      }
      continue;
    }
    if (isPlainObject(spec)) {
      const lowered = lowerSourceFormat(name, spec, source.runtime, `sources.${name}`);
      spec = lowered.spec;
      warnings.push(...lowered.warnings);
      if (lowered.data) dataRefs.push(lowered.data);
    }
    sources[name] = sourcesNeedingIds.has(name) && isPlainObject(spec) ? withGeneratedIds({ ...spec }) : spec;
    if (Object.keys(source.runtime).length > 0) {
      // A GeoJSON `url:` emits as `data: <url>` (lowerGeoJSONUrl): the style
      // loads it, once.
      const hasData =
        isPlainObject(source.spec) && ("data" in source.spec || hasGeoJSONUrl(source.spec));
      pushSourceRuntimeWarnings(
        warnings,
        `sources.${name}`,
        source.runtime,
        hasData,
        isPlainObject(source.spec) ? source.spec : undefined
      );
    }
  }

  const imageNames = new Set(Object.keys(model.style.images ?? {}));

  const positioned = model.style.layers.map((layer) => {
    let spec = transformLayer(layer);
    let dropped = false;
    const id = String(spec["id"] ?? "");

    // A `classify: { method }` whose data is fetched compiles once the data
    // is in hand — `mlym emit` bakes it first (bakeClassify). Reaching here
    // still pending means no one did: the layer draws one flat colour.
    const classified = classifyRecordOf(spec);
    if (classified && isPending(classified)) {
      requireExportClass("layer.classify");
      warnings.push({
        path: `layers.${id}.classify`,
        kind: "lossy",
        construct: "layer.classify",
        exportClass: "exports",
        message:
          `\`classify\` on layer "${id}" computes its breaks (method: ${classified.method}) from ` +
          "data that was not loaded, so the emitted layer draws a single colour. Bake the " +
          "breaks first (bakeClassify — `mlym emit` does), or write breaks: yourself.",
      });
    }

    // Declared document images: rewrite the image-valued properties to the
    // document-sprite namespace so refs resolve in the emitted style.
    if (imageNames.size > 0) {
      for (const block of ["layout", "paint"] as const) {
        const props = spec[block];
        if (!isPlainObject(props)) continue;
        const rewritten = { ...props };
        for (const key of Object.keys(rewritten)) {
          if (!IMAGE_VALUED_PROPS.has(key)) continue;
          rewritten[key] = rewriteImageRefs(rewritten[key], imageNames);
          // A dynamic name (["get", ...], concat) resolves live against bare
          // addImage names but cannot be rewritten here — if its runtime
          // values name declared images, they miss the mlym: sprite in the
          // emitted style. Said out loud, never silently divergent.
          if (hasDynamicImageRef(rewritten[key])) {
            warnings.push({
              path: `layers.${id}.${key}`,
              kind: "contract",
              construct: "images",
              exportClass: "exports",
              message:
                `\`${key}\` computes image names from data; compile-time rewriting ` +
                `only reaches literal names. Runtime values that name declared ` +
                `\`images:\` entries must spell \`${DOCUMENT_SPRITE_ID}:<name>\` ` +
                `themselves to resolve in the emitted style.`,
            });
          }
        }
        spec[block] = rewritten;
      }
    }

    // A layer over a grid has no style.json form (ml-nb1.2). A flow or field
    // layer is maplibre-yaml's own custom layer (flow and field layers U5,
    // KTD12); any other is refused by the parser, so it is a model from older
    // tooling or a direct caller. Either is dropped, lossy, so --strict
    // refuses — the effects precedent.
    const layerSource = spec["source"];
    const overNamedGrid = typeof layerSource === "string" && layerSource in gridSources;
    const layerType = spec["type"];
    if (layerType === "flow" || layerType === "field") {
      requireExportClass(`layer.${layerType}`);
      warnings.push(flowLayerWarning(id, layerType, typeof layerSource === "string" ? layerSource : undefined));
      return { id, spec, dropped: true };
    }
    if (overNamedGrid || isGridSource(layerSource)) {
      requireExportClass("source.grid");
      warnings.push(layerOverGridWarning(id, overNamedGrid ? (layerSource as string) : undefined));
      return { id, spec, dropped: true };
    }
    // A 3d-tiles layer (ml-3mwb.7.17, KTD9): its fallback under its id, or
    // dropped; lossy either way. An inline 3D Tiles source is stashed as a
    // named one is, under the id a renderer gives it.
    if (layerType === "3d-tiles") {
      requireExportClass("layer.3d-tiles");
      if (isTilesSource(layerSource)) {
        requireExportClass("source.3d-tiles");
        const lowered = lowerTilesSource(`${id}-source`, layerSource, `layers.${id}.source`, options.includeGoogleMapsKey === true);
        tilesSources[`${id}-source`] = lowered.declaration;
        warnings.push(...lowered.warnings);
      }
      const lowered = lowerTilesLayer(spec);
      warnings.push(lowered.warning);
      if (lowered.layer === null) return { id, spec, dropped: true };
      spec = lowered.layer;
    }

    // Captured before the hoist below replaces the inline object with a
    // generated source name — the contract/lossy split needs it.
    const inlineSpec = isPlainObject(spec["source"]) ? spec["source"] : undefined;
    const inlineHasData =
      inlineSpec !== undefined && ("data" in inlineSpec || hasGeoJSONUrl(inlineSpec));

    // The style spec has no inline-source concept: `layer.source` must name an
    // entry in `sources:`. An inline source is hoisted into a generated one.
    if (isPlainObject(spec["source"])) {
      const generated = `${id}-source`;
      const sourceRuntime = layer.runtime["source"];
      const lowered = lowerSourceFormat(
        generated,
        spec["source"],
        isPlainObject(sourceRuntime) ? sourceRuntime : undefined,
        `layers.${id}.source`
      );
      warnings.push(...lowered.warnings);
      if (lowered.data) dataRefs.push(lowered.data);
      // An inline source under a hover.highlight / hover.emit layer: ids, as named ones get (ml-o30).
      sources[generated] =
        needsFeatureIds({ interactive: layer.runtime["interactive"] }) && isPlainObject(lowered.spec)
          ? withGeneratedIds({ ...lowered.spec })
          : lowered.spec;
      spec["source"] = generated;
    }

    if (Object.keys(layer.runtime).length > 0) {
      // Registry-driven no-export reports (R6): one warning per construct,
      // wording and class from its registration, so the report and the
      // construct list cannot drift. `before` exports (honored via ordering
      // below); `source` holds an inline source's own runtime half, reported
      // at source granularity with the same contract/lossy split as named
      // sources. A key outside the closed lists (v2 runtime blocks are
      // passthrough) warns generically — a schema-valid document never
      // crashes emit.
      for (const key of Object.keys(layer.runtime)) {
        if (key === "before") continue;
        if (key === "effect") {
          // Experimental (0.7): the layer itself is the effect's static
          // fallback. One lossy warning per effect — --strict refuses,
          // --with-fallbacks ships the static layer (or drops it when the
          // registered effect's fallback returns null).
          requireExportClass("layer.effect");
          const lowered = lowerEffectLayer(spec, layer.runtime["effect"]);
          warnings.push(lowered.warning);
          if (lowered.layer === null) dropped = true;
          else spec = lowered.layer;
          continue;
        }
        if (key === "source") {
          const sourceRuntime = layer.runtime["source"];
          if (isPlainObject(sourceRuntime)) {
            pushSourceRuntimeWarnings(
              warnings,
              `layers.${id}.source`,
              sourceRuntime,
              inlineHasData,
              inlineSpec
            );
          }
          continue;
        }
        if (isSchemaDefault("layer", key, layer.runtime[key])) continue;
        if (!(LAYER_RUNTIME_KEYS as readonly string[]).includes(key)) {
          warnings.push({
            path: `layers.${id}.${key}`,
            kind: "contract",
            message: `\`${key}\` is not a recognized runtime construct and is absent from the emitted style.`,
          });
          continue;
        }
        const definition = requireExportClass(`layer.${key}`);
        warnings.push({
          path: `layers.${id}.${key}`,
          kind: "contract",
          construct: `layer.${key}`,
          exportClass: definition.class,
          message: `\`${key}\` — ${definition.onEmit}`,
        });
      }
    }

    const before = layer.runtime["before"];
    return {
      id,
      spec,
      dropped,
      ...(typeof before === "string" ? { before } : {}),
    };
  }).filter((l) => !l.dropped);

  const style: Record<string, unknown> = {
    version: 8,
    ...model.style.camera,
    sources: sanitizeEmittedAttribution(sources, warnings),
    layers: orderLayers(positioned),
  };
  const placements: LayerPlacement[] = positioned.map((l) => ({
    id: l.id,
    ...(l.before !== undefined ? { before: l.before } : {}),
  }));

  if (model.style.state !== undefined) style["state"] = model.style.state;
  // `light` is a style-spec root property: it compiles through unchanged,
  // `light.sun` erased to the `position` it stands for (ml-3mwb U3).
  if (model.style.light !== undefined) style["light"] = lowerLight(model.style.light, model.style.camera.center);
  // `images:` compiles fully (class `exports`): the refs ride the result for
  // the fetch stage, and the document sprite is declared so the rewritten
  // `mlym:` references resolve. The CLI enforces that sprite files actually
  // get written (--out/--sprite-base); a direct caller holds the same
  // obligation via `result.images`.
  const imageRefs: EmitImageRef[] = [];
  for (const [name, config] of Object.entries(model.style.images ?? {})) {
    const url = typeof config === "string" ? config : config.url;
    // Only absolute http(s) URLs are fetchable at compile time. A relative
    // URL resolves against the live page, which emit does not have — the
    // reference cannot compile, which is a visual change: lossy, so
    // `--strict` refuses it and `--with-fallbacks` emits with the icon
    // absent, said out loud (never the hard crash of a failed fetch).
    if (!/^https?:/i.test(url)) {
      warnings.push({
        path: `images.${name}`,
        kind: "lossy",
        construct: "images",
        exportClass: "exports",
        message:
          `\`images.${name}\` ("${url}") is not an absolute http(s) URL, so it ` +
          "cannot be fetched at compile time; the emitted style renders " +
          "without it. Use an absolute URL to compile this image.",
      });
      continue;
    }
    if (typeof config === "string") {
      imageRefs.push({ name, url });
    } else {
      imageRefs.push({
        name,
        url,
        ...(config.sdf !== undefined ? { sdf: config.sdf } : {}),
        ...(config.pixelRatio !== undefined ? { pixelRatio: config.pixelRatio } : {}),
      });
    }
  }
  if (imageRefs.length > 0) {
    style["sprite"] = declareDocumentSprite({})["sprite"];
  }
  // A Protomaps basemap (ml-cnv.7) is merged in as a full generated style
  // (resolveBasemap): its file is read through `pmtiles://`, which the
  // renderer of the emitted style must support, and a relative file path
  // resolves against whichever page loads that style.
  const basemap = model.style.basemap;
  // Protomaps' hosted tiles (key:, ml-wvt): the key is a credential. It is
  // never quoted here, written or not.
  if (isProtomapsBasemap(basemap) && basemap.pmtiles === undefined) {
    const hosted = `${PROTOMAPS_TILEJSON}?key=`;
    warnings.push(
      options.includeProtomapsKey
        ? {
            path: "basemap.key",
            kind: "contract",
            construct: "basemap.key",
            exportClass: "exports",
            message:
              `The Protomaps basemap exports on Protomaps' hosted tiles (${hosted}…), and the style carries the ` +
              "document's Protomaps key (--include-key): anyone who can read the style can use the key. " +
              "Restrict it to the allowed domains that serve the style, in your Protomaps account.",
          }
        : {
            path: "basemap.key",
            kind: "contract",
            construct: "basemap.key",
            exportClass: "exports-with-fallback",
            message:
              `The Protomaps basemap exports on Protomaps' hosted tiles, ${
                typeof basemap.key === "string" ? "with its key left out" : "and the document has no key: (the page supplies it)"
              }: the style reads ${hosted}${PROTOMAPS_KEY_PLACEHOLDER}. Replace ${PROTOMAPS_KEY_PLACEHOLDER} with a ` +
              "Protomaps key restricted to the domains that serve the style" +
              (typeof basemap.key === "string" ? ", or emit with --include-key to write the document's key." : "."),
          }
    );
  }
  if (isProtomapsBasemap(basemap) && typeof basemap.pmtiles === "string") {
    const file = basemap.pmtiles.replace(/^pmtiles:\/\//i, "");
    const relative = !/^[a-z][a-z0-9+.-]*:/i.test(file) && !file.startsWith("//");
    warnings.push({
      path: "basemap.pmtiles",
      kind: "contract",
      construct: "format.pmtiles",
      exportClass: "exports",
      message:
        `The Protomaps basemap exports as a full style reading \`pmtiles://${file}\` — ${PMTILES_ON_EMIT}` +
        (relative
          ? " The file path is relative, so it resolves against the page that loads the style; " +
            "use an absolute URL for a style used anywhere else."
          : "") +
        " Labels and icons load from the style's glyphs and sprite URLs.",
    });
  }
  // U15's 3D trio: style-spec root properties, compiled verbatim (class
  // `exports`). Terrain carries a cross-reference the spec validates — its
  // `source` must name a raster-dem source in the style — so a reference
  // that cannot resolve is dropped with a lossy warning rather than shipped
  // as a style MapLibre rejects. With a basemap the source may be the
  // basemap's own, so resolution waits for the merge (mergeBasemap re-checks).
  if (model.style.terrain !== undefined) {
    const terrain = model.style.terrain;
    const target = sources[terrain.source];
    const targetType = isPlainObject(target) ? target["type"] : undefined;
    if (target === undefined && model.style.basemap === undefined) {
      warnings.push({
        path: "terrain.source",
        kind: "lossy",
        construct: "terrain",
        exportClass: "exports",
        message:
          `\`terrain.source\` names "${terrain.source}", which the document does not ` +
          "declare and no basemap can supply; the emitted style omits `terrain` and " +
          "renders flat.",
      });
    } else if (target !== undefined && targetType !== "raster-dem") {
      warnings.push({
        path: "terrain.source",
        kind: "lossy",
        construct: "terrain",
        exportClass: "exports",
        message:
          `\`terrain.source\` names "${terrain.source}", a ${String(targetType)} source; ` +
          "terrain needs raster-dem, so the emitted style omits `terrain` and renders flat.",
      });
    } else {
      style["terrain"] = { ...terrain };
    }
  }
  if (model.style.sky !== undefined) style["sky"] = { ...model.style.sky };
  if (model.style.projection !== undefined)
    style["projection"] = { ...model.style.projection };

  // `style.metadata` (v2 style-root slot, ml-tay) compiles through to the
  // style.json root `metadata` — the spec carries it, so it is not dropped.
  if (model.style.metadata !== undefined)
    style["metadata"] = model.style.metadata;
  // The document's `title:` is the spec's root `name` ("a human-readable
  // name for the style"); `description:` has no spec slot, so it rides
  // `metadata` under a prefixed key, as the spec asks metadata keys to be.
  // An authored `metadata` key of the same name wins.
  if (model.style.title !== undefined) style["name"] = model.style.title;
  if (model.style.description !== undefined) {
    const metadata = isPlainObject(style["metadata"]) ? style["metadata"] : {};
    style["metadata"] = {
      [METADATA_KEY_DESCRIPTION]: model.style.description,
      ...metadata,
    };
  }
  // Grid declarations (ml-nb1.2) ride `metadata` too, keyed by source id,
  // so a maplibre-yaml renderer handed this style can recover the fields.
  // Attribution is sanitized the way emitted sources' is: a renderer shows
  // it as HTML. The compiled stash wins over an authored key of its name —
  // it is derived from this document's sources, not prose.
  // 3D Tiles declarations (ml-3mwb.7.17) the same way, keys already replaced.
  if (Object.keys(tilesSources).length > 0) {
    const metadata = isPlainObject(style["metadata"]) ? style["metadata"] : {};
    style["metadata"] = {
      ...metadata,
      [TILES_SOURCES_METADATA_KEY]: sanitizeEmittedAttribution(
        tilesSources,
        warnings,
        "grid",
        `metadata.${TILES_SOURCES_METADATA_KEY}`
      ),
    };
  }
  if (Object.keys(gridSources).length > 0) {
    const metadata = isPlainObject(style["metadata"]) ? style["metadata"] : {};
    style["metadata"] = {
      ...metadata,
      [GRID_SOURCES_METADATA_KEY]: sanitizeEmittedAttribution(
        gridSources,
        warnings,
        "grid",
        `metadata.${GRID_SOURCES_METADATA_KEY}`
      ),
    };
  }

  const runtimeKeys = Object.keys(model.runtime.map).filter(
    (key) => !isSchemaDefault("map", key, model.runtime.map[key])
  );
  if (runtimeKeys.length > 0) {
    const definition = requireExportClass("map.options");
    warnings.push({
      path: "runtime.map",
      kind: "contract",
      construct: "map.options",
      exportClass: definition.class,
      message: `Map options (${runtimeKeys.join(", ")}) — ${definition.onEmit}`,
    });
  }

  // Root chrome constructs previously vanished from emit with no trace at
  // all — the exact silent omission the doctrine forbids (R5/R6). Iterating
  // the model's own keys (not a hand-kept list) means a future RuntimeHalf
  // field cannot silently opt out: registered fields report with their
  // wording, and an unknown one still surfaces generically.
  for (const [construct, value] of Object.entries(model.runtime)) {
    // `legend: false` asks for no legend — nothing to lose on export.
    if (construct === "map" || value === undefined || value === false) continue;
    if (construct === "lighting") {
      requireExportClass("lighting");
      warnings.push(lightingWarning());
      continue;
    }
    // Screen passes (ml-3mwb U8) draw over the whole frame: dropping them is
    // a visual change, so the report is lossy (`--strict` refuses), not the
    // contract note other no-export chrome gets.
    if (construct === "screen") {
      requireExportClass("screen");
      warnings.push(screenEmitWarning(value));
      continue;
    }
    const definition = exportClasses.get(construct);
    if (definition) {
      // A exports-with-fallback construct reaching the projection UN-lowered means
      // the emit pipeline's pre-pass didn't run (a direct projectStyle
      // caller) — the construct is being dropped where a lowering exists,
      // which is a visual change: lossy, so `--strict` refuses it.
      const unloweredFallback = definition.class === "exports-with-fallback";
      warnings.push({
        path: construct,
        kind: unloweredFallback ? "lossy" : "contract",
        construct,
        exportClass: definition.class,
        message: unloweredFallback
          ? `\`${construct}\` cannot compile without visual change. A documented ` +
            `fallback exists (${definition.onEmit}) — ` +
            // --with-fallbacks is the default and cannot be combined with
            // --strict, so the useful advice depends on the mode (ml-aot.146).
            (mode === "strict"
              ? `export without --strict (the default, --with-fallbacks) to ` +
                `substitute it and print a warning instead.`
              : `\`mlym emit\` substitutes it; a direct projectStyle caller ` +
                `must apply the fallback lowering (lowerMarkers, lowerFitTo) first.`)
          : `\`${construct}\` — ${definition.onEmit}`,
      });
    } else {
      warnings.push({
        path: construct,
        kind: "contract",
        message: `\`${construct}\` is not a recognized runtime construct and is absent from the emitted style.`,
      });
    }
  }

  // Extension strips are collected BEFORE the strict gate so a strict
  // failure's EmitError.warnings still carries them — the failure report
  // must be the complete report. One warning per stripped location.
  const opaque = new Set(["data", "properties", "clusterProperties", "metadata"]);
  const strippedExtensions: string[] = [];
  const cleaned = stripExtensions(style, opaque, "", strippedExtensions) as Record<
    string,
    unknown
  >;
  if (strippedExtensions.length > 0) {
    const definition = requireExportClass("x-*");
    for (const strippedPath of strippedExtensions) {
      warnings.push({
        path: strippedPath,
        kind: "contract",
        construct: "x-*",
        exportClass: definition.class,
        message: `\`${strippedPath.split(".").pop()}\` — ${definition.onEmit}`,
      });
    }
  }

  // `--strict` means no *lossy* degradation was required, not "the document
  // declares no runtime content". The literal second reading would reject
  // essentially every document ever written in this format, which would make
  // the flag useless rather than strict.
  const lossy = warnings.filter((w) => w.kind === "lossy");
  if (mode === "strict" && lossy.length > 0) {
    throw new EmitError(
      `Export failed in strict mode: ${lossy.length} item(s) could not be exported ` +
        "to style.json without changing what the map shows.",
      warnings
    );
  }
  // The invariant, now over the stripped output: `x-*` is gone by the strip
  // above, so anything assertClean still finds — a `runtime` key — is a real
  // projection bug and fails closed rather than shipping.
  assertClean(cleaned, "", opaque);

  return {
    style: cleaned,
    warnings,
    placements,
    ...(imageRefs.length > 0 ? { images: imageRefs } : {}),
    ...(dataRefs.length > 0 ? { data: dataRefs } : {}),
  };
}
