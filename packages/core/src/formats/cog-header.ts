/**
 * @file What a GeoTIFF's first bytes say about it (0.9, ml-cnv.2)
 * @module @maplibre-yaml/core/formats/cog-header
 *
 * @description
 * A Cloud Optimized GeoTIFF keeps everything a reader needs to plan its
 * reads — the image size, the tile layout, the overviews and the coordinate
 * system — in its first few kilobytes. Core reads those bytes once per file,
 * before the COG plugin draws anything, for the two mistakes the plugin
 * would otherwise make silently, and to choose who draws the file:
 *
 * - **Not Web Mercator.** The plugin only draws EPSG:3857; a GeoTIFF in
 *   a national grid draws as a blank or misplaced rectangle with no error
 *   at all. A file in longitude/latitude (EPSG:4326 and the geographic
 *   codes formats/crs accepts) is drawn by core's own tile path instead
 *   (formats/lib/cog-warp.ts, reprojection U4); any other projection is
 *   refused.
 * - **Not cloud-optimized.** An ordinary GeoTIFF (in strips, or without
 *   overviews) still draws, but the browser may download most of the file
 *   to draw it.
 *
 * A small hand-written reader of the TIFF/BigTIFF header and the GeoKey
 * directory, with no dependencies beyond the leaf formats/crs: it runs
 * before the plugin is even downloaded, and in Node for the unit tests.
 */

import { isGeographicCode, isLonLatCrs, withinLonLat } from "./crs";

/** What {@link readCogHeader} found. */
export interface CogHeader {
  /** Full-resolution image size, in pixels. */
  width: number;
  height: number;
  /** Internal tile size, when the image is tiled (absent: stored in strips). */
  tileWidth?: number;
  tileHeight?: number;
  /** Whether more images follow the first (overviews, or a mask). */
  hasOverviews: boolean;
  /**
   * The coordinate system, as `EPSG:<code>`, when the GeoKeys name one;
   * `"user-defined"` when they describe one by parameters; absent when the
   * file has no GeoKeys at all (a plain TIFF, not a GeoTIFF).
   */
  crs?: string;
  /**
   * Whether {@link crs} is Web Mercator (or can't be judged: GeoKeys with
   * no model type). A projection described by parameters is not (R13).
   */
  webMercator: boolean;
  /**
   * Set when {@link crs} is longitude/latitude (a geographic model whose
   * code formats/crs accepts): core's own tile path draws the file.
   */
  geographic?: true;
  /**
   * Set when the GeoKeys say longitude/latitude but the extent runs past
   * ±180/±90 (and isn't a 0–360° grid): the file's CRS is wrong, and the
   * refusal says so rather than "no definition".
   */
  mislabelled?: true;
  /**
   * A projected file's CRS as the COG reader resolves it through the
   * projection chunk (formats/lib/proj `resolveDefinition`), in the order it
   * tries them: its EPSG code (`EPSG:32632`), the WKT a citation carries
   * (GDAL's `ESRI PE String = PROJCS[…]`), and a PROJ string built from
   * the projection GeoKeys of a CRS described by parameters. Absent when
   * none can be had (the file is refused).
   */
  definitions?: string[];
  /**
   * A CRS described by parameters whose projection method the reader
   * doesn't include ("Cassini-Soldner"): named in the refusal.
   */
  method?: string;
  /**
   * A CRS described by parameters on a datum the reader can't place — named
   * by a code it has no shift for (`datum EPSG:6230`, `EPSG:4230`), or on a
   * prime meridian other than Greenwich (`prime meridian EPSG:8903`): named
   * in the refusal.
   */
  datum?: string;
  /** Set when the georeferencing rotates or shears the pixel grid: the reader refuses the file rather than draw it unrotated. */
  rotated?: true;
  /**
   * A projected file's extent in its own CRS units, `[west, south, east,
   * north]`: the reader takes it to longitude/latitude ({@link bounds}).
   */
  extent?: [number, number, number, number];
  /**
   * The image's extent in longitude/latitude, `[west, south, east, north]`,
   * from its georeferencing (tie point and pixel scale, or a transformation
   * matrix) — for a Web Mercator or geographic file, latitudes held within
   * Web Mercator's ±85.0511°. What `fitTo` frames before the reader has
   * drawn anything. For a projected file the COG reader's preflight sets
   * it, through the projection chunk (this leaf can't transform).
   */
  bounds?: [number, number, number, number];
}

/** Why bytes could not be read as a TIFF header. */
export type CogHeaderProblem = "not-tiff" | "truncated";

/** Some bytes of a file, and where in the file they start. */
export interface FilePart {
  start: number;
  bytes: Uint8Array;
}

/** The bytes a header read still needs: `length` bytes from `offset`. */
export interface MissingBytes {
  missing: { offset: number; length: number };
}

/** EPSG codes (and the ESRI/legacy aliases) that mean Web Mercator. */
const WEB_MERCATOR = new Set([3857, 900913, 3785, 102100, 102113]);

/** User-defined, in the GeoTIFF spec. */
const USER_DEFINED = 32767;

const TAG = {
  ImageWidth: 256,
  ImageLength: 257,
  TileWidth: 322,
  TileLength: 323,
  GeoKeyDirectory: 34735,
  GeoDoubleParams: 34736,
  GeoAsciiParams: 34737,
  ModelPixelScale: 33550,
  ModelTiepoint: 33922,
  ModelTransformation: 34264,
} as const;

/** Web Mercator's sphere radius, in metres. */
const EARTH_RADIUS = 6378137;

/** A longitude/latitude held within what Web Mercator draws. */
function clampLonLat(lon: number, lat: number): [number, number] {
  return [Math.max(-180, Math.min(180, lon)), Math.max(-85.051129, Math.min(85.051129, lat))];
}

/** A Web Mercator `[x, y]` in metres as `[longitude, latitude]`. */
function mercatorToLonLat(x: number, y: number): [number, number] {
  const lon = (x / EARTH_RADIUS) * (180 / Math.PI);
  const lat = (2 * Math.atan(Math.exp(y / EARTH_RADIUS)) - Math.PI / 2) * (180 / Math.PI);
  return clampLonLat(lon, lat);
}

const GEOKEY = {
  ModelType: 1024,
  RasterType: 1025,
  Citation: 1026,
  GeographicType: 2048,
  GeodeticDatum: 2050,
  PrimeMeridian: 2051,
  AngularUnits: 2054,
  Ellipsoid: 2056,
  SemiMajorAxis: 2057,
  SemiMinorAxis: 2058,
  InvFlattening: 2059,
  PrimeMeridianLong: 2061,
  // GDAL's extension: the datum's Helmert shift to WGS 84, 3 or 7 doubles.
  ToWGS84: 2062,
  ProjectedCSType: 3072,
  PCSCitation: 3073,
  CoordTrans: 3075,
  LinearUnits: 3076,
  LinearUnitSize: 3077,
  StdParallel1: 3078,
  StdParallel2: 3079,
  NatOriginLong: 3080,
  NatOriginLat: 3081,
  FalseEasting: 3082,
  FalseNorthing: 3083,
  FalseOriginLong: 3084,
  FalseOriginLat: 3085,
  FalseOriginEasting: 3086,
  FalseOriginNorthing: 3087,
  CenterLong: 3088,
  CenterLat: 3089,
  ScaleAtNatOrigin: 3092,
  ScaleAtCenter: 3093,
  AzimuthAngle: 3094,
  StraightVertPoleLong: 3095,
  RectifiedGridAngle: 3096,
} as const;

/** GTRasterTypeGeoKey's RasterPixelIsPoint: the tie point is a pixel's centre. */
const PIXEL_IS_POINT = 2;

/** Greenwich (EPSG:8901), and the angular units that are degrees (EPSG:9102, 9122). */
const GREENWICH = 8901;
const DEGREES = new Set([9102, 9122]);

/**
 * GeoTIFF's projection methods (ProjCoordTransGeoKey), by code: the name a
 * refusal gives one the reader doesn't include.
 */
const METHODS: Record<number, string> = {
  1: "Transverse Mercator", 2: "Transverse Mercator (Alaska)", 3: "Oblique Mercator",
  4: "Oblique Mercator (Laborde)", 5: "Oblique Mercator (Rosenmund)", 6: "Oblique Mercator (spherical)",
  7: "Mercator", 8: "Lambert Conformal Conic", 9: "Lambert Conformal Conic (1SP)",
  10: "Lambert Azimuthal Equal Area", 11: "Albers Equal Area", 12: "Azimuthal Equidistant",
  13: "Equidistant Conic", 14: "Stereographic", 15: "Polar Stereographic", 16: "Oblique Stereographic",
  17: "Equirectangular", 18: "Cassini-Soldner", 19: "Gnomonic", 20: "Miller Cylindrical",
  21: "Orthographic", 22: "Polyconic", 23: "Robinson", 24: "Sinusoidal", 25: "Van der Grinten",
  26: "New Zealand Map Grid", 27: "Transverse Mercator (South Orientated)", 28: "Cylindrical Equal Area",
  // GDAL's code for EPSG method 9815.
  9815: "Hotine Oblique Mercator (variant B)",
};

/**
 * Geographic CRSs (GeographicTypeGeoKey) and datums (GeogGeodeticDatumGeoKey)
 * a CRS described by parameters may name, as PROJ datum terms: WGS 84,
 * NAD83, the GRS 1980 datums within a metre of it, and the Helmert shifts
 * the bundled table (formats/lib/epsg-table) uses for the same datums.
 */
const DATUMS: Record<number, string> = {};
for (const [codes, datum] of [
  [[4326, 6326], "+datum=WGS84"],
  [[4269, 6269], "+datum=NAD83"],
  // ETRS89, RGF93, GDA94, GDA2020, NZGD2000, SWEREF99, JGD2000, JGD2011, NAD83(HARN), NAD83(2011), NAD83(CSRS).
  [[4258, 6258, 4171, 6171, 4283, 6283, 7844, 1168, 4167, 6167, 4619, 6619, 4612, 6612, 6668, 1128, 4152, 6152, 6318, 1116, 4617, 6140], "+ellps=GRS80 +towgs84=0,0,0"],
  [[4277, 6277], "+datum=OSGB36"], // proj4's own, the table's shift
  [[4289, 6289], "+ellps=bessel +towgs84=565.4171,50.3319,465.5524,-0.3989573882,0.3439878174,-1.87740164,4.0725"], // Amersfoort
  [[4313, 6313], "+ellps=intl +towgs84=-106.8686,52.2978,-103.7239,0.3366,-0.457,1.8422,-1.2747"], // BD72
  [[4149, 6149, 4150, 6150], "+datum=ch1903"], // CH1903, CH1903+: proj4's own, the table's shift
] as const) {
  for (const code of codes) DATUMS[code] = datum;
}

/** Ellipsoids (GeogEllipsoidGeoKey) by EPSG code, as PROJ names them. */
const ELLIPSOIDS: Record<number, string> = {
  7030: "WGS84", 7019: "GRS80", 7008: "clrk66", 7004: "bessel", 7001: "airy", 7022: "intl", 7024: "krass", 7043: "WGS72",
};

/** Linear units (ProjLinearUnitsGeoKey) in metres: metre, foot, US survey foot, kilometre. */
const LINEAR_UNITS: Record<number, number> = { 9001: 1, 9002: 0.3048, 9003: 1200 / 3937, 9036: 1000 };

/** Angular units (GeogAngularUnitsGeoKey) in degrees: radian, degree, arc-minute, arc-second, grad, gon. */
const ANGULAR_UNITS: Record<number, number> = {
  9101: 180 / Math.PI, 9102: 1, 9122: 1, 9103: 1 / 60, 9104: 1 / 3600, 9105: 0.9, 9106: 0.9,
};

/**
 * A GeoKey's value: an inline code, or a number from GeoDoubleParams (its
 * first; `all` for every one, as GeogTOWGS84GeoKey's three or seven).
 */
type NumberKey = ((key: number) => number | undefined) & { all?: (key: number) => number[] | undefined };
/** A GeoKey's text, from GeoAsciiParams. */
type TextKey = (key: number) => string | undefined;

/**
 * The datum of a CRS described by parameters, as PROJ terms (`proj`): a
 * geographic CRS or datum the table above knows; a shift GDAL wrote
 * (GeogTOWGS84GeoKey) on its ellipsoid; or, when the keys name no datum by
 * code, the ellipsoid alone (by its axes, or its code) with no shift. A
 * datum named by a code with no shift known here, or a prime meridian other
 * than Greenwich, can't be placed (`unplaced`, named for the refusal):
 * drawn, it could be hundreds of metres off. `undefined` for an ellipsoid
 * whose size isn't a finite number.
 */
function datumOf(num: NumberKey): { proj: string } | { unplaced: string } | undefined {
  const meridian = num(GEOKEY.PrimeMeridian);
  if (meridian !== undefined && meridian !== GREENWICH && meridian !== USER_DEFINED) return { unplaced: `prime meridian EPSG:${meridian}` };
  const meridianLong = num(GEOKEY.PrimeMeridianLong) ?? 0;
  if (meridianLong !== 0) return { unplaced: `prime meridian ${meridianLong}°` };
  const geographic = num(GEOKEY.GeographicType);
  const datum = num(GEOKEY.GeodeticDatum);
  const known = DATUMS[geographic ?? 0] ?? DATUMS[datum ?? 0];
  if (known) return { proj: known };
  const coded = (code: number | undefined) => code !== undefined && code !== USER_DEFINED;
  const named = coded(datum) ? `datum EPSG:${datum}` : coded(geographic) ? `EPSG:${geographic}` : undefined;
  const a = num(GEOKEY.SemiMajorAxis);
  const b = num(GEOKEY.SemiMinorAxis);
  const rf = num(GEOKEY.InvFlattening);
  if (![a, b, rf].every((v) => v === undefined || Number.isFinite(v))) return undefined;
  const ellipsoidName = ELLIPSOIDS[num(GEOKEY.Ellipsoid) ?? 0];
  const ellipsoid =
    a && b ? `+a=${a} +b=${b}` : a && rf ? `+a=${a} +rf=${rf}` : ellipsoidName ? `+ellps=${ellipsoidName}` : a ? `+a=${a} +b=${a}` : undefined;
  const shift = num.all?.(GEOKEY.ToWGS84);
  const towgs84 = shift && (shift.length === 3 || shift.length === 7) && shift.every(Number.isFinite) ? shift.join(",") : undefined;
  // Nothing said at all: WGS 84, as GDAL reads it.
  if (!ellipsoid) return named ? { unplaced: named } : { proj: "+datum=WGS84" };
  if (towgs84) return { proj: `${ellipsoid} +towgs84=${towgs84}` };
  return named ? { unplaced: named } : { proj: ellipsoid };
}

/**
 * The PROJ string for a projection described by GeoKeys: its method
 * (ProjCoordTransGeoKey, or Mollweide named by a citation), its parameters
 * in degrees and metres, its datum. `null` for a method the reader doesn't
 * include; `undefined` when the keys are incomplete (an unknown unit, an
 * unplaceable datum).
 */
function projString(num: NumberKey, method: number | "moll", datum: string): string | null | undefined {
  const linear = num(GEOKEY.LinearUnits);
  const unit = linear === undefined ? 1 : linear === USER_DEFINED ? num(GEOKEY.LinearUnitSize) : LINEAR_UNITS[linear];
  const angularCode = num(GEOKEY.AngularUnits);
  const angle = angularCode === undefined ? 1 : ANGULAR_UNITS[angularCode];
  if (!unit || !Number.isFinite(unit) || !angle) return undefined;
  /** The first of these angle keys present, in degrees. */
  const deg = (...keys: number[]) => {
    for (const key of keys) {
      const v = num(key);
      if (v !== undefined) return v * angle;
    }
    return undefined;
  };
  /** The first of these false easting/northing keys present, in metres (PROJ's x_0, y_0). */
  const metres = (...keys: number[]) => {
    for (const key of keys) {
      const v = num(key);
      if (v !== undefined) return v * unit;
    }
    return 0;
  };
  const K = GEOKEY;
  const scale = num(K.ScaleAtNatOrigin) ?? num(K.ScaleAtCenter);
  const east = metres(K.FalseEasting, K.FalseOriginEasting);
  const north = metres(K.FalseNorthing, K.FalseOriginNorthing);
  let params: Array<[string, number | undefined]>;
  let name: string;
  switch (method) {
    case 1:
      name = "tmerc";
      params = [["lat_0", deg(K.NatOriginLat, K.CenterLat)], ["lon_0", deg(K.NatOriginLong, K.CenterLong)], ["k", scale ?? 1]];
      break;
    case 3:
    case 9815:
      // Hotine oblique Mercator: variant A (3, as GDAL reads it) or B (GDAL's 9815, the false origin at the centre).
      name = method === 3 ? "omerc +no_uoff" : "omerc";
      params = [
        ["lat_0", deg(K.CenterLat, K.NatOriginLat)],
        ["lonc", deg(K.CenterLong, K.NatOriginLong)],
        ["alpha", deg(K.AzimuthAngle)],
        ["gamma", deg(K.RectifiedGridAngle, K.AzimuthAngle)],
        ["k", scale ?? 1],
      ];
      break;
    case 7: {
      name = "merc";
      const latTs = deg(K.StdParallel1);
      params = [["lon_0", deg(K.NatOriginLong, K.CenterLong)], latTs !== undefined ? ["lat_ts", latTs] : ["k", scale ?? 1]];
      break;
    }
    case 8:
      name = "lcc";
      params = [
        ["lat_1", deg(K.StdParallel1)],
        ["lat_2", deg(K.StdParallel2, K.StdParallel1)],
        ["lat_0", deg(K.FalseOriginLat, K.NatOriginLat)],
        ["lon_0", deg(K.FalseOriginLong, K.NatOriginLong)],
      ];
      break;
    case 9: {
      name = "lcc";
      const lat0 = deg(K.NatOriginLat, K.FalseOriginLat);
      params = [["lat_1", lat0], ["lat_0", lat0], ["lon_0", deg(K.NatOriginLong, K.FalseOriginLong)], ["k_0", scale ?? 1]];
      break;
    }
    case 10:
      name = "laea";
      params = [["lat_0", deg(K.CenterLat, K.NatOriginLat)], ["lon_0", deg(K.CenterLong, K.NatOriginLong)]];
      break;
    case 11:
      name = "aea";
      params = [
        ["lat_1", deg(K.StdParallel1)],
        ["lat_2", deg(K.StdParallel2, K.StdParallel1)],
        ["lat_0", deg(K.NatOriginLat, K.FalseOriginLat, K.CenterLat)],
        ["lon_0", deg(K.NatOriginLong, K.FalseOriginLong, K.CenterLong)],
      ];
      break;
    case 14:
      name = "stere";
      params = [["lat_0", deg(K.CenterLat, K.NatOriginLat)], ["lon_0", deg(K.CenterLong, K.NatOriginLong)], ["k", scale ?? 1]];
      break;
    case 15: {
      // Variant A (the pole, a scale) or B (a standard parallel), as GDAL reads it.
      name = "stere";
      const lat = deg(K.NatOriginLat) ?? 90;
      // proj4 reads lat_ts only without a scale (k 1): variant B has none.
      params = [
        ["lat_0", lat < 0 ? -90 : 90],
        ...((Math.abs(lat) === 90 ? [["k", scale ?? 1]] : [["lat_ts", lat]]) as Array<[string, number]>),
        ["lon_0", deg(K.StraightVertPoleLong, K.NatOriginLong)],
      ];
      break;
    }
    case 16:
      name = "sterea";
      params = [["lat_0", deg(K.NatOriginLat, K.CenterLat)], ["lon_0", deg(K.NatOriginLong, K.CenterLong)], ["k", scale ?? 1]];
      break;
    case 17:
      name = "eqc";
      params = [["lat_ts", deg(K.StdParallel1) ?? 0], ["lat_0", deg(K.CenterLat, K.NatOriginLat)], ["lon_0", deg(K.CenterLong, K.NatOriginLong)]];
      break;
    case "moll":
      name = "moll";
      params = [["lon_0", deg(K.NatOriginLong, K.CenterLong)]];
      break;
    default:
      return null;
  }
  const terms = [...params, ["x_0", east], ["y_0", north]] as Array<[string, number | undefined]>;
  // A parameter that isn't a finite number: no definition (refused), not a PROJ string of NaN.
  if (terms.some(([, v]) => v !== undefined && !Number.isFinite(v))) return undefined;
  const units = unit === 1 ? "+units=m" : `+to_meter=${unit}`;
  return `+proj=${name} ${terms.map(([k, v]) => `+${k}=${v ?? 0}`).join(" ")} ${datum} ${units} +no_defs`;
}

/**
 * What a projected CRS's GeoKeys say beyond its code: the WKT a citation
 * carries (GDAL writes a CRS GeoTIFF has no keys for, Mollweide among them,
 * as `ESRI PE String = PROJCS[…]`: the whole CRS, so it is the only
 * definition taken from the citation), else a PROJ string from the
 * projection keys — or the method the reader doesn't include, or the datum
 * it can't place.
 */
function describedProjection(num: NumberKey, text: TextKey): { definitions: string[]; method?: string; datum?: string } {
  const citations = [text(GEOKEY.PCSCitation), text(GEOKEY.Citation)];
  for (const citation of citations) {
    const wkt = citation && /ESRI PE String = (.+)$/s.exec(citation)?.[1]?.trim();
    if (wkt) return { definitions: [wkt] };
  }
  const coordTrans = num(GEOKEY.CoordTrans);
  const mollweide = coordTrans === undefined && citations.some((c) => c && /mollweide/i.test(c));
  if (coordTrans === undefined && !mollweide) return { definitions: [] };
  const datum = datumOf(num);
  if (datum && "unplaced" in datum) return { definitions: [], datum: datum.unplaced };
  const proj = datum ? projString(num, mollweide ? "moll" : coordTrans!, datum.proj) : undefined;
  if (proj === null) return { definitions: [], method: METHODS[coordTrans!] ?? `GeoTIFF projection method ${coordTrans}` };
  return { definitions: proj ? [proj] : [] };
}

/**
 * Whether a geographic extent `[w, s, e, n]` is longitude/latitude the warp
 * path draws: within ±180/±90, or a grid in 0–360° longitudes (climate data,
 * east past 180°), with a little slack.
 */
export function isLonLatExtent(env: readonly number[]): boolean {
  if (withinLonLat(env)) return true;
  const [w, s, e, n] = env as [number, number, number, number];
  return w >= -0.5 && e <= 360.5 && e > 180 && Math.abs(s) <= 90.5 && Math.abs(n) <= 90.5;
}

/** Bytes per value, by TIFF field type. */
const TYPE_SIZE: Record<number, number> = {
  1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 16: 8, 17: 8, 18: 8,
};

/** Whether the bytes start like a TIFF or BigTIFF file. */
export function isTiff(bytes: Uint8Array): boolean {
  if (bytes.length < 4) return false;
  const le = bytes[0] === 0x49 && bytes[1] === 0x49;
  const be = bytes[0] === 0x4d && bytes[1] === 0x4d;
  if (!le && !be) return false;
  const version = le ? bytes[2]! | (bytes[3]! << 8) : (bytes[2]! << 8) | bytes[3]!;
  return version === 42 || version === 43;
}

class Truncated extends Error {
  constructor(
    readonly offset: number,
    readonly length: number
  ) {
    super(`needs ${length} bytes at ${offset}`);
  }
}

/**
 * Read the header of a (Big)TIFF from its first bytes.
 *
 * @param bytes - The start of the file (64 KB covers any COG's header).
 * @returns The header, or the problem: `not-tiff` for bytes that aren't a
 *   TIFF at all (a web page served under a `.tif` name), `truncated` when
 *   the header reaches past the bytes given (an unusually laid-out file:
 *   {@link readCogHeaderParts} says which bytes it needs).
 */
export function readCogHeader(bytes: Uint8Array): CogHeader | CogHeaderProblem {
  const read = readCogHeaderParts([{ start: 0, bytes }]);
  return typeof read === "object" && "missing" in read ? "truncated" : read;
}

/**
 * Read the header of a (Big)TIFF from parts of the file: its start, plus
 * whatever else has been read. An ordinary GeoTIFF written "IFD last" (by
 * writers other than GDAL's COG driver) keeps its directory and GeoKeys at
 * the end of the file, past the first read.
 *
 * @param parts - The file's start (`start: 0`) and any other parts read.
 * @returns The header; `not-tiff`; or the bytes still needed — the caller
 *   reads them and asks again.
 */
export function readCogHeaderParts(parts: readonly FilePart[]): CogHeader | "not-tiff" | MissingBytes {
  const head = parts.find((p) => p.start === 0);
  if (!head || !isTiff(head.bytes)) return "not-tiff";
  try {
    return parse(parts, head.bytes);
  } catch (error) {
    if (error instanceof Truncated) return { missing: { offset: error.offset, length: error.length } };
    if (error instanceof RangeError) return { missing: { offset: head.bytes.length, length: 1 } };
    throw error;
  }
}

function parse(parts: readonly FilePart[], head: Uint8Array): CogHeader {
  const views = parts.map((p) => ({
    start: p.start,
    end: p.start + p.bytes.length,
    view: new DataView(p.bytes.buffer, p.bytes.byteOffset, p.bytes.byteLength),
  }));
  const le = head[0] === 0x49;
  const big = new DataView(head.buffer, head.byteOffset, head.byteLength).getUint16(2, le) === 43;
  /** The view holding `length` bytes at `offset`, and where they are in it. */
  const at = (offset: number, length: number): [DataView, number] => {
    const part = views.find((v) => offset >= v.start && offset + length <= v.end);
    if (!part) throw new Truncated(offset, length);
    return [part.view, offset - part.start];
  };
  const need = (offset: number, length: number) => void at(offset, length);
  const u16 = (o: number) => {
    const [view, i] = at(o, 2);
    return view.getUint16(i, le);
  };
  const u32 = (o: number) => {
    const [view, i] = at(o, 4);
    return view.getUint32(i, le);
  };
  const u64 = (o: number) => {
    const [view, i] = at(o, 8);
    const lo = view.getUint32(i + (le ? 0 : 4), le);
    const hi = view.getUint32(i + (le ? 4 : 0), le);
    return hi * 2 ** 32 + lo;
  };
  const u8 = (o: number) => {
    const [view, i] = at(o, 1);
    return view.getUint8(i);
  };
  const f64 = (o: number) => {
    const [view, i] = at(o, 8);
    return view.getFloat64(i, le);
  };
  const offsetAt = big ? u64 : u32;

  const ifd = offsetAt(big ? 8 : 4);
  const count = big ? u64(ifd) : u16(ifd);
  const entrySize = big ? 20 : 12;
  const first = ifd + (big ? 8 : 2);
  const inlineSize = big ? 8 : 4;

  /** Every value of one entry, as numbers (integer types only). */
  const values = (entry: number): number[] => {
    const type = u16(entry + 2);
    const n = big ? u64(entry + 4) : u32(entry + 4);
    const size = TYPE_SIZE[type] ?? 1;
    const valueField = entry + (big ? 12 : 8);
    const where = n * size <= inlineSize ? valueField : offsetAt(valueField);
    need(where, n * size);
    const out: number[] = [];
    for (let i = 0; i < n; i++) {
      const o = where + i * size;
      if (type === 3) out.push(u16(o));
      else if (type === 4) out.push(u32(o));
      else if (type === 16) out.push(u64(o));
      else if (type === 12) out.push(f64(o));
      else if (type === 1 || type === 7) out.push(u8(o));
      else out.push(Number.NaN);
    }
    return out;
  };

  /** An ASCII entry's text. */
  const text = (entry: number): string => {
    const n = big ? u64(entry + 4) : u32(entry + 4);
    const valueField = entry + (big ? 12 : 8);
    const where = n <= inlineSize ? valueField : offsetAt(valueField);
    need(where, n);
    let out = "";
    for (let i = 0; i < n; i++) out += String.fromCharCode(u8(where + i));
    return out;
  };

  const tags = new Map<number, number>();
  for (let i = 0; i < count; i++) tags.set(u16(first + i * entrySize), first + i * entrySize);
  const one = (tag: number) => {
    const entry = tags.get(tag);
    return entry === undefined ? undefined : values(entry)[0];
  };
  const next = offsetAt(first + count * entrySize);

  const header: CogHeader = {
    width: one(TAG.ImageWidth) ?? 0,
    height: one(TAG.ImageLength) ?? 0,
    hasOverviews: next !== 0,
    webMercator: false,
  };
  const tileWidth = one(TAG.TileWidth);
  const tileHeight = one(TAG.TileLength);
  if (tileWidth !== undefined) header.tileWidth = tileWidth;
  if (tileHeight !== undefined) header.tileHeight = tileHeight;

  let pixelIsPoint = false;
  const geoEntry = tags.get(TAG.GeoKeyDirectory);
  if (geoEntry !== undefined) {
    const dir = values(geoEntry);
    const keys = new Map<number, number>();
    // [version, revision, minor, count] then [key, location, count, value]…
    // — a value stored inline (location 0) is a code; others index the
    // GeoDoubleParams or GeoAsciiParams tag, read only when asked for.
    const refs = new Map<number, [location: number, count: number, value: number]>();
    for (let i = 0, at = 4; i < (dir[3] ?? 0) && at + 3 < dir.length; i++, at += 4) {
      refs.set(dir[at]!, [dir[at + 1]!, dir[at + 2]!, dir[at + 3]!]);
      if (dir[at + 1] === 0) keys.set(dir[at]!, dir[at + 3]!);
    }
    let doubles: number[] | undefined;
    let ascii: string | undefined;
    const all = (key: number): number[] | undefined => {
      const ref = refs.get(key);
      if (!ref) return undefined;
      if (ref[0] === 0) return [ref[2]];
      if (ref[0] !== TAG.GeoDoubleParams) return undefined;
      const entry = tags.get(TAG.GeoDoubleParams);
      doubles ??= entry === undefined ? [] : values(entry);
      return doubles.slice(ref[2], ref[2] + ref[1]);
    };
    const num: NumberKey = Object.assign((key: number) => all(key)?.[0], { all });
    const textKey: TextKey = (key) => {
      const ref = refs.get(key);
      const entry = tags.get(TAG.GeoAsciiParams);
      if (!ref || ref[0] !== TAG.GeoAsciiParams || entry === undefined) return undefined;
      ascii ??= text(entry);
      // The value without its `|` terminator (and any NULs): a backward scan,
      // not a regex, which backtracks quadratically over a long run of `|`.
      let end = Math.min(ascii.length, ref[2] + ref[1]);
      while (end > ref[2] && (ascii[end - 1] === "|" || ascii[end - 1] === "\0")) end--;
      return ascii.slice(ref[2], end);
    };
    pixelIsPoint = keys.get(GEOKEY.RasterType) === PIXEL_IS_POINT;
    const model = keys.get(GEOKEY.ModelType);
    // A geographic code written in the projected key (EPSG:4326 there): read as longitude/latitude.
    const projectedKey = keys.get(GEOKEY.ProjectedCSType);
    const geographicInProjected = projectedKey !== undefined && isGeographicCode(projectedKey);
    const projected = geographicInProjected ? undefined : projectedKey;
    const geographic = geographicInProjected ? projectedKey : keys.get(GEOKEY.GeographicType);
    if (projected !== undefined && projected !== USER_DEFINED) {
      header.crs = `EPSG:${projected}`;
      header.webMercator = WEB_MERCATOR.has(projected);
      // The code first; the projection keys too, should the writer add them.
      if (!header.webMercator) {
        const keyed = refs.has(GEOKEY.CoordTrans) ? describedProjection(num, textKey).definitions : [];
        header.definitions = [header.crs, ...keyed];
      }
    } else if (model === 2 || geographicInProjected) {
      const code = geographic !== undefined && geographic !== USER_DEFINED ? geographic : undefined;
      header.crs = code !== undefined ? `EPSG:${code}` : "longitude/latitude";
      // On Greenwich, in degrees: a prime meridian or angular unit GeoKey
      // that says otherwise (NTF Paris in grads, a Ferro datum) would draw
      // shifted. (A code isLonLatCrs refuses — Paris, Ferro — likewise.)
      const meridian = keys.get(GEOKEY.PrimeMeridian);
      const units = keys.get(GEOKEY.AngularUnits);
      const greenwichDegrees =
        (meridian === undefined || meridian === GREENWICH) && (units === undefined || DEGREES.has(units));
      if (greenwichDegrees && (code === undefined || isLonLatCrs({ code }))) header.geographic = true;
    } else if (model === 1 || model === USER_DEFINED || projected === USER_DEFINED) {
      // Projected by parameters (R13, R14): the reader builds it from the
      // keys, or the WKT a citation carries. It used to pass as Web
      // Mercator, and drew misplaced when it wasn't — a model type of
      // "user-defined" (GDAL's Mollweide) too.
      header.crs = "user-defined";
      const described = describedProjection(num, textKey);
      if (described.definitions.length > 0) header.definitions = described.definitions;
      if (described.method) header.method = described.method;
      if (described.datum) header.datum = described.datum;
    } else if (keys.size > 0) {
      header.crs = "user-defined";
      header.webMercator = true;
    }
  }
  if (header.definitions && header.width > 0 && header.height > 0) {
    const extent = modelExtent(header.width, header.height, tags, values, pixelIsPoint);
    if (extent) header.extent = extent;
    const matrix = tags.get(TAG.ModelTransformation);
    const m = !extent && matrix !== undefined ? values(matrix) : undefined;
    if (m && m.length >= 16 && (m[1] !== 0 || m[4] !== 0)) header.rotated = true;
  } else if ((header.webMercator || header.geographic) && header.width > 0 && header.height > 0) {
    const extent = modelExtent(header.width, header.height, tags, values, pixelIsPoint);
    if (extent && header.geographic && !isLonLatExtent(extent)) {
      // A "geographic" file whose extent runs past ±180/±90: mislabelled.
      delete header.geographic;
      header.mislabelled = true;
    } else if (extent && header.geographic && !withinLonLat(extent)) {
      // A 0–360° grid: the whole world, or (for fitTo) its own span east of 180°.
      const [, s] = clampLonLat(0, extent[1]);
      const [, n] = clampLonLat(0, extent[3]);
      const global = extent[2] - extent[0] >= 359.5;
      header.bounds = global ? [-180, s, 180, n] : [extent[0], s, extent[2], n];
    } else if (extent) {
      const toLonLat = header.webMercator ? mercatorToLonLat : clampLonLat;
      const [w, s] = toLonLat(extent[0], extent[1]);
      const [e, n] = toLonLat(extent[2], extent[3]);
      if (w < e && s < n) header.bounds = [w, s, e, n];
    }
  }
  return header;
}

/**
 * The image's extent in its own units (Web Mercator metres, or degrees),
 * from the tie point and pixel scale, or from a transformation matrix
 * without rotation. For PixelIsPoint (GTRasterTypeGeoKey 2) the
 * georeferencing names pixel centres: the extent reaches half a pixel
 * further west and north (as GDAL reads it).
 */
function modelExtent(
  width: number,
  height: number,
  tags: Map<number, number>,
  values: (entry: number) => number[],
  pixelIsPoint = false
): [number, number, number, number] | undefined {
  const read = (tag: number) => {
    const entry = tags.get(tag);
    return entry === undefined ? undefined : values(entry);
  };
  let x0: number | undefined;
  let y0: number | undefined;
  let sx: number | undefined;
  let sy: number | undefined;
  const scale = read(TAG.ModelPixelScale);
  const tie = read(TAG.ModelTiepoint);
  if (scale && tie && scale.length >= 2 && tie.length >= 6) {
    // Raster point (i, j) is model point (x, y); y grows northward.
    sx = scale[0]!;
    sy = scale[1]!;
    x0 = tie[3]! - tie[0]! * sx;
    y0 = tie[4]! + tie[1]! * sy;
  } else {
    const m = read(TAG.ModelTransformation);
    if (m && m.length >= 16 && m[1] === 0 && m[4] === 0) {
      sx = m[0]!;
      sy = -m[5]!;
      x0 = m[3]!;
      y0 = m[7]!;
    }
  }
  if (![x0, y0, sx, sy].every((v) => typeof v === "number" && Number.isFinite(v)) || !(sx! > 0) || !(sy! > 0)) {
    return undefined;
  }
  if (pixelIsPoint) {
    x0 = x0! - sx! / 2;
    y0 = y0! + sy! / 2;
  }
  return [x0!, y0! - height * sy!, x0! + width * sx!, y0!];
}

/**
 * Whether a header describes a file the browser can read efficiently: in
 * tiles, with overviews once the image is bigger than a couple of tiles.
 * Small images pass either way — there is little to download.
 */
export function isCloudOptimized(header: CogHeader): boolean {
  const largest = Math.max(header.width, header.height);
  if (header.tileWidth === undefined || header.tileHeight === undefined) return largest <= 256;
  if (header.hasOverviews) return true;
  return header.width <= 2 * header.tileWidth && header.height <= 2 * header.tileHeight;
}
