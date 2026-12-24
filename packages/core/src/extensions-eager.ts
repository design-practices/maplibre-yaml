/**
 * @file Every extension slot filled at import, every reader's wording registered (ml-7qa.5 U2, U3, U4)
 * @module @maplibre-yaml/core/extensions-eager
 *
 * @description
 * Imported for its effect by the npm root entry (`index.ts`, so also the
 * CLI, Astro's build and `index.browser.js`) and the parser barrel: their
 * synchronous APIs (`YAMLParser`, `toModel`, `MapRenderer`, the JSON
 * Schema emitter) read `classify:`, check sources and draw the map's
 * extras exactly as before.
 * The CDN entry and `/register` never import it; they fill the slots on
 * first use (extension-slots.ts).
 */

import * as classify from "./classify/extension";
import * as sourceChecks from "./parser/source-checks";
import * as extras from "./renderer/extras";
import * as messages from "./components/messages";
import * as sun from "./sun/extension";
import { registerExtension } from "./extension-slots";
import { registerFailureWording } from "./formats/describe-failure";
import { describeCloudReaderFailure } from "./formats/wording/large-data";
import { describeCogReaderFailure } from "./formats/wording/cog";
import { describeGridReaderFailure } from "./formats/wording/grid";
import { describeStacReaderFailure } from "./formats/wording/stac";

registerExtension("classify", classify);
registerExtension("source-checks", sourceChecks);
// The map's extras (ml-7qa.5 U3): `MapRenderer`'s legend, controls,
// markers, images, params panel and 3D apply in the same turn as before.
registerExtension("extras", extras);
// The message catalogue and the error UI (ml-7qa.5 U4): cards and notices in the same turn as before.
registerExtension("messages", messages);
// `light.sun` (ml-3mwb U3): resolved and checked in the same turn.
registerExtension("sun", sun);
// The reader chunks' wording (ml-7qa.5 U4): a `FormatError` built outside a
// reader (a script, a test, `mlym`) reads as it does from the reader itself.
for (const wording of [describeCloudReaderFailure, describeCogReaderFailure, describeGridReaderFailure, describeStacReaderFailure]) {
  registerFailureWording(wording);
}
