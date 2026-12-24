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

import type { EffectDefinition, ScreenEffectDefinition } from "./contract";

const TYPE_PATTERN = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

/** Whether a definition is a screen effect (`backend: backends.screen`). */
export function isScreenDefinition(
  definition: EffectDefinition<unknown> | ScreenEffectDefinition<unknown>
): definition is ScreenEffectDefinition<unknown> {
  return (definition?.backend as { kind?: unknown } | undefined)?.kind === "screen";
}

/** A registry of named effects: layer effects and screen effects share one namespace. @experimental */
export class EffectRegistry {
  private readonly definitions = new Map<string, EffectDefinition<unknown>>();
  private readonly screens = new Map<string, ScreenEffectDefinition<unknown>>();

  /**
   * Register an effect: a layer effect, or a screen effect
   * (`backend: backends.screen`).
   *
   * @throws on a duplicate `type`, a non-kebab-case `type`, a missing
   *   `backend`/`params`/`fragment`, or (layer effects) a missing `fallback`.
   */
  register<P>(definition: EffectDefinition<P> | ScreenEffectDefinition<P>): void {
    const type = definition?.type;
    if (typeof type !== "string" || !TYPE_PATTERN.test(type)) {
      throw new Error(
        `[effects] effect type ${JSON.stringify(type)} must be kebab-case ` +
          '(e.g. "tonal-hatch") — it is the name documents write.'
      );
    }
    if (this.definitions.has(type) || this.screens.has(type)) {
      throw new Error(
        `[effects] effect "${type}" is already registered — re-registering would ` +
          "silently change what every document naming it draws."
      );
    }
    if (isScreenDefinition(definition as EffectDefinition<unknown>)) {
      this.registerScreen(definition as ScreenEffectDefinition<unknown>);
      return;
    }
    const layer = definition as EffectDefinition<P>;
    if (typeof layer.fallback !== "function") {
      throw new Error(
        `[effects] effect "${type}" has no fallback(): every effect must say what ` +
          "it exports to (return the layer to keep it, null if it doesn't export)."
      );
    }
    if (!layer.backend || typeof layer.backend.attach !== "function") {
      throw new Error(`[effects] effect "${type}" has no backend (e.g. backends.extrusions).`);
    }
    if (!layer.params || typeof layer.params.safeParse !== "function") {
      throw new Error(`[effects] effect "${type}" needs a zod \`params\` schema.`);
    }
    if (typeof layer.fragment !== "string" || !/\beffect_color\s*\(/.test(layer.fragment)) {
      throw new Error(
        `[effects] effect "${type}"'s fragment must define ` +
          "`vec4 effect_color(EffectInput i)`."
      );
    }
    this.definitions.set(type, layer as EffectDefinition<unknown>);
  }

  private registerScreen(definition: ScreenEffectDefinition<unknown>): void {
    const type = definition.type;
    if (!definition.params || typeof definition.params.safeParse !== "function") {
      throw new Error(`[effects] screen effect "${type}" needs a zod \`params\` schema.`);
    }
    if (typeof definition.fragment !== "string" || !/\bscreen_color\s*\(/.test(definition.fragment)) {
      throw new Error(
        `[effects] screen effect "${type}"'s fragment must define ` +
          "`vec4 screen_color(ScreenInput s)`."
      );
    }
    this.screens.set(type, definition);
  }

  /** Look up a layer effect; undefined when unregistered (or a screen effect). */
  get(type: string): EffectDefinition<unknown> | undefined {
    return this.definitions.get(type);
  }

  /** Look up a screen effect; undefined when unregistered (or a layer effect). */
  getScreen(type: string): ScreenEffectDefinition<unknown> | undefined {
    return this.screens.get(type);
  }

  /** Whether `type` is registered, as a layer or a screen effect. */
  has(type: string): boolean {
    return this.definitions.has(type) || this.screens.has(type);
  }

  /** Registered layer-effect types, in registration order. */
  types(): string[] {
    return [...this.definitions.keys()];
  }

  /** Registered screen-effect types, in registration order. */
  screenTypes(): string[] {
    return [...this.screens.keys()];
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
 * import { registerEffect, backends, z } from "@maplibre-yaml/effects";
 *
 * registerEffect({
 *   type: "blueprint",
 *   backend: backends.extrusions,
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
