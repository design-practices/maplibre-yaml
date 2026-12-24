/**
 * @file The screen backend's lazy entry, `backends/screen.js` (ml-3mwb U8): the lazy half of `attachScene`
 * @module @maplibre-yaml/effects/backends/screen
 *
 * @description
 * In the `backends/screen.js` chunk with the GL code. The main bundle's
 * `attachScene` has already decided the backend can run here (maplibre-gl
 * 5, WebGL2) and filtered out invalid passes; this resolves each pass
 * (params, uniforms), groups them by placement and starts one custom layer
 * per group.
 *
 * Passes that share a `before:` (or have none) run in document order in one
 * layer; passes at different points of the stack run where the stack puts
 * them. A `before:` layer missing from the map warns and runs the pass over
 * the whole frame, as a layer's `before` falls back to the top.
 */

import type { Map as MapLibreMap } from "maplibre-gl";
import type { EffectRegistry } from "../../registry";
import type { AttachedScreenLayer, ScreenPassBlock } from "../../scene";
import { resolveUniform, type ResolvedUniform } from "../../glsl";
import { warnOnce } from "../../log";
import { createScreenLayer, type ScreenLayer, type ScreenPassSpec } from "./layer";

let nextId = 0;

/**
 * One pass resolved: params parsed, uniforms inferred; null (with a warning)
 * when it can't draw. A registered definition is third-party code: any of
 * its hooks throwing drops that pass, never the scene.
 */
function resolvePass(
  block: ScreenPassBlock,
  i: number,
  registry: EffectRegistry
): { before?: string; pass: ScreenPassSpec } | null {
  const type = block.type;
  const definition = registry.getScreen(type);
  if (!definition) return null;
  const { type: _t, before, ...raw } = block;
  try {
    const params = definition.params.parse(raw);
    const uniforms: ResolvedUniform[] = Object.entries(definition.uniforms?.(params) ?? {}).map(([name, value]) =>
      resolveUniform(type, name, value)
    );
    const animated = typeof definition.animated === "function" ? definition.animated(params) : definition.animated === true;
    const glow = definition.glow?.(params) ?? null;
    return {
      before: typeof before === "string" ? before : undefined,
      pass: { type, fragment: definition.fragment, uniforms, glow, animated: animated === true },
    };
  } catch (err) {
    warnOnce(`[effects] screen pass ${i} ("${type}") is not drawn (${err instanceof Error ? err.message : String(err)}).`);
    return null;
  }
}

/**
 * Group resolved passes by placement, in document order within a group. A
 * `before` naming no layer in the map warns and joins the top group.
 */
export function groupPasses(
  passes: ReadonlyArray<{ before?: string; pass: ScreenPassSpec }>,
  hasLayer: (id: string) => boolean
): Array<{ before?: string; passes: ScreenPassSpec[] }> {
  const groups = new Map<string, { before?: string; passes: ScreenPassSpec[] }>();
  for (const { before, pass } of passes) {
    let at = before;
    if (at !== undefined && !hasLayer(at)) {
      warnOnce(
        `[effects] screen pass "${pass.type}": before layer "${at}" is not in the map; the pass runs over the whole frame.`
      );
      at = undefined;
    }
    const key = at ?? "";
    const group = groups.get(key) ?? { before: at, passes: [] };
    group.passes.push(pass);
    groups.set(key, group);
  }
  return [...groups.values()];
}

function view(layer: ScreenLayer): AttachedScreenLayer {
  return {
    id: layer.id,
    before: layer.before,
    types: layer.types,
    get active() {
      return layer.status === "active" || layer.status === "pending";
    },
    get reason() {
      return layer.reason;
    },
    stats: layer.stats,
    get opaqueAbove() {
      return layer.opaqueAbove;
    },
    debug: {
      fence: (on) => void (layer.fence = on),
      checkErrors: (on) => void (layer.checkErrors = on),
      errors: () => [...layer.errors],
      animation: () => layer.animation(),
    },
  };
}

/** The live placements `attachScene` delegates to. */
export interface ScreenAttachment {
  /** How many passes resolved (0: every one was dropped, nothing will draw). */
  readonly passes: number;
  readonly layers: ScreenLayer[];
  readonly screen: AttachedScreenLayer[];
  ready(): Promise<void>;
  detach(): void;
}

/** Attach valid passes; the layers start once the style has loaded. */
export function attachScreen(
  map: MapLibreMap,
  blocks: ReadonlyArray<{ block: ScreenPassBlock; index: number }>,
  registry: EffectRegistry,
  notDrawn: (reason: string) => void,
  drawnByEffect?: (layerId: string) => boolean
): ScreenAttachment {
  const resolved = blocks
    .map(({ block, index }) => resolvePass(block, index, registry))
    .filter((r): r is NonNullable<typeof r> => r !== null);
  let layers: ScreenLayer[] = [];
  let detached = false;
  // Placement reads the live layer list, which is final once the style has loaded.
  const loaded = new Promise<void>((resolve) => {
    const check = () => {
      if (!map.isStyleLoaded()) return;
      map.off("idle", check);
      resolve();
    };
    if (map.isStyleLoaded()) return resolve();
    map.on("idle", check);
    map.triggerRepaint();
  }).then(() => {
    if (detached) return;
    layers = groupPasses(resolved, (id) => !!map.getLayer(id)).map((group) =>
      createScreenLayer(map, { id: `::fx-screen-${nextId++}`, ...group, drawnByEffect }, notDrawn)
    );
  });
  return {
    passes: resolved.length,
    get layers() {
      return layers;
    },
    get screen() {
      return layers.map(view);
    },
    ready: () =>
      loaded.then(
        () =>
          new Promise<void>((resolve) => {
            const poll = () => {
              if (detached || layers.every((l) => l.status !== "pending")) return resolve();
              map.once("idle", poll);
              map.triggerRepaint();
            };
            poll();
          })
      ),
    detach() {
      if (detached) return;
      detached = true;
      for (const layer of layers) layer.detach();
      layers = [];
    },
  };
}
