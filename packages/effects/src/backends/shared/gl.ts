/**
 * @file GL and texture helpers every effect backend shares
 * @module @maplibre-yaml/effects/backends/shared
 *
 * @description
 * ml-3mwb U10 (KTD14): lifted verbatim from the extrusions backend —
 * shader compile/link, the float64 matrix product per-tile matrices are
 * composed with, and effect texture resolution (an `images:` name from the
 * map, a URL fetched, decoded pixels as given). Kept apart from
 * pipeline.ts, whose pieces only the lazy backends use, so the entry chunk
 * carries just these.
 */

import type { Map as MapLibreMap } from "maplibre-gl";
import type { TextureSource } from "../../contract";

/** `out = a · b`, column-major 4×4, float64. */
export function mul(out: Float64Array, a: ArrayLike<number>, b: ArrayLike<number>): void {
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      out[c * 4 + r] =
        a[r]! * b[c * 4]! + a[4 + r]! * b[c * 4 + 1]! + a[8 + r]! * b[c * 4 + 2]! + a[12 + r]! * b[c * 4 + 3]!;
    }
  }
}

export function compile(gl: WebGL2RenderingContext, type: number, src: string, label: string): WebGLShader {
  const sh = gl.createShader(type)!;
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh);
    gl.deleteShader(sh);
    throw new Error(`${label} shader failed to compile: ${log}`);
  }
  return sh;
}

export function link(gl: WebGL2RenderingContext, vsSource: string, fs: string, label: string): WebGLProgram {
  const prog = gl.createProgram()!;
  const vs = compile(gl, gl.VERTEX_SHADER, vsSource, "vertex");
  const fsh = compile(gl, gl.FRAGMENT_SHADER, fs, label);
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fsh);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fsh);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    throw new Error(`${label} program failed to link: ${gl.getProgramInfoLog(prog)}`);
  }
  return prog;
}

/** Wait (bounded) for a named image to exist in the map's style. */
export function waitForImage(map: MapLibreMap, name: string, ms: number): Promise<boolean> {
  if (map.hasImage(name)) return Promise.resolve(true);
  return new Promise((resolve) => {
    const check = () => {
      if (map.hasImage(name)) done(true);
    };
    const done = (ok: boolean) => {
      clearTimeout(timer);
      map.off("styledata", check);
      map.off("data", check);
      resolve(ok);
    };
    const timer = setTimeout(() => done(map.hasImage(name)), ms);
    map.on("styledata", check);
    map.on("data", check);
  });
}

/**
 * A texture's pixels: as given, from the map's images, or — a string with a
 * `/` — fetched, once the host's `refuseUrl` (the page's `allowedOrigins`)
 * allows it. A refused URL is never requested; it throws, and the effect
 * declares absence with the refusal's wording.
 */
export async function resolveTexture(
  map: MapLibreMap,
  name: string,
  src: TextureSource,
  refuseUrl?: (url: string) => Error | undefined
): Promise<Exclude<TextureSource, string>> {
  if (typeof src !== "string") return src;
  if (await waitForImage(map, src, src.includes("/") ? 0 : 10_000)) {
    const image = map.getImage(src) as unknown as {
      data?: { width: number; height: number; data: Uint8Array | Uint8ClampedArray };
    } | null;
    if (image?.data?.data) return image.data;
  }
  if (src.includes("/")) {
    let refused: Error | undefined;
    try {
      refused = refuseUrl?.(src);
    } catch (err) {
      // A check that throws refuses: fail closed.
      refused = err instanceof Error ? err : new Error(String(err));
    }
    if (refused) throw new Error(`texture "${name}": ${refused.message}`);
    const res = await fetch(src);
    if (!res.ok) throw new Error(`texture "${name}" (${src}) failed to load: HTTP ${res.status}`);
    return createImageBitmap(await res.blob());
  }
  throw new Error(
    `texture "${name}" names image "${src}", which never appeared in the map — ` +
      "declare it under the document's `images:`"
  );
}
