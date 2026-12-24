/**
 * @file The per-tile feature table: `i.feature`, `i.attr.*` and `i.has.*`
 * @module @maplibre-yaml/effects/backends/extrusions
 *
 * @description
 * Per-feature values live in one RGBA32F texture per tile mesh (KTD11), not
 * in the vertices: each vertex carries only its feature's row (`a_fidx`,
 * uint16), and the vertex stage fetches the row with `texelFetch` and hands
 * it to the fragment as flat varyings. A row is {@link AttributeLayout.texels}
 * texels:
 *
 * | texel | r | g | b | a |
 * |---|---|---|---|---|
 * | 0 | `i.feature` hash in [0, 1) | presence bits (bit k = attribute k present) | — | — |
 * | 1, 2 | attribute channels, in declaration order: a `number` or `category` takes 1, a `color` takes 4 (straight RGBA, 0–1) | | | |
 *
 * At most {@link MAX_ATTRIBUTE_CHANNELS} channels (two texels) per effect.
 * Rows are laid out {@link TABLE_WIDTH} texels to a texture row.
 *
 * The worker fills the table (mesh-build.ts); the main thread uploads it
 * and patches texel 0's hash when the seam registry unifies a building
 * split across tiles (one `texSubImage2D` per tile per change).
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

/** Lay out an effect's declared attributes (declaration order). */
export function attributeLayout(attributes: Readonly<Record<string, AttributeSpec>> | undefined): AttributeLayout {
  const slots: AttributeSlot[] = [];
  let channel = 0;
  for (const [name, spec] of Object.entries(attributes ?? {})) {
    const size = spec.type === "color" ? 4 : 1;
    // a colour never straddles two texels
    if (size === 4 && channel % 4 !== 0) channel += 4 - (channel % 4);
    slots.push({
      name,
      type: spec.type,
      channel,
      size,
      bit: slots.length,
      ...(spec.type === "category" ? { values: spec.values } : {}),
    });
    channel += size;
  }
  return { slots, channels: channel, texels: 1 + Math.ceil(channel / 4) };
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
  private dirty = false;

  constructor(
    readonly data: Float32Array,
    readonly texels: number
  ) {}

  get rows(): number {
    return this.data.length / (4 * TABLE_WIDTH);
  }

  /** The hash at a feature's row. */
  hash(fidx: number): number {
    return this.data[fidx * this.texels * 4]!;
  }

  /** Set a feature's hash (texel 0, red); uploaded on the next {@link flush}. */
  setHash(fidx: number, hash: number): void {
    const o = fidx * this.texels * 4;
    if (o >= this.data.length || this.data[o] === hash) return;
    this.data[o] = hash;
    this.dirty = true;
  }

  upload(gl: WebGL2RenderingContext): void {
    this.tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, TABLE_WIDTH, this.rows, 0, gl.RGBA, gl.FLOAT, this.data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.dirty = false;
  }

  /** Upload pending hash patches (one texSubImage2D for the whole table). */
  flush(gl: WebGL2RenderingContext): boolean {
    if (!this.dirty || !this.tex) return false;
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, TABLE_WIDTH, this.rows, gl.RGBA, gl.FLOAT, this.data);
    this.dirty = false;
    return true;
  }

  free(gl: WebGL2RenderingContext | null): void {
    if (gl && this.tex) gl.deleteTexture(this.tex);
    this.tex = null;
  }
}
