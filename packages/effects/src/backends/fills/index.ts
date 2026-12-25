/**
 * @file `backends.fills` — the synchronous stub of the fills backend
 * @module @maplibre-yaml/effects/backends/fills
 *
 * @description
 * ml-3mwb U10 (KTD14). `registerEffect()` stays synchronous, so the backend
 * an effect names is this small object; its `attach` loads the
 * implementation from the stable-named lazy entry `backends/fills.js` on
 * first use and hands back a handle at once. Until the chunk arrives the
 * handle is pending (`active` true, `ready()` waiting); if the chunk can't
 * load, the effect declares absence — one warning, static layer visible.
 * The implementation reads the shared modules it draws with from deps.ts
 * itself: since the extrusions backend went lazy too (KTD14), the main
 * bundle no longer carries that pipeline, so the stub hands nothing over.
 */

import type { Backend, BackendContext, BackendHandle } from "../../contract";
import { warnOnce } from "../../log";

type Impl = typeof import("./impl");

let loading: Promise<Impl> | null = null;

/** The implementation chunk (one fetch per page). */
function load(): Promise<Impl> {
  loading ??= import("./impl").catch((err: unknown) => {
    loading = null;
    throw err;
  });
  return loading;
}

class LazyHandle {
  inner: BackendHandle | null = null;
  failed: string | undefined;
  detached = false;
  readonly loaded: Promise<void>;

  constructor(ctx: BackendContext<unknown>) {
    this.loaded = load().then(
      (impl) => {
        if (!this.detached) this.inner = impl.attachFill(ctx);
      },
      (err: unknown) => {
        this.failed = `the fills backend could not load (${err instanceof Error ? err.message : String(err)})`;
        warnOnce(
          `[effects] ${ctx.definition.type} on "${ctx.layerId}" is not drawn (${this.failed}); ` +
            "the static layer renders instead — its declared fallback."
        );
      }
    );
  }
}

/**
 * The fills backend: shader effects on `fill` layers (procedural textures
 * inside polygons; MapLibre custom layer, mercator only, maplibre-gl 5+).
 *
 * @experimental
 */
export const fills: Backend = {
  name: "fills",
  layerTypes: ["fill"],
  attach<P>(ctx: BackendContext<P>): BackendHandle {
    const h = new LazyHandle(ctx as BackendContext<unknown>);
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
      debug: {
        drawnTiles: () => h.inner?.debug?.["drawnTiles"]?.() ?? [],
        sun: () => h.inner?.debug?.["sun"]?.() ?? null,
        camera: () => h.inner?.debug?.["camera"]?.() ?? null,
        features: () => h.inner?.debug?.["features"]?.() ?? [],
        animation: () => h.inner?.debug?.["animation"]?.() ?? null,
      },
      ready: () => h.loaded.then(() => h.inner?.ready()),
      detach: () => {
        h.detached = true;
        h.inner?.detach();
      },
    };
  },
};
