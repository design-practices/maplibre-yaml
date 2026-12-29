// Generates the tiny OGC 3D Tiles fixture the 3D Tiles spike's smoke test
// routes the tileset to (e2e/spike-3d-tiles.spec.ts, ml-u5np): one
// tileset.json (3D Tiles 1.1, a root transform from east/north/up metres at
// Shinjuku to ECEF) and one glb — three boxes ("towers") of 40-120 m, with
// normals, uvs and a feature ID per box (_FEATURE_ID_0), uncompressed so the
// test needs no Draco/KTX2 decoder. A few KB, committed; re-run to change it:
//   node e2e/fixtures/3d-tiles/make-fixture.mjs
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const OUT = dirname(fileURLToPath(import.meta.url));
// The anchor: Shinjuku, on the WGS84 ellipsoid (height 0, so the boxes'
// bases sit on the ellipsoid — the page grounds a tileset by its lowest
// bounding height, which is 0 here).
const LNG = 139.6917, LAT = 35.6895, H = 0;

function enuToEcef(lngDeg, latDeg, h) {
  const a = 6378137, e2 = 6.69437999014e-3;
  const lng = (lngDeg * Math.PI) / 180, lat = (latDeg * Math.PI) / 180;
  const sl = Math.sin(lat), cl = Math.cos(lat), so = Math.sin(lng), co = Math.cos(lng);
  const n = a / Math.sqrt(1 - e2 * sl * sl);
  const p = [(n + h) * cl * co, (n + h) * cl * so, (n * (1 - e2) + h) * sl];
  const east = [-so, co, 0];
  const north = [-sl * co, -sl * so, cl];
  const up = [cl * co, cl * so, sl];
  // column-major 4x4 (3D Tiles `transform`)
  return [...east, 0, ...north, 0, ...up, 0, ...p, 1];
}

// One axis-aligned box in glTF's y-up frame: x east, y up, z south.
function box([cx, cz], w, d, h, feature, out) {
  const x0 = cx - w / 2, x1 = cx + w / 2, z0 = cz - d / 2, z1 = cz + d / 2;
  const faces = [
    // normal, four corners (counter-clockwise seen from outside)
    [[0, 1, 0], [[x0, h, z1], [x1, h, z1], [x1, h, z0], [x0, h, z0]]],
    [[0, 0, 1], [[x0, 0, z1], [x1, 0, z1], [x1, h, z1], [x0, h, z1]]],
    [[0, 0, -1], [[x1, 0, z0], [x0, 0, z0], [x0, h, z0], [x1, h, z0]]],
    [[1, 0, 0], [[x1, 0, z1], [x1, 0, z0], [x1, h, z0], [x1, h, z1]]],
    [[-1, 0, 0], [[x0, 0, z0], [x0, 0, z1], [x0, h, z1], [x0, h, z0]]],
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

const g = { pos: [], nrm: [], uv: [], fid: [], idx: [] };
box([-80, 0], 50, 50, 120, 0, g);
box([0, 30], 60, 40, 70, 1, g);
box([80, -20], 40, 60, 40, 2, g);

const f32 = (a) => Buffer.from(new Float32Array(a).buffer);
const chunks = [f32(g.pos), f32(g.nrm), f32(g.uv), f32(g.fid), Buffer.from(new Uint16Array(g.idx).buffer)];
const pad4 = (b, fill = 0) => (b.length % 4 ? Buffer.concat([b, Buffer.alloc(4 - (b.length % 4), fill)]) : b);
let offset = 0;
const views = chunks.map((c, i) => {
  const v = { buffer: 0, byteOffset: offset, byteLength: c.length, target: i === 4 ? 34963 : 34962 };
  offset += pad4(c).length;
  return v;
});
const bin = Buffer.concat(chunks.map((c) => pad4(c)));
const min = [0, 1, 2].map((k) => Math.min(...g.pos.filter((_, i) => i % 3 === k)));
const max = [0, 1, 2].map((k) => Math.max(...g.pos.filter((_, i) => i % 3 === k)));
const nverts = g.pos.length / 3;
const gltf = {
  asset: { version: "2.0", generator: "maplibre-yaml spike fixture", copyright: "maplibre-yaml test fixture" },
  extensionsUsed: ["EXT_mesh_features"],
  scene: 0,
  scenes: [{ nodes: [0] }],
  nodes: [{ mesh: 0 }],
  meshes: [{
    primitives: [{
      attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2, _FEATURE_ID_0: 3 },
      indices: 4,
      material: 0,
      extensions: { EXT_mesh_features: { featureIds: [{ featureCount: 3, attribute: 0 }] } },
    }],
  }],
  materials: [{ pbrMetallicRoughness: { baseColorFactor: [0.85, 0.42, 0.18, 1], metallicFactor: 0, roughnessFactor: 1 } }],
  accessors: [
    { bufferView: 0, componentType: 5126, count: nverts, type: "VEC3", min, max },
    { bufferView: 1, componentType: 5126, count: nverts, type: "VEC3" },
    { bufferView: 2, componentType: 5126, count: nverts, type: "VEC2" },
    { bufferView: 3, componentType: 5126, count: nverts, type: "SCALAR" },
    { bufferView: 4, componentType: 5123, count: g.idx.length, type: "SCALAR" },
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
writeFileSync(join(OUT, "towers.glb"), Buffer.concat([header, chunkHeader(json.length, "JSON"), json, chunkHeader(bin.length, "BIN\0"), bin]));

const R = Math.PI / 180, dLng = 0.003, dLat = 0.0025;
writeFileSync(join(OUT, "tileset.json"), JSON.stringify({
  asset: { version: "1.1" },
  geometricError: 200,
  root: {
    transform: enuToEcef(LNG, LAT, H),
    boundingVolume: { region: [(LNG - dLng) * R, (LAT - dLat) * R, (LNG + dLng) * R, (LAT + dLat) * R, 0, 130] },
    geometricError: 0,
    refine: "REPLACE",
    content: { uri: "towers.glb" },
  },
}, null, 2) + "\n");
console.log("wrote tileset.json and towers.glb to", OUT);
