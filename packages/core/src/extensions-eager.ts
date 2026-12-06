/**
 * @file Every extension slot filled at import (ml-7qa.5 U2)
 * @module @maplibre-yaml/core/extensions-eager
 *
 * @description
 * Imported for its effect by the npm root entry (`index.ts`, so also the
 * CLI, Astro's build and `index.browser.js`) and the parser barrel: their
 * synchronous APIs (`YAMLParser`, `toModel`, `MapRenderer`, the JSON
 * Schema emitter) read `classify:` and check sources exactly as before.
 * The CDN entry and `/register` never import it; they fill the slots on
 * first use (extension-slots.ts).
 */

import * as classify from "./classify/extension";
import * as sourceChecks from "./parser/source-checks";
import { registerExtension } from "./extension-slots";

registerExtension("classify", classify);
registerExtension("source-checks", sourceChecks);
