#!/usr/bin/env node
/**
 * Derive the fixture's z12 tiles from its z13 tiles (ml-5ya9).
 *
 * The Isometric twin shows the city below z13 too (its pixel size follows
 * the zoom), so its source starts at z12. OpenFreeMap's real z12 tiles are
 * not vendored: each z12 tile here is its z13 children in the fixture
 * (one per z12 tile: the bbox straddles a z12 corner), halved into the
 * parent's extent, with only the layers the Isometric twin draws below z13
 * (transportation, landcover, water, place). OpenMapTiles has no buildings
 * below z13 either.
 *
 * Run from the repo root:  node examples/gallery/fixtures/omt/derive-z12.mjs
 */
import { createRequire } from "node:module";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "../../../..");
// The tile codecs are the effects package's dev dependencies.
const require = createRequire(join(ROOT, "packages/effects/package.json"));
const load = (name) => import(pathToFileURL(require.resolve(name)).href);
const { default: Pbf } = await load("pbf");
const { VectorTile } = await load("@mapbox/vector-tile");
const { fromVectorTileJs } = await load("@maplibre/vt-pbf");

const LAYERS = ["transportation", "landcover", "water", "place"];

/** z12 tile key → its z13 children in the fixture, with their quadrant. */
const parents = new Map();
for (const x of readdirSync(join(HERE, "13"))) {
  for (const file of readdirSync(join(HERE, "13", x))) {
    const y = Number(file.replace(".pbf", ""));
    const cx = Number(x);
    const key = `${cx >> 1}/${y >> 1}`;
    if (!parents.has(key)) parents.set(key, []);
    parents.get(key).push({ path: join(HERE, "13", x, file), qx: cx & 1, qy: y & 1 });
  }
}

for (const [key, children] of parents) {
  const layers = {};
  for (const name of LAYERS) {
    const features = [];
    let extent = 4096;
    for (const child of children) {
      const tile = new VectorTile(new Pbf(readFileSync(child.path)));
      const layer = tile.layers[name];
      if (!layer) continue;
      extent = layer.extent;
      for (let i = 0; i < layer.length; i++) {
        const f = layer.feature(i);
        const rings = f
          .loadGeometry()
          .map((ring) => ring.map((p) => ({ x: Math.round((p.x + child.qx * extent) / 2), y: Math.round((p.y + child.qy * extent) / 2) })));
        features.push({ type: f.type, properties: f.properties, id: f.id, extent, loadGeometry: () => rings });
      }
    }
    if (features.length) {
      layers[name] = { version: 2, name, extent, length: features.length, feature: (i) => features[i] };
    }
  }
  const out = join(HERE, "12", `${key}.pbf`);
  if (!existsSync(dirname(out))) mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, fromVectorTileJs({ layers }));
  console.log(`12/${key}.pbf: ${Object.keys(layers).join(", ")} (${children.length} z13 tile${children.length === 1 ? "" : "s"})`);
}
