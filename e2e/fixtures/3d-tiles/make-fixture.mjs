// Generates the tiny OGC 3D Tiles fixtures the 3D Tiles browser tests route
// to (e2e/3d-tiles.spec.ts, ml-3mwb.7.17; first written for the spike,
// ml-u5np). Uncompressed glb (no Draco/KTX2 decoder needed), a few KB each,
// committed; re-run to change them:
//   node e2e/fixtures/3d-tiles/make-fixture.mjs
//
// - tileset.json + towers.glb: three boxes ("towers") of 40-120 m at
//   Shinjuku, with normals, uvs and a feature ID per box (_FEATURE_ID_0); the
//   root transform takes east/north/up metres at the anchor to ECEF, the
//   boxes' bases on the ellipsoid (height 0).
// - tileset-high.json: the same towers standing at ellipsoidal height 40 m,
//   so `ground: auto` (the root's lowest bound) must draw 40 m at MapLibre's 0.
// - tileset-large.json: the same towers scaled 40x (2-5 km), so they cover
//   pixels at globe zooms (z10), where MapLibre draws the sphere.
// - tileset-facets.json + towers-facets.glb: the towers without normals, as
//   Google's photorealistic tiles come (an effect's i.normal is then each
//   triangle's faceted normal; ml-3mwb.7.17 U6).
// - tileset-meta.json + towers-meta.glb: the towers with an
//   EXT_structural_metadata property table, a `gml_id` per tower (as
//   PLATEAU's buildings carry one); towers-meta-swapped.glb (in
//   tileset-meta-swapped.json) numbers the same towers' feature IDs the
//   other way round, each keeping its gml_id: an effect's i.feature hashes
//   the property, so each tower reads the same value in both (U6).
// - google/: a stand-in for Google's Photorealistic 3D Tiles API, answered
//   by the spec's route for tile.googleapis.com: root.json spans the planet
//   (as Google's does: `ground: auto` raycasts) and names its children with a
//   `session` (as Google's does: the auth plugin carries it on), and the two
//   tiles carry Google-style `asset.copyright` lines ("Data SIO, NOAA;Google"
//   and "Google"), so the credits read "Google; Data SIO, NOAA" sorted by
//   occurrence. a.glb is the towers on a 400 m ground slab, b.glb a slab
//   beside it.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const OUT = dirname(fileURLToPath(import.meta.url));
// The anchor: Shinjuku, on the WGS84 ellipsoid.
const LNG = 139.6917, LAT = 35.6895, H = 0;

/** Column-major 4x4 (3D Tiles `transform`): east/north/up metres at lng/lat/h, times `scale`, to ECEF. */
function enuToEcef(lngDeg, latDeg, h, scale = 1) {
  const a = 6378137, e2 = 6.69437999014e-3;
  const lng = (lngDeg * Math.PI) / 180, lat = (latDeg * Math.PI) / 180;
  const sl = Math.sin(lat), cl = Math.cos(lat), so = Math.sin(lng), co = Math.cos(lng);
  const n = a / Math.sqrt(1 - e2 * sl * sl);
  const p = [(n + h) * cl * co, (n + h) * cl * so, (n * (1 - e2) + h) * sl];
  const s = (v) => v.map((x) => x * scale);
  const east = s([-so, co, 0]);
  const north = s([-sl * co, -sl * so, cl]);
  const up = s([cl * co, cl * so, sl]);
  return [...east, 0, ...north, 0, ...up, 0, ...p, 1];
}

// One axis-aligned box in glTF's y-up frame: x east, y up, z south.
function box([cx, cz], w, d, h, feature, out, y0 = 0) {
  const x0 = cx - w / 2, x1 = cx + w / 2, z0 = cz - d / 2, z1 = cz + d / 2;
  const faces = [
    // normal, four corners (counter-clockwise seen from outside)
    [[0, 1, 0], [[x0, h, z1], [x1, h, z1], [x1, h, z0], [x0, h, z0]]],
    [[0, 0, 1], [[x0, y0, z1], [x1, y0, z1], [x1, h, z1], [x0, h, z1]]],
    [[0, 0, -1], [[x1, y0, z0], [x0, y0, z0], [x0, h, z0], [x1, h, z0]]],
    [[1, 0, 0], [[x1, y0, z1], [x1, y0, z0], [x1, h, z0], [x1, h, z1]]],
    [[-1, 0, 0], [[x0, y0, z0], [x0, y0, z1], [x0, h, z1], [x0, h, z0]]],
  ];
  for (const [n, quad] of faces) {
    const base = out.pos.length / 3;
    quad.forEach((p, k) => {
      out.pos.push(...p);
      out.nrm.push(...n);
      out.uv.push(k === 0 || k === 3 ? 0 : 1, k < 2 ? 1 : 0);
      out.fid.push(feature);
    });
    out.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
}

/** The three towers into `g`, with the feature IDs `ids` (west to east). */
function towers(g, ids = [0, 1, 2]) {
  box([-80, 0], 50, 50, 120, ids[0], g);
  box([0, 30], 60, 40, 70, ids[1], g);
  box([80, -20], 40, 60, 40, ids[2], g);
  return g;
}

const mesh = () => ({ pos: [], nrm: [], uv: [], fid: [], idx: [] });

/**
 * A glb of one mesh: orange (or `rgba`), uncompressed, `asset.copyright` as
 * given; without NORMAL when `normals` is false; with an
 * EXT_structural_metadata property table of one string property `gml_id`
 * (row = feature ID) when `names` lists one per feature.
 */
function glb(g, { copyright, generator = "maplibre-yaml spike fixture", rgba = [0.85, 0.42, 0.18, 1], features = 3, normals = true, names = null }) {
  const f32 = (a) => Buffer.from(new Float32Array(a).buffer);
  const chunks = [f32(g.pos), ...(normals ? [f32(g.nrm)] : []), f32(g.uv), f32(g.fid), Buffer.from(new Uint16Array(g.idx).buffer)];
  const indices = chunks.length - 1;
  if (names) {
    const bytes = names.map((n) => Buffer.from(n, "utf8"));
    const offsets = [0];
    for (const b of bytes) offsets.push(offsets[offsets.length - 1] + b.length);
    chunks.push(Buffer.concat(bytes), Buffer.from(new Uint32Array(offsets).buffer));
  }
  const pad4 = (b, fill = 0) => (b.length % 4 ? Buffer.concat([b, Buffer.alloc(4 - (b.length % 4), fill)]) : b);
  let offset = 0;
  const views = chunks.map((c, i) => {
    const v = { buffer: 0, byteOffset: offset, byteLength: c.length, ...(i <= indices ? { target: i === indices ? 34963 : 34962 } : {}) };
    offset += pad4(c).length;
    return v;
  });
  const bin = Buffer.concat(chunks.map((c) => pad4(c)));
  const min = [0, 1, 2].map((k) => Math.min(...g.pos.filter((_, i) => i % 3 === k)));
  const max = [0, 1, 2].map((k) => Math.max(...g.pos.filter((_, i) => i % 3 === k)));
  const nverts = g.pos.length / 3;
  const n = normals ? 1 : 0;
  const gltf = {
    asset: { version: "2.0", generator, copyright },
    extensionsUsed: ["EXT_mesh_features", ...(names ? ["EXT_structural_metadata"] : [])],
    ...(names
      ? {
          extensions: {
            EXT_structural_metadata: {
              schema: { id: "fixture", classes: { building: { properties: { gml_id: { type: "STRING" } } } } },
              propertyTables: [
                { class: "building", count: names.length, properties: { gml_id: { values: indices + 1, stringOffsets: indices + 2, stringOffsetType: "UINT32" } } },
              ],
            },
          },
        }
      : {}),
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{
      primitives: [{
        attributes: { POSITION: 0, ...(normals ? { NORMAL: 1 } : {}), TEXCOORD_0: 1 + n, _FEATURE_ID_0: 2 + n },
        indices: 3 + n,
        material: 0,
        extensions: { EXT_mesh_features: { featureIds: [{ featureCount: features, attribute: 0, ...(names ? { propertyTable: 0 } : {}) }] } },
      }],
    }],
    materials: [{ pbrMetallicRoughness: { baseColorFactor: rgba, metallicFactor: 0, roughnessFactor: 1 } }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: nverts, type: "VEC3", min, max },
      ...(normals ? [{ bufferView: 1, componentType: 5126, count: nverts, type: "VEC3" }] : []),
      { bufferView: 1 + n, componentType: 5126, count: nverts, type: "VEC2" },
      { bufferView: 2 + n, componentType: 5126, count: nverts, type: "SCALAR" },
      { bufferView: 3 + n, componentType: 5123, count: g.idx.length, type: "SCALAR" },
    ],
    bufferViews: views,
    buffers: [{ byteLength: bin.length }],
  };
  const json = pad4(Buffer.from(JSON.stringify(gltf)), 0x20);
  const header = Buffer.alloc(12);
  header.write("glTF", 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + 8 + json.length + 8 + bin.length, 8);
  const chunkHeader = (len, type) => { const b = Buffer.alloc(8); b.writeUInt32LE(len, 0); b.write(type, 4); return b; };
  return Buffer.concat([header, chunkHeader(json.length, "JSON"), json, chunkHeader(bin.length, "BIN\0"), bin]);
}

const R = Math.PI / 180;
/** A one-tile tileset of `uri` at the anchor, at ellipsoidal height `h`, scaled `scale`x. */
function tileset(uri, { h = H, scale = 1, top = 130 } = {}) {
  const dLng = 0.003 * scale, dLat = 0.0025 * scale;
  return JSON.stringify({
    asset: { version: "1.1" },
    geometricError: 200 * scale,
    root: {
      transform: enuToEcef(LNG, LAT, h, scale),
      boundingVolume: { region: [(LNG - dLng) * R, (LAT - dLat) * R, (LNG + dLng) * R, (LAT + dLat) * R, h, h + top * scale] },
      geometricError: 0,
      refine: "REPLACE",
      content: { uri },
    },
  }, null, 2) + "\n";
}

writeFileSync(join(OUT, "towers.glb"), glb(towers(mesh()), { copyright: "maplibre-yaml test fixture" }));
writeFileSync(join(OUT, "tileset.json"), tileset("towers.glb"));
writeFileSync(join(OUT, "tileset-high.json"), tileset("towers.glb", { h: 40 }));
writeFileSync(join(OUT, "tileset-large.json"), tileset("towers.glb", { scale: 40 }));
writeFileSync(join(OUT, "towers-facets.glb"), glb(towers(mesh()), { copyright: "maplibre-yaml test fixture", normals: false }));
writeFileSync(join(OUT, "tileset-facets.json"), tileset("towers-facets.glb"));
// gml_id by feature ID: west to east the towers are GML[0], GML[1], GML[2] in both (PLATEAU-like ids)
const GML = ["bldg_6f1c2e", "bldg_a93b07", "bldg_24d8f5"];
writeFileSync(join(OUT, "towers-meta.glb"), glb(towers(mesh()), { copyright: "maplibre-yaml test fixture", names: GML }));
writeFileSync(join(OUT, "tileset-meta.json"), tileset("towers-meta.glb"));
writeFileSync(join(OUT, "towers-meta-swapped.glb"), glb(towers(mesh(), [2, 0, 1]), { copyright: "maplibre-yaml test fixture", names: [GML[1], GML[2], GML[0]] }));
writeFileSync(join(OUT, "tileset-meta-swapped.json"), tileset("towers-meta-swapped.glb"));

// The Google stand-in. Each tile is a child of a planet-spanning root.
const GOOGLE = join(OUT, "google");
mkdirSync(GOOGLE, { recursive: true });
const slab = (g, [cx, cz], size) => box([cx, cz], size, size, 1, 3, g, -1);
const a = towers(mesh());
slab(a, [0, 0], 400);
writeFileSync(join(GOOGLE, "a.glb"), glb(a, { copyright: "Data SIO, NOAA;Google", generator: "maplibre-yaml Google stand-in", features: 4 }));
const b = mesh();
slab(b, [400, 0], 400);
writeFileSync(join(GOOGLE, "b.glb"), glb(b, { copyright: "Google", generator: "maplibre-yaml Google stand-in", features: 4 }));
const SESSION = "fixture-session-1";
const child = (uri, east) => {
  const dLng = (east + 200) / 90420, dLng0 = (east - 200) / 90420, dLat = 200 / 110950;
  return {
    transform: enuToEcef(LNG, LAT, H),
    boundingVolume: { region: [(LNG + dLng0) * R, (LAT - dLat) * R, (LNG + dLng) * R, (LAT + dLat) * R, -2, 130] },
    geometricError: 0,
    refine: "REPLACE",
    content: { uri: `/v1/3dtiles/datasets/fixture/files/${uri}?session=${SESSION}` },
  };
};
writeFileSync(join(GOOGLE, "root.json"), JSON.stringify({
  asset: { version: "1.0" },
  geometricError: 1e7,
  root: {
    boundingVolume: { region: [-Math.PI, -Math.PI / 2, Math.PI, Math.PI / 2, -1000, 10000] },
    geometricError: 1e7,
    refine: "REPLACE",
    children: [child("a.glb", 0), child("b.glb", 400)],
  },
}, null, 2) + "\n");
console.log("wrote the 3D Tiles fixtures to", OUT);
