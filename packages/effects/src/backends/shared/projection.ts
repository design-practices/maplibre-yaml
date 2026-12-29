/**
 * @file Projection variants — which program draws this frame, and the globe's per-tile projection (ml-chh.20 U1)
 * @module @maplibre-yaml/effects/backends/shared
 *
 * @description
 * MapLibre hands a custom layer the projection it draws this frame in the
 * render arguments (globe.ts `probeProjection`): `shaderData` (the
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
 * - **A variant's program and per-tile projection** (globe.ts, KTD1–KTD2,
 *   Finding 3): what a backend draws the sphere with, in a module of its
 *   own so it reaches only the backends whose globe cell is built.
 *
 * Lazy: only the extrusions, fills and lines backends import it (never the
 * main entries or the screen backend, KTD3).
 */

import type { GuardKind } from "./guard";
import { CONTRACT_MATRIX_RUNTIME as MATRIX } from "../../contract-matrix-runtime";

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
