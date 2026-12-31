/**
 * @file The message catalogue and the error UI, loaded on a page's first problem (ml-7qa.5 U4)
 * @module @maplibre-yaml/core/components/messages
 *
 * @description
 * A core-code chunk (`chunks/messages.js`, `CORE_LOADERS` in
 * formats/decoders.ts): the student-message catalogue (what a `src` that
 * didn't load, a basemap that never loaded, a layer, a source or a data
 * file that failed says), the error card's markup and the notice. `<ml-map>`
 * loads it on its first problem (components/messages-slot.ts) and words the
 * card and the notice once it is in; what must read without it is the
 * entry's (first-line.ts). The npm root entry registers it at import
 * (extensions-eager.ts), where every API stays synchronous.
 */

export * from "./student-messages.js";
export { createErrorCard } from "./error-card.js";
export { MapNotice } from "./map-notice.js";
// The plugin slot's wording (plugins.ts; RFC 2026-12-28-003 §3): refused protocol, second plugin, document version.
export { pluginMessage } from "../plugin-messages.js";
