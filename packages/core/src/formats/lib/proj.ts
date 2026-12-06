/**
 * @file Reprojection: the `proj` on-demand chunk (reprojection U1, ml-cnv.8)
 * @module @maplibre-yaml/core/formats/lib/proj
 *
 * @description
 * What turns a file's CRS into longitude/latitude: a custom proj4 build
 * (its core, its projection class with wkt-parser, and only the projection
 * families the bundled table and common files use: transverse Mercator
 * (exact and approximate), UTM, Lambert conformal conic, Albers, Mollweide,
 * equirectangular, polar and oblique stereographic, Lambert azimuthal equal
 * area, Swiss oblique Mercator, Hotine oblique Mercator (Alaska's state
 * plane zone 1) and Krovak; Mercator and lon/lat come with
 * the core), plus the bundled EPSG table (./epsg-table). No MGRS, no grid
 * shifts, no network lookup.
 *
 * Reached through the seam as `getDecoder("proj")` (formats/decoders), or,
 * from inside a reader chunk, through its host's `getDecoder("proj")`
 * (renderer/cloud-host): one copy on a page. A leaf of core: it imports
 * nothing from core but the pure lon/lat rule (formats/crs).
 *
 * Axis order is always x = easting/longitude, y = northing/latitude (R4):
 * a definition's declared axis order (EPSG:3006's northing first, a
 * PROJJSON geographic CRS's latitude first) is not applied.
 */

import core from "proj4/lib/core.js";
import Proj from "proj4/lib/Proj.js";
import tmerc from "proj4/lib/projections/tmerc.js";
import etmerc from "proj4/lib/projections/etmerc.js";
import utm from "proj4/lib/projections/utm.js";
import lcc from "proj4/lib/projections/lcc.js";
import aea from "proj4/lib/projections/aea.js";
import moll from "proj4/lib/projections/moll.js";
import eqc from "proj4/lib/projections/eqc.js";
import stere from "proj4/lib/projections/stere.js";
import sterea from "proj4/lib/projections/sterea.js";
import laea from "proj4/lib/projections/laea.js";
import somerc from "proj4/lib/projections/somerc.js";
import krovak from "proj4/lib/projections/krovak.js";
import omerc from "proj4/lib/projections/omerc.js";
import parseCode from "proj4/lib/parseCode.js";
import { isGeographicCode } from "../crs";
import { EPSG_ALIASES, EPSG_TABLE } from "./epsg-table";

// tmerc.js holds the "Transverse Mercator" name PROJJSON and WKT use (and
// picks the exact or the approximate series): without it UTM and OSGB
// definitions read from PROJJSON fail.
for (const family of [tmerc, etmerc, utm, lcc, aea, moll, eqc, stere, sterea, laea, somerc, krovak, omerc]) {
  Proj.projections.add(family);
}

/** What {@link resolveDefinition} reads. */
export type ProjInput =
  /** PROJJSON as text, WKT1/WKT2, a PROJ string, or a code: `EPSG:2272`, `srid:2272`, `2272`, `ESRI:54009`, an OGC URN/URL. */
  | string
  /** An EPSG code. */
  | number
  /** PROJJSON, or `{ authority, code }` / `{ id: { authority, code } }`. */
  | Record<string, unknown>;

/** A CRS definition this chunk can build a {@link Projection} from. */
export interface ProjDefinition {
  /** How notes name the CRS: `EPSG:2272`, else the definition's own name. */
  name: string;
  /** `AUTHORITY:CODE` when the definition names one. */
  code?: string | undefined;
  /** Longitude/latitude already (the lon/lat rule in formats/crs): nothing to transform. */
  geographic: boolean;
  /** What proj4 reads: a PROJJSON object, a WKT string or a PROJ string. */
  source: string | Record<string, unknown>;
}

/** `[west, south, east, north]`. */
export type Bbox = [number, number, number, number];

/** A GeoJSON geometry, as far as {@link Projection.transformCoords} walks it. */
export interface GeometryLike {
  type: string;
  coordinates?: unknown;
  geometries?: GeometryLike[] | null;
}

/** Options for {@link Projection.transformBounds}. */
export interface BoundsOptions {
  /** `toLonLat`: a file extent to longitude/latitude; `fromLonLat`: a map view to the file's CRS. */
  direction: "toLonLat" | "fromLonLat";
  /** Points per edge, corners included; at least 21 (R6). */
  densify?: number;
  /** Padding, as a fraction of each side's span (0.01). */
  pad?: number;
}

/** One CRS's transformation to and from longitude/latitude (WGS 84). */
export interface Projection {
  /** The definition's name (`EPSG:2272`, or its own), for the console note. */
  name: string;
  /** Already longitude/latitude: every method returns its input (callers can skip the work). */
  isIdentity: boolean;
  /** Metres per unit of the CRS's x/y (0.3048006096… for US survey feet); for longitude/latitude, a degree at the equator. */
  linearUnitMeters: number;
  /**
   * A point in the CRS to `[lon, lat]` (non-finite where it has none). The
   * longitude is kept within 180° of the projection's central meridian, not
   * wrapped to ±180°: a file across the antimeridian (Alaska, NAD83 UTM
   * zone 1) stays one piece, west of −180° or east of 180°.
   */
  toLonLat(x: number, y: number): [number, number];
  /** `[lon, lat]` to the CRS (`NaN`s where it has none). */
  fromLonLat(lon: number, lat: number): [number, number];
  /**
   * Every position of a GeoJSON geometry (any type, collections included) to
   * longitude/latitude, in place; returns it — or `null` when any position
   * has no finite image (the reader then drops the feature).
   */
  transformCoords<G extends GeometryLike | null | undefined>(geometry: G): G | null;
  /**
   * A bbox through the transformation by densified edges (R6, R7): `densify`
   * points per edge, the centre, the projection's origin and a pole when they
   * lie inside, padded. `undefined` when any of those points has no finite
   * image (the caller then reads without a spatial filter).
   */
  transformBounds(bbox: readonly number[], options: BoundsOptions): Bbox | undefined;
}

const D2R = Math.PI / 180;
const R2D = 180 / Math.PI;
/** A degree of longitude at the equator, in metres (WGS 84). */
const DEGREE_METRES = 6378137 * D2R;

/** UTM zones by formula (R2): WGS 84 north and south, NAD83, ETRS89. */
function utmDefinition(code: number): string | undefined {
  if (code >= 32601 && code <= 32660) return `utm +zone=${code - 32600} +datum=WGS84 +units=m`;
  if (code >= 32701 && code <= 32760) return `utm +zone=${code - 32700} +south +datum=WGS84 +units=m`;
  if (code >= 26901 && code <= 26923) return `utm +zone=${code - 26900} +datum=NAD83 +units=m`;
  if (code >= 25828 && code <= 25838) return `utm +zone=${code - 25800} +ellps=GRS80 +towgs84=0,0,0 +units=m`;
  return undefined;
}

/** `AUTHORITY:CODE`, normalised (`EPSG:2272`, `ESRI:54009`, `OGC:CRS84`), from the forms files and authors write. */
function normaliseCode(text: string): string | undefined {
  const t = text.trim();
  let m = /^(?:urn:ogc:def:crs:([a-z]+):[^:]*:|https?:\/\/www\.opengis\.net\/def\/crs\/([a-z]+)\/[^/]*\/)([\w.]+)$/i.exec(t);
  if (m) return `${(m[1] ?? m[2])!.toUpperCase()}:${m[3]}`;
  m = /^([a-z]+)\s*:\s*([\w.]+)$/i.exec(t);
  if (m) {
    const authority = m[1]!.toUpperCase();
    return `${authority === "SRID" ? "EPSG" : authority}:${m[2]}`;
  }
  return /^\d+$/.test(t) ? `EPSG:${t}` : undefined;
}

/** A code's definition: geographic, from the table or the UTM rule, or none. */
function byCode(code: string): ProjDefinition | undefined {
  const key = EPSG_ALIASES[code] ?? code;
  const [authority, id] = key.split(":") as [string, string];
  if (authority === "OGC" && /^CRS(84|83|27)H?$/i.test(id)) return { name: code, code, geographic: true, source: code };
  const n = Number(id);
  if (authority === "EPSG" && Number.isInteger(n)) {
    if (isGeographicCode(n)) return { name: code, code, geographic: true, source: code };
    const def = EPSG_TABLE[String(n)] ?? utmDefinition(n);
    return def ? { name: code, code, geographic: false, source: `+proj=${def}` } : undefined;
  }
  const def = EPSG_TABLE[key];
  return def ? { name: code, code, geographic: false, source: `+proj=${def}` } : undefined;
}

/** `{ authority, code }` (PROJJSON's `id`, or the bare object) as `AUTHORITY:CODE`. */
function idCode(id: unknown): string | undefined {
  if (!id || typeof id !== "object") return undefined;
  const { authority, code } = id as { authority?: unknown; code?: unknown };
  if (typeof authority !== "string" || (typeof code !== "string" && typeof code !== "number")) return undefined;
  return normaliseCode(`${authority}:${code}`);
}

/** The horizontal CRS of a PROJJSON compound CRS; the CRS itself otherwise (a BoundCRS kept: its transformation is the datum shift). */
function horizontal(json: Record<string, unknown>): Record<string, unknown> {
  if (json["type"] === "CompoundCRS" && Array.isArray(json["components"]) && json["components"][0]) {
    return horizontal(json["components"][0] as Record<string, unknown>);
  }
  return json;
}

/** The CRS a PROJJSON compound or bound CRS describes (a BoundCRS's `source_crs`): what names it and says what kind it is. */
function described(json: Record<string, unknown>): Record<string, unknown> {
  const crs = horizontal(json);
  const source = crs["source_crs"];
  return crs["type"] === "BoundCRS" && source && typeof source === "object" ? described(source as Record<string, unknown>) : crs;
}

/** A PROJJSON unit (`"degree"`, `{ name: "grad", … }`) by name. */
function unitName(unit: unknown): string {
  if (typeof unit === "string") return unit;
  return unit && typeof unit === "object" ? String((unit as { name?: unknown }).name ?? "") : "";
}

/**
 * Whether a geographic PROJJSON CRS is on Greenwich, in degrees: what
 * MapLibre draws as-is. EPSG:4807 (NTF Paris, in grads) or EPSG:4818
 * (S-JTSK, Ferro) is not: proj4 transforms those.
 */
function greenwichDegreesJson(crs: Record<string, unknown>): boolean {
  const datum = (crs["datum"] ?? crs["datum_ensemble"]) as { prime_meridian?: { longitude?: unknown } } | undefined;
  const pm = datum?.prime_meridian?.longitude;
  const pmValue = typeof pm === "number" ? pm : Number((pm as { value?: unknown } | undefined)?.value ?? 0);
  if (pmValue !== 0) return false;
  const axes = (crs["coordinate_system"] as { axis?: Array<{ unit?: unknown }> } | undefined)?.axis ?? [];
  return axes.every((a) => a.unit === undefined || /^deg/i.test(unitName(a.unit)));
}

/** The same for WKT1/WKT2: no prime meridian but Greenwich, no angular unit but degrees. */
function greenwichDegreesWkt(wkt: string): boolean {
  for (const m of wkt.matchAll(/PRIMEM\[\s*"[^"]*"\s*,\s*([-+\d.eE]+)/gi)) if (Number(m[1]) !== 0) return false;
  return !/(?:ANGLEUNIT|UNIT)\[\s*"(?:grad|gon|radian|arc-second|arc-minute)/i.test(wkt);
}

/**
 * A definition's own name, for notes: absent when empty or "unknown" (what
 * GDAL and PROJ write for a CRS built from a PROJ string), so a note never
 * says a file "is in unknown".
 */
function ownNameOf(name: unknown): string | undefined {
  return typeof name === "string" && name.trim() && !/^unknown$/i.test(name.trim()) ? name.trim() : undefined;
}

function fromProjjson(json: Record<string, unknown>): ProjDefinition | undefined {
  if (typeof json["type"] !== "string") {
    // `{ authority, code }`, or a PROJJSON stub that only names its id.
    const code = idCode(json) ?? idCode(json["id"]);
    return code ? byCode(code) : undefined;
  }
  const crs = horizontal(json);
  const base = described(json);
  const code = idCode(base["id"]) ?? idCode(crs["id"]) ?? idCode(json["id"]);
  const name = code ?? ownNameOf(base["name"]) ?? ownNameOf(crs["name"]) ?? "a custom CRS";
  const type = String(base["type"] ?? "");
  const geographic =
    (type === "GeographicCRS" ||
      (type === "GeodeticCRS" && (base["coordinate_system"] as { subtype?: unknown } | undefined)?.subtype === "ellipsoidal") ||
      (code !== undefined && byCode(code)?.geographic === true)) &&
    greenwichDegreesJson(base);
  return { name, code, geographic, source: crs };
}

/** The top-level `AUTHORITY["EPSG","2272"]` (WKT1) or `ID["EPSG",2272]` (WKT2): the last one, closing the CRS. */
function wktCode(wkt: string): string | undefined {
  const m = /(?:AUTHORITY|ID)\[\s*"([^"]+)"\s*,\s*"?([\w.]+)"?\s*(?:,[^\]]*)?\]\s*\]\s*$/i.exec(wkt);
  return m ? normaliseCode(`${m[1]}:${m[2]}`) : undefined;
}

function fromWkt(wkt: string): ProjDefinition {
  const code = wktCode(wkt);
  const keyword = /^\s*([A-Z_]+)\s*\[/i.exec(wkt)?.[1]?.toUpperCase() ?? "";
  const ownName = ownNameOf(/^\s*[A-Z_]+\s*\[\s*"([^"]*)"/i.exec(wkt)?.[1]);
  const geographic =
    (/^(GEOGCS|GEOGCRS|GEOGRAPHICCRS)$/.test(keyword) ||
      (keyword === "GEODCRS" && /ELLIPSOIDAL/i.test(wkt)) ||
      (code !== undefined && byCode(code)?.geographic === true)) &&
    greenwichDegreesWkt(wkt);
  return { name: code ?? ownName ?? "a custom CRS", code, geographic, source: wkt };
}

/**
 * A file's or an author's CRS as a definition this chunk can build: a
 * PROJJSON object (or its JSON text), WKT1/WKT2, a PROJ string, or a code
 * looked up in the bundled table (R1, R2). `undefined` when it is none of
 * these, or a code the table doesn't hold (R3: the caller refuses the file,
 * naming the code). Geographic CRSs come back with `geographic: true`
 * (their {@link Projection} is the identity).
 */
export function resolveDefinition(input: ProjInput | null | undefined): ProjDefinition | undefined {
  if (input === null || input === undefined) return undefined;
  if (typeof input === "number") return Number.isInteger(input) ? byCode(`EPSG:${input}`) : undefined;
  if (typeof input === "object") return Array.isArray(input) ? undefined : fromProjjson(input);
  const text = input.trim();
  if (!text) return undefined;
  if (text.startsWith("{")) {
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      return undefined;
    }
    return json && typeof json === "object" && !Array.isArray(json) ? fromProjjson(json as Record<string, unknown>) : undefined;
  }
  if (text.startsWith("+")) {
    const pm = /\+pm=(\S+)/.exec(text)?.[1];
    const geographic = /\+proj=(longlat|latlong|lonlat|latlon)\b/.test(text) && (!pm || /^(greenwich|0+(\.0*)?)$/i.test(pm));
    return { name: text, geographic, source: text };
  }
  if (/^\s*[A-Z_]+\s*\[/i.test(text)) return fromWkt(text);
  const code = normaliseCode(text);
  return code ? byCode(code) : undefined;
}

/** A built proj4 projection, or `undefined` when proj4 can't read the definition. */
function build(source: string | Record<string, unknown>): Proj | undefined {
  try {
    // wkt-parser writes into a PROJJSON object it is given: hand it a copy.
    return new Proj(typeof source === "string" ? source : (JSON.parse(JSON.stringify(source)) as object));
  } catch {
    return undefined;
  }
}

let wgs84: Proj | undefined;

function identity(def: ProjDefinition): Projection {
  return {
    name: def.name,
    isIdentity: true,
    linearUnitMeters: DEGREE_METRES,
    toLonLat: (x, y) => [x, y],
    fromLonLat: (lon, lat) => [lon, lat],
    transformCoords: (geometry) => geometry,
    transformBounds: (bbox) => (bbox.slice(0, 4).every(Number.isFinite) ? (bbox.slice(0, 4) as Bbox) : undefined),
  };
}

/** `[x, y]` through a proj4 converter: `NaN`s for a point it can't place (proj4 throws for non-finite input). */
function through(convert: (p: { x: number; y: number }) => { x: number; y: number }, x: number, y: number): [number, number] {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return [NaN, NaN];
  try {
    const p = convert({ x, y });
    return [p.x, p.y];
  } catch {
    return [NaN, NaN];
  }
}

/** Every position under `coords` (nested GeoJSON coordinate arrays), through `f`, in place: false when any has no finite image. */
function walk(coords: unknown, f: (x: number, y: number) => [number, number]): boolean {
  if (!Array.isArray(coords) || coords.length === 0) return true;
  if (typeof coords[0] === "number") {
    const [x, y] = f(coords[0], coords[1] as number);
    coords[0] = x;
    coords[1] = y;
    return Number.isFinite(x) && Number.isFinite(y);
  }
  let finite = true;
  for (const c of coords) if (!walk(c, f)) finite = false;
  return finite;
}

/** How many degrees one unit of a geographic CRS's angles is (grads: 0.9). */
function angularDegrees(units: string | undefined): number {
  if (!units) return 1;
  if (/^(grad|gon)/i.test(units)) return 0.9;
  if (/^rad/i.test(units)) return R2D;
  return 1;
}

/**
 * The projection method of a definition proj4 reads but this build can't
 * project (Cassini, equidistant conic, polyconic, Robinson: R3 names it
 * instead of saying there's no definition); `undefined` when it builds, or
 * when it can't be read at all.
 */
export function missingMethod(def: ProjDefinition): string | undefined {
  if (def.geographic || projectionFor(def)) return undefined;
  let projName: string | undefined;
  try {
    const source = typeof def.source === "string" ? def.source : (JSON.parse(JSON.stringify(def.source)) as object);
    projName = parseCode(source)?.projName;
  } catch {
    return undefined;
  }
  if (!projName || Proj.projections.get(projName)) return undefined;
  // The method as the definition names it, for the message.
  const src = def.source;
  let named: string | undefined;
  if (typeof src === "string") {
    named = /(?:METHOD|PROJECTION)\[\s*"([^"]+)"/i.exec(src)?.[1] ?? /\+proj=(\S+)/.exec(src)?.[1];
  } else {
    const method = (described(src)["conversion"] as { method?: { name?: unknown } } | undefined)?.method?.name;
    if (typeof method === "string") named = method;
  }
  return (named ?? projName).replace(/_/g, " ");
}

/**
 * The {@link Projection} for a definition from {@link resolveDefinition},
 * or `undefined` when proj4 can't build it (a projection method outside
 * this build, a definition it can't parse). A PROJJSON or WKT definition
 * that fails but names a table code falls back to the table.
 */
export function projectionFor(def: ProjDefinition): Projection | undefined {
  if (def.geographic) return identity(def);
  let proj = build(def.source);
  if (!proj && def.code) {
    const fallback = byCode(def.code);
    if (fallback && !fallback.geographic && fallback.source !== def.source) proj = build(fallback.source);
  }
  if (!proj) return undefined;
  // Longitude/latitude in degrees on Greenwich: as MapLibre draws it. On
  // another prime meridian (Paris, Ferro) or in grads, proj4 shifts it
  // (it reads the angles as degrees: the unit is applied here).
  const angular = proj.projName === "longlat" ? angularDegrees(proj.units) : 1;
  if (proj.projName === "longlat" && !proj.from_greenwich && angular === 1) return identity(def);
  wgs84 ??= new Proj("WGS84");
  const inverse = core(proj, wgs84);
  const forward = core(wgs84, proj);
  // The natural origin, in degrees (proj4 keeps it in radians, from the prime meridian).
  const origin: [number, number] = [
    ((proj.long0 || proj.longc || 0) + (proj.from_greenwich ?? 0)) * R2D,
    (proj.lat0 ?? 0) * R2D,
  ];
  // proj4 wraps longitudes to ±180°: unwrapped to within 180° of the central
  // meridian, so a file across the antimeridian stays one piece (MapLibre
  // and geojson-vt draw longitudes past ±180°).
  const unwrap = (lon: number) =>
    lon < origin[0] - 180 || lon > origin[0] + 180 ? lon - 360 * Math.floor((lon - origin[0] + 180) / 360) : lon;
  const toLonLat = (x: number, y: number): [number, number] => {
    const [lon, lat] = through(inverse.forward, x * angular, y * angular);
    return [Number.isFinite(lon) ? unwrap(lon) : lon, lat];
  };
  const fromLonLat = (lon: number, lat: number): [number, number] => {
    const [x, y] = through(forward.forward, lon, lat);
    return angular === 1 ? [x, y] : [x / angular, y / angular];
  };

  const transformBounds = (bbox: readonly number[], options: BoundsOptions): Bbox | undefined => {
    let [w, s, e, n] = bbox as [number, number, number, number];
    if (![w, s, e, n].every(Number.isFinite)) return undefined;
    const toLL = options.direction === "toLonLat";
    if (!toLL) {
      s = Math.max(-90, s);
      n = Math.min(90, n);
      if (e - w >= 360) [w, e] = [-180, 180];
    }
    const f = toLL ? toLonLat : fromLonLat;
    const count = Math.max(21, Math.floor(options.densify ?? 21));
    const points: Array<[number, number]> = [[(w + e) / 2, (s + n) / 2]];
    for (let i = 0; i < count; i++) {
      const t = i / (count - 1);
      const x = w + t * (e - w);
      const y = s + t * (n - s);
      points.push([x, s], [x, n], [w, y], [e, y]);
    }
    const inside = (x: number, y: number) => x >= w && x <= e && y >= s && y <= n;
    let poleLon = false;
    if (toLL) {
      const o = fromLonLat(origin[0], origin[1]);
      if (inside(o[0], o[1])) points.push(o);
      for (const lat of [90, -90]) {
        const p = fromLonLat(origin[0], lat);
        if (Number.isFinite(p[0]) && Number.isFinite(p[1]) && inside(p[0], p[1])) {
          points.push(p);
          poleLon = true;
        }
      }
    } else {
      if (inside(origin[0], origin[1])) points.push(origin);
      for (const lat of [90, -90]) if (inside(origin[0], lat)) points.push([origin[0], lat]);
    }
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const [px, py] of points) {
      const [x, y] = f(px, py);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return undefined;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    // A pole inside a projected extent: every longitude is in it.
    if (poleLon) [minX, maxX] = [-180, 180];
    const pad = options.pad ?? 0.01;
    const dx = (maxX - minX) * pad;
    const dy = (maxY - minY) * pad;
    const out: Bbox = [minX - dx, minY - dy, maxX + dx, maxY + dy];
    if (toLL) {
      // Longitudes stay unwrapped (an extent across 180° keeps its west
      // past −180°), unless they go all the way round.
      if (out[2] - out[0] >= 360) [out[0], out[2]] = [-180, 180];
      out[1] = Math.max(-90, out[1]);
      out[3] = Math.min(90, out[3]);
    }
    return out;
  };

  return {
    name: def.name,
    isIdentity: false,
    linearUnitMeters: proj.to_meter && Number.isFinite(proj.to_meter) ? proj.to_meter : 1,
    toLonLat,
    fromLonLat,
    transformCoords(geometry) {
      if (!geometry) return geometry;
      let finite = true;
      if (geometry.type === "GeometryCollection") {
        for (const g of geometry.geometries ?? []) if (g && this.transformCoords(g) === null) finite = false;
      } else {
        finite = walk(geometry.coordinates, toLonLat);
      }
      return finite ? geometry : null;
    },
    transformBounds,
  };
}

/**
 * The first of a file's CRS definitions, in the order it gives them, that
 * resolves to a projected CRS and builds (a COG's code, then its citation's
 * WKT, then its GeoKeys' PROJ string); else the projection method one of
 * them names that this build doesn't include (for the refusal), or nothing
 * (no definition). A definition that turns out geographic is skipped: the
 * caller takes geographic files another way.
 */
export function firstProjection(inputs: readonly ProjInput[]): { projection: Projection } | { method?: string } {
  let method: string | undefined;
  for (const input of inputs) {
    const def = resolveDefinition(input);
    if (!def || def.geographic) continue;
    const projection = projectionFor(def);
    if (projection) return { projection };
    method ??= missingMethod(def);
  }
  return method ? { method } : {};
}
