/**
 * The effects gallery's binding profiles (ml-3mwb U11, KTD10): each look runs
 * on OpenMapTiles, the Protomaps basemap and Overture through a profile at
 * public/looks/<look>/profiles/<schema>.yaml, applied with
 * public/looks/profile.js. This suite pins, per look and profile:
 *
 *  - the OpenMapTiles profile IS the look: applied to the look's own
 *    document it changes nothing, so the profile and the document can't
 *    drift apart;
 *  - every profile applies (each entry names a layer the look has, or copies
 *    one with `from:`), and the result is a valid map document — also with
 *    every effect binding removed (`withoutBindings`, the all-absent check);
 *  - a profile's `effect:` entries bind only attributes the look's effect
 *    declares, and its layers name only sources the profile or the look
 *    defines;
 *  - Protomaps moves every layer off OpenMapTiles; Overture moves the
 *    buildings (with their parts) and the roads, and declares `promoteId`.
 *
 * The browser half (each profile's bindings resolving to the data's values
 * on hermetic Protomaps- and Overture-shaped fixtures, and every look still
 * reading as itself with its bindings absent) is e2e/effects-gallery.spec.ts,
 * test 11.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parse, stringify } from "yaml";
import { YAMLParser } from "@maplibre-yaml/core";
import { applyProfile, withoutBindings } from "../public/looks/profile.js";

const DOCS = join(dirname(fileURLToPath(import.meta.url)), "..");
const LOOKS = join(DOCS, "public", "looks");
const NAMES = ["gridrunner", "night", "night-kodachrome", "watercolour", "ink", "isometric"];
const SCHEMAS = ["openmaptiles", "protomaps", "overture"];

const read = (path) => parse(readFileSync(path, "utf8"), { merge: true });

/** The attributes each effect type declares, from the look's effect.js. */
async function declared(dir) {
  const { z } = createRequire(join(DOCS, "..", "packages/effects/package.json"))("zod/v3");
  const mod = await import(pathToFileURL(join(LOOKS, dir, "effect.js")).href);
  const out = new Map();
  mod.register({
    registerEffect: (d) => out.set(d.type, Object.keys(d.attributes ?? {})),
    backends: { extrusions: {}, lines: {}, screen: {}, fills: {} },
    z,
  });
  return out;
}

function valid(doc, what) {
  const parsed = YAMLParser.safeParseMapBlock(stringify(doc));
  assert.ok(parsed.success, `${what}: ${JSON.stringify(parsed.errors)}`);
}

for (const name of NAMES) {
  const dir = name.split("-")[0];
  const look = read(join(LOOKS, `${name}.yaml`));

  test(`look ${name}: the OpenMapTiles profile is the look's own binding`, () => {
    const profile = read(join(LOOKS, dir, "profiles", "openmaptiles.yaml"));
    assert.deepEqual(applyProfile(look, profile), look);
    // every layer that reads the data is in the profile
    const bound = look.layers.filter((l) => l.source).map((l) => l.id);
    assert.deepEqual(Object.keys(profile.layers).sort(), bound.sort());
  });

  for (const schema of SCHEMAS) {
    test(`look ${name} on ${schema}: the profile applies, validates, and binds only declared attributes`, async () => {
      const profile = read(join(LOOKS, dir, "profiles", `${schema}.yaml`));
      const attrs = await declared(dir);
      const applied = applyProfile(look, profile);
      valid(applied, `${name} + ${schema}`);
      valid(applyProfile(look, withoutBindings(profile)), `${name} + ${schema} without bindings`);
      for (const [id, entry] of Object.entries(profile.layers)) {
        const layer = applied.layers.find((l) => l.id === id);
        assert.ok(layer, `${schema}: ${id} is not in the applied document`);
        assert.ok(entry.source === undefined || entry.source in profile.sources, `${schema}: ${id} names source ${entry.source}`);
        if (entry.effect) {
          const declares = attrs.get(layer.effect?.type) ?? [];
          for (const key of Object.keys(entry.effect)) {
            assert.ok(declares.includes(key), `${schema}: ${id}.effect.${key} is not an attribute of ${layer.effect?.type} (${declares})`);
          }
        }
      }
      for (const layer of applied.layers) {
        if (layer.source !== undefined) assert.ok(layer.source in applied.sources, `${schema}: ${layer.id} names a missing source`);
      }
      // without bindings, no effect attribute is left bound
      const bare = applyProfile(look, withoutBindings(read(join(LOOKS, dir, "profiles", "openmaptiles.yaml"))));
      for (const layer of bare.layers) {
        for (const key of Object.keys(layer.effect ?? {})) assert.ok(!(attrs.get(layer.effect.type) ?? []).includes(key), `${layer.id}.effect.${key}`);
      }
      if (schema === "protomaps") {
        assert.deepEqual(Object.keys(applied.sources), ["protomaps"]);
      }
      if (schema === "overture") {
        // the buildings (and their parts) and the roads move; the rest stays on OpenMapTiles
        const parts = applied.layers.findIndex((l) => l.id === "buildings-parts");
        assert.equal(applied.layers[parts - 1].id, "buildings");
        assert.equal(applied.layers[parts]["source-layer"], "building_part");
        assert.deepEqual(applied.layers[parts].effect, applied.layers[parts - 1].effect);
        for (const l of applied.layers.filter((l) => l["source-layer"] === "transportation")) assert.fail(`${l.id} is still on OpenMapTiles' roads`);
        assert.deepEqual(applied.sources["overture-buildings"].promoteId, { building: "id", building_part: "id" });
      }
    });
  }
}

test("applyProfile: null removes a key, a missing layer throws, and the look is not changed", () => {
  const look = { sources: { a: { type: "vector" } }, layers: [{ id: "x", type: "fill", source: "a", paint: { "fill-color": "#000", "fill-opacity": 1 }, effect: { type: "t", tone: 1 } }] };
  const before = structuredClone(look);
  const out = applyProfile(look, { sources: { b: { type: "vector" } }, layers: { x: { source: "b", paint: { "fill-opacity": null }, effect: { tone: null } } } });
  assert.deepEqual(look, before);
  assert.deepEqual(out.layers[0], { id: "x", type: "fill", source: "b", paint: { "fill-color": "#000" }, effect: { type: "t" } });
  assert.deepEqual(Object.keys(out.sources), ["b"]);
  assert.throws(() => applyProfile(look, { layers: { y: {} } }), /no layer "y"/);
  assert.throws(() => applyProfile(look, { layers: { y: { from: "z" } } }), /no layer "z"/);
});
