/**
 * @file The runtime's extension slots filled at import: the map's extras and the messages (ml-7qa.5 U3, U4; ADR-002 decoders split, step 4)
 * @module @maplibre-yaml/core/runtime-extensions-eager
 *
 * @description
 * The runtime half of extensions-eager.ts, imported for its effect by the
 * npm root entry (`index.ts`, so also the CLI, Astro's build and
 * `index.browser.js`) beside it: `MapRenderer`'s legend, controls, markers,
 * images, params panel and 3D, and `<ml-map>`'s cards and notices, apply in
 * the same turn as before. The CDN entry and `/register` never import it;
 * they fill these slots on first use (runtime-extensions.ts).
 */

import * as extras from "./renderer/extras";
import * as messages from "./components/messages";
import { registerExtension } from "./extension-slots";

// The map's extras (ml-7qa.5 U3): `MapRenderer`'s legend, controls,
// markers, images, params panel and 3D apply in the same turn as before.
registerExtension("extras", extras);
// The message catalogue and the error UI (ml-7qa.5 U4): cards and notices in the same turn as before.
registerExtension("messages", messages);
