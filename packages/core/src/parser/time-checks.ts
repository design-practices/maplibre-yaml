/**
 * @file Static checks for `type: time` parameters and `{key}` URL templates (ml-nb1.4, U6)
 * @module @maplibre-yaml/core/parser/time-checks
 *
 * @description
 * A `type: time` parameter declares the frames of a `state:` key, in order;
 * a source's `url` or `tiles` names the key as `{key}`, and the renderer
 * fills it (renderer/time-sources.ts). `ParametersSchema` is presentation
 * metadata with a free-form `type`, so the rules live here, in the
 * `source-checks` chunk, which the parser loads for a document with a time
 * parameter (parser/extension-needs.ts):
 *
 * | Authored | Result |
 * | --- | --- |
 * | a time parameter keyed as a MapLibre tile token (`z`, `x`, `y`, `quadkey`, `bbox-epsg-3857`, `ratio`, `prefix`) | error at the key |
 * | no `values:`; an empty list; a value that is not a string | error |
 * | `labels:` that is not one per value (the schema checks they are strings) | error at `labels:` |
 * | a key `state:` does not declare | error at the key, with the declaration to add |
 * | a `state:` default that is not one of the values | error at the default |
 * | a `controls.playback.parameter` that is not a time parameter's key | error at `parameter:` (ml-nb1.4 U8) |
 * | in a document with a time parameter, a `{word}`in a source `url` / `tiles` entry that is neither a time key nor a MapLibre token | one warning per URL: it is fetched as written |
 * | a `{key}` in `light.sun.date` / `.time` (ml-3mwb U6): not a time key; a value or default that doesn't parse as a date / time | error at the field / at the first bad value — the `sun` chunk's check (sun/checks.ts), run when that slot is loaded |
 *
 * Values are opaque strings here: a URL takes whatever the files are
 * named. Only a key that fills the sun has a format, and the sun's checks
 * hold it, beside the rest of `light.sun`'s rules.
 *
 * The template warning is about a time key's typo, so it needs a time
 * parameter to compare against: a document without one (a Leaflet-style
 * `{s}`, say) reads as it always did.
 */

import type { Document, LineCounter } from "yaml";
import { templateKeys } from "../renderer/time-sources";
import { sourcesOf } from "./sources-of";
import { positionForKey, positionForPath, type ValidationWarning } from "./validation-utils";

/**
 * The `{token}`s MapLibre fills in a tile URL itself. A time parameter's
 * key is never one of them (the check below refuses it), so they always
 * pass through to MapLibre. (`{range}` is a glyphs-URL token, never a
 * source's.)
 */
export const MAPLIBRE_TILE_TOKENS: readonly string[] = ["z", "x", "y", "quadkey", "bbox-epsg-3857", "ratio", "prefix"];

/** An error this check found (the parser's ParseError shape). */
export interface TimeCheckError {
  path: string;
  message: string;
  line?: number;
  column?: number;
}

type Obj = Record<string, unknown>;
type Path = (string | number)[];
const isObject = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const show = (v: unknown): string => JSON.stringify(v) ?? String(v);

/**
 * The `type: time` parameters, `state:` and sources of a document, and what
 * the parser says about them. `version` as the source checks take it: 1 for
 * a v1 map or a story.
 */
export function checkTimeParameters(
  value: unknown,
  version: 1 | 2,
  positions?: { doc: Document; lineCounter: LineCounter }
): { errors: TimeCheckError[]; warnings: ValidationWarning[] } {
  const errors: TimeCheckError[] = [];
  const warnings: ValidationWarning[] = [];
  if (!isObject(value)) return { errors, warnings };
  // A key's own line for a key; the value's for a list entry.
  const at = (path: Path) => {
    const last = path[path.length - 1];
    const p = !positions
      ? undefined
      : typeof last === "string"
        ? positionForKey(positions.doc, positions.lineCounter, path.slice(0, -1), last)
        : positionForPath(positions.doc, positions.lineCounter, path);
    return { path: path.join("."), ...(p ? { line: p.line, column: p.column } : {}) };
  };
  const error = (path: Path, message: string) => errors.push({ ...at(path), message });

  // Where v2 puts them (`style.state`, `runtime.parameters`), else the root, as the model reads them.
  const style = isObject(value["style"]) ? value["style"] : {};
  const runtime = isObject(value["runtime"]) ? value["runtime"] : {};
  const statePath: Path = version === 2 && style["state"] !== undefined ? ["style", "state"] : ["state"];
  const parametersPath: Path = version === 2 && runtime["parameters"] !== undefined ? ["runtime", "parameters"] : ["parameters"];
  const read = (path: Path) => {
    const v = path.length === 2 ? (value[path[0] as string] as Obj)[path[1] as string] : value[path[0] as string];
    return isObject(v) ? v : {};
  };
  const state = read(statePath);
  const parameters = read(parametersPath);

  const timeKeys = new Set<string>();
  for (const [key, meta] of Object.entries(parameters)) {
    if (!isObject(meta) || meta["type"] !== "time") continue;
    timeKeys.add(key);
    const here: Path = [...parametersPath, key];
    if (MAPLIBRE_TILE_TOKENS.includes(key)) {
      error(
        here,
        `A time parameter can't be called "${key}": {${key}} is a tile token MapLibre fills itself, so it ` +
          "would never reach the URL. Name it something else (time, date, run …)."
      );
      continue;
    }
    const { values, labels } = meta;
    if (!Array.isArray(values)) {
      error(here, `A type: time parameter needs values: — its frames, in order, as strings (values: ["2024-01-01", "2024-01-02"]).`);
      continue;
    }
    if (values.length === 0) {
      error([...here, "values"], `values: needs at least one frame for time parameter "${key}".`);
      continue;
    }
    values.forEach((v, i) => {
      if (typeof v !== "string") {
        error(
          [...here, "values", i],
          `A time parameter's values are strings, written into URLs as they are: quote ${show(v)} as "${String(v)}".`
        );
      }
    });
    // The schema holds the shape (a list of strings); this, the count.
    if (Array.isArray(labels) && labels.length !== values.length) {
      const count = labels.length;
      error(
        [...here, "labels"],
        `labels: has ${count} label${count === 1 ? "" : "s"} for ${values.length} values: give one per value, in the same order.`
      );
    }
    if (!(key in state)) {
      error(
        here,
        `Time parameter "${key}" names no state: key. Declare it, with its first frame as the default: ` +
          `state: { ${key}: { default: ${show(values[0])} } }.`
      );
      continue;
    }
    const entry = state[key];
    const fallback = isObject(entry) ? entry["default"] : undefined;
    if (fallback !== undefined && !values.includes(fallback)) {
      error(
        [...statePath, key, "default"],
        `state: ${key}'s default ${show(fallback)} is not one of the time parameter's values; use one of them, e.g. ${show(values[0])}.`
      );
    }
  }

  // `controls.playback` plays a time parameter (ml-nb1.4 U8); the schema holds its shape.
  const controlsPath: Path = version === 2 && runtime["controls"] !== undefined ? ["runtime", "controls"] : ["controls"];
  const playback = read(controlsPath)["playback"];
  const played = isObject(playback) ? playback["parameter"] : undefined;
  if (typeof played === "string" && !timeKeys.has(played)) {
    const named = [...timeKeys].map((k) => `"${k}"`).join(", ");
    const meta = parameters[played];
    const type = isObject(meta) && typeof meta["type"] === "string" ? `type: ${meta["type"]}` : "untyped";
    error(
      [...controlsPath, "playback", "parameter"],
      `"${played}" ` +
        (played in parameters ? `is a ${type} parameter, not a type: time one` : "is not a declared parameter") +
        "; controls.playback plays a type: time parameter" +
        (named ? `: use ${named}.` : ": declare one under parameters: (type: time, values: […]) and name it here.")
    );
  }

  // `{word}`s in source URLs that nothing will fill: a time key's typo, in a document that has one.
  for (const { source, path } of timeKeys.size > 0 ? sourcesOf(value, version) : []) {
    const urls: Array<[Path, unknown]> = [[[...path, "url"], source["url"]]];
    if (Array.isArray(source["tiles"])) source["tiles"].forEach((t, i) => urls.push([[...path, "tiles", i], t]));
    for (const [urlPath, url] of urls) {
      if (typeof url !== "string") continue;
      const loose = [...templateKeys({ url })].filter((k) => !timeKeys.has(k) && !MAPLIBRE_TILE_TOKENS.includes(k));
      if (loose.length === 0) continue;
      const words = loose.map((k) => `{${k}}`).join(", ");
      const one = loose.length === 1;
      const stateOnly = loose.some((k) => k in state);
      warnings.push({
        ...at(urlPath),
        message:
          `${words} ${one ? "is" : "are"} not a type: time parameter's key${stateOnly ? " (a state: key fills a URL only when a type: time parameter declares it)" : ""}, ` +
          `nor a MapLibre tile token, so the URL is fetched with ${one ? "it" : "them"} as written.`,
      });
    }
  }
  return { errors, warnings };
}
