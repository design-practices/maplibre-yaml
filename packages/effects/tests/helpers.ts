/**
 * Test helpers: hand-built vector tiles (exact tile coordinates, so clip
 * and seam cases are deterministic).
 */
import { fromVectorTileJs } from "@maplibre/vt-pbf";

/** The FX_PROJECT default every vertex stage carries (ml-chh.20 KTD2), as written in the stages. */
export const FX_PROJECT_DEFAULT = "#ifndef FX_PROJECT\n#define FX_PROJECT(p, z) u_fx_matrix * vec4(p, z, 1.0)\n#endif\n";

/**
 * A vertex stage with the FX_PROJECT default preprocessed by hand: the
 * `#ifndef` block taken out and each `FX_PROJECT(a, b)` call replaced by the
 * macro's body — what the GLSL preprocessor hands the compiler on Mercator.
 */
export function expandProjection(src: string): string {
  return src
    .split(FX_PROJECT_DEFAULT)
    .join("")
    .replace(/FX_PROJECT\(([^,()]+), ([^,()]+)\)/g, "u_fx_matrix * vec4($1, $2, 1.0)");
}

export interface TestFeature {
  id?: number;
  properties?: Record<string, number | string | boolean>;
  /** Rings in tile units; the first is the outer ring. Closed or not. */
  rings: Array<Array<[number, number]>>;
}

export interface TestLine {
  id?: number;
  properties?: Record<string, number | string | boolean>;
  /** Parts in tile units (a multi-line has several). */
  parts: Array<Array<[number, number]>>;
}

/** Encode one line layer as a vector tile. */
export function makeLineTile(layer: string, features: TestLine[], extent = 4096): Uint8Array {
  return fromVectorTileJs({
    layers: {
      [layer]: {
        version: 2,
        name: layer,
        extent,
        length: features.length,
        feature: (i: number) => {
          const f = features[i]!;
          return {
            type: 2,
            id: f.id,
            properties: f.properties ?? {},
            extent,
            loadGeometry: () => f.parts.map((part) => part.map(([x, y]) => ({ x, y }))) as never,
          };
        },
      },
    },
  });
}

/** Encode one polygon layer as a vector tile. */
export function makeTile(layer: string, features: TestFeature[], extent = 4096): Uint8Array {
  return fromVectorTileJs({
    layers: {
      [layer]: {
        version: 2,
        name: layer,
        extent,
        length: features.length,
        feature: (i: number) => {
          const f = features[i]!;
          return {
            type: 3,
            id: f.id,
            properties: f.properties ?? {},
            extent,
            loadGeometry: () =>
              f.rings.map((ring) => {
                const pts = ring.map(([x, y]) => ({ x, y }));
                const first = pts[0]!, last = pts[pts.length - 1]!;
                if (first.x !== last.x || first.y !== last.y) pts.push({ ...first });
                return pts;
              }) as never,
          };
        },
      },
    },
  });
}
