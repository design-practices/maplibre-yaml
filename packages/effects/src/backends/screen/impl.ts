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
import { zoomParams } from "../../zoom";
import { mapZoom, setSceneBlock } from "../shared/block";
import { createScreenLayer, type ScreenLayer, type ScreenPassFrame, type ScreenPassSpec } from "./layer";

let nextId = 0;

/** `f`, remembering its last zoom's result (the layer and the layer effects ask once each per frame). */
function memoByZoom<T>(f: (zoom: number) => T): (zoom: number) => T {
  let zoom = NaN;
  let value: T;
  return (z) => {
    if (z !== zoom) {
      value = f(z);
      zoom = z;
    }
    return value;
  };
}

/**
 * One pass resolved: params parsed, uniforms inferred; null (with a warning)
 * when it can't draw. A registered definition is third-party code: any of
 * its hooks throwing drops that pass, never the scene.
 *
 * A pass whose params follow the zoom (ml-5ya9) gets `at(zoom)`, which the
 * layer calls once per frame; it starts at `zoom`, the map's zoom now.
 */
export function resolvePass(
  block: ScreenPassBlock,
  i: number,
  registry: EffectRegistry,
  zoom = 0
): { before?: string; pass: ScreenPassSpec } | null {
  const type = block.type;
  const definition = registry.getScreen(type);
  if (!definition) return null;
  const { type: _t, before, ...raw } = block;
  try {
    const params = zoomParams(definition.params, raw);
    const frame = (p: unknown): ScreenPassFrame => {
      const uniforms: ResolvedUniform[] = Object.entries(definition.uniforms?.(p) ?? {}).map(([name, value]) =>
        resolveUniform(type, name, value)
      );
      const css = definition.block?.(p);
      return { uniforms, glow: definition.glow?.(p) ?? null, block: typeof css === "number" && css > 0 ? css : 0 };
    };
    const first = params.at(zoom);
    const animated = typeof definition.animated === "function" ? definition.animated(first) : definition.animated === true;
    const now = frame(first);
    return {
      before: typeof before === "string" ? before : undefined,
      pass: {
        type,
        fragment: definition.fragment,
        ...now,
        // a dynamic pass may glow at another zoom: build the glow programs whenever it has the hook
        usesGlow: params.dynamic ? !!definition.glow : now.glow !== null,
        animated: animated === true,
        ...(params.dynamic ? { at: memoByZoom((z: number) => frame(params.at(z))) } : {}),
      },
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
  const zoom = mapZoom(map);
  const resolved = blocks
    .map(({ block, index }) => resolvePass(block, index, registry, zoom))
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
    // Layer effects draw on the last block a drawing placement leaves
    // (i.block), at the zoom they draw at: they render before the passes.
    setSceneBlock(map, () => {
      const zoom = mapZoom(map);
      let block = 0;
      for (const l of layers) {
        if (l.status !== "active" && l.status !== "pending") continue;
        const b = l.blockAt(zoom);
        if (b > 0) block = b;
      }
      return block;
    });
    map.triggerRepaint();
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
      setSceneBlock(map, null);
    },
  };
}
