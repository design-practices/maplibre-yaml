/**
 * The effects contract's support matrix (ml-3mwb.7 U3, R14, R15, KTD3):
 * packages/effects/src/contract-matrix.json is one committed declaration
 * that e2e/effects-contract.spec.ts runs cell by cell and the guide's
 * support table renders. This suite keeps the file well-formed and in step
 * with the contract's kinds:
 *
 *  - every kind × projection cell is present exactly once, for exactly the
 *    kinds the contract covers (CONTRACT_KINDS, from the built
 *    `@maplibre-yaml/effects/contract-inputs-doc`) and the three projections;
 *  - every cell has a status and a maplibre-gl floor at or above its
 *    projection's (KTD9: 5.0.0 Mercator, 5.24.0 globe, 6.23.0 terrain);
 *  - a pending cell names a well-formed bead; a built cell names a demo
 *    (a page that exists, and a query) and no bead, and a built cell of a
 *    kind the contract still calls pending says why in a note naming its bead;
 *  - the spec reads this file and skips pending cells by their bead.
 *
 * The browser half — built cells drawing, pending cells skipping, absence
 * below the floor — is e2e/effects-contract.spec.ts.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CONTRACT_KINDS } from "@maplibre-yaml/effects/contract-inputs-doc";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const MATRIX_PATH = "packages/effects/src/contract-matrix.json";
const SPEC_PATH = "e2e/effects-contract.spec.ts";
const HELPER_PATH = "e2e/effects-contract-page.ts";
const { cells } = JSON.parse(readFileSync(join(ROOT, MATRIX_PATH), "utf8"));

const PROJECTIONS = ["mercator", "globe", "terrain"];
const FLOORS = { mercator: "5.0.0", globe: "5.24.0", terrain: "6.23.0" };
const BEAD = /^ml-[a-z0-9]+(\.[0-9]+)*$/;
const SEMVER = /^\d+\.\d+\.\d+$/;
const FIELDS = new Set(["kind", "projection", "status", "floor", "bead", "demo", "note"]);

const cmp = (a, b) => {
  const [x, y] = [a.split(".").map(Number), b.split(".").map(Number)];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
};
const name = (c) => `${c.kind} × ${c.projection}`;

test("the matrix's kinds are CONTRACT_KINDS' ids, each on every projection, no cell twice", () => {
  const kinds = CONTRACT_KINDS.map((k) => k.id);
  assert.deepEqual([...new Set(cells.map((c) => c.kind))].sort(), [...kinds].sort(), "kinds ≠ CONTRACT_KINDS ids");
  const seen = new Map();
  for (const c of cells) {
    assert.ok(PROJECTIONS.includes(c.projection), `${name(c)}: projection is one of ${PROJECTIONS.join(", ")}`);
    seen.set(name(c), (seen.get(name(c)) ?? 0) + 1);
  }
  for (const k of kinds)
    for (const p of PROJECTIONS) assert.equal(seen.get(`${k} × ${p}`), 1, `${k} × ${p}: one cell (found ${seen.get(`${k} × ${p}`) ?? 0})`);
  assert.equal(cells.length, kinds.length * PROJECTIONS.length);
});

test("every cell has a status and a floor at or above its projection's", () => {
  for (const c of cells) {
    for (const f of Object.keys(c)) assert.ok(FIELDS.has(f), `${name(c)}: unknown field ${f}`);
    assert.ok(c.status === "built" || c.status === "pending", `${name(c)}: status is built or pending (got ${c.status})`);
    assert.match(String(c.floor ?? ""), SEMVER, `${name(c)}: floor is a maplibre-gl version (x.y.z)`);
    assert.ok(cmp(c.floor, FLOORS[c.projection]) >= 0, `${name(c)}: floor ${c.floor} is below ${c.projection}'s ${FLOORS[c.projection]} (KTD9)`);
  }
});

test("a pending cell names a well-formed bead; a built cell names a demo that exists, and no bead", () => {
  for (const c of cells) {
    if (c.status === "pending") {
      assert.equal(typeof c.bead, "string", `${name(c)}: a pending cell names its bead`);
      assert.match(c.bead, BEAD, `${name(c)}: bead id ${c.bead} is malformed`);
    } else {
      assert.equal(c.bead, undefined, `${name(c)}: a built cell has no bead (put a follow-up in note)`);
      assert.equal(typeof c.demo?.page, "string", `${name(c)}: a built cell names its demo page`);
      assert.equal(typeof c.demo?.query, "string", `${name(c)}: a built cell names its demo query`);
      assert.ok(c.demo.page.startsWith("/"), `${name(c)}: the demo page is a server path`);
      assert.ok(existsSync(join(ROOT, c.demo.page)), `${name(c)}: demo page ${c.demo.page} exists`);
      const doc = new URLSearchParams(c.demo.query).get("doc");
      if (doc) assert.ok(existsSync(join(ROOT, dirname(c.demo.page), `${doc}.yaml`)), `${name(c)}: the demo's doc=${doc} exists`);
    }
    if (c.demo !== undefined) assert.equal(typeof c.demo.page, "string", `${name(c)}: demo is { page, query }`);
    for (const id of String(c.note ?? "").match(/ml-[\w.]+/g) ?? []) assert.match(id, BEAD, `${name(c)}: note's bead id ${id} is malformed`);
  }
});

test("a built cell of a kind the contract still calls pending says why, naming its bead", () => {
  const pendingKinds = new Set(CONTRACT_KINDS.filter((k) => k.status === "pending").map((k) => k.id));
  for (const c of cells.filter((c) => c.status === "built" && pendingKinds.has(c.kind))) {
    assert.match(String(c.note ?? ""), /ml-[a-z0-9]+(\.[0-9]+)*/, `${name(c)}: built, but ${c.kind} is pending in CONTRACT_KINDS — the note names the bead`);
  }
});

test("the spec reads this file and skips a pending cell by its bead", () => {
  const helper = readFileSync(join(ROOT, HELPER_PATH), "utf8");
  const spec = readFileSync(join(ROOT, SPEC_PATH), "utf8");
  assert.ok(helper.includes(`"${MATRIX_PATH}"`), `${HELPER_PATH} reads ${MATRIX_PATH}`);
  assert.ok(spec.includes("test.skip(true, `pending: ${cell.bead}`)"), `${SPEC_PATH} skips pending cells as pending: <bead>`);
});
