/**
 * @file Which extension slots a document needs, and loading them (ml-7qa.5 U2)
 * @module @maplibre-yaml/core/parser/extension-needs
 *
 * @description
 * The parser's side of extension-slots.ts. Before a document is validated,
 * {@link requireExtensionsFor} reads the parsed value and throws
 * {@link ExtensionPending} naming every slot it needs that is still empty,
 * all at once, so the chunks download side by side. The rules are
 * deliberately wider than the code they gate (a document that matches one
 * may still find nothing to check): a document that matches none gets the
 * same result whether the extension is registered or not, which
 * tests/parser/extension-parity.test.ts holds over the parser's corpora.
 *
 * - **`classify`**: an object anywhere outside a `data:` / `prefetchedData:`
 *   payload with a `classify`, `colorRamp` (the palettes) or
 *   `maplibre-yaml:classify` key, or a `categories` table (the category
 *   order fix-up).
 * - **`source-checks`**: a source (named, or inline on a layer, the walk
 *   the checks share) of `type: grid`, with a cloud-native URL, or with
 *   `format`, `load`, `columns`, `stream`, `stac` or `colorRamp` on it or
 *   its `runtime:`; or a `flow` / `field` layer (its source must be a grid);
 *   or a `3d-tiles` source or layer (ml-3mwb.7.17);
 *   or a `type: time` parameter (its `{key}` templates, ml-nb1.4 U6).
 * - **`sun`**: a `light` (v1 root, v2 `style.light`) with a `sun` key
 *   (ml-3mwb U3).
 *
 * {@link extensionsNamedIn} is only a prefetch: a scan of the text that
 * starts the downloads while the text is still being parsed. Correctness
 * never depends on it.
 *
 * This file loads the document side's slots only, from the document seam
 * (formats/document-loaders.ts). The runtime's (`extras`, `messages`) load
 * through runtime-extensions.ts, with the same loader ({@link createSlotLoader})
 * over the runtime seam (ADR-002 decoders split, step 4).
 */

import { getDecoder } from "../formats/document-loaders";
import { FORMAT_INFO, formatFromUrl } from "../formats/detect";
import { FormatError, isFormatError } from "../formats/errors";
import {
  ExtensionPending,
  extensionSlot,
  isDocumentExtension,
  isExtensionPending,
  registerExtension,
  type DocumentExtensionName,
  type ExtensionName,
  type ExtensionSlots,
} from "../extension-slots";
import { sourcesOf } from "./sources-of";
import { METADATA_KEY_CLASSIFY } from "../brand";

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/** Keys whose subtree is data, never document (the classify checks skip them too). */
const PAYLOAD_KEYS = new Set(["data", "prefetchedData"]);

/** Keys that put an object in `classify`'s hands, and how the card names each. */
const CLASSIFY_KEYS: ReadonlyArray<[string, string]> = [
  ["classify", "classify:"],
  ["colorRamp", "colorRamp:"],
  [METADATA_KEY_CLASSIFY, `${METADATA_KEY_CLASSIFY} metadata`],
];

/** Source keys the source checks read. */
const SOURCE_CHECK_KEYS = ["format", "load", "columns", "stream", "stac", "colorRamp"];

/** What in a document needs the `classify` slot (`classify:`, `categories:` …), or undefined. */
export function classifyNeededBy(value: unknown): string | undefined {
  const stack: unknown[] = [value];
  // Each object once: a value that holds the same object twice, or holds
  // itself (a layer built by a program), is walked to its end (ml-e4i).
  const seen = new Set<unknown>();
  while (stack.length > 0) {
    const node = stack.pop();
    if (seen.has(node)) continue;
    seen.add(node);
    if (Array.isArray(node)) {
      for (const item of node) if (item !== null && typeof item === "object") stack.push(item);
      continue;
    }
    if (!isObject(node)) continue;
    for (const [key, words] of CLASSIFY_KEYS) if (Object.prototype.hasOwnProperty.call(node, key)) return words;
    if (isObject(node["categories"])) return "categories:";
    for (const key of Object.keys(node)) {
      if (PAYLOAD_KEYS.has(key)) continue;
      const child = node[key];
      if (child !== null && typeof child === "object") stack.push(child);
    }
  }
  return undefined;
}

/** Whether a document needs the `classify` slot. */
export function usesClassify(value: unknown): boolean {
  return classifyNeededBy(value) !== undefined;
}

/** How the card names the source at `path`: `source "w"`, or `the source of layer "l"`. */
function sourceLabel(value: Obj, version: 1 | 2, path: (string | number)[]): string {
  if (path[path.length - 2] === "sources") return `source "${String(path[path.length - 1])}"`;
  const root = version === 2 ? value["style"] : value;
  const layers = isObject(root) ? root["layers"] : undefined;
  const layer = Array.isArray(layers) ? layers[path[path.length - 2] as number] : undefined;
  return isObject(layer) && typeof layer["id"] === "string" ? `the source of layer "${layer["id"]}"` : "an inline source";
}

/**
 * What in a document needs the `source-checks` slot (`source "w" (type:
 * grid)`, `source "p" (a PMTiles URL)`), or undefined. `version` as the
 * checks take it: 1 for a v1 map or a story.
 */
export function sourceChecksNeededBy(value: unknown, version: 1 | 2): string | undefined {
  if (!isObject(value)) return undefined;
  for (const { source, path, runtime } of sourcesOf(value, version)) {
    const label = () => sourceLabel(value, version, path);
    if (source["type"] === "grid" || source["type"] === "3d-tiles") return `${label()} (type: ${source["type"]})`;
    const format = formatFromUrl(source["url"]);
    if (format !== undefined) return `${label()} (a ${FORMAT_INFO[format].label} URL)`;
    const nested = isObject(source["runtime"]) ? source["runtime"] : undefined;
    for (const holder of [source, runtime, nested]) {
      const key = holder && SOURCE_CHECK_KEYS.find((k) => holder[k] !== undefined);
      if (key) return `${label()} (${key}:)`;
    }
  }
  // A time parameter (ml-nb1.4 U6), wherever the model reads it from.
  const runtime = value["runtime"];
  const parameters = (version === 2 && isObject(runtime) && runtime["parameters"]) || value["parameters"];
  for (const [key, meta] of Object.entries(isObject(parameters) ? parameters : {})) {
    if (isObject(meta) && meta["type"] === "time") return `parameter "${key}" (type: time)`;
  }
  // A playback control (ml-nb1.4 U8): the checks say whether it names a time parameter.
  const controls = (version === 2 && isObject(runtime) && runtime["controls"]) || value["controls"];
  if (isObject(controls) && controls["playback"]) return "controls.playback";
  // A flow or field layer, whatever its source: the grid checks say what it needs.
  const root = version === 2 ? value["style"] : value;
  const layers = isObject(root) ? root["layers"] : undefined;
  for (const layer of Array.isArray(layers) ? layers : []) {
    if (isObject(layer) && (layer["type"] === "flow" || layer["type"] === "field" || layer["type"] === "3d-tiles")) {
      return `layer "${String(layer["id"])}" (type: ${layer["type"]})`;
    }
  }
  return undefined;
}

/** Whether a document needs the `source-checks` slot. */
export function usesSourceChecks(value: unknown, version: 1 | 2): boolean {
  return sourceChecksNeededBy(value, version) !== undefined;
}

/** What in a document needs the `sun` slot (`light.sun`), or undefined. */
export function sunNeededBy(value: unknown, version: 1 | 2): string | undefined {
  const root = isObject(value) && version === 2 ? value["style"] : value;
  const light = isObject(root) ? root["light"] : undefined;
  return isObject(light) && light["sun"] !== undefined ? "light.sun" : undefined;
}

/** The slots a document needs, registered or not, with what needs each. */
function needs(value: unknown, version: 1 | 2): Partial<Record<DocumentExtensionName, string>> {
  const out: Partial<Record<DocumentExtensionName, string>> = {};
  const classify = classifyNeededBy(value);
  if (classify) out.classify = classify;
  const checks = sourceChecksNeededBy(value, version);
  if (checks) out["source-checks"] = checks;
  const sun = sunNeededBy(value, version);
  if (sun) out.sun = sun;
  return out;
}

/** The slots a document needs, registered or not. */
export function extensionsNeededBy(value: unknown, version: 1 | 2): DocumentExtensionName[] {
  return Object.keys(needs(value, version)) as DocumentExtensionName[];
}

/**
 * Throw {@link ExtensionPending} when the document needs a slot that is
 * still empty (every such slot, at once, with what needs it).
 */
export function requireExtensionsFor(value: unknown, version: 1 | 2): void {
  const reasons = needs(value, version);
  const missing = (Object.keys(reasons) as DocumentExtensionName[]).filter((name) => !extensionSlot(name));
  if (missing.length > 0) throw new ExtensionPending(missing, reasons);
}

/** Loading a set of slots from one seam: {@link createSlotLoader}'s result. */
export interface SlotLoader<N extends ExtensionName> {
  /**
   * Download and register the named slots' chunks, side by side.
   *
   * @param reasons - What in the document needs each ({@link ExtensionPending.reasons}):
   *   a failure carries it as `neededBy`, for the card.
   * @throws {FormatError} (code `"chunk"`) when a chunk can't be downloaded,
   *   as the seam's `getDecoder` does; nothing is kept, so the next call asks again.
   */
  load(names: Iterable<N>, reasons?: Partial<Record<N, string>>): Promise<void>;
  /** Start loading the named slots' chunks without waiting (never rejects: the reader that needs them reports). */
  prefetch(names: Iterable<N>): void;
}

/**
 * The slot loader over one seam's `getDecoder`: this file's for the document
 * side's slots, runtime-extensions.ts's for the runtime's.
 */
export function createSlotLoader<N extends ExtensionName>(getDecoder: (name: N) => Promise<unknown>): SlotLoader<N> {
  async function load(names: Iterable<N>, reasons: Partial<Record<N, string>> = {}): Promise<void> {
    await Promise.all(
      [...new Set(names)].map(async (name) => {
        if (extensionSlot(name)) return;
        let extension: ExtensionSlots[N];
        try {
          extension = (await getDecoder(name)) as ExtensionSlots[N];
        } catch (error) {
          // A copy of the seam's error (it may be shared by other waiters), saying what needed the file.
          const neededBy = reasons[name];
          if (neededBy && isFormatError(error)) throw Object.assign(new FormatError(error.failure), { neededBy });
          throw error;
        }
        registerExtension(name, extension as never);
      })
    );
  }
  function prefetch(names: Iterable<N>): void {
    const missing = [...names].filter((name) => !extensionSlot(name));
    if (missing.length > 0) load(missing).catch(() => undefined);
  }
  return { load, prefetch };
}

/** The document side's slots, from the document seam (formats/document-loaders.ts). */
const documentSlots = createSlotLoader<DocumentExtensionName>((name) => getDecoder(name));

/**
 * Download and register the named document slots' chunks, side by side
 * ({@link SlotLoader.load}).
 */
export const loadExtensions: SlotLoader<DocumentExtensionName>["load"] = documentSlots.load;

/** Start loading the named document slots' chunks without waiting ({@link SlotLoader.prefetch}). */
export const prefetchExtensions: SlotLoader<DocumentExtensionName>["prefetch"] = documentSlots.prefetch;

/**
 * The document slots `error` waits on, when it is an {@link ExtensionPending}
 * this file can fill: a parse only ever needs document slots, and one naming
 * a runtime slot is not the parser's to load.
 */
export function pendingDocumentSlots(error: unknown): ExtensionPending & { names: DocumentExtensionName[] } | undefined {
  return isExtensionPending(error) && error.names.every(isDocumentExtension)
    ? (error as ExtensionPending & { names: DocumentExtensionName[] })
    : undefined;
}

/**
 * `parse()`, at once when it needs no empty slot; else once the slots it
 * names are loaded (a promise). Rejects with the chunk's error when one
 * can't be downloaded.
 */
export function withExtensions<T>(parse: () => T, attempts = 3): T | Promise<T> {
  try {
    return parse();
  } catch (error) {
    const pending = pendingDocumentSlots(error);
    if (!pending || attempts <= 1) throw error;
    return loadExtensions(pending.names, pending.reasons).then(() => withExtensions(parse, attempts - 1));
  }
}

/**
 * The slots drawing `value` (a layer, or a document's layers and sources)
 * reads that are still empty, loading: `undefined` when there is nothing to
 * wait for, so a caller stays synchronous then. The render side reads only
 * `classify` (a layer's record, a COG `colorRamp:`'s palettes); a parsed
 * document has it already, a layer handed to `addLayer` or a programmatic
 * update may not.
 */
export function renderExtensionsLoading(value: unknown): Promise<void> | undefined {
  if (extensionSlot("classify")) return undefined;
  const neededBy = classifyNeededBy(value);
  return neededBy ? loadExtensions(["classify"], { classify: neededBy }) : undefined;
}

/**
 * The slots a document's text seems to need, from a cheap scan: a
 * `classify`/`colorRamp` key; a `type: grid`, a `stac` key, a `format:`
 * naming a cloud-native format, or a `url:`/`data:` naming a cloud-native
 * file; a `sun:` key. Only for starting downloads early ({@link prefetchExtensions}):
 * the parse decides.
 */
export function extensionsNamedIn(text: string): DocumentExtensionName[] {
  const names: DocumentExtensionName[] = [];
  if (typeof text !== "string") return names;
  if (/\b(?:classify|colorRamp)["']?\s*[:=.\]]/.test(text)) names.push("classify");
  if (
    /\btype["']?\s*[:=]\s*["']?(?:grid|time)\b/.test(text) ||
    /\bstac["']?\s*[:=.\]]/.test(text) ||
    /\bformat["']?\s*[:=]\s*["']?(?:pmtiles|flatgeobuf|geoparquet|cog)\b/.test(text) ||
    /\b(?:url|data)["']?\s*[:=]\s*["']?(?:pmtiles:\/\/|cog:\/\/|[^\s"',}\]]*\.(?:pmtiles|fgb|(?:geo)?parquet|tiff?)\b)/i.test(text)
  ) {
    names.push("source-checks");
  }
  if (/\bsun["']?\s*[:=]/.test(text)) names.push("sun");
  return names;
}
