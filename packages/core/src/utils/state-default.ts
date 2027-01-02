/**
 * @file A `state:` entry's default value
 * @module @maplibre-yaml/core/utils/state-default
 *
 * @description
 * The document side of `state:` defaults (ADR-002, package map §2: the
 * `renderer/map-options.ts` split). `mlym emit` reads it to pick the frame a
 * time parameter exports at (emitter/modes.ts); the renderer, the params
 * panel and the runtime-version shaping of `globalState`
 * (renderer/map-options.ts) read it too, so every reader agrees on what a
 * declared default is.
 */

/**
 * A `state:` entry's default: `{ default }` per the spec, a bare value for
 * programmatic callers, `undefined` when it declares nothing. One reading
 * for the renderer (what it applies) and the panel (what it seeds from).
 */
export function stateDefault(entry: unknown): unknown {
  return typeof entry === "object" && entry !== null ? (entry as { default?: unknown }).default : entry;
}
