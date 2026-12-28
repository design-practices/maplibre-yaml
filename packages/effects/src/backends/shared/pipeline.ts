/**
 * @file The tile pipeline's shared pieces — what every effect backend draws with
 * @module @maplibre-yaml/effects/backends/shared
 *
 * @description
 * ml-3mwb U10 (KTD14): the extrusions backend's plumbing, lifted here as
 * it was so a second backend (fills; lines next) draws with the same code.
 * Both backends call these — one copy:
 *
 * - effect texture upload;
 * - value-uniform upload;
 * - the world-metre anchor `i.world` is measured from, and `i.camera` in it;
 * - the per-tile placement (matrix, metres per tile unit, origin);
 * - the "draw what MapLibre would while a tile builds" lookup.
 *
 * The rest of the pipeline is shared as modules by both backends: the
 * adapter (`adapter.ts`, the only MapLibre internals), the worker pool
 * (`workers.ts`, one `mesh-worker.js` for every backend), the tile-level
 * dedupe (`tile-select.ts`), the static layer's lifecycle
 * (`static-layer.ts`) and texture resolution, compile/link and the matrix
 * product (`gl.ts`).
 */

import type { Map as MapLibreMap } from "maplibre-gl";
import type { TextureSource } from "../../contract";
import type { ResolvedUniform } from "../../glsl";
import { mul } from "./gl";

export { mul, compile, link, waitForImage, resolveTexture } from "./gl";

export const EARTH_CIRCUMFERENCE = 40075016.68557849;

/** Upload one effect texture: mipmapped, repeating, unflipped, straight alpha. */
export function uploadTexture(gl: WebGL2RenderingContext, source: Exclude<TextureSource, string>): WebGLTexture | null {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  const s = source as { width: number; height: number; data?: Uint8Array | Uint8ClampedArray };
  if (s.data && !(source instanceof ImageData)) {
    const data = s.data instanceof Uint8Array ? s.data : new Uint8Array(s.data.buffer, s.data.byteOffset, s.data.byteLength);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, s.width, s.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
  } else {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source as TexImageSource);
  }
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
  return tex;
}

/** Upload an effect's value uniforms to the bound program. */
export function setUniforms(
  gl: WebGL2RenderingContext,
  loc: Record<string, WebGLUniformLocation | null>,
  uniforms: readonly ResolvedUniform[]
): void {
  for (const u of uniforms) {
    const l = loc[u.name];
    if (!l) continue;
    if (u.type === "float") gl.uniform1f(l, u.value[0]!);
    else if (u.type === "bool") gl.uniform1i(l, u.value[0]!);
    else if (u.type === "vec2") gl.uniform2fv(l, u.value);
    else if (u.type === "vec3") gl.uniform3fv(l, u.value);
    else gl.uniform4fv(l, u.value);
  }
}

/** Where `i.world` is measured from: the map centre snapped to a 1 km grid. */
export interface WorldAnchor {
  /** Mercator x, y (0–1) of the anchor. */
  merc: [number, number];
  /** Metres per mercator unit at the anchor's latitude. */
  metresPerMerc: number;
}

/**
 * The world-metre anchor at the map's current centre, snapped to a 1 km
 * grid so patterns whose period divides 1 km stay put across re-attaches.
 */
export function worldAnchor(map: MapLibreMap): WorldAnchor {
  const c = map.getCenter();
  const latRad = (c.lat * Math.PI) / 180;
  const metresPerMerc = EARTH_CIRCUMFERENCE * Math.cos(latRad);
  const mx = (c.lng + 180) / 360;
  const my = (1 - Math.log(Math.tan(Math.PI / 4 + latRad / 2)) / Math.PI) / 2;
  const snap = (v: number) => (Math.round((v * metresPerMerc) / 1000) * 1000) / metresPerMerc;
  return { merc: [snap(mx), snap(my)], metresPerMerc };
}

/**
 * `i.camera` (R6): the camera in `i.world`'s frame — metres from the
 * anchor, x east, y north, z up. MapLibre has no `getFreeCameraOptions()`
 * (Mapbox GL's), and 6.x moved the transform off the map, so this is
 * MapLibre's own camera placement from the public camera state: the camera
 * sits `0.5 / tan(fov / 2) × height` pixels from the centre, tilted back by
 * the pitch, opposite the bearing. `viewHeight` is the map's CSS height
 * (read on attach and resize, not every frame); null without one.
 */
export function cameraMetres(map: MapLibreMap, anchor: WorldAnchor, viewHeight: number): [number, number, number] | null {
  const m = map as unknown as { getVerticalFieldOfView?(): number; getCenterElevation?(): number };
  const fov = m.getVerticalFieldOfView?.() ?? 36.87;
  if (!viewHeight || !Number.isFinite(fov)) return null;
  const c = map.getCenter();
  const latRad = (c.lat * Math.PI) / 180;
  const pixelsToCentre = (0.5 / Math.tan((fov * Math.PI) / 360)) * viewHeight;
  const metresPerPixel = (EARTH_CIRCUMFERENCE * Math.cos(latRad)) / (512 * 2 ** map.getZoom());
  const d = pixelsToCentre * metresPerPixel;
  const pitch = (map.getPitch() * Math.PI) / 180;
  const bearing = (map.getBearing() * Math.PI) / 180;
  const mx = (c.lng + 180) / 360;
  const my = (1 - Math.log(Math.tan(Math.PI / 4 + latRad / 2)) / Math.PI) / 2;
  const back = d * Math.sin(pitch);
  return [
    (mx - anchor.merc[0]) * anchor.metresPerMerc - back * Math.sin(bearing),
    -(my - anchor.merc[1]) * anchor.metresPerMerc - back * Math.cos(bearing),
    (m.getCenterElevation?.() ?? 0) + d * Math.cos(pitch),
  ];
}

/** The map's CSS height, for {@link cameraMetres}. */
export function viewHeight(map: MapLibreMap): number {
  return map.getCanvas().clientHeight || map.getContainer().clientHeight;
}

/** One tile's placement for its draw. */
export interface TilePlacement {
  /** Projection × tile offset/scale (× `zScale` on z), float32 for upload. */
  matrix: Float32Array;
  /** Metres per tile unit (at the anchor's latitude). */
  mpu: number;
  /** The tile's north-west corner, metres from the anchor (x east, y north). */
  origin: [number, number];
}

/**
 * The tile's offset and scale in mercator (× `zScale` on z), written into
 * `T`: tile units (x, y) and metres (z) → mercator 0–1 world units.
 */
export function tileTransform(
  T: Float64Array,
  tile: { z: number; x: number; y: number; wrap: number },
  extent: number,
  zScale: number
): Float64Array {
  const { z, x, y, wrap } = tile;
  const n = 2 ** z;
  const s = 1 / (n * extent);
  T.fill(0);
  T[0] = s;
  T[5] = s;
  T[10] = zScale;
  T[15] = 1;
  T[12] = (x + wrap * n) / n;
  T[13] = y / n;
  return T;
}

/**
 * Compose a tile's matrix in float64 (MapLibre's projection × the tile's
 * offset and scale in mercator × `zScale` on z) and its `i.world` frame.
 * `T` and `M` are caller-owned scratch matrices.
 */
export function placeTile(
  main: ArrayLike<number>,
  tile: { z: number; x: number; y: number; wrap: number },
  extent: number,
  zScale: number,
  anchor: WorldAnchor,
  T: Float64Array,
  M: Float64Array
): TilePlacement {
  const { z, x, y, wrap } = tile;
  const n = 2 ** z;
  mul(M, main, tileTransform(T, tile, extent, zScale));
  return {
    matrix: Float32Array.from(M),
    mpu: anchor.metresPerMerc / (n * extent),
    origin: [
      ((x + wrap * n) / n - anchor.merc[0]) * anchor.metresPerMerc,
      -(y / n - anchor.merc[1]) * anchor.metresPerMerc,
    ],
  };
}

/**
 * While a tile builds, what MapLibre would draw in its place: the same
 * canonical tile built at another zoom, else the nearest cached ancestor
 * (up to 4 levels), else whichever cached children exist — no holes, no
 * pops. `lookup` maps `z/x/y` to a built mesh; `draw` receives each
 * substitute with the tile it covers.
 *
 * @returns true when something was drawn in the tile's place.
 */
export function drawFallback<M>(
  lookup: (canonical: string) => M | undefined,
  z: number,
  x: number,
  y: number,
  draw: (mesh: M, z: number, x: number, y: number) => void
): boolean {
  const same = lookup(`${z}/${x}/${y}`);
  if (same) {
    draw(same, z, x, y);
    return true;
  }
  for (let dz = 1; dz <= 4 && z - dz >= 0; dz++) {
    const m = lookup(`${z - dz}/${x >> dz}/${y >> dz}`);
    if (m) {
      draw(m, z - dz, x >> dz, y >> dz);
      return true;
    }
  }
  let any = false;
  for (let i = 0; i < 4; i++) {
    const cx = x * 2 + (i & 1), cy = y * 2 + (i >> 1);
    const m = lookup(`${z + 1}/${cx}/${cy}`);
    if (m) {
      draw(m, z + 1, cx, cy);
      any = true;
    }
  }
  return any;
}
