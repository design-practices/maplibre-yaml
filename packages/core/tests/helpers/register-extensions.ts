/**
 * Vitest setup: the extension slots (`classify:`, the source checks, the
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
 */
import { beforeAll } from "vitest";
import * as classify from "../../src/classify/extension";
import * as sourceChecks from "../../src/parser/source-checks";
import { registerExtension } from "../../src/extension-slots";

registerExtension("classify", classify);
registerExtension("source-checks", sourceChecks);

beforeAll(async () => {
  registerExtension("extras", await import("../../src/renderer/extras"));
});
