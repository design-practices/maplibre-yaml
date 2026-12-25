/**
 * @file The built-in effects: tonal-hatch and blueprint (D-A4), and the
 * screen built-ins bloom, grain, vignette, palette, edges (ml-3mwb U8) and pixelate (ml-5ya9)
 * @module @maplibre-yaml/effects
 */

import type { EffectRegistry } from "../registry";
import { tonalHatch } from "./tonal-hatch";
import { blueprint } from "./blueprint";
import { SCREEN_BUILTINS } from "../backends/screen/builtins";

export { tonalHatch, TonalHatchParams, tangramExaggeration } from "./tonal-hatch";
export { blueprint, BlueprintParams } from "./blueprint";
export {
  bloom,
  BloomParams,
  grain,
  GrainParams,
  vignette,
  VignetteParams,
  palette,
  PaletteParams,
  edges,
  EdgesParams,
  pixelate,
  PixelateParams,
  SCREEN_BUILTINS,
} from "../backends/screen/builtins";

/** Register the built-ins into a registry (skipping any already there). @experimental */
export function registerBuiltins(registry: EffectRegistry): void {
  for (const definition of [tonalHatch, blueprint, ...SCREEN_BUILTINS]) {
    if (!registry.has(definition.type)) registry.register(definition as never);
  }
}
