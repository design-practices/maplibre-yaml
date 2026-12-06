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
import type { ParamsPanelConfig } from "./params-builder";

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

/**
 * What in a document needs the extras, in the words a notice uses
 * (`legend:`, `markers:`, `a layer with label:`): empty when nothing does.
 */
export function extrasNeeds(doc: ExtrasDocument): string[] {
  const options = doc.options ?? {};
  const layers = doc.layers ?? [];
  const needs: string[] = [];
  // The legend: the authored block, or the automatic one a classified map,
  // or a layer with its own legend entry, gets.
  const legend = options["legend"] as object | false | undefined;
  if (effectiveLegend(legend, layers, {})) needs.push(legend ? "legend:" : "a legend");
  // Any control the block turns on (ControlsManager adds each truthy one;
  // an attribution object counts, as the renderer's own check reads it).
  const controls = options["controls"];
  if (isObject(controls) && Object.values(controls).some((v) => v !== undefined && v !== null && v !== false)) {
    needs.push("controls:");
  }
  // The params panel: declared parameters, or a layer it can toggle.
  const parameters = options["parameters"];
  if (isObject(parameters) && Object.keys(parameters).length > 0) needs.push("parameters:");
  else if (layers.some(isToggleableLayer)) needs.push("a layer with label:");
  const markers = options["markers"];
  if (Array.isArray(markers) && markers.length > 0) needs.push("markers:");
  const images = options["images"];
  if (isObject(images) && Object.keys(images).length > 0) needs.push("images:");
  for (const key of ["terrain", "sky", "projection"] as const) {
    if (options[key] !== undefined) needs.push(`${key}:`);
  }
  return needs;
}

/** What in a document needs the extras, as one phrase (`legend: and markers:`), or undefined when nothing does. */
export function extrasNeededBy(doc: ExtrasDocument): string | undefined {
  const needs = extrasNeeds(doc);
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
