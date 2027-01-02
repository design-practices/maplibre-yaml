// @vitest-environment node
/**
 * @file The ADR-002 entries' import graphs ratchet (bead ml-0vdf.23)
 *
 * @description
 * scripts/adr-002-entry-graphs.mjs walks each internal entry
 * (`entries/document.ts`, `document/style.ts`, `runtime.ts`, `formats.ts`)
 * through every import it reaches and lists each edge that leaves the
 * entry's future package, using the boundary lint's file → package table.
 * Today's tree still has knots, so the test asserts against the committed
 * allowlist (`entries/allowlist.json`) in both directions:
 *
 * - a crossing the allowlist lacks is a new knot: cut it, do not list it;
 * - an allowlisted crossing that is gone is a cut knot: shrink the list with
 *   `node scripts/adr-002-entry-graphs.mjs --write`, so it cannot come back.
 */
import { describe, expect, it } from "vitest";
import { ENTRIES, readAllowlist, walkAll } from "../../../../scripts/adr-002-entry-graphs.mjs";

const walks = walkAll();
const allowlist = readAllowlist();

describe("ADR-002 entry graphs stay inside their packages, up to the allowlist", () => {
  for (const name of Object.keys(ENTRIES)) {
    it(`${name}: no crossing beyond the allowlist`, () => {
      const allowed = new Set(allowlist[name]);
      const fresh = walks[name].crossings
        .filter((c: { key: string }) => !allowed.has(c.key))
        .map((c: { key: string; reaches: string; chain: string[] }) => `${c.key}: reaches ${c.reaches} via ${c.chain.join(" → ")}`);
      expect(fresh, `new crossings from entries/${ENTRIES[name].file}`).toEqual([]);
    });

    it(`${name}: every allowlisted crossing still exists (ratchet: shrink the list when a knot is cut)`, () => {
      const present = new Set(walks[name].crossings.map((c: { key: string }) => c.key));
      const stale = allowlist[name].filter((key: string) => !present.has(key));
      expect(stale, "cut knots still in entries/allowlist.json; run node scripts/adr-002-entry-graphs.mjs --write").toEqual([]);
    });
  }

  it("the entries reach files (the walk is not vacuous)", () => {
    for (const name of Object.keys(ENTRIES)) expect(walks[name].reached).toBeGreaterThan(10);
  });
});
