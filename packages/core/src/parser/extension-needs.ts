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
 *   its `runtime:`.
 *
 * {@link extensionsNamedIn} is only a prefetch: a scan of the text that
 * starts the downloads while the text is still being parsed. Correctness
 * never depends on it.
 */

import { getDecoder } from "../formats/decoders";
import { formatFromUrl } from "../formats/detect";
import {
  ExtensionPending,
  extensionSlot,
  isExtensionPending,
  registerExtension,
  type ExtensionName,
  type ExtensionSlots,
} from "../extension-slots";
import { sourcesOf } from "./sources-of";

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/** Keys whose subtree is data, never document (the classify checks skip them too). */
const PAYLOAD_KEYS = new Set(["data", "prefetchedData"]);

/** Keys that put an object in `classify`'s hands. */
const CLASSIFY_KEYS = ["classify", "colorRamp", "maplibre-yaml:classify"];

/** Source keys the source checks read. */
const SOURCE_CHECK_KEYS = ["format", "load", "columns", "stream", "stac", "colorRamp"];

/** Whether a document needs the `classify` slot. */
export function usesClassify(value: unknown): boolean {
  const stack: unknown[] = [value];
  while (stack.length > 0) {
    const node = stack.pop();
    if (Array.isArray(node)) {
      for (const item of node) if (item !== null && typeof item === "object") stack.push(item);
      continue;
    }
    if (!isObject(node)) continue;
    for (const key of CLASSIFY_KEYS) if (Object.prototype.hasOwnProperty.call(node, key)) return true;
    if (isObject(node["categories"])) return true;
    for (const key of Object.keys(node)) {
      if (PAYLOAD_KEYS.has(key)) continue;
      const child = node[key];
      if (child !== null && typeof child === "object") stack.push(child);
    }
  }
  return false;
}

/** Whether a document needs the `source-checks` slot (`version` as the checks take it: 1 for a v1 map or a story). */
export function usesSourceChecks(value: unknown, version: 1 | 2): boolean {
  if (!isObject(value)) return false;
  for (const { source, runtime } of sourcesOf(value, version)) {
    if (source["type"] === "grid" || formatFromUrl(source["url"]) !== undefined) return true;
    const nested = isObject(source["runtime"]) ? source["runtime"] : undefined;
    for (const holder of [source, runtime, nested]) {
      if (holder && SOURCE_CHECK_KEYS.some((key) => holder[key] !== undefined)) return true;
    }
  }
  return false;
}

/** The slots a document needs, registered or not. */
export function extensionsNeededBy(value: unknown, version: 1 | 2): ExtensionName[] {
  const names: ExtensionName[] = [];
  if (usesClassify(value)) names.push("classify");
  if (usesSourceChecks(value, version)) names.push("source-checks");
  return names;
}

/**
 * Throw {@link ExtensionPending} when the document needs a slot that is
 * still empty (every such slot, at once).
 */
export function requireExtensionsFor(value: unknown, version: 1 | 2): void {
  const missing = extensionsNeededBy(value, version).filter((name) => !extensionSlot(name));
  if (missing.length > 0) throw new ExtensionPending(missing);
}

/**
 * Download and register the named slots' chunks, side by side.
 *
 * @throws {FormatError} (code `"chunk"`) when a chunk can't be downloaded,
 *   as {@link getDecoder} does; nothing is kept, so the next call asks again.
 */
export async function loadExtensions(names: Iterable<ExtensionName>): Promise<void> {
  await Promise.all(
    [...new Set(names)].map(async (name) => {
      if (extensionSlot(name)) return;
      const extension = (await getDecoder(name)) as ExtensionSlots[typeof name];
      registerExtension(name, extension as never);
    })
  );
}

/** Start loading the named slots' chunks without waiting (never rejects: the reader that needs them reports). */
export function prefetchExtensions(names: Iterable<ExtensionName>): void {
  const missing = [...names].filter((name) => !extensionSlot(name));
  if (missing.length > 0) loadExtensions(missing).catch(() => undefined);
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
    if (!isExtensionPending(error) || attempts <= 1) throw error;
    return loadExtensions(error.names).then(() => withExtensions(parse, attempts - 1));
  }
}

/**
 * The slots a document's text seems to need, from a cheap scan: a
 * `classify`/`colorRamp` key; a `type: grid`, a `stac` key, a `format:`
 * naming a cloud-native format, or a `url:`/`data:` naming a cloud-native
 * file. Only for starting downloads early ({@link prefetchExtensions}):
 * the parse decides.
 */
export function extensionsNamedIn(text: string): ExtensionName[] {
  const names: ExtensionName[] = [];
  if (typeof text !== "string") return names;
  if (/\b(?:classify|colorRamp)["']?\s*[:=.\]]/.test(text)) names.push("classify");
  if (
    /\btype["']?\s*[:=]\s*["']?grid\b/.test(text) ||
    /\bstac["']?\s*[:=.\]]/.test(text) ||
    /\bformat["']?\s*[:=]\s*["']?(?:pmtiles|flatgeobuf|geoparquet|cog)\b/.test(text) ||
    /\b(?:url|data)["']?\s*[:=]\s*["']?(?:pmtiles:\/\/|cog:\/\/|[^\s"',}\]]*\.(?:pmtiles|fgb|(?:geo)?parquet|tiff?)\b)/i.test(text)
  ) {
    names.push("source-checks");
  }
  return names;
}
