/**
 * Vitest setup: the extension slots (`classify:`, the source checks, `light.sun`, the
 * map's extras) filled at once, as the npm root entry fills them at import
 * (ml-7qa.5 U2, U3). Tests import src modules piecemeal; the lazy path has
 * its own tests (tests/parser/extension-parity.test.ts,
 * tests/parser/extension-needs.test.ts, tests/renderer/extras-needs.test.ts),
 * which empty the slots with `emptyExtensionSlotsForTests`.
 *
 * The extras (legend, controls, markers…) reach maplibre-gl through the
 * interop module, so they are registered in a `beforeAll`: after the test
 * file's own `vi.mock("maplibre-gl", …)` is in place, so they share its
 * mocked module rather than load the real one first.
 *
 * In a file that doesn't mock maplibre-gl, that registration loads the real
 * one. maplibre-gl 4 and 5 are a UMD bundle that calls
 * `URL.createObjectURL` (for its worker) when it loads, and jsdom has no
 * object URLs: the same shim the renderer conformance suites use, here once
 * for every file, so the 4.x and 5.x CI legs load it too (6.x is ESM, with
 * no load-time call).
 */
import { beforeAll } from "vitest";
import * as classify from "../../src/classify/extension";
import * as sourceChecks from "../../src/parser/source-checks";
import * as messages from "../../src/components/messages";
import * as sun from "../../src/sun/extension";
import { registerExtension } from "../../src/extension-slots";
import { registerFailureWording } from "../../src/formats/describe-failure";
import { describeCloudReaderFailure } from "../../src/formats/wording/large-data";
import { describeCogReaderFailure } from "../../src/formats/wording/cog";
import { describeGridReaderFailure } from "../../src/formats/wording/grid";
import { describeStacReaderFailure } from "../../src/formats/wording/stac";

registerExtension("classify", classify);
registerExtension("source-checks", sourceChecks);
// The message catalogue and the error UI (ml-7qa.5 U4): cards and notices in the same turn.
registerExtension("messages", messages);
// `light.sun` (ml-3mwb U3): resolved and checked in the same turn.
registerExtension("sun", sun);
// The reader chunks' wording (ml-7qa.5 U4), as the npm root entry registers it.
for (const wording of [describeCloudReaderFailure, describeCogReaderFailure, describeGridReaderFailure, describeStacReaderFailure]) {
  registerFailureWording(wording);
}

const objectUrls = globalThis.URL as unknown as { createObjectURL?: () => string; revokeObjectURL?: () => void };
objectUrls.createObjectURL ??= () => "blob:vitest-setup";
objectUrls.revokeObjectURL ??= () => undefined;

beforeAll(async () => {
  registerExtension("extras", await import("../../src/renderer/extras"));
});
