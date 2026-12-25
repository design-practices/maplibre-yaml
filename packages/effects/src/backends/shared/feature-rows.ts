/**
 * @file Per-feature rows, worker side: the declared attributes' bindings, evaluated
 * @module @maplibre-yaml/effects/backends/shared
 *
 * @description
 * What every tile mesher (extrusions, fills, lines) does to give a feature
 * its row of the feature-table layout (feature-table.ts): compile the
 * document's bindings once per layer description, evaluate them per
 * feature with MapLibre's own evaluator, and write the row — texel 0 the
 * `i.feature` hash, the presence bits and the promoteId flag, then the
 * attribute channels. The extrusions and fills meshers write rows into a
 * per-tile table texture; the lines mesher writes the same row into each
 * segment instance.
 */

import type { AttributeSpec } from "../../contract";
import { compileAttribute, type CanonicalTile, type CompiledAttribute } from "../extrusions/expressions";
import { attributeLayout } from "./feature-table";

/** A layer's compiled bindings. */
export interface CompiledBindings {
  /** One per declared attribute the document binds (and that compiled). */
  attributes: CompiledAttribute[];
  /** Texels per row (1 + the attribute texels). */
  texels: number;
  /** Bindings that did not compile (each reads as absent). */
  warnings: string[];
}

/**
 * Compile the document's bindings for an effect's declared attributes. A
 * binding that does not compile is left out with a warning: its attribute
 * reads as absent (`i.has` false) for every feature, and the effect still draws.
 */
export function compileBindings(
  attributes: Readonly<Record<string, AttributeSpec>> | undefined,
  bindings: Readonly<Record<string, unknown>> | undefined,
  root: string
): CompiledBindings {
  const layout = attributeLayout(attributes);
  const out: CompiledAttribute[] = [];
  const warnings: string[] = [];
  for (const slot of layout.slots) {
    const binding = bindings?.[slot.name];
    if (binding === undefined) continue;
    try {
      out.push(compileAttribute(slot, binding, `${root}.effect.${slot.name}`));
    } catch (err) {
      warnings.push(
        `${root}.effect.${slot.name}: the binding does not compile (${err instanceof Error ? err.message : String(err)}); ` +
          `i.has.${slot.name} is false for every feature`
      );
    }
  }
  return { attributes: out, texels: layout.texels, warnings };
}

/** One feature's attribute values: presence bits and [first channel, value] pairs. */
export interface RowValues {
  presence: number;
  values: Array<[channel: number, value: number[]]>;
}

/** Evaluate a feature's bindings (a null value is absent: its presence bit stays clear). */
export function evaluateRow(
  attributes: readonly CompiledAttribute[],
  zoom: number,
  feature: unknown,
  tile: CanonicalTile
): RowValues {
  let presence = 0;
  const values: RowValues["values"] = [];
  for (const a of attributes) {
    const v = a.evaluate(zoom, feature, tile);
    if (v === null) continue;
    presence |= 1 << a.slot.bit;
    values.push([a.slot.channel, v]);
  }
  return { presence, values };
}

/** Write one row (texel 0 then the attribute channels) at float offset `o`. */
export function writeRow(table: Float32Array, o: number, hash: number, promoted: boolean, row: RowValues): void {
  table[o] = hash;
  table[o + 1] = row.presence;
  // promoted: zoom-stable already, the extrusions seam union leaves it alone
  table[o + 2] = promoted ? 1 : 0;
  for (const [channel, v] of row.values) for (let c = 0; c < v.length; c++) table[o + 4 + channel + c] = v[c]!;
}
