/**
 * @file Projection variants — which program draws this frame, and the globe's per-tile projection (ml-chh.20 U1)
 * @module @maplibre-yaml/effects/backends/shared
 *
 * @description
 * MapLibre hands a custom layer the projection it draws this frame in the
 * render arguments (adapter.ts `probeProjection`): `shaderData` (the
 * variant's name, its vertex prelude and define) and `defaultProjectionData`.
 * A globe map draws the `mercator` variant once it renders flat — from
 * about zoom 12 up with the globe preset — and its own variant while the
 * sphere shows or the transition runs.
 *
 * - **The street-zoom rule** ({@link VariantGate}): a backend decides by the
 *   variant, not by the map's projection type. On the `mercator` variant it
 *   draws today's program, unchanged (KTD1), so an effect draws on a globe
 *   map at street zoom. On any other variant, a kind whose globe cell is
 *   still pending suspends — the static layer shows, one warning in the
 *   guard's globe wording — and draws again when the variant returns.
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
 * Lazy: only the extrusions, fills and lines backends import it (never the
 * main entries or the screen backend, KTD3).
 */

import type { GuardKind } from "./guard";
import { CONTRACT_MATRIX_RUNTIME as MATRIX } from "../../contract-matrix-runtime";
import { mul } from "./gl";
import { tileTransform } from "./pipeline";
import type { ProjectionData, ShaderData } from "./adapter";

/** True when MapLibre draws the flat variant this frame (or a render argument without shader data: maplibre-gl before 5). */
export function isMercatorVariant(renderArgs: unknown): boolean {
  const name = (renderArgs as { shaderData?: { variantName?: unknown } } | null)?.shaderData?.variantName;
  return name === undefined || name === "mercator";
}

/**
 * Each backend's name in a reason, then the matrix kinds it draws — the
 * guard's table (guard.ts KINDS, kept out of the screen backend's closure
 * here; tests/projection.test.ts keeps the wording the guard's).
 */
const GLOBE_KINDS: Record<GuardKind, readonly [string, ...Array<keyof typeof MATRIX>]> = {
  extrusion: ["extrusions", "wall", "roof"],
  fill: ["fills", "fill"],
  line: ["lines", "line"],
  frame: ["the whole frame", "frame"],
};

/**
 * Why `kind` does not draw this frame's projection variant: undefined on the
 * `mercator` variant (a Mercator map; a globe map once it renders flat), or
 * on a variant whose globe cells are built; else the guard's globe wording,
 * `effects on fills are not available on globe yet`.
 */
export function variantUnsupported(renderArgs: unknown, kind: GuardKind): string | undefined {
  const [label, ...cells] = GLOBE_KINDS[kind];
  if (isMercatorVariant(renderArgs) || cells.every((k) => MATRIX[k].globe.status === "built")) return undefined;
  return `effects on ${label} are not available on globe yet`;
}

/**
 * The street-zoom rule, per backend. `draws(args)`, asked every frame
 * before drawing, says whether to draw. A change of answer is applied one
 * task later (`apply(reason)`: the backend shows or hides its static layer,
 * which MapLibre does not allow inside its frame); frames between draw
 * nothing. `reason` is why the backend is not drawing the current variant
 * (undefined while it draws); `reset()` forgets the applied answer when the
 * layer is reinstalled with its static layer hidden again, so the next
 * frame decides afresh.
 */
export class VariantGate {
  reason: string | undefined;
  private want: string | undefined;
  private queued = false;

  constructor(
    private readonly kind: GuardKind,
    private readonly apply: (reason: string | undefined) => void
  ) {}

  draws(renderArgs: unknown): boolean {
    this.want = variantUnsupported(renderArgs, this.kind);
    if (this.want !== this.reason && !this.queued) {
      this.queued = true;
      setTimeout(() => {
        this.queued = false;
        if (this.want === this.reason) return;
        this.reason = this.want;
        this.apply(this.want);
      });
    }
    return this.want === undefined && this.reason === undefined;
  }

  reset(): void {
    this.reason = undefined;
  }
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
