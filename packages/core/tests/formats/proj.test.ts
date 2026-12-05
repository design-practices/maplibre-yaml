/**
 * @file The `proj` chunk (reprojection U1, ml-cnv.8): definitions, the bundled table, bounds
 *
 * @description
 * Against PROJ's own numbers: the reference values below were computed with
 * PROJ 9.8.1, and tests/fixtures/proj/reference.json is written by
 * scripts/generate-epsg-table.py (a point per table entry and per sample
 * UTM zone, through PROJ's default transformation and through the table's
 * own string, plus PROJJSON and WKT for a few CRSs).
 */

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { projectionFor, resolveDefinition, type Bbox, type Projection } from "../../src/formats/lib/proj";
import { EPSG_TABLE } from "../../src/formats/lib/epsg-table";

type Row = [lon: number, lat: number, x: number, y: number, tx: number, ty: number];
const REF = JSON.parse(
  readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../fixtures/proj/reference.json"), "utf8")
) as {
  table: Record<string, Row>;
  utm: Record<string, Row>;
  definitions: Record<string, { projjson: Record<string, unknown>; wkt2: string; wkt1: string }>;
};

/** The projection for `input`, which must resolve and build. */
function projection(input: Parameters<typeof resolveDefinition>[0]): Projection {
  const def = resolveDefinition(input);
  expect(def, String(input)).toBeDefined();
  const p = projectionFor(def!);
  expect(p, String(input)).toBeDefined();
  return p!;
}

/** Metres between two lon/lat points (equirectangular: fine at this scale). */
function metres(a: [number, number], b: [number, number]): number {
  const k = (6378137 * Math.PI) / 180;
  return Math.hypot((a[0] - b[0]) * k * Math.cos((a[1] * Math.PI) / 180), (a[1] - b[1]) * k);
}

/** Bounds of `f` over an n×n grid of the bbox: what densified edges approximate. */
function denseBounds(bbox: Bbox, f: (x: number, y: number) => [number, number], n = 401): Bbox {
  const out: Bbox = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const [x, y] = f(bbox[0] + ((bbox[2] - bbox[0]) * i) / (n - 1), bbox[1] + ((bbox[3] - bbox[1]) * j) / (n - 1));
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      out[0] = Math.min(out[0], x);
      out[1] = Math.min(out[1], y);
      out[2] = Math.max(out[2], x);
      out[3] = Math.max(out[3], y);
    }
  }
  return out;
}

/** How far `got` falls inside `want` on its worst side (0 when it contains it). */
function shortfall(got: Bbox, want: Bbox): number {
  return Math.max(0, got[0] - want[0], got[1] - want[1], want[2] - got[2], want[3] - got[3]);
}

describe("PROJ reference values", () => {
  const pa: [number, number] = [-75.151278689, 39.949003858];

  it("EPSG:2272 (US feet) from the table, PROJJSON (object and text), WKT2, WKT1 and a PROJ string", () => {
    const sample = REF.definitions["EPSG:2272"]!;
    const inputs = [
      "EPSG:2272",
      sample.projjson,
      JSON.stringify(sample.projjson),
      sample.wkt2,
      sample.wkt1,
      "+proj=lcc +lat_0=39.3333333333333 +lon_0=-77.75 +lat_1=40.9666666666667 +lat_2=39.9333333333333 +x_0=600000 +y_0=0 +datum=NAD83 +units=us-ft",
    ];
    for (const input of inputs) {
      const p = projection(input);
      const [lon, lat] = p.toLonLat(2697000, 235000);
      expect(Math.abs(lon - pa[0]), typeof input === "string" ? input.slice(0, 40) : "projjson").toBeLessThan(1e-6);
      expect(Math.abs(lat - pa[1])).toBeLessThan(1e-6);
      const [x, y] = p.fromLonLat(pa[0], pa[1]);
      expect(Math.abs(x - 2697000)).toBeLessThan(0.5);
      expect(Math.abs(y - 235000)).toBeLessThan(0.5);
      expect(p.linearUnitMeters).toBeCloseTo(1200 / 3937, 9);
    }
    expect(projection("EPSG:2272").name).toBe("EPSG:2272");
    expect(projection(sample.projjson).name).toBe("EPSG:2272");
    expect(projection(sample.wkt2).name).toBe("EPSG:2272");
    expect(projection(sample.wkt1).name).toBe("EPSG:2272");
  });

  it("ESRI:54009 (Mollweide) and EPSG:32618 (UTM 18N)", () => {
    for (const input of ["ESRI:54009", REF.definitions["ESRI:54009"]!.projjson]) {
      const [lon, lat] = projection(input).toLonLat(-6e6, 4.5e6);
      expect(Math.abs(lon - -69.07694615)).toBeLessThan(1e-6);
      expect(Math.abs(lat - 37.42857427)).toBeLessThan(1e-6);
    }
    for (const input of ["EPSG:32618", REF.definitions["EPSG:32618"]!.projjson, REF.definitions["EPSG:32618"]!.wkt2]) {
      const [lon, lat] = projection(input).toLonLat(486000, 4422000);
      expect(Math.abs(lon - -75.163887566)).toBeLessThan(1e-6);
      expect(Math.abs(lat - 39.948012526)).toBeLessThan(1e-6);
      expect(projection(input).linearUnitMeters).toBe(1);
    }
  });

  it("datum shifts: EPSG:27700 (OSGB36) and EPSG:28992 (Amersfoort) within 1 m of PROJ, from PROJJSON, WKT and the table", () => {
    for (const code of ["EPSG:27700", "EPSG:28992", "EPSG:31370", "EPSG:2056"]) {
      const [lon, lat, x, y] = REF.table[code]!;
      const sample = REF.definitions[code]!;
      for (const input of [code, sample.projjson, sample.wkt2]) {
        const p = projection(input);
        const [px, py] = p.fromLonLat(lon, lat);
        expect(Math.hypot(px - x, py - y), `${code} forward`).toBeLessThan(1);
        expect(metres(p.toLonLat(x, y), [lon, lat]), `${code} inverse`).toBeLessThan(1);
      }
    }
  });

  it("the shift is really applied: without towgs84 OSGB36 lands about 100 m off", () => {
    const [lon, lat, x, y] = REF.table["EPSG:27700"]!;
    const bare = projection(`+proj=${EPSG_TABLE["27700"]!.replace(/ \+towgs84=\S+/, "")}`);
    const [px, py] = bare.fromLonLat(lon, lat);
    expect(Math.hypot(px - x, py - y)).toBeGreaterThan(50);
  });
});

describe("the bundled table (R2)", () => {
  it("holds the national and polar grids R2 names, ESRI:54009 and the NAD83 state planes", () => {
    for (const code of [27700, 2154, 25832, 25833, 3035, 5070, 3005, 28992, 31370, 2056, 3067, 3006, 5514, 2193, 3577, 3413, 3031]) {
      expect(resolveDefinition(`EPSG:${code}`), `EPSG:${code}`).toBeDefined();
    }
    expect(resolveDefinition("ESRI:54009")).toBeDefined();
    const nad83 = Object.values(EPSG_TABLE).filter((s) => s.includes("+datum=NAD83") && !s.startsWith("aea")).length;
    expect(nad83).toBeGreaterThanOrEqual(173);
  });

  it("every entry matches PROJ through its own string (projection math) and PROJ's default transformation within 2 m", () => {
    const keys = Object.keys(REF.table);
    expect(keys.length).toBe(Object.keys(EPSG_TABLE).length);
    for (const code of keys) {
      const [lon, lat, x, y, tx, ty] = REF.table[code]!;
      const p = projection(code);
      expect(p.isIdentity).toBe(false);
      const [px, py] = p.fromLonLat(lon, lat);
      const unit = p.linearUnitMeters;
      expect(Math.hypot(px - tx, py - ty) * unit, `${code} vs PROJ through the same string`).toBeLessThan(0.01);
      expect(Math.hypot(px - x, py - y) * unit, `${code} vs PROJ's default`).toBeLessThan(2);
      expect(metres(p.toLonLat(tx, ty), [lon, lat]), `${code} inverse`).toBeLessThan(0.01);
    }
  });

  it("UTM by formula: WGS 84 north and south, NAD83, ETRS89", () => {
    expect(Object.keys(REF.utm)).toEqual(expect.arrayContaining(["EPSG:32601", "EPSG:32660", "EPSG:32701", "EPSG:32756", "EPSG:26918", "EPSG:25832"]));
    for (const [code, [lon, lat, , , tx, ty]] of Object.entries(REF.utm)) {
      const p = projection(code);
      const [px, py] = p.fromLonLat(lon, lat);
      expect(Math.hypot(px - tx, py - ty), code).toBeLessThan(0.01);
      expect(metres(p.toLonLat(tx, ty), [lon, lat]), code).toBeLessThan(0.01);
    }
    expect(resolveDefinition("EPSG:32661")).toBeUndefined();
    expect(resolveDefinition("EPSG:26924")).toBeUndefined();
  });

  it("units: US survey feet, international feet, metres", () => {
    expect(projection("EPSG:2272").linearUnitMeters).toBeCloseTo(0.3048006, 7);
    expect(projection("EPSG:2222").linearUnitMeters).toBeCloseTo(0.3048, 9);
    expect(projection("EPSG:26986").linearUnitMeters).toBe(1);
  });

  it("aliases: the legacy Web Mercator codes", () => {
    const [x, y] = projection("EPSG:900913").fromLonLat(-75, 40);
    const [x2, y2] = projection("EPSG:3857").fromLonLat(-75, 40);
    expect([x, y]).toEqual([x2, y2]);
    expect(x).toBeCloseTo(-8348961.81, 1);
  });
});

describe("resolveDefinition", () => {
  it("reads the code forms files and authors write", () => {
    for (const input of [
      "EPSG:2272",
      "epsg:2272",
      "srid:2272",
      "2272",
      2272,
      "urn:ogc:def:crs:EPSG::2272",
      "http://www.opengis.net/def/crs/EPSG/0/2272",
      { authority: "EPSG", code: 2272 },
      { authority: "EPSG", code: "2272" },
      { id: { authority: "EPSG", code: 2272 } },
    ]) {
      const def = resolveDefinition(input);
      expect(def?.code, JSON.stringify(input)).toBe("EPSG:2272");
      expect(def?.geographic).toBe(false);
    }
  });

  it("a CRS GDAL calls \"unknown\" (built from a PROJ string) is named \"a custom CRS\" in notes; its own name otherwise", () => {
    const tmerc =
      'PROJCS["unknown",GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563]],' +
      'PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433]],PROJECTION["Transverse_Mercator"],' +
      'PARAMETER["latitude_of_origin",42.15],PARAMETER["central_meridian",10.2],PARAMETER["scale_factor",0.9996],' +
      'PARAMETER["false_easting",500000],PARAMETER["false_northing",0],UNIT["metre",1]]';
    expect(resolveDefinition(tmerc)?.name).toBe("a custom CRS");
    expect(resolveDefinition(tmerc.replace('"unknown"', '"Island grid"'))?.name).toBe("Island grid");
    expect(projectionFor(resolveDefinition(tmerc)!)?.name).toBe("a custom CRS");
  });

  it("an unknown code, an unknown method or text that is no CRS: undefined", () => {
    expect(resolveDefinition("EPSG:999999")).toBeUndefined();
    expect(resolveDefinition({ authority: "EPSG", code: 7405 })).toBeUndefined();
    expect(resolveDefinition("ESRI:54030")).toBeUndefined();
    expect(resolveDefinition("not a crs")).toBeUndefined();
    expect(resolveDefinition("{not json")).toBeUndefined();
    expect(resolveDefinition("")).toBeUndefined();
    expect(resolveDefinition(null)).toBeUndefined();
    // Resolves (it is a definition) but proj4 has no Robinson in this build.
    expect(projectionFor(resolveDefinition("+proj=robin +lon_0=0 +datum=WGS84")!)).toBeUndefined();
  });

  it("geographic CRSs (the lon/lat rule) are the identity", () => {
    const sample = REF.definitions["EPSG:4326"]!;
    for (const input of [
      "EPSG:4326",
      4269,
      "EPSG:4258",
      "OGC:CRS84",
      sample.projjson,
      JSON.stringify(sample.projjson),
      sample.wkt2,
      sample.wkt1,
      "+proj=longlat +datum=WGS84",
    ]) {
      const def = resolveDefinition(input);
      expect(def?.geographic, typeof input === "string" ? input.slice(0, 30) : JSON.stringify(input).slice(0, 30)).toBe(true);
      const p = projectionFor(def!)!;
      expect(p.isIdentity).toBe(true);
      expect(p.toLonLat(-75.1, 39.9)).toEqual([-75.1, 39.9]);
      const point = { type: "Point", coordinates: [1, 2] };
      expect(p.transformCoords(point)).toEqual({ type: "Point", coordinates: [1, 2] });
      expect(p.transformBounds([1, 2, 3, 4], { direction: "fromLonLat" })).toEqual([1, 2, 3, 4]);
    }
  });
});

describe("axis order is always easting, northing (R4)", () => {
  it("EPSG:3006 (northing first in EPSG), EPSG:5514 (Krovak) and EPSG:3413 from PROJJSON and WKT2", () => {
    for (const code of ["EPSG:3006", "EPSG:5514", "EPSG:3413"]) {
      const [lon, lat, x, y] = REF.table[code]!;
      for (const input of [code, REF.definitions[code]!.projjson, REF.definitions[code]!.wkt2]) {
        const [px, py] = projection(input).fromLonLat(lon, lat);
        expect(Math.hypot(px - x, py - y), `${code} ${typeof input}`).toBeLessThan(2);
      }
    }
  });
});

describe("transformCoords", () => {
  const p = projection("EPSG:2272");
  const [X, Y] = [2697000, 235000];

  it("every geometry type, in place, keeping a third coordinate", () => {
    const point = { type: "Point", coordinates: [X, Y, 12] };
    expect(p.transformCoords(point)).toBe(point);
    expect(point.coordinates[0]).toBeCloseTo(-75.151278689, 6);
    expect(point.coordinates[1]).toBeCloseTo(39.949003858, 6);
    expect(point.coordinates[2]).toBe(12);

    const polygon = {
      type: "MultiPolygon",
      coordinates: [[[[X, Y], [X + 1000, Y], [X + 1000, Y + 1000], [X, Y]]], [[[X, Y], [X, Y + 10], [X + 10, Y], [X, Y]]]],
    };
    p.transformCoords(polygon);
    for (const ring of polygon.coordinates.flat()) for (const [lon, lat] of ring) {
      expect(lon).toBeGreaterThan(-75.2);
      expect(lon).toBeLessThan(-75.1);
      expect(lat).toBeGreaterThan(39.9);
      expect(lat).toBeLessThan(40);
    }

    const collection = {
      type: "GeometryCollection",
      geometries: [
        { type: "LineString", coordinates: [[X, Y], [X + 1, Y + 1]] },
        { type: "GeometryCollection", geometries: [{ type: "MultiPoint", coordinates: [[X, Y]] }] },
      ],
    };
    p.transformCoords(collection);
    expect((collection.geometries[1] as { geometries: Array<{ coordinates: number[][] }> }).geometries[0]!.coordinates[0]![0]).toBeCloseTo(-75.151278689, 6);
    expect(p.transformCoords(null)).toBeNull();
  });

  it("a point with no image becomes NaN, not an exception", () => {
    const point = { type: "Point", coordinates: [NaN, 5] };
    p.transformCoords(point);
    expect(point.coordinates.every(Number.isNaN)).toBe(true);
  });
});

describe("transformBounds (R6, R7)", () => {
  it("EPSG:2272: a Pennsylvania view by densified edges falls short of a dense grid by under 100 ft; padded, it contains it", () => {
    const p = projection("EPSG:2272");
    const view: Bbox = [-80.52, 39.72, -74.69, 42.27];
    const dense = denseBounds(view, p.fromLonLat);
    const bare = p.transformBounds(view, { direction: "fromLonLat", pad: 0 })!;
    expect(shortfall(bare, dense)).toBeLessThan(100);
    // Corners alone fall short by thousands of feet: the densifying matters.
    const corners = denseBounds(view, p.fromLonLat, 2);
    expect(shortfall(corners, dense)).toBeGreaterThan(1000);
    const padded = p.transformBounds(view, { direction: "fromLonLat" })!;
    expect(shortfall(padded, dense)).toBe(0);
    // And back: the state's projected extent to lon/lat.
    const back = p.transformBounds(padded, { direction: "toLonLat" })!;
    expect(shortfall(back, denseBounds(padded, p.toLonLat))).toBe(0);
    expect(back[0]).toBeLessThan(view[0]);
    expect(back[3]).toBeGreaterThan(view[3]);
  });

  it("ESRI:54009: a world view, and the world's extent back to lon/lat", () => {
    const p = projection("ESRI:54009");
    const view: Bbox = [-180, -85, 180, 85];
    const got = p.transformBounds(view, { direction: "fromLonLat" })!;
    expect(shortfall(got, denseBounds(view, p.fromLonLat))).toBe(0);
    expect(got[2]).toBeGreaterThan(18e6);
    const extent: Bbox = [-1e7, -5e6, 1e7, 5e6];
    const back = p.transformBounds(extent, { direction: "toLonLat" })!;
    expect(shortfall(back, denseBounds(extent, p.toLonLat))).toBe(0);
  });

  it("EPSG:3413: a polar view with the pole inside, and an extent around the pole back to lon/lat", () => {
    const p = projection("EPSG:3413");
    const view: Bbox = [-180, 60, 180, 90];
    const got = p.transformBounds(view, { direction: "fromLonLat" })!;
    expect(shortfall(got, denseBounds(view, p.fromLonLat))).toBe(0);
    const extent: Bbox = [-2e6, -2e6, 2e6, 2e6];
    const back = p.transformBounds(extent, { direction: "toLonLat" })!;
    expect(back[3]).toBe(90);
    expect(back[0]).toBe(-180);
    expect(back[2]).toBe(180);
    expect(shortfall(back, denseBounds(extent, p.toLonLat))).toBe(0);
  });

  it("any point without a finite image: undefined (the caller reads with no filter)", () => {
    // The north pole has no image in a south polar stereographic projection.
    expect(projection("EPSG:3031").transformBounds([-180, -90, 180, 90], { direction: "fromLonLat" })).toBeUndefined();
    expect(projection("EPSG:2272").transformBounds([NaN, 0, 1, 1], { direction: "toLonLat" })).toBeUndefined();
  });

  it("at least 21 points per edge whatever is asked", () => {
    const p = projection("EPSG:2272");
    const view: Bbox = [-80.52, 39.72, -74.69, 42.27];
    expect(p.transformBounds(view, { direction: "fromLonLat", densify: 2 })).toEqual(p.transformBounds(view, { direction: "fromLonLat" }));
  });
});
