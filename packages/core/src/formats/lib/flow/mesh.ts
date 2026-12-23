/**
 * @file The field layer's lon/lat mesh, with pole rows (flow and field layers U3)
 * @module @maplibre-yaml/core/formats/lib/flow/mesh
 *
 * @description
 * A `field` layer draws its grid as a mesh tessellated in longitude and
 * latitude (KTD4) and samples the field texture per fragment. Rows are
 * evenly spaced in latitude (about every 2°) and clipped to the field's
 * bounds; each vertex carries two pairs:
 *
 * - its position for MapLibre's custom-layer prelude, Web Mercator 0..1
 *   (`x = (lon + 180) / 360`, `y` the Mercator y of its latitude, rows
 *   clamped to Mercator's ±{@link MERCATOR_MAX_LATITUDE}°);
 * - its lon/lat in the field's own frame, which the fragment interpolates
 *   and samples at. Rows are uniform in latitude, so along a row the
 *   interpolation is linear in longitude and between rows linear in
 *   latitude — the right sampling position, not a Mercator-y one.
 *
 * Mercator can't reach the poles, so where the field reaches past
 * ±85.05° a **pole row** closes the cap: its vertices carry MapLibre's
 * pole convention as their y — {@link NORTH_POLE_Y} (-32768) above,
 * {@link SOUTH_POLE_Y} (32767) below, the values MapLibre's own tile
 * meshes use — and latitude ±90. The vertex shader hands the untranslated
 * position to the two-argument `projectTile(pos, rawPos)`: the globe
 * prelude moves a pole vertex to the pole (and hides the cap through the
 * transition as MapLibre's tiles do), the Mercator one pushes it out of the
 * clip volume so the cap's triangles drop. (The same scheme as Deltares'
 * domain mesh in @deltares/webgl-streamline-visualizer, written here for
 * this chunk's lon/lat grids.)
 *
 * A grid that spans the globe covers exactly -180..180 (x 0..1) whatever
 * its own longitude frame — the sampler wraps. A regional one keeps its
 * longitudes, shifted by whole turns so its west edge sits in -180..180.
 *
 * Pure, so it is testable without a GL context.
 */

/** The latitude Web Mercator stops at (MapLibre's `MAX_VALID_LATITUDE`). */
export const MERCATOR_MAX_LATITUDE = 85.051129;

/** A north pole vertex's y: MapLibre's pole convention (`rawPos.y < -32767.5`). */
export const NORTH_POLE_Y = -32768;
/** A south pole vertex's y (`rawPos.y > 32766.5`). */
export const SOUTH_POLE_Y = 32767;

/** The most vertices a mesh holds: every index fits a `Uint16`. */
export const MESH_MAX_VERTICES = 65536;

/** The tessellation step, in degrees. */
export const MESH_STEP = 2;

/** Floats per vertex: `x, y` (Mercator 0..1 or a pole value), `lon, lat` (the field's frame). */
export const MESH_STRIDE = 4;

/** What a mesh is built from: a field's cell edges and whether it wraps. */
export interface MeshInput {
  /** `[west, south, east, north]`, cell edges (they may overshoot the poles). */
  readonly bounds: readonly [number, number, number, number];
  /** Whether the grid spans the globe in longitude. */
  readonly wraps: boolean;
}

/** A built mesh. */
export interface FieldMesh {
  /** {@link MESH_STRIDE} floats per vertex, row-major from the north-west vertex. */
  vertices: Float32Array;
  /** Two triangles per cell. */
  indices: Uint16Array;
  /** Vertices per row, and rows (pole rows included). */
  columns: number;
  rows: number;
  /** Whether the first row is a north pole row, the last a south pole row. */
  northPole: boolean;
  southPole: boolean;
  /** `[south, north]`, the field's latitude edges clamped to ±90: the fragment draws nothing beyond. */
  latitudes: [number, number];
  /** The Mercator x extent of the vertices, `[west, east]` (for the world copies on screen). */
  extent: [number, number];
}

/** What decides a mesh: a new field with the same key keeps it (R11). */
export function meshKey(input: MeshInput): string {
  return `${input.bounds.join(",")}|${input.wraps ? 1 : 0}`;
}

/** Web Mercator y (0 north, 1 south) of a latitude within ±{@link MERCATOR_MAX_LATITUDE}. */
function mercatorY(lat: number): number {
  const y = 0.5 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / (2 * Math.PI);
  return Math.min(Math.max(y, 0), 1);
}

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);

/** Evenly spaced values from `a` to `b`, at most `step` apart (one value when they meet). */
function spaced(a: number, b: number, step: number): number[] {
  const n = b === a ? 0 : Math.max(1, Math.ceil(Math.abs(b - a) / step - 1e-9));
  const out: number[] = [];
  for (let i = 0; i <= n; i++) out.push(i === n ? b : a + ((b - a) * i) / n);
  return out;
}

/**
 * The mesh for a field (see the module notes), tessellated every `step`
 * degrees — coarser when that would exceed {@link MESH_MAX_VERTICES}.
 */
export function buildFieldMesh(input: MeshInput, step = MESH_STEP): FieldMesh {
  const [west, s, east, n] = input.bounds;
  const south = clamp(Math.min(s, n), -90, 90);
  const north = clamp(Math.max(s, n), -90, 90);
  const northPole = north > MERCATOR_MAX_LATITUDE;
  const southPole = south < -MERCATOR_MAX_LATITUDE;

  // Longitudes in the field's frame, and the shift that puts them on the -180..180 world.
  let lon0: number;
  let lon1: number;
  let shift: number;
  if (input.wraps) {
    lon0 = -180;
    lon1 = 180;
    shift = 0;
  } else {
    lon0 = Math.min(west, east);
    lon1 = Math.max(west, east);
    shift = -360 * Math.floor((lon0 + 180) / 360);
  }

  // The regular rows' latitudes, north to south, inside Mercator's range.
  const top = clamp(north, -MERCATOR_MAX_LATITUDE, MERCATOR_MAX_LATITUDE);
  let bottom = clamp(south, -MERCATOR_MAX_LATITUDE, MERCATOR_MAX_LATITUDE);
  if (bottom > top) bottom = top;

  let lons: number[];
  let lats: number[];
  for (;;) {
    lons = spaced(lon0, lon1, step);
    lats = spaced(top, bottom, step);
    const rows = lats.length + (northPole ? 1 : 0) + (southPole ? 1 : 0);
    if (lons.length * rows <= MESH_MAX_VERTICES) break;
    step *= 1.25;
  }

  const columns = lons.length;
  type Row = { y: number | null; lat: number };
  const rowList: Row[] = [];
  if (northPole) rowList.push({ y: NORTH_POLE_Y, lat: 90 });
  for (const lat of lats) rowList.push({ y: null, lat });
  if (southPole) rowList.push({ y: SOUTH_POLE_Y, lat: -90 });
  const rows = rowList.length;

  const vertices = new Float32Array(columns * rows * MESH_STRIDE);
  let i = 0;
  for (const row of rowList) {
    const y = row.y ?? mercatorY(row.lat);
    for (const lon of lons) {
      vertices[i++] = (lon + shift + 180) / 360;
      vertices[i++] = y;
      vertices[i++] = lon;
      vertices[i++] = row.lat;
    }
  }

  const indices = new Uint16Array(Math.max(0, (columns - 1) * (rows - 1) * 6));
  let k = 0;
  for (let r = 0; r + 1 < rows; r++) {
    for (let c = 0; c + 1 < columns; c++) {
      const a = r * columns + c;
      const b = a + columns;
      indices[k++] = a;
      indices[k++] = b;
      indices[k++] = a + 1;
      indices[k++] = a + 1;
      indices[k++] = b;
      indices[k++] = b + 1;
    }
  }

  return {
    vertices,
    indices,
    columns,
    rows,
    northPole,
    southPole,
    latitudes: [south, north],
    extent: [(lon0 + shift + 180) / 360, (lon1 + shift + 180) / 360],
  };
}
