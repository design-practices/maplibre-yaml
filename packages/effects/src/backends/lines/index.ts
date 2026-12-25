/**
 * @file `backends.lines` — the synchronous stub of the line backend
 * @module @maplibre-yaml/effects/backends/lines
 *
 * @description
 * ml-3mwb U9 (KTD14), the fills stub's pattern: `registerEffect()` stays
 * synchronous, so the backend an effect names is this small object; its
 * `attach` loads the implementation from the stable-named lazy entry
 * `backends/lines.js` on first use and hands back a pending handle at
 * once. If the chunk can't load, the effect declares absence — one
 * warning, static line visible.
 */

import type { Backend, BackendContext, BackendHandle } from "../../contract";
import { warnOnce } from "../../log";

type Impl = typeof import("./impl");

let loading: Promise<Impl> | null = null;

function load(): Promise<Impl> {
  loading ??= import("./impl").catch((err: unknown) => {
    loading = null;
    throw err;
  });
  return loading;
}

/**
 * The line backend: shader effects on `line` layers — `i.along`, `i.across`
 * and `i.width` for datastreams and streaks (MapLibre custom layer,
 * mercator only, maplibre-gl 5+, lazy).
 *
 * @experimental
 */
export const lines: Backend = {
  name: "lines",
  layerTypes: ["line"],
  attach<P>(ctx: BackendContext<P>): BackendHandle {
    let inner: BackendHandle | null = null;
    let failed: string | undefined;
    let detached = false;
    const loaded = load().then(
      (impl) => {
        if (!detached) inner = impl.attachLine(ctx);
      },
      (err: unknown) => {
        failed = `the line backend could not load (${err instanceof Error ? err.message : String(err)})`;
        warnOnce(
          `[effects] ${ctx.definition.type} on "${ctx.layerId}" is not drawn (${failed}); ` +
            "the static layer renders instead — its declared fallback."
        );
      }
    );
    const hook = (name: string, empty: unknown) => () => inner?.debug?.[name]?.() ?? empty;
    return {
      get active() {
        return failed === undefined && (inner ? inner.active : !detached);
      },
      get reason() {
        return failed ?? inner?.reason;
      },
      get stats() {
        return inner?.stats;
      },
      get customLayerId() {
        return inner?.customLayerId;
      },
      get beforeId() {
        return inner?.beforeId;
      },
      debug: {
        drawnTiles: hook("drawnTiles", []),
        sun: hook("sun", null),
        camera: hook("camera", null),
        animation: hook("animation", null),
        seams: hook("seams", null),
      },
      ready: () => loaded.then(() => inner?.ready()),
      detach: () => {
        detached = true;
        inner?.detach();
      },
    };
  },
};
