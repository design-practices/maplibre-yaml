/**
 * @file Which of a map's extras a document uses (ml-7qa.5 U3)
 * @module @maplibre-yaml/core/renderer/extras-needs
 *
 * @description
 * The legend, the params panel, `images:`, `markers:`, the 3D setters and
 * the controls are the `extras` chunk (renderer/extras.ts). Whether a map
 * needs it is decided here, from the document the renderer is given (its
 * layers and option blocks): never from a scan of the text. The rules
 * mirror the renderer's own tests for each feature, and err wide — a
 * document that matches may still draw nothing from the chunk (a legend
 * with no entries), but one the renderer would draw something for always
 * matches (tests/renderer/extras-needs.test.ts holds that over every
 * example document).
 *
 * In the entry, and small: every map runs it.
 */

import { effectiveLegend } from "../classify/record";
import { FOREIGN_CHUNK_DETAIL } from "../formats/host-link";
import type { ParameterMeta, ParamsPanelConfig } from "./params-builder";

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/** The parts of a document the extras read: its layers and its option blocks, as the renderer takes them. */
export interface ExtrasDocument {
  layers?: readonly unknown[] | undefined;
  options?: Readonly<Record<string, unknown>> | undefined;
}

/** True when the config yields any panel content at all. */
export function hasPanelContent(config: ParamsPanelConfig): boolean {
  return (
    Object.keys(config.parameters ?? {}).length > 0 ||
    (config.toggleableLayers ?? []).length > 0
  );
}

/**
 * Whether a layer gets a show/hide toggle in the params panel: an authored
 * `label:` and `toggleable` not false (see `MapRenderer.buildParamsPanel`).
 */
export function isToggleableLayer(layer: unknown): boolean {
  return isObject(layer) && typeof layer["label"] === "string" && layer["toggleable"] !== false;
}

/** How the host shows the document (what the document alone doesn't say). */
export interface ExtrasHost {
  /** The host slots its own legend in (`legendElement`): the built-in legend is never drawn. */
  legendSlot?: boolean;
}

/**
 * Whether a `controls:` block turns on a control the extras draw (every one
 * but the attribution, which the entry adds, and `parameters`, which places
 * the params panel rather than adding a control).
 */
export function hasExtrasControls(controls: unknown): boolean {
  return (
    isObject(controls) &&
    Object.entries(controls).some(
      ([key, v]) => key !== "attribution" && key !== "parameters" && v !== undefined && v !== null && v !== false
    )
  );
}

/** A corner of the map, as `ControlPosition` names it. */
type Corner = "top-left" | "top-right" | "bottom-left" | "bottom-right";

/**
 * The params panel's corner from `controls.parameters` (`true`, `{ enabled,
 * position }`), `top-left` by default; `null` when the block hides it
 * (`false`, `{ enabled: false }`).
 */
export function paramsPanelCorner(controls: unknown): Corner | null {
  const setting = isObject(controls) ? controls["parameters"] : undefined;
  if (setting === false) return null;
  if (!isObject(setting)) return "top-left";
  if (setting["enabled"] === false) return null;
  return (setting["position"] as Corner | undefined) ?? "top-left";
}

/**
 * The parameter `controls.playback` plays, when it is a `type: time` one:
 * playback owns it, so the params panel leaves it out (one control per key).
 * A parameter playback cannot play keeps its panel control.
 */
export function playbackParameter(controls: unknown, parameters: unknown): string | undefined {
  const playback = isObject(controls) ? controls["playback"] : undefined;
  const key = isObject(playback) ? playback["parameter"] : undefined;
  if (typeof key !== "string" || !isObject(parameters)) return undefined;
  const meta = parameters[key];
  return isObject(meta) && meta["type"] === "time" ? key : undefined;
}

/**
 * What in a document needs the extras, in the words a notice uses
 * (`legend:`, `markers:`, `a layer with label:`): empty when nothing does.
 * The attribution control and the 3D setters (`terrain:`, `sky:`,
 * `projection:`) are the entry's, so they need nothing.
 */
export function extrasNeeds(doc: ExtrasDocument, host: ExtrasHost = {}): string[] {
  const options = doc.options ?? {};
  const layers = doc.layers ?? [];
  const needs: string[] = [];
  // The legend: the authored block, or the automatic one a classified map,
  // or a layer with its own legend entry, gets — unless the host slots its own.
  const legend = options["legend"] as object | false | undefined;
  if (!host.legendSlot && effectiveLegend(legend, layers, {})) needs.push(legend ? "legend:" : "a legend");
  // Any control the block turns on but the attribution (ControlsManager adds each truthy one).
  if (hasExtrasControls(options["controls"])) needs.push("controls:");
  // The params panel: declared parameters, or a layer it can toggle — unless `controls.parameters` hides it.
  const parameters = options["parameters"];
  if (paramsPanelCorner(options["controls"]) === null) {
    // No panel.
  } else if (isObject(parameters) && Object.keys(parameters).length > 0) needs.push("parameters:");
  else if (layers.some(isToggleableLayer)) needs.push("a layer with label:");
  const markers = options["markers"];
  if (Array.isArray(markers) && markers.length > 0) needs.push("markers:");
  const images = options["images"];
  if (isObject(images) && Object.keys(images).length > 0) needs.push("images:");
  return needs;
}

/** What in a document needs the extras, as one phrase (`legend: and markers:`), or undefined when nothing does. */
export function extrasNeededBy(doc: ExtrasDocument, host: ExtrasHost = {}): string | undefined {
  const needs = extrasNeeds(doc, host);
  if (needs.length === 0) return undefined;
  if (needs.length === 1) return needs[0];
  return `${needs.slice(0, -1).join(", ")} and ${needs[needs.length - 1]}`;
}

/**
 * The notice for a map whose `extras` chunk couldn't be used: what needed
 * it, the file, and the fix (the map draws without them). `error` is what
 * `getDecoder("extras")` rejected with.
 */
export function extrasFailureMessage(error: unknown, neededBy: string | undefined): string {
  const failure = (error as { failure?: { url?: unknown; detail?: unknown } } | null)?.failure;
  const file = typeof failure?.url === "string" ? failure.url : "chunks/extras.js";
  const what = neededBy ?? "a legend, controls, markers, images, a params panel or 3D settings";
  const lead = `This map has ${what}, and maplibre-yaml's code for that (${file}) `;
  if (failure?.detail === FOREIGN_CHUNK_DETAIL) {
    return (
      `${lead}is from another maplibre-yaml version than the page's script: copy the whole dist/ folder ` +
      "(not just register.js), or, loading from a CDN, pin an exact version in the script URL. The rest of the map draws without it."
    );
  }
  return (
    `${lead}couldn't be downloaded. maplibre-yaml loads it on demand from the folder its script came from: ` +
    "if you copied maplibre-yaml to your own site, copy the whole dist/ folder (not just register.js), or load it " +
    "from the CDN. Offline or a content blocker can also stop it. The rest of the map draws without it; reload the page once it can be downloaded."
  );
}

/** The decimals a number is written with (`0.25` → 2), for rounding a sum of steps. */
function decimalsOf(n: number): number {
  const text = String(n);
  const e = /e-(\d+)$/.exec(text);
  if (e) return Number(e[1]);
  return (text.split(".")[1] ?? "").length;
}

/**
 * The value a `parameters:` control writes first when its key has no
 * value (the params panel's seed): a `type: range` slider's default — the
 * midpoint of `min`..`max`, on its `step` (1 when not given) counted from
 * `min`, the greater one on a tie, as a browser places an `<input
 * type=range>` — a `type: toggle`'s `false`, and a `type: time`'s first value. `undefined` for any other
 * control, or a range without both ends. In the entry (ml-7qa.5 U3), so a
 * filter reading the key never sees null while the panel's code loads.
 */
export function parameterSeed(meta: ParameterMeta): unknown {
  const type = typeof meta.type === "string" ? meta.type.toLowerCase() : undefined;
  if (type === "toggle") return false;
  // A time parameter (ml-nb1.4 U6) starts at its first value.
  if (meta.type === "time") return meta.values?.[0];
  if (type !== "range" || typeof meta.min !== "number" || typeof meta.max !== "number") return undefined;
  const { min, max } = meta;
  if (max < min) return min;
  const step = typeof meta.step === "number" && meta.step > 0 ? meta.step : 1;
  let steps = Math.round((max - min) / 2 / step);
  if (min + steps * step > max) steps -= 1;
  const value = min + Math.max(0, steps) * step;
  return Number(value.toFixed(Math.max(decimalsOf(min), decimalsOf(step))));
}
