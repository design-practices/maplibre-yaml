/**
 * Types for the proj4 files the `proj` chunk imports one by one
 * (formats/lib/proj.ts). The package's index registers every projection
 * proj4 knows and MGRS; the chunk takes the core, the projection class and
 * the eleven-odd projection families it needs. These paths are not proj4's
 * public API, hence the pinned version in package.json. Only what the chunk
 * uses is declared.
 */
declare module "proj4/lib/core.js" {
  /** A transformation between two projections: `forward` from the first to the second. */
  interface Converter {
    forward(point: { x: number; y: number }): { x: number; y: number };
    inverse(point: { x: number; y: number }): { x: number; y: number };
  }
  function core(from: unknown, to: unknown): Converter;
  export default core;
}
declare module "proj4/lib/Proj.js" {
  /** One registered projection family (`proj4/lib/projections/<name>.js`). */
  export interface ProjectionFamily {
    names: string[];
    init(): void;
  }
  /** A built projection: a definition read (PROJ string, WKT, PROJJSON) and initialised. Throws a string on failure. */
  class Proj {
    constructor(definition: string | object);
    projName?: string;
    to_meter?: number;
    units?: string;
    long0?: number;
    /** A Hotine oblique Mercator's centre longitude (radians), where it has no `long0`. */
    longc?: number;
    /** The prime meridian's longitude east of Greenwich (radians), when it isn't Greenwich. */
    from_greenwich?: number;
    lat0?: number;
    x0?: number;
    y0?: number;
    title?: string;
    name?: string;
    static projections: { add(family: ProjectionFamily): unknown; get(name: string): unknown };
  }
  export default Proj;
}
declare module "proj4/lib/projections/*.js" {
  const family: import("proj4/lib/Proj.js").ProjectionFamily;
  export default family;
}
declare module "proj4/lib/parseCode.js" {
  /** A definition (PROJ string, WKT, PROJJSON) read into proj4's parameters, without building it. */
  function parseCode(code: string | object): { projName?: string } | undefined;
  export default parseCode;
}
