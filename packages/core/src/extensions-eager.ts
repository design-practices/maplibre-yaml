/**
 * @file The document side's extension slots filled at import, every reader's wording registered (ml-7qa.5 U2, U4)
 * @module @maplibre-yaml/core/extensions-eager
 *
 * @description
 * Imported for its effect by the npm root entry (`index.ts`, so also the
 * CLI, Astro's build and `index.browser.js`) and the parser barrel: their
 * synchronous APIs (`YAMLParser`, `toModel`, the JSON Schema emitter) read
 * `classify:`, check sources and resolve `light.sun` exactly as before.
 * The runtime's slots (`extras`, `messages`) are filled by its own half,
 * runtime-extensions-eager.ts, which the npm root entry imports beside this
 * one (ADR-002 decoders split, step 4).
 * The CDN entry and `/register` never import either; they fill the slots on
 * first use (extension-slots.ts).
 */

import * as classify from "./classify/extension";
import * as sourceChecks from "./parser/source-checks";
import * as sun from "./sun/extension";
import { registerExtension } from "./extension-slots";
import { registerFailureWording } from "./formats/describe-failure";
import { describeCloudReaderFailure } from "./formats/wording/large-data";
import { describeCogReaderFailure } from "./formats/wording/cog";
import { describeGridReaderFailure } from "./formats/wording/grid";
import { describeStacReaderFailure } from "./formats/wording/stac";

registerExtension("classify", classify);
registerExtension("source-checks", sourceChecks);
// `light.sun` (ml-3mwb U3): resolved and checked in the same turn.
registerExtension("sun", sun);
// The reader chunks' wording (ml-7qa.5 U4): a `FormatError` built outside a
// reader (a script, a test, `mlym`) reads as it does from the reader itself.
for (const wording of [describeCloudReaderFailure, describeCogReaderFailure, describeGridReaderFailure, describeStacReaderFailure]) {
  registerFailureWording(wording);
}
