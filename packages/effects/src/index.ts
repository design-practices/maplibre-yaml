/**
 * @file `@maplibre-yaml/effects` — EXPERIMENTAL shader effects
 * @module @maplibre-yaml/effects
 *
 * @description
 * **Experimental (0.7):** this API may change in minor releases.
 *
 * A document references an effect by name on an ordinary static layer:
 *
 * ```yaml
 * - id: buildings
 *   type: fill-extrusion
 *   ...
 *   effect: { type: tonal-hatch, gain: 0.72 }
 * ```
 *
 * Page JavaScript registers effects (documents never carry GLSL):
 *
 * ```ts
 * import { registerEffect, z } from "@maplibre-yaml/effects";
 * registerEffect({
 *   type: "my-effect",
 *   params: z.object({ color: z.string().default("#ff0000") }),
 *   uniforms: (p) => ({ u_color: p.color }),
 *   fragment: `vec4 effect_color(EffectInput i) { return vec4(u_color * i.diffuse, 1.0); }`,
 *   fallback: (_p, layer) => layer,
 * });
 * ```
 *
 * One definition applies to fill-extrusion, fill, line and 3d-tiles layers:
 * the layer's type picks the backend that draws it. (`backend:` still pins an
 * effect to one backend, but it is deprecated.)
 *
 * A document's `runtime.screen` (v1 `screen:`) runs full-frame passes
 * registered with `backend: backends.screen` over the drawn map.
 *
 * `import "@maplibre-yaml/effects/register"` adds the built-ins
 * (`tonal-hatch`, `blueprint`; screen: `bloom`, `grain`, `vignette`,
 * `palette`, `edges`, `pixelate`) and hooks the package into core's `<ml-map>`.
 */

import { setOnRegister } from "./registry";
import { installEffectsHost } from "./host";

// registerEffect() hooks the registry into core (idempotent).
setOnRegister(installEffectsHost);

export { z } from "zod/v3";
export { registerEffect, effectRegistry, EffectRegistry } from "./registry";
export { backends, extrusions, screen, fills, lines, tiles } from "./backends";
export {
  attachEffects,
  validateEffect,
  splitEffectBlock,
  getAttachedEffects,
  type EffectBlock,
  type EffectIssue,
  type EffectLayerRef,
  type AttachedEffect,
  type EffectsHandle,
} from "./attach";
export {
  attachScene,
  validateScene,
  getAttachedScene,
  type EffectScene,
  type ScreenPassBlock,
  type SceneOptions,
  type SceneHandle,
  type ShadowsHandle,
  type AttachedScreenLayer,
} from "./scene";
export { createEffectsHost, installEffectsHost, type EffectsHostV1, type EffectsHostAttachOptions } from "./host";
export {
  shadowVector,
  SHADOW_MAX_LENGTH,
  SHADOW_FADE_FROM,
  DEFAULT_SHADOW_COLOR,
  DEFAULT_SHADOW_OPACITY,
  type ShadowStats,
} from "./backends/extrusions/shadows";
export {
  tonalHatch,
  TonalHatchParams,
  tangramExaggeration,
  blueprint,
  BlueprintParams,
  registerBuiltins,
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
} from "./builtins";
export {
  VERTEX_SHADER,
  buildVertexShader,
  fragmentPrelude,
  tableTexels,
  FRAGMENT_PRELUDE,
  buildFragmentShader,
  resolveUniform,
  parseHexColor,
  type ResolvedUniform,
  type UniformType,
} from "./glsl";
export type {
  EffectDefinition,
  Backend,
  BackendContext,
  BackendHandle,
  AttachOptions,
  UniformValue,
  TextureSource,
  LayerSpec,
  EffectInputDoc,
  ScreenEffectDefinition,
  ScreenBackend,
  ScreenInputDoc,
  AttributeSpec,
  BlendMode,
} from "./contract";
