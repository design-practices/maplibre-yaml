/**
 * @file The effect registry
 * @module @maplibre-yaml/effects
 *
 * @description
 * The house registry pattern (`ExtensionRegistry`, `InteractionRegistry`,
 * `ExportClassRegistry`): instance-based, `Map`-backed, register throws on a
 * duplicate. Registration is also where the effect contract is enforced —
 * a missing `fallback` or a malformed definition fails loudly at the call
 * site, not at the first frame on some user's map.
 *
 * @experimental
 */

import type { BlendMode, EffectDefinition, ScreenEffectDefinition } from "./contract";
import { checkUniformName } from "./glsl";
import { warnOnce } from "./log";
import { attributeLayout, MAX_ATTRIBUTE_CHANNELS } from "./backends/shared/feature-table";

const TYPE_PATTERN = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const BLEND_MODES: readonly BlendMode[] = ["opaque", "alpha", "additive"];
const ATTRIBUTE_TYPES = ["number", "color", "category"];

/** The params schema's own keys, when it is a zod object (attributes may not reuse them). */
export function paramKeys(definition: EffectDefinition<unknown>): string[] {
  let schema = definition.params as unknown as { shape?: unknown; _def?: { schema?: unknown; innerType?: unknown } };
  // unwrap effects/defaults/optionals down to an object, if there is one
  for (let i = 0; i < 8 && schema && !schema.shape; i++) {
    const inner = schema._def?.schema ?? schema._def?.innerType;
    if (!inner) break;
    schema = inner as typeof schema;
  }
  const shape = schema?.shape;
  const value = typeof shape === "function" ? (shape as () => object)() : shape;
  return value && typeof value === "object" ? Object.keys(value) : [];
}

/** Registration-time checks of `attributes` (R5). */
function checkAttributes(type: string, definition: EffectDefinition<unknown>): void {
  const attributes = definition.attributes;
  if (attributes === undefined) return;
  if (!attributes || typeof attributes !== "object" || Array.isArray(attributes)) {
    throw new Error(`[effects] effect "${type}": attributes must be an object of name → { type }.`);
  }
  const params = new Set(paramKeys(definition));
  for (const [name, spec] of Object.entries(attributes)) {
    checkUniformName(type, name);
    if (name === "type" || params.has(name)) {
      throw new Error(
        `[effects] effect "${type}": attribute "${name}" has the name of a param — the document ` +
          "writes bindings and params side by side, so names must differ."
      );
    }
    if (!spec || !ATTRIBUTE_TYPES.includes((spec as { type?: string }).type ?? "")) {
      throw new Error(
        `[effects] effect "${type}": attribute "${name}" needs type "number", "color" or "category".`
      );
    }
    if (spec.type === "category") {
      const values = (spec as { values?: unknown }).values;
      if (
        !Array.isArray(values) ||
        values.length === 0 ||
        !values.every((v) => ["string", "number", "boolean"].includes(typeof v))
      ) {
        throw new Error(
          `[effects] effect "${type}": category attribute "${name}" needs \`values\`, a non-empty list of strings, numbers or booleans.`
        );
      }
    }
  }
  const layout = attributeLayout(attributes);
  if (layout.channels > MAX_ATTRIBUTE_CHANNELS) {
    throw new Error(
      `[effects] effect "${type}": its attributes take ${layout.channels} channels; the limit is ` +
        `${MAX_ATTRIBUTE_CHANNELS} (a number or category takes 1, a color 4).`
    );
  }
}

/**
 * The screen pass's signature before the contract, `screen_color(ScreenInput
 * s)` (deprecated): a fragment that defines it and no `effect_color` is
 * registered behind this bridge, an `effect_color` that fills `s` from `i`
 * exactly as the screen backend used to, so the pass draws as before. The
 * fragment's own lines restart at 1 after it, for compile errors.
 *
 * @internal
 */
export const LEGACY_SCREEN_BRIDGE =
  "struct ScreenInput { vec4 color; vec2 uv; vec2 pixel; vec2 texel; vec2 size; float time; };\n" +
  "vec4 screen_color(ScreenInput s);\n" +
  "vec4 effect_color(EffectInput i) { return screen_color(ScreenInput(i.color, i.frameUv, i.screen, 1.0 / i.frameSize, i.frameSize, i.time)); }\n" +
  "#line 1\n";

/** Whether a definition is a screen effect (`backend: backends.screen`). */
export function isScreenDefinition(
  definition: EffectDefinition<unknown> | ScreenEffectDefinition<unknown>
): definition is ScreenEffectDefinition<unknown> {
  return (definition?.backend as { kind?: unknown } | undefined)?.kind === "screen";
}

/** A definition of either kind: a layer effect, or a screen pass over the whole frame. */
type AnyDefinition = EffectDefinition<unknown> | ScreenEffectDefinition<unknown>;

/** A registry of named effects: layer and screen effects, one map, one registration path. @experimental */
export class EffectRegistry {
  private readonly definitions = new Map<string, AnyDefinition>();
  private readonly listeners = new Set<(type: string) => void>();

  /**
   * Call `listener` with each type registered from now on, after it is
   * registered. What lets a map that attached before a type existed attach
   * it once the page registers it. Returns an unsubscribe.
   *
   * @experimental
   */
  onRegistered(listener: (type: string) => void): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  private registered(type: string): void {
    for (const listener of [...this.listeners]) {
      // A listener is a map's attachment: one that throws must not undo the registration or skip the others.
      try {
        listener(type);
      } catch (err) {
        console.error(`[effects] attaching "${type}" after it registered failed:`, err);
      }
    }
  }

  /**
   * Register an effect: a layer effect, or a screen effect
   * (`backend: backends.screen`). Both define `effect_color(EffectInput i)`
   * (a screen effect's deprecated `screen_color` warns once).
   *
   * A layer effect needs no `backend`: one definition applies to every
   * layer type a backend draws, and the layer's type picks the backend at
   * attach. A `backend` (deprecated) pins it to that backend's types.
   *
   * @throws on a duplicate `type`, a non-kebab-case `type`, a missing
   *   `params`/`fragment`, a `backend` that is not a backend, or (layer
   *   effects) a missing `fallback`.
   */
  register<P>(definition: EffectDefinition<P> | ScreenEffectDefinition<P>): void {
    const type = definition?.type;
    if (typeof type !== "string" || !TYPE_PATTERN.test(type)) {
      throw new Error(
        `[effects] effect type ${JSON.stringify(type)} must be kebab-case ` +
          '(e.g. "tonal-hatch") — it is the name documents write.'
      );
    }
    if (this.definitions.has(type)) {
      throw new Error(
        `[effects] effect "${type}" is already registered — re-registering would ` +
          "silently change what every document naming it draws."
      );
    }
    const frame = isScreenDefinition(definition as AnyDefinition);
    const layer = definition as EffectDefinition<P>;
    // Screen passes have no style.json form (emit drops them), so only a layer effect needs a fallback.
    if (!frame && typeof layer.fallback !== "function") {
      throw new Error(
        `[effects] effect "${type}" has no fallback(): every effect must say what ` +
          "it exports to (return the layer to keep it, null if it doesn't export)."
      );
    }
    // `backend:` is optional (the layer's type picks one at attach); one
    // that is given must be a backend.
    if (!frame && layer.backend !== undefined && typeof layer.backend?.attach !== "function") {
      throw new Error(
        `[effects] effect "${type}": backend must be one of \`backends\` (e.g. backends.extrusions), ` +
          "or omitted so the layer's type picks it."
      );
    }
    if (!layer.params || typeof layer.params.safeParse !== "function") {
      throw new Error(`[effects] effect "${type}" needs a zod \`params\` schema.`);
    }
    const fragment = layer.fragment;
    const legacy = frame && typeof fragment === "string" && /\bscreen_color\s*\(/.test(fragment) && !/\beffect_color\s*\(/.test(fragment);
    if (typeof fragment !== "string" || (!legacy && !/\beffect_color\s*\(/.test(fragment))) {
      throw new Error(
        `[effects] effect "${type}"'s fragment must define ` +
          "`vec4 effect_color(EffectInput i)`."
      );
    }
    if (legacy) {
      warnOnce(
        `[effects] screen effect "${type}" defines vec4 screen_color(ScreenInput s), which is deprecated: ` +
          "it still draws as before; define vec4 effect_color(EffectInput i) instead (s.color is i.color, s.uv i.frameUv, " +
          "s.pixel i.screen, s.size i.frameSize, s.texel 1.0 / i.frameSize, s.time i.time)."
      );
    }
    if (!frame) {
      if (layer.blend !== undefined && !BLEND_MODES.includes(layer.blend)) {
        throw new Error(
          `[effects] effect "${type}": blend ${JSON.stringify(layer.blend)} is not one of ${BLEND_MODES.join(", ")}.`
        );
      }
      checkAttributes(type, layer as EffectDefinition<unknown>);
    }
    this.definitions.set(type, (legacy ? { ...definition, fragment: LEGACY_SCREEN_BRIDGE + fragment } : definition) as AnyDefinition);
    // The portable subset (the guide's): warnings only, from a lazy chunk,
    // on the fragment as written (its lines, not the bridge's).
    import("./portable.js").then((m) => m.portableWarnings(type, fragment).forEach(warnOnce), () => {});
    this.registered(type);
  }

  /** Look up a layer effect; undefined when unregistered (or a screen effect). */
  get(type: string): EffectDefinition<unknown> | undefined {
    const d = this.definitions.get(type);
    return d && !isScreenDefinition(d) ? d : undefined;
  }

  /** Look up a screen effect; undefined when unregistered (or a layer effect). */
  getScreen(type: string): ScreenEffectDefinition<unknown> | undefined {
    const d = this.definitions.get(type);
    return d && isScreenDefinition(d) ? d : undefined;
  }

  /** Whether `type` is registered, as a layer or a screen effect. */
  has(type: string): boolean {
    return this.definitions.has(type);
  }

  /** Registered layer-effect types, in registration order. */
  types(): string[] {
    return [...this.definitions.keys()].filter((t) => this.get(t));
  }

  /** Registered screen-effect types, in registration order. */
  screenTypes(): string[] {
    return [...this.definitions.keys()].filter((t) => this.getScreen(t));
  }
}

/**
 * The default registry: what `registerEffect()` writes to and what the
 * `<ml-map>` integration reads.
 *
 * @experimental
 */
export const effectRegistry = new EffectRegistry();

/**
 * Register an effect in the default registry.
 *
 * @experimental The effects API may change in minor releases.
 *
 * @example
 * ```ts
 * import { registerEffect, z } from "@maplibre-yaml/effects";
 *
 * // No backend: it draws on fill-extrusion, fill and line layers alike.
 * registerEffect({
 *   type: "blueprint",
 *   params: z.object({ line: z.string().default("#cfeeff"), grid: z.number().positive().default(4) }),
 *   uniforms: (p) => ({ u_line: p.line, u_grid: p.grid }),
 *   fragment: `vec4 effect_color(EffectInput i) { ... }`,
 *   fallback: (_p, layer) => layer,
 * });
 * ```
 */
export function registerEffect<P>(definition: EffectDefinition<P> | ScreenEffectDefinition<P>): void {
  effectRegistry.register(definition);
  // Registering an effect means wanting documents to use it: make sure core
  // can see this registry (idempotent; set by host.ts to avoid a cycle).
  onRegister?.();
}

let onRegister: (() => void) | undefined;

/** @internal host.ts wires this so registerEffect() installs the core hook. */
export function setOnRegister(fn: () => void): void {
  onRegister = fn;
}
