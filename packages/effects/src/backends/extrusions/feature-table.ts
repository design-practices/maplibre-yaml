/**
 * @file The per-tile feature table: `i.feature`, `i.attr.*` and `i.has.*`
 * @module @maplibre-yaml/effects/backends/extrusions
 *
 * @description
 * Per-feature values live in one RGBA32F texture per tile mesh (KTD11), not
 * in the vertices: each vertex carries only its feature's row (`a_fidx`,
 * uint32), and the vertex stage fetches the row with `texelFetch` and hands
 * it to the fragment as flat varyings. A row is {@link AttributeLayout.texels}
 * texels:
 *
 * | texel | r | g | b | a |
 * |---|---|---|---|---|
 * | 0 | `i.feature` hash in [0, 1) | presence bits (bit k = attribute k present) | 1 when the hash came from `promoteId` | — |
 * | 1, 2 | attribute channels: colours first (4 each, straight RGBA 0–1), then numbers and categories (1 each), each group in declaration order | | | |
 *
 * At most {@link MAX_ATTRIBUTE_CHANNELS} channels (two texels) per effect.
 * Rows are laid out {@link TABLE_WIDTH} texels to a texture row.
 *
 * The worker fills the table (mesh-build.ts); the main thread uploads it
 * and patches texel 0's hash when the seam registry unifies a building
 * split across tiles (one `texSubImage2D` per tile per frame, over the
 * texture rows that changed).
 *
 * Every upload sets the unpack state it needs first: MapLibre leaves
 * `UNPACK_PREMULTIPLY_ALPHA_WEBGL` on after uploading an RGBA image (a
 * raster tile, the icon atlas), which would multiply texel 0's hash by its
 * zero alpha.
 */

import type { AttributeSpec } from "../../contract";

/** Texels per texture row. */
export const TABLE_WIDTH = 256;
/** Attribute channels an effect may declare (two RGBA texels). */
export const MAX_ATTRIBUTE_CHANNELS = 8;

/** One declared attribute's place in the row. */
export interface AttributeSlot {
  name: string;
  type: AttributeSpec["type"];
  /** First channel, counted from texel 1's red. */
  channel: number;
  /** Channels it takes (1, or 4 for a colour). */
  size: 1 | 4;
  /** Its presence bit. */
  bit: number;
  /** A category's declared values. */
  values?: ReadonlyArray<string | number | boolean>;
}

/** Where every declared attribute sits in a row. */
export interface AttributeLayout {
  slots: AttributeSlot[];
  /** Attribute channels in all. */
  channels: number;
  /** Texels per feature row (1 + the attribute texels). */
  texels: number;
}

/**
 * Lay out an effect's declared attributes. Slots (and presence bits) keep
 * declaration order; channels go to colours first, so a colour always starts
 * on a texel and no declaration order wastes a channel on padding.
 */
export function attributeLayout(attributes: Readonly<Record<string, AttributeSpec>> | undefined): AttributeLayout {
  const entries = Object.entries(attributes ?? {});
  const colours = entries.filter(([, spec]) => spec.type === "color").length;
  let colour = 0;
  let scalar = colours * 4;
  const slots: AttributeSlot[] = entries.map(([name, spec], bit) => {
    const size = spec.type === "color" ? 4 : 1;
    const channel = size === 4 ? 4 * colour++ : scalar++;
    return {
      name,
      type: spec.type,
      channel,
      size,
      bit,
      ...(spec.type === "category" ? { values: spec.values } : {}),
    };
  });
  return { slots, channels: scalar, texels: 1 + Math.ceil(scalar / 4) };
}

/** Floats a table of `features` rows needs (whole texture rows). */
export function tableFloats(features: number, texels: number): number {
  const width = TABLE_WIDTH;
  const rows = Math.max(1, Math.ceil((features * texels) / width));
  return rows * width * 4;
}

/**
 * The GPU side of one mesh's table: the texture, the CPU copy it was made
 * from, and the texel-0 hash patches the seam registry asks for.
 */
export class FeatureTable {
  tex: WebGLTexture | null = null;
  /** Texture rows changed since the last upload: [first, last], or null. */
  private dirtyRows: [number, number] | null = null;

  constructor(
    readonly data: Float32Array,
    readonly texels: number
  ) {}

  get rows(): number {
    return this.data.length / (4 * TABLE_WIDTH);
  }

  /** Whether hash patches are waiting for {@link flush}. */
  get pending(): boolean {
    return this.dirtyRows !== null;
  }

  /** The hash at a feature's row. */
  hash(fidx: number): number {
    return this.data[fidx * this.texels * 4]!;
  }

  /** Whether a feature's hash came from the source's `promoteId` (zoom-stable; never unioned). */
  promoted(fidx: number): boolean {
    return this.data[fidx * this.texels * 4 + 2] === 1;
  }

  /** Set a feature's hash (texel 0, red); uploaded on the next {@link flush}. */
  setHash(fidx: number, hash: number): void {
    const o = fidx * this.texels * 4;
    if (o >= this.data.length || this.data[o] === hash) return;
    this.data[o] = hash;
    const row = Math.floor(o / (4 * TABLE_WIDTH));
    this.dirtyRows = this.dirtyRows ? [Math.min(this.dirtyRows[0], row), Math.max(this.dirtyRows[1], row)] : [row, row];
  }

  upload(gl: WebGL2RenderingContext): void {
    this.tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    unpackRaw(gl);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, TABLE_WIDTH, this.rows, 0, gl.RGBA, gl.FLOAT, this.data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.dirtyRows = null;
  }

  /** Upload pending hash patches: one texSubImage2D over the texture rows that changed. */
  flush(gl: WebGL2RenderingContext): boolean {
    if (!this.dirtyRows || !this.tex) return false;
    const [first, last] = this.dirtyRows;
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    unpackRaw(gl);
    gl.texSubImage2D(
      gl.TEXTURE_2D, 0, 0, first, TABLE_WIDTH, last - first + 1, gl.RGBA, gl.FLOAT,
      this.data, first * TABLE_WIDTH * 4
    );
    this.dirtyRows = null;
    return true;
  }

  free(gl: WebGL2RenderingContext | null): void {
    if (gl && this.tex) gl.deleteTexture(this.tex);
    this.tex = null;
  }
}

/**
 * The unpack state a float table needs, whatever MapLibre left set: no
 * flip, no premultiply (MapLibre leaves it on after an RGBA image upload —
 * it would zero texel 0's hash, whose alpha is 0), 4-byte rows.
 * MapLibre re-applies its own cached state after a custom layer renders.
 */
function unpackRaw(gl: WebGL2RenderingContext): void {
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
}
