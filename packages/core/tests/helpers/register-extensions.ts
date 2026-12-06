/**
 * Vitest setup: the extension slots (`classify:`, the source checks) filled
 * at once, as the npm root entry fills them at import (ml-7qa.5 U2). Tests
 * import src modules piecemeal; the lazy path has its own tests
 * (tests/parser/extension-parity.test.ts, tests/parser/extension-needs.test.ts),
 * which empty the slots with `emptyExtensionSlotsForTests`.
 */
import "../../src/extensions-eager";
