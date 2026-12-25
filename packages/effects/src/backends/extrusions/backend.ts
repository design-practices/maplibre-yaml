/**
 * @file `backends.extrusions` — the synchronous stub of the extrusions backend
 * @module @maplibre-yaml/effects/backends/extrusions
 *
 * @description
 * ml-3mwb KTD14, as `backends.fills`: `registerEffect()` stays synchronous,
 * so the backend an effect names is this small object, and the built-ins
 * (tonal-hatch, blueprint) import it. Its `attach` loads the implementation
 * (impl.ts) from the stable-named lazy entry `backends/extrusions.js` on
 * first use and hands back a handle at once. Until the chunk arrives the
 * handle is pending (`active` true, `ready()` waiting, `stats` and
 * `customLayerId` undefined, the debug hooks empty); if the chunk can't
 * load, the effect declares absence — one warning, static layer visible.
 * Shadow-only casters (`shadows.layers`, U7) load through the same chunk.
 */

import type { Map as MapLibreMap } from "maplibre-gl";
import type { Backend, BackendContext, BackendHandle } from "../../contract";
import { warnOnce } from "../../log";

type Impl = typeof import("./impl");
type CasterHandle = ReturnType<Impl["attachShadowCaster"]>;

let loading: Promise<Impl> | null = null;

/** The implementation chunk (one fetch per page). */
function load(): Promise<Impl> {
  loading ??= import("./impl").catch((err: unknown) => {
    loading = null;
    throw err;
  });
  return loading;
}

const failure = (err: unknown) =>
  `the extrusions backend could not load (${err instanceof Error ? err.message : String(err)})`;

class LazyHandle<H> {
  inner: H | null = null;
  failed: string | undefined;
  detached = false;
  readonly loaded: Promise<void>;

  constructor(make: (impl: Impl) => H, warning: (reason: string) => string) {
    this.loaded = load().then(
      (impl) => {
        if (!this.detached) this.inner = make(impl);
      },
      (err: unknown) => {
        this.failed = failure(err);
        warnOnce(warning(this.failed));
      }
    );
  }
}

/**
 * The extrusions backend: shader effects on `fill-extrusion` layers
 * (MapLibre custom layer, mercator only, maplibre-gl 5+).
 *
 * @experimental
 */
export const extrusions: Backend = {
  name: "extrusions",
  layerTypes: ["fill-extrusion"],
  attach<P>(ctx: BackendContext<P>): BackendHandle {
    const h = new LazyHandle<BackendHandle>(
      (impl) => impl.extrusions.attach(ctx),
      (reason) =>
        `[effects] ${ctx.definition.type} on "${ctx.layerId}" is not drawn (${reason}); ` +
        "the static layer renders instead — its declared fallback."
    );
    const hook = <T>(name: string, none: T) => () => (h.inner?.debug?.[name]?.() as T | undefined) ?? none;
    return {
      get active() {
        if (h.failed !== undefined) return false;
        return h.inner ? h.inner.active : !h.detached;
      },
      get reason() {
        return h.failed ?? h.inner?.reason;
      },
      get stats() {
        return h.inner?.stats;
      },
      get customLayerId() {
        return h.inner?.customLayerId;
      },
      get beforeId() {
        return h.inner?.beforeId;
      },
      // not loaded yet: the hooks answer as an effect with nothing drawn
      debug: {
        seams: hook("seams", null),
        drawnTiles: hook("drawnTiles", []),
        sun: hook("sun", null),
        camera: hook("camera", null),
        worldFrame: hook("worldFrame", null),
        features: hook("features", []),
        animation: hook("animation", null),
      },
      ready: () => h.loaded.then(() => h.inner?.ready()),
      detach: () => {
        h.detached = true;
        h.inner?.detach();
      },
    };
  },
};

/**
 * A plain `fill-extrusion` layer that casts ground shadows and nothing else
 * (`shadows.layers`, ml-3mwb U7), through the lazy implementation. @internal
 */
export function attachShadowCaster(
  map: MapLibreMap,
  layerId: string,
  options: BackendContext<unknown>["options"] = {}
): Pick<CasterHandle, "active" | "reason" | "stats" | "ready" | "detach"> {
  const h = new LazyHandle<CasterHandle>(
    (impl) => impl.attachShadowCaster(map, layerId, options),
    (reason) => `[effects] "${layerId}" casts no ground shadow (${reason}).`
  );
  return {
    get active() {
      if (h.failed !== undefined) return false;
      return h.inner ? h.inner.active : !h.detached;
    },
    get reason() {
      return h.failed ?? h.inner?.reason;
    },
    get stats() {
      return h.inner?.stats as CasterHandle["stats"];
    },
    ready: () => h.loaded.then(() => h.inner?.ready()),
    detach: () => {
      h.detached = true;
      h.inner?.detach();
    },
  };
}
