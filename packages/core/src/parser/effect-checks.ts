/**
 * @file Parse-time warnings for a layer's `effect:` block
 * @module @maplibre-yaml/core/parser/effect-checks
 *
 * @description
 * The effects host's checks that need the layer's type. The block's own
 * errors (an unknown effect type, a bad param) come from
 * `EffectConfigSchema`'s refine, which validates the block without a layer
 * type; this module adds what only the layer knows, as warnings, from the
 * warning walker in `validation-utils.ts`.
 */

import type { Document, LineCounter } from "yaml";
import { getEffectsHost, type EffectBlock } from "../effects-host";
import { positionForPath, type ValidationWarning } from "./validation-utils";

/** What a check reads from the warning walker's context. */
interface EffectCheckContext {
  doc: Document;
  lineCounter: LineCounter;
  warnings: ValidationWarning[];
  /** The whole document being walked (v1 or v2). */
  root: unknown;
}

/**
 * The effects host's warnings for a layer's `effect:` block, which need the
 * layer's type (ml-3mwb.7 U5): today one, an effect registered with a
 * `backend:` (deprecated) that does not draw this layer type. The document
 * loads as before and the layer renders as its static fallback, so this is
 * a `deprecation`-class warning (exempt from strict promotion), reported
 * once per layer at the block's position: `effect` in v1, `runtime.effect`
 * in v2. Issues without a severity are the block's errors, which
 * `EffectConfigSchema` reports; they are skipped here.
 */
export function checkEffectLayerType(
  value: Record<string, unknown>,
  path: (string | number)[],
  ctx: EffectCheckContext
): void {
  if (path[path.length - 2] !== "layers" || typeof value.type !== "string") return;
  // The document's `version:` (1 when it states none): a plugin that does not
  // understand it is absent for this document (plugins.ts, RFC §8.3).
  const version = (ctx.root as { version?: unknown } | null)?.version;
  const host = getEffectsHost(typeof version === "number" ? version : 1);
  if (!host) return;
  const v2 = version === 2;
  const at = v2 ? ["runtime", "effect"] : ["effect"];
  const effect = v2 ? (value.runtime as { effect?: unknown } | undefined)?.effect : value.effect;
  if (effect === null || typeof effect !== "object" || typeof (effect as { type?: unknown }).type !== "string") return;
  for (const issue of host.validate(effect as EffectBlock, value.type)) {
    if (issue.severity !== "warning") continue;
    const where = [...path, ...at, ...issue.path];
    const pos = positionForPath(ctx.doc, ctx.lineCounter, where);
    ctx.warnings.push({
      path: where.join("."),
      message: issue.message,
      ...(pos ? { line: pos.line, column: pos.column } : {}),
      kind: "deprecation",
    });
  }
}
