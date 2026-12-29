/**
 * @file Drawing on the sphere: a globe variant's program and each tile's projection (ml-chh.20 U1, U3)
 * @module @maplibre-yaml/effects/backends/shared
 *
 * @description
 * What a backend whose globe cell is built draws a non-`mercator` variant
 * with (the street-zoom rule and the variant gate: projection.ts):
 *
 * - **The variant's projection arguments** ({@link probeProjection}):
 *   `args.shaderData` and `args.defaultProjectionData`, public custom-layer
 *   API (maplibre-gl 5 and later), feature-checked here;
 * - **A variant's program** ({@link variantSource}, KTD1–KTD2): `#version
 *   300 es`, MapLibre's prelude and define, then `FX_PROJECT` defined as
 *   `projectTile` (flat geometry) or `projectTileFor3D` (extrusions), then
 *   the stage's body, whose own `#ifndef FX_PROJECT` default then stays out.
 *   The pattern of core's flow layers (core `formats/lib/flow/programs.ts`).
 * - **Per-tile projection uniforms** ({@link tileProjection}, Finding 3):
 *   the custom-layer data is built for a [0..1] base tile, so each tile's
 *   `u_projection_tile_mercator_coords` and fallback matrix are set here,
 *   from the tile's own offset and scale (pipeline.ts `tileTransform`, the
 *   one `placeTile` composes), the rest copied as given — the per-tile
 *   arrangement MapLibre's own tiles use, with no projection maths of our
 *   own and nothing beyond `args.defaultProjectionData`.
 *
 * - **One backend's globe programs** ({@link GlobePrograms}): what a layer
 *   backend draws a globe variant with — fills (U3) today, lines and
 *   extrusions (U4, U5) next.
 *
 * A stable-named lazy entry, `backends/globe.js` / `backends/globe.browser.js`
 * (D5 as amended): a backend imports it (its deps' `loadGlobe`) on the first
 * frame of a non-`mercator` variant and shows its static layer until it
 * arrives, so a Mercator-only page never fetches it and pays only the
 * import stub. Nothing imports it statically; it is one unsplit build
 * (tsup.config.ts), carrying its own copies of `mul` and `tileTransform`.
 */

import type { link } from "./gl";
import { mul } from "./gl";
import { tileTransform } from "./pipeline";
import type { ProjectionData, ShaderData } from "./adapter";

/**
 * What this chunk links with, handed in by the backend (its deps): the
 * backend's own `link` (gl.ts), so a test's stand-in compiles both. `mul`
 * and `tileTransform` are small and bundled into this unsplit build.
 */
export interface GlobeOps {
  link: typeof link;
}

/**
 * The custom-layer projection arguments (ml-chh.20): the variant's shader
 * data and the projection data, or null when either is missing or
 * malformed (maplibre-gl 4's bare matrix).
 */
export function probeProjection(renderArgs: unknown): { shaderData: ShaderData; data: ProjectionData } | null {
  const a = renderArgs as { shaderData?: Partial<ShaderData>; defaultProjectionData?: Partial<ProjectionData> } | null;
  const s = a?.shaderData;
  const d = a?.defaultProjectionData;
  const len = (v: ArrayLike<number> | undefined, n: number) => !!v && v.length === n;
  if (!s || typeof s.variantName !== "string" || typeof s.vertexShaderPrelude !== "string" || typeof s.define !== "string") return null;
  if (!d || !len(d.mainMatrix, 16) || !len(d.fallbackMatrix, 16) || !len(d.tileMercatorCoords, 4) || !len(d.clippingPlane, 4)) return null;
  if (typeof d.projectionTransition !== "number") return null;
  return { shaderData: s as ShaderData, data: d as ProjectionData };
}

/**
 * A projected vertex stage's source for a non-Mercator variant: `#version
 * 300 es`, the variant's prelude and define, `FX_PROJECT` (`projectTile`
 * for flat geometry, `projectTileFor3D` with the height in metres for
 * extrusions), then `body` — a stage as glsl.ts and the backends write it,
 * starting with its own `#version 300 es` line.
 */
export function variantSource(shaderData: ShaderData, body: string, extruded: boolean): string {
  const VERSION = "#version 300 es\n";
  if (!body.startsWith(VERSION)) throw new Error("a vertex stage starts with #version 300 es");
  const project = extruded ? "projectTileFor3D(p, z)" : "projectTile(p)";
  return `${VERSION}${shaderData.vertexShaderPrelude}\n${shaderData.define}\n#define FX_PROJECT(p, z) ${project}\n${body.slice(VERSION.length)}`;
}

/** The projection prelude's uniforms, in the order {@link setProjectionUniforms} sets them. */
export const PROJECTION_UNIFORMS = [
  "u_projection_matrix",
  "u_projection_fallback_matrix",
  "u_projection_tile_mercator_coords",
  "u_projection_clipping_plane",
  "u_projection_transition",
] as const;

/** One tile's projection uniforms. */
export interface TileProjection {
  /** `u_projection_matrix`: the globe's main matrix, as given. */
  mainMatrix: Float32Array;
  /** `u_projection_fallback_matrix`: the fallback (Mercator) matrix × the tile's offset and scale (× `zScale` on z). */
  fallbackMatrix: Float32Array;
  /** `u_projection_tile_mercator_coords`: the tile's north-west corner in mercator 0–1, and mercator units per tile unit. */
  tileMercatorCoords: Float32Array;
  /** `u_projection_clipping_plane`, as given. */
  clippingPlane: Float32Array;
  /** `u_projection_transition`, as given. */
  transition: number;
}

/**
 * One tile's projection uniforms from the custom-layer data (Finding 3):
 * the mercator coords `[(x + wrap·n)/n, y/n, 1/(n·extent), 1/(n·extent)]`,
 * the fallback matrix composed as `placeTile` composes the main one (the
 * same `tileTransform`, the same `zScale`), the rest copied. `T` and `M`
 * are caller-owned scratch matrices.
 */
export function tileProjection(
  data: ProjectionData,
  tile: { z: number; x: number; y: number; wrap: number },
  extent: number,
  zScale: number,
  T: Float64Array,
  M: Float64Array
): TileProjection {
  tileTransform(T, tile, extent, zScale);
  mul(M, data.fallbackMatrix, T);
  return {
    mainMatrix: Float32Array.from(data.mainMatrix),
    fallbackMatrix: Float32Array.from(M),
    // T's x, y offset and its scale: mercator units per tile unit
    tileMercatorCoords: Float32Array.of(T[12]!, T[13]!, T[0]!, T[5]!),
    clippingPlane: Float32Array.from(data.clippingPlane),
    transition: data.projectionTransition,
  };
}

/** The projection uniforms' locations in `program` (null where the program has none: a driver drops unused uniforms). */
export function projectionLocations(gl: WebGL2RenderingContext, program: WebGLProgram): Array<WebGLUniformLocation | null> {
  return PROJECTION_UNIFORMS.map((name) => gl.getUniformLocation(program, name));
}

/**
 * Set one tile's projection uniforms on the bound program, each only where
 * it has a location (as core's `setProjectionUniforms`). `loc` comes from
 * {@link projectionLocations}.
 */
export function setProjectionUniforms(
  gl: WebGL2RenderingContext,
  loc: ReadonlyArray<WebGLUniformLocation | null>,
  p: TileProjection
): void {
  const [main, fallback, coords, plane, transition] = loc;
  if (main) gl.uniformMatrix4fv(main, false, p.mainMatrix);
  if (fallback) gl.uniformMatrix4fv(fallback, false, p.fallbackMatrix);
  if (coords) gl.uniform4fv(coords, p.tileMercatorCoords);
  if (plane) gl.uniform4fv(plane, p.clippingPlane);
  if (transition) gl.uniform1f(transition, p.transition);
}

/** A globe variant's program for one frame: its uniform locations, and how to place each tile. */
export interface VariantFrame {
  program: WebGLProgram;
  /** The locations of the Mercator program's uniform names, in this program. */
  loc: Record<string, WebGLUniformLocation | null>;
  /** Set one tile's projection uniforms on the bound program: its mercator coords and fallback matrix (× `zScale` on z). */
  place(tile: { z: number; x: number; y: number; wrap: number }, extent: number, zScale: number): void;
}

/**
 * One stage pair's programs for the globe variants (KTD1), the API every
 * layer backend draws the sphere through (a backend with two programs —
 * extrusions' colour pass and depth prepass — keeps one of these each).
 *
 * `frame(gl, args, vs, fs, loc, extruded, type)` compiles `vs` behind this
 * frame's variant prelude (once per variant) with the Mercator program's
 * fragment stage, finds the Mercator program's uniform names (`loc`'s keys)
 * in it, and returns it with a `place` for each tile. Null when the render
 * arguments are not a globe variant's (the `mercator` variant, maplibre-gl
 * 4, malformed), or when the program does not compile or link — then
 * `fail` hears why, one task later (the backend declares absence; MapLibre
 * allows no style edit inside its frame).
 *
 * Constructed with the backend's {@link GlobeOps}. `dispose(gl)` deletes
 * the programs; `dispose()` forgets them (a lost context). The backend
 * keeps its Mercator program itself, unchanged.
 */
export class GlobePrograms {
  private readonly programs = new Map<string, { program: WebGLProgram; loc: VariantFrame["loc"]; proj: Array<WebGLUniformLocation | null> }>();
  private readonly T = new Float64Array(16);
  private readonly M = new Float64Array(16);

  constructor(
    private readonly ops: GlobeOps,
    private readonly fail: (message: string) => void
  ) {}

  frame(
    gl: WebGL2RenderingContext,
    renderArgs: unknown,
    vs: string,
    fs: string,
    mercatorLoc: Readonly<Record<string, unknown>>,
    extruded: boolean,
    type: string
  ): VariantFrame | null {
    const probe = probeProjection(renderArgs);
    if (!probe || probe.shaderData.variantName === "mercator") return null;
    const { shaderData, data } = probe;
    let prog = this.programs.get(shaderData.variantName);
    if (!prog) {
      let program: WebGLProgram;
      try {
        program = this.ops.link(gl, variantSource(shaderData, vs, extruded), fs, `effect "${type}"`);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        setTimeout(() => this.fail(message));
        return null;
      }
      const loc: VariantFrame["loc"] = {};
      for (const n of Object.keys(mercatorLoc)) loc[n] = gl.getUniformLocation(program, n);
      this.programs.set(shaderData.variantName, (prog = { program, loc, proj: projectionLocations(gl, program) }));
    }
    const { program, loc, proj } = prog;
    return {
      program,
      loc,
      place: (tile, extent, zScale) => setProjectionUniforms(gl, proj, tileProjection(data, tile, extent, zScale, this.T, this.M)),
    };
  }

  dispose(gl?: WebGL2RenderingContext): void {
    if (gl) for (const { program } of this.programs.values()) gl.deleteProgram(program);
    this.programs.clear();
  }
}
