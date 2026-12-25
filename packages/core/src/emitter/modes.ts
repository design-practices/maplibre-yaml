/**
 * @file Runtime-gated degradation of the emitted style
 * @module @maplibre-yaml/core/emitter
 *
 * @description
 * `state:` is the one thing in the erasable half whose compilation depends on
 * something outside the document: it is a style-spec root property, so it
 * compiles through verbatim — but only maplibre-gl 5.6.0 and later understand
 * it. Below that, emitting it produces a style that validates against the spec
 * and renders wrong, which is the worst of the available outcomes.
 *
 * So it degrades instead. Every `["global-state", "key"]` expression is
 * replaced with the key's literal default and the `state` root key is dropped.
 * The map loses the ability to *change* the value at runtime and keeps the
 * appearance it would have had at its default — which is what a compiled
 * artifact could offer anyway, since nothing is left to call
 * `setGlobalStateProperty`.
 *
 * Portability note worth carrying: as of style-spec 24.8.5, `state` and
 * `global-state` are supported on maplibre-gl JS only. Android and iOS are
 * still open issues, so a style emitted *with* `state` intact is not portable
 * to maplibre-native — an inlined one is.
 */

import type { CapabilityPolicy } from "../capabilities";
import {
  STATE_RUNTIME_FLOOR,
  SKY_RUNTIME_FLOOR,
  GLOBE_RUNTIME_FLOOR,
  COLOR_RELIEF_RUNTIME_FLOOR,
  LAYER_BLEND_RUNTIME_FLOOR,
  SPARSE_SOURCE_RUNTIME_FLOOR,
  meetsVersion,
  supportsState,
} from "../capabilities";
import type { EmitResult, EmitWarning } from "./project";
import type { MapModel } from "../model/types";
import { fillTemplates, templateKeys, timeParameters } from "../renderer/time-sources";
import { stateDefault } from "../renderer/map-options";
import { fillSun, SUN_WORD } from "../sun/light";

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A `["global-state", "key"]` expression, if this node is one. */
function globalStateKey(node: unknown): string | null {
  if (!Array.isArray(node) || node.length < 2) return null;
  if (node[0] !== "global-state") return null;
  return typeof node[1] === "string" ? node[1] : null;
}

/**
 * Replace every `global-state` read with its default.
 *
 * @remarks
 * Returns the number of substitutions so the caller can say nothing happened
 * when nothing did — a document declaring `state:` it never reads should not
 * be reported as degraded.
 */
function inlineReads(
  node: unknown,
  defaults: Map<string, unknown>,
  missing: Set<string>
): { value: unknown; count: number } {
  const key = globalStateKey(node);
  if (key !== null) {
    if (!defaults.has(key)) {
      missing.add(key);
      return { value: node, count: 0 };
    }
    return { value: defaults.get(key), count: 1 };
  }

  if (Array.isArray(node)) {
    let count = 0;
    const value = node.map((item) => {
      const result = inlineReads(item, defaults, missing);
      count += result.count;
      return result.value;
    });
    return { value, count };
  }

  if (isPlainObject(node)) {
    let count = 0;
    const value: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(node)) {
      // `data` is author payload, not expression surface — a feature property
      // that happens to look like an expression is not one.
      if (k === "data" || k === "properties") {
        value[k] = v;
        continue;
      }
      const result = inlineReads(v, defaults, missing);
      count += result.count;
      value[k] = result.value;
    }
    return { value, count };
  }

  return { value: node, count: 0 };
}

/**
 * Gate the emitted style on the target runtime.
 *
 * @remarks
 * Two passes. `state:` compiles away when the target cannot carry it — a
 * no-op when the target meets the floor, or when the style declares no
 * `state` at all. The policy's `target` being undefined counts as *not* meeting
 * the floor — a caller who has not said which runtime they target has not made
 * a claim about it, and guessing generously ships a style that validates in CI
 * and renders blank in production. The 3D trio (U15) is only *reported* below
 * its floors — see `gateScene`.
 */
export function applyRuntimeGate(
  result: EmitResult,
  policy: CapabilityPolicy
): EmitResult {
  return gateState(
    gateScene(gateRuntimeKeys(gateLayerTypes(result, policy), policy), policy),
    policy
  );
}

/**
 * Report keys the declared target does not know: `*-layer-blend` paint
 * properties (maplibre-gl 6.18) and the `sparse` vector-source option
 * (6.17). Nothing is rewritten — the keys are spec-valid and the runtime
 * that knows them should get them — but a style validator on the declared
 * target rejects an unknown property, and MapLibre's own `addLayer` /
 * `addSource` refuse the layer or source outright, so this is `lossy`. An
 * undeclared target makes no claim and stays quiet, as for `color-relief`.
 */
function gateRuntimeKeys(result: EmitResult, policy: CapabilityPolicy): EmitResult {
  if (!policy.target) return result;
  const warnings: EmitWarning[] = [];
  if (!meetsVersion(policy.target, LAYER_BLEND_RUNTIME_FLOOR)) {
    const layers = Array.isArray(result.style["layers"]) ? result.style["layers"] : [];
    for (const layer of layers) {
      if (!isPlainObject(layer) || !isPlainObject(layer["paint"])) continue;
      for (const key of Object.keys(layer["paint"])) {
        if (!key.endsWith("-layer-blend")) continue;
        warnings.push({
          path: `layers.${String(layer["id"])}.paint.${key}`,
          kind: "lossy",
          construct: "layer-blend",
          exportClass: "exports",
          message:
            `\`${key}\` needs maplibre-gl ${LAYER_BLEND_RUNTIME_FLOOR} or later; the target is ` +
            `${policy.target}, which does not know the property and refuses the layer ` +
            `"${String(layer["id"])}" as a whole.`,
        });
      }
    }
  }
  if (!meetsVersion(policy.target, SPARSE_SOURCE_RUNTIME_FLOOR)) {
    const sources = isPlainObject(result.style["sources"]) ? result.style["sources"] : {};
    for (const [id, source] of Object.entries(sources)) {
      if (!isPlainObject(source) || source["type"] !== "vector" || source["sparse"] === undefined) continue;
      warnings.push({
        path: `sources.${id}.sparse`,
        kind: "lossy",
        construct: "sparse",
        exportClass: "exports",
        message:
          `\`sparse\` needs maplibre-gl ${SPARSE_SOURCE_RUNTIME_FLOOR} or later; the target is ` +
          `${policy.target}, which does not know the option and refuses the source "${id}".`,
      });
    }
  }
  return warnings.length > 0 ? { ...result, warnings: [...result.warnings, ...warnings] } : result;
}

/**
 * Report the 3D trio (U15) against a DECLARED target below its floor.
 *
 * @remarks
 * Unlike `state`, nothing is rewritten: `sky` and `projection` validate
 * against the 4.x style spec and are simply not drawn there (globe renders as
 * mercator; a pre-4.5 runtime ignores sky), so the style stays loadable and
 * the keys stay for the runtime that can use them. The visual difference on
 * the declared target is real, though, so it is `lossy` — `--strict` refuses
 * it. An undeclared target makes no claim and gets no warning: the emitted
 * keys are correct for every runtime that renders them.
 */
function gateScene(result: EmitResult, policy: CapabilityPolicy): EmitResult {
  if (!policy.target) return result;
  const added: EmitWarning[] = [];
  const projection = result.style["projection"];
  if (
    isPlainObject(projection) &&
    projection["type"] === "globe" &&
    !meetsVersion(policy.target, GLOBE_RUNTIME_FLOOR)
  ) {
    added.push({
      path: "projection",
      kind: "lossy",
      construct: "projection",
      exportClass: "exports",
      message:
        `\`projection: globe\` needs maplibre-gl ${GLOBE_RUNTIME_FLOOR} or later; the ` +
        `target is ${policy.target}, which renders the emitted style in mercator.`,
    });
  }
  if (result.style["sky"] !== undefined && !meetsVersion(policy.target, SKY_RUNTIME_FLOOR)) {
    added.push({
      path: "sky",
      kind: "lossy",
      construct: "sky",
      exportClass: "exports",
      message:
        `\`sky:\` needs maplibre-gl ${SKY_RUNTIME_FLOOR} or later; the target is ` +
        `${policy.target}, which renders the emitted style without sky or fog.`,
    });
  }
  return added.length > 0
    ? { ...result, warnings: [...result.warnings, ...added] }
    : result;
}


/**
 * Report layer types the declared target cannot render (U14: `color-relief`
 * needs maplibre-gl 5.6). Nothing can be inlined for a layer type — the layer
 * compiles through verbatim either way — so this only speaks: `lossy` when a
 * DECLARED target is below the floor (the emitted style will be rejected or
 * render without the layer there). An undeclared target makes no claim, and
 * the layer is spec-valid, so it stays quiet.
 */
function gateLayerTypes(result: EmitResult, policy: CapabilityPolicy): EmitResult {
  if (!policy.target || meetsVersion(policy.target, COLOR_RELIEF_RUNTIME_FLOOR)) return result;
  const layers = Array.isArray(result.style["layers"]) ? result.style["layers"] : [];
  const warnings: EmitWarning[] = [];
  for (const layer of layers) {
    if (!isPlainObject(layer) || layer["type"] !== "color-relief") continue;
    warnings.push({
      path: `layers.${String(layer["id"])}`,
      kind: "lossy",
      construct: "color-relief",
      exportClass: "exports",
      message:
        `\`color-relief\` layers need maplibre-gl ${COLOR_RELIEF_RUNTIME_FLOOR} or later; ` +
        `the target is ${policy.target}, which rejects the layer type — the map ` +
        "renders without it there.",
    });
  }
  return warnings.length > 0 ? { ...result, warnings: [...result.warnings, ...warnings] } : result;
}

/** The `state:` half of the gate (see {@link applyRuntimeGate}). */
function gateState(result: EmitResult, policy: CapabilityPolicy): EmitResult {
  const state = result.style["state"];
  if (!isPlainObject(state) || Object.keys(state).length === 0) return result;
  if (supportsState(policy)) return result;

  // The spec's shape is `{ key: { default: value } }`.
  const defaults = new Map<string, unknown>();
  for (const [key, entry] of Object.entries(state)) {
    if (isPlainObject(entry) && "default" in entry) defaults.set(key, entry["default"]);
  }

  const missing = new Set<string>();
  const { value, count } = inlineReads(
    { ...result.style, state: undefined },
    defaults,
    missing
  );

  const style = { ...(value as Record<string, unknown>) };
  delete style["state"];

  const warnings: EmitWarning[] = [...result.warnings];
  warnings.push({
    path: "state",
    kind: "lossy",
    message:
      `\`state:\` needs maplibre-gl ${STATE_RUNTIME_FLOOR} or later` +
      (policy.target ? `; the target is ${policy.target}` : " and no target was declared") +
      `. ${count} expression read${count === 1 ? "" : "s"} inlined to the declared ` +
      "defaults and the `state` key dropped, so the map renders at its defaults " +
      "and cannot be changed at runtime.",
  });

  for (const key of missing) {
    warnings.push({
      path: "state",
      kind: "lossy",
      message:
        `\`global-state\` reads "${key}", which \`state:\` does not declare. ` +
        "The expression is left in place and will resolve to null.",
    });
  }

  return { ...result, style, warnings };
}

/**
 * Fill a `type: time` parameter's `{key}` in source URLs with its default
 * frame (ml-nb1.4 U6, KTD12). A style.json has no time parameter, so a
 * source whose `url` or `tiles` names one exports with the frame the map
 * opens on — the `state:` default when it is one of the values, else the
 * first value — and one `contract` warning per source: like the panel that
 * steps it, the stepping is runtime behaviour, and the frame shown is the
 * one the live map shows first. Other `{word}`s (MapLibre's tile tokens
 * among them) stay as written. `light.sun.date` and `.time` (ml-3mwb U6)
 * fill the same way, with one warning: the export is lit by that frame's sun.
 */
export function fillTimeTemplates(model: MapModel): { model: MapModel; warnings: EmitWarning[] } {
  const params = timeParameters(model.runtime.parameters);
  const warnings: EmitWarning[] = [];
  if (params.size === 0) return { model, warnings };
  const frames = new Map<string, string>();
  for (const [key, values] of params) {
    const fallback = stateDefault(model.style.state?.[key]);
    frames.set(key, String(values.includes(fallback) ? fallback : values[0]));
  }
  const value = (key: string) => frames.get(key);
  const fill = (spec: Record<string, unknown>, path: string, owner: string) => {
    const keys = [...templateKeys(spec)].filter((key) => frames.has(key));
    if (keys.length === 0) return spec;
    warnings.push({
      path,
      kind: "contract",
      message:
        `${owner} steps through time parameter${keys.length === 1 ? "" : "s"} ` +
        `${keys.map((key) => `\`${key}\` (exported at ${JSON.stringify(frames.get(key))})`).join(", ")}; ` +
        "the emitted style holds that one frame and cannot step to the others.",
    });
    return fillTemplates(spec, value);
  };
  const sources: MapModel["style"]["sources"] = {};
  for (const [name, source] of Object.entries(model.style.sources)) {
    sources[name] = isPlainObject(source.spec)
      ? { ...source, spec: fill(source.spec, `sources.${name}`, `Source \`${name}\``) }
      : source;
  }
  const layers = model.style.layers.map((layer) => {
    const inline = layer.spec["source"];
    if (!isPlainObject(inline)) return layer;
    const id = String(layer.spec["id"]);
    const filled = fill(inline, `layers.${id}.source`, `Layer \`${id}\`'s inline source`);
    return filled === inline ? layer : { ...layer, spec: { ...layer.spec, source: filled } };
  });
  // `light.sun.date` / `.time` may name a time key too (ml-3mwb U6): the sun of the first frame.
  let light = model.style.light;
  const sun = light?.sun;
  if (sun) {
    const keys = [sun.date, sun.time].flatMap((text) => [...(text ?? "").matchAll(SUN_WORD)].map((m) => m[1]!));
    const named = [...new Set(keys)].filter((key) => frames.has(key));
    if (named.length > 0) {
      warnings.push({
        path: "light.sun",
        kind: "contract",
        message:
          `light.sun follows time parameter${named.length === 1 ? "" : "s"} ` +
          `${named.map((key) => `\`${key}\` (exported at ${JSON.stringify(frames.get(key))})`).join(", ")}; ` +
          "the emitted style holds the sun of that one frame and cannot step to the others.",
      });
      light = { ...light, sun: fillSun(sun, value) };
    }
  }
  return { model: { ...model, style: { ...model.style, sources, layers, ...(light ? { light } : {}) } }, warnings };
}
