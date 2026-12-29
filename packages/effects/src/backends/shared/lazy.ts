/**
 * @file The synchronous stub every lazy layer backend is (KTD14)
 * @module @maplibre-yaml/effects/backends/shared
 *
 * @description
 * `registerEffect()` stays synchronous, so the backend an effect names is a
 * small object whose `attach` loads the implementation from its
 * stable-named lazy entry (`backends/fills.js`, `backends/lines.js`,
 * `backends/tiles.js`) on first use and hands back a handle at once. Until
 * the chunk arrives the handle is pending (`active` true, `ready()`
 * waiting); if the chunk can't load, the effect declares absence — one
 * warning, the static layer visible — and the next attach tries again.
 * One factory for the three stubs (ml-3mwb.7.17), so a backend costs the
 * main entries its name, its layer types and its import.
 *
 * @internal
 */

import type { Backend, BackendContext, BackendHandle } from "../../contract";
import { warnOnce } from "../../log";
import { notDrawnWarning } from "./guard";

/** What a lazy entry exports: the function that attaches one effect. */
type Attach = (ctx: BackendContext<unknown>) => BackendHandle;

/**
 * A backend whose implementation is the lazy entry `load` imports.
 *
 * @param label how the load failure names it ("the fills backend")
 * @param debug the implementation's debug hooks the handle forwards, each
 *   with what it reads before the chunk arrives
 */
export function lazyBackend(
  name: string,
  layerTypes: readonly string[],
  label: string,
  load: () => Promise<Attach>,
  debug: ReadonlyArray<readonly [string, unknown]>
): Backend {
  let loading: Promise<Attach> | null = null;
  return {
    name,
    layerTypes,
    attach<P>(ctx: BackendContext<P>): BackendHandle {
      let inner: BackendHandle | null = null;
      let failed: string | undefined;
      let detached = false;
      loading ??= load().catch((err: unknown) => {
        loading = null;
        throw err;
      });
      const loaded = loading.then(
        (attach) => {
          if (!detached) inner = attach(ctx as BackendContext<unknown>);
        },
        (err: unknown) => {
          failed = `${label} could not load (${err instanceof Error ? err.message : String(err)})`;
          warnOnce(notDrawnWarning(ctx.definition.type, ctx.layerId, failed));
        }
      );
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
        debug: Object.fromEntries(debug.map(([hook, empty]) => [hook, () => inner?.debug?.[hook]?.() ?? empty])),
        ready: () => loaded.then(() => inner?.ready()),
        detach: () => {
          detached = true;
          inner?.detach();
        },
      };
    },
  };
}
