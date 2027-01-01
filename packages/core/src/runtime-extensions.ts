/**
 * @file The runtime's extension slots, loaded on first use: the map's extras and the messages (ADR-002 decoders split, step 4)
 * @module @maplibre-yaml/core/runtime-extensions
 *
 * @description
 * The runtime side of extension-slots.ts. Its slots, `extras` (the legend,
 * controls, markers, images and params panel: renderer/extras.ts) and
 * `messages` (the catalogue, error card and notice: components/messages.ts),
 * are core-code chunks of the runtime seam (`CORE_LOADERS` in
 * formats/decoders.ts), and nothing a parse reads needs them. The renderer,
 * the story legend and `<ml-map>` load them here; the parser's loader
 * (parser/extension-needs.ts) loads the document side's slots only, from
 * the document seam. Both are the one {@link createSlotLoader}, over their
 * own seam.
 */

import { getDecoder } from "./formats/decoders";
import { createSlotLoader, type SlotLoader } from "./parser/extension-needs";
import type { RuntimeExtensionName } from "./extension-slots";

/** The runtime's slots, from the runtime seam (formats/decoders.ts). */
const runtimeSlots = createSlotLoader<RuntimeExtensionName>((name) => getDecoder(name));

/**
 * Download and register the named runtime slots' chunks, side by side
 * ({@link SlotLoader.load}).
 *
 * @throws {FormatError} (code `"chunk"`) when a chunk can't be downloaded;
 *   with `reasons`, the error carries what needed it as `neededBy`.
 */
export const loadRuntimeExtensions: SlotLoader<RuntimeExtensionName>["load"] = runtimeSlots.load;

/** Start loading the named runtime slots' chunks without waiting; never rejects ({@link SlotLoader.prefetch}). */
export const prefetchRuntimeExtensions: SlotLoader<RuntimeExtensionName>["prefetch"] = runtimeSlots.prefetch;
