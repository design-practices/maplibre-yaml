/**
 * Per-feature values on fills (ml-3mwb.2, ml-8u0v, ml-k0vg): the fill
 * mesher's feature table (`i.feature`, `i.attr.*`, `i.has.*` — the
 * extrusions layout, shared/feature-table.ts), `i.feature` that is one value
 * for a polygon split across tiles, a vertex stage that fetches the row, and
 * `i.camera` from the public camera state (shared/pipeline.ts), which the
 * fills and lines backends now upload as extrusions do.
 */
import { describe, it, expect } from "vitest";
import { buildFillMesh, type FillMeshData } from "../src/backends/fills/mesh-build";
import { fillVertexShader, FILL_VERTEX_SHADER } from "../src/backends/fills/impl";
import { buildLineFragmentShader } from "../src/backends/lines/shader";
import { attributeLayout } from "../src/backends/shared/feature-table";
import { idHash, propertyHash } from "../src/backends/shared/feature-hash";
import { cameraMetres, worldAnchor } from "../src/backends/shared/pipeline";
import { buildFragmentShader, fragmentPrelude, tableFetch, tableTexels, uniformDeclaration } from "../src/glsl";
import { makeTile } from "./helpers";

const rect = (x0: number, y0: number, w: number, h: number): Array<[number, number]> => [
  [x0, y0], [x0 + w, y0], [x0 + w, y0 + h], [x0, y0 + h],
];
const base = { kind: "fill" as const, sourceLayer: "park", z: 14, x: 4823, y: 6159, zoom: 14, rootKey: "layers.parks" };

/** Feature row `i` of a mesh's table. */
function row(m: FillMeshData, i: number) {
  const o = i * m.tableTexels * 4;
  return {
    hash: m.table[o]!,
    presence: m.table[o + 1]!,
    promoted: m.table[o + 2] === 1,
    channels: Array.from(m.table.subarray(o + 4, o + m.tableTexels * 4)),
  };
}

/** The row each triangle's corners point at (one per triangle: a polygon's vertices share a row). */
const triangleRows = (m: FillMeshData) => {
  const out: number[] = [];
  for (let t = 0; t < m.indices.length; t += 3) {
    const r = [0, 1, 2].map((k) => m.fidx[m.indices[t + k]!]!);
    expect(new Set(r).size).toBe(1);
    out.push(r[0]!);
  }
  return out;
};

describe("buildFillMesh — the feature table", () => {
  const raw = makeTile("park", [
    { properties: { class: "park", name: "Seam Park", tint: "#336699", trees: 40 }, rings: [rect(100, 100, 800, 800)] },
    { properties: { class: "cemetery" }, rings: [rect(1500, 100, 400, 400)] },
    // a multipolygon: two parts, one feature, one row
    { properties: { class: "park", name: "Twin Gardens", tint: "not a colour" }, rings: [rect(100, 2000, 300, 300), rect(800, 2000, 300, 300)] },
  ]);
  const attributes = { tint: { type: "color" }, kind: { type: "category", values: ["park", "cemetery"] }, trees: { type: "number" } } as const;
  const build = (bindings: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
    buildFillMesh({ ...base, raw, table: true, attributes, bindings, ...extra })!;

  it("a row per drawn feature, bound as on extrusions; every vertex carries its feature's row", () => {
    const m = build({ tint: ["get", "tint"], kind: ["get", "class"], trees: ["get", "trees"] });
    expect(m.tableTexels).toBe(3); // texel 0 + a colour + two scalars
    expect(m.rows).toBe(3);
    expect(m.polygons).toBe(4);
    expect(m.fidx.length).toBe(m.vertices.length / 2);
    // the multipolygon's two parts share row 2
    expect(new Set(triangleRows(m))).toEqual(new Set([0, 1, 2]));
    const park = row(m, 0);
    expect(park.presence).toBe(0b111);
    expect(park.channels.slice(0, 4).map((c) => +c.toFixed(3))).toEqual([0.2, 0.4, 0.6, 1]);
    expect(park.channels[4]).toBe(0); // "park" = values[0]
    expect(park.channels[5]).toBe(40);
    expect(row(m, 1).presence).toBe(0b010); // cemetery: a kind, no tint, no trees
    expect(row(m, 1).channels[4]).toBe(1);
    expect(row(m, 2).presence).toBe(0b010); // "not a colour" is absent
    expect(m.warnings).toEqual([]);
  });

  it("the static filter decides the rows: a filtered-out feature takes none", () => {
    const m = build({ kind: ["get", "class"] }, { filter: ["==", ["get", "class"], "park"] });
    expect(m.rows).toBe(2);
    expect(new Set(triangleRows(m))).toEqual(new Set([0, 1]));
    expect(row(m, 1).hash).toBe(propertyHash({ class: "park", name: "Twin Gardens", tint: "not a colour" }).hash);
  });

  it("a binding that doesn't compile warns and reads as absent; the mesh still builds", () => {
    const m = build({ kind: ["get"], trees: ["get", "trees"] });
    expect(m.indices.length).toBeGreaterThan(0);
    expect(m.warnings).toHaveLength(1);
    expect(m.warnings[0]).toMatch(/layers\.parks\.effect\.kind: the binding does not compile/);
    expect(row(m, 0).presence).toBe(0b100);
  });

  it("an attribute the document doesn't bind is absent everywhere, and i.feature is still there", () => {
    const m = build({});
    for (let i = 0; i < m.rows; i++) expect(row(m, i).presence).toBe(0);
    expect(row(m, 0).hash).toBeGreaterThan(0);
    expect(row(m, 0).hash).not.toBe(row(m, 1).hash);
  });

  it("an effect that reads no table costs nothing: no rows, no fidx, 4-byte vertices only", () => {
    const m = buildFillMesh({ ...base, raw })!;
    expect(m.polygons).toBe(4);
    expect(m.tableTexels).toBe(0);
    expect(m.rows).toBe(0);
    expect(m.table.length).toBe(0);
    expect(m.fidx.length).toBe(0);
    // the bindings are not evaluated without a table, even when passed
    const n = buildFillMesh({ ...base, raw, attributes, bindings: { kind: ["get"] } })!;
    expect(n.warnings).toEqual([]);
    expect(n.table.length).toBe(0);
  });

  it("an effect that reads only i.feature gets one texel per row", () => {
    const m = buildFillMesh({ ...base, raw, table: true })!;
    expect(m.tableTexels).toBe(1);
    expect(m.rows).toBe(3);
    expect(m.table.length % (256 * 4)).toBe(0); // whole texture rows
  });
});

describe("buildFillMesh — i.feature across tile seams", () => {
  // one park, 1000 units wide, centred on the seam between tile x and x + 1;
  // the tiles' feature ids differ (as real tilesets' do)
  const park = { class: "park", name: "Seam Park" };
  const west = (props = park, id = 7) =>
    buildFillMesh({ ...base, table: true, raw: makeTile("park", [{ id, properties: props, rings: [rect(3596, 1000, 1000, 800)] }]) })!;
  const east = (props = park, id = 31) =>
    buildFillMesh({
      ...base,
      x: 4824,
      table: true,
      raw: makeTile("park", [
        { id: 2, properties: { class: "park", name: "Corner Green" }, rings: [rect(1000, 3000, 300, 300)] },
        { id, properties: props, rings: [rect(-500, 1000, 1000, 800)] },
      ]),
    })!;

  it("both pieces of a polygon split by a seam carry the same hash — from the first tile, no union", () => {
    const w = west(), e = east();
    expect(row(w, 0).hash).toBe(row(e, 1).hash);
    expect(row(w, 0).hash).toBe(propertyHash(park).hash);
    expect(row(w, 0).promoted).toBe(false);
    // the neighbouring park is told apart
    expect(row(e, 0).hash).not.toBe(row(e, 1).hash);
  });

  it("is deterministic across rebuilds and property order, and stable across zoom levels where the properties are", () => {
    expect(row(west(), 0).hash).toBe(row(west(), 0).hash);
    expect(row(west({ name: "Seam Park", class: "park" } as typeof park), 0).hash).toBe(row(west(), 0).hash);
    // the same park in the z13 parent tile, generalised: other vertices, same properties
    const z13 = buildFillMesh({
      ...base, z: 13, x: 2411, y: 3079, zoom: 13, table: true,
      raw: makeTile("park", [{ id: 99, properties: park, rings: [rect(3846, 2550, 500, 400)] }]),
    })!;
    expect(row(z13, 0).hash).toBe(row(west(), 0).hash);
  });

  it("with promoteId: the property's hash, flagged; a feature without it falls back to its properties", () => {
    const tagged = { ...park, osm_id: 4242 };
    const w = buildFillMesh({
      ...base, table: true, promoteId: "osm_id",
      raw: makeTile("park", [
        { properties: tagged, rings: [rect(3596, 1000, 1000, 800)] },
        { properties: park, rings: [rect(100, 100, 200, 200)] },
      ]),
    })!;
    expect(w.promoted).toBe(1);
    expect(row(w, 0)).toMatchObject({ hash: idHash(4242), promoted: true });
    expect(row(w, 1)).toMatchObject({ hash: propertyHash(park).hash, promoted: false });
    // two parks that share every property are told apart only by promoteId
    expect(propertyHash({ ...park, osm_id: 1 }, "osm_id").hash).not.toBe(propertyHash({ ...park, osm_id: 2 }, "osm_id").hash);
  });

  it('bindings see the promoteId value as ["id"], as MapLibre\'s paint properties do', () => {
    const m = buildFillMesh({
      ...base, table: true, promoteId: "osm_id",
      attributes: { ident: { type: "number" } }, bindings: { ident: ["id"] },
      raw: makeTile("park", [{ id: 3, properties: { osm_id: 4242 }, rings: [rect(100, 100, 200, 200)] }]),
    })!;
    expect(row(m, 0).channels[0]).toBe(4242);
  });
});

describe("the fills vertex stage with a feature table", () => {
  const varyings = (src: string, q: "in" | "out") =>
    [...src.matchAll(new RegExp(`^(?:flat )?${q} (\\w+) (fx_v_\\w+);`, "gm"))].map((m) => `${m[1]} ${m[2]}`).sort();

  it("an effect that reads no table fetches nothing", () => {
    expect(FILL_VERTEX_SHADER).not.toContain("texelFetch");
    expect(FILL_VERTEX_SHADER).not.toContain("a_fidx");
  });

  it("i.feature and i.attr link: the stage writes every flat varying the fragment reads, a_fidx at location 1", () => {
    const layout = attributeLayout({ tint: { type: "color" }, trees: { type: "number" } });
    const frag = "vec4 effect_color(EffectInput i) { return i.has.tint ? i.attr.tint : vec4(vec3(i.feature), 1.0); }";
    const texels = tableTexels(frag, layout);
    expect(texels).toBe(3);
    const fs = buildFragmentShader(frag, [], [], layout);
    const vs = fillVertexShader(tableFetch(texels, 1));
    expect(vs).toContain("layout(location = 1) in uint a_fidx;");
    expect(vs).toContain("uniform highp sampler2D u_fx_table;");
    expect(varyings(vs, "out")).toEqual(expect.arrayContaining(varyings(fs, "in")));
    expect(fs).toContain("i.feature = fx_v_t0.x;");
    expect(fs).toContain("i.attr.tint = fx_v_t1;");
    // only i.feature: one texel
    const only = "vec4 effect_color(EffectInput i) { return vec4(vec3(i.feature), 1.0); }";
    expect(varyings(fillVertexShader(tableFetch(tableTexels(only), 1)), "out")).toEqual(
      expect.arrayContaining(varyings(buildFragmentShader(only, [], []), "in"))
    );
  });
});

describe("i.camera on fills and lines (shared/pipeline.ts cameraMetres)", () => {
  const fakeMap = (o: { lng: number; lat: number; zoom: number; pitch: number; bearing: number; fov?: number }) =>
    ({
      getCenter: () => ({ lng: o.lng, lat: o.lat }),
      getZoom: () => o.zoom,
      getPitch: () => o.pitch,
      getBearing: () => o.bearing,
      getVerticalFieldOfView: () => o.fov ?? 36.87,
    }) as never;
  const at = { lng: -74.0039, lat: 40.7056, zoom: 16.5 };

  it("straight down: the camera is above the centre at MapLibre's altitude", () => {
    const map = fakeMap({ ...at, pitch: 0, bearing: 0 });
    const anchor = worldAnchor(map);
    const c = cameraMetres(map, anchor, 600)!;
    // the anchor is the centre snapped to 1 km: the centre is within ~1 km of it
    expect(Math.hypot(c[0], c[1])).toBeLessThan(1000);
    // 1.5 × the view height in pixels, at this zoom's metres per pixel
    const mpp = (40075016.68557849 * Math.cos((at.lat * Math.PI) / 180)) / (512 * 2 ** at.zoom);
    expect(c[2]).toBeCloseTo((0.5 / Math.tan((36.87 * Math.PI) / 360)) * 600 * mpp, 3);
    expect(c[2]).toBeGreaterThan(100);
  });

  it("pitched, the camera moves back from the centre opposite the bearing, and down", () => {
    const flat = fakeMap({ ...at, pitch: 0, bearing: 0 });
    const anchor = worldAnchor(flat);
    const top = cameraMetres(flat, anchor, 600)!;
    const north = cameraMetres(fakeMap({ ...at, pitch: 60, bearing: 0 }), anchor, 600)!;
    expect(north[1] - top[1]).toBeCloseTo(-top[2] * Math.sin(Math.PI / 3), 3); // south of the centre
    expect(north[0]).toBeCloseTo(top[0], 6);
    expect(north[2]).toBeCloseTo(top[2] * 0.5, 3);
    const east = cameraMetres(fakeMap({ ...at, pitch: 60, bearing: 90 }), anchor, 600)!;
    expect(east[0] - top[0]).toBeCloseTo(-top[2] * Math.sin(Math.PI / 3), 3); // west of the centre, facing east
  });

  it("no view height yet: no camera (the backend keeps its last)", () => {
    const map = fakeMap({ ...at, pitch: 0, bearing: 0 });
    expect(cameraMetres(map, worldAnchor(map), 0)).toBeNull();
  });

  it("the fill and line fragments read i.camera from u_fx_camera, not a zero", () => {
    const frag = "vec4 effect_color(EffectInput i) { return vec4(vec3(length(i.world - i.camera) / 3000.0), 1.0); }";
    expect(buildFragmentShader(frag, [], [])).toContain("i.camera = u_fx_camera;");
    const line = buildLineFragmentShader(frag, [], [], null, 1, fragmentPrelude, uniformDeclaration);
    expect(line).toContain("uniform vec3 u_fx_camera;");
    expect(line).toContain("i.camera = u_fx_camera;");
    expect(line).not.toContain("i.camera = vec3(0.0)");
  });
});
