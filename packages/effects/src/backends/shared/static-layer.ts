/**
 * @file The static layer an effect draws over — its slot, its hiding, the page's edits to it
 * @module @maplibre-yaml/effects/backends/shared
 *
 * @description
 * One implementation for every custom-layer backend (extrusions, fills, lines):
 *
 * - **Slot:** the effect's custom layer goes directly above the static
 *   layer, below whatever was above it.
 * - **Hiding:** the static layer is hidden with its opacity property at 0
 *   (not `visibility: none`, which would stop MapLibre loading the source's
 *   tiles when nothing else uses it) and its authored value is restored on
 *   detach.
 * - **The page's edits** (`styledata`): `visibility: none` on the static
 *   layer stops the effect drawing (it draws again once shown); an opacity
 *   the page sets while the effect draws becomes the value detach restores,
 *   and the static layer stays hidden. (A page setting the opacity to
 *   exactly 0 is indistinguishable from the effect's own hide and is not
 *   recorded.) The backend re-reads its own geometry expressions (filter…)
 *   on the same event.
 * - **WebGL context loss** (ml-o6il): maplibre-gl (5.x and 6.x alike)
 *   destroys its style on loss and, on restore, rebuilds it from the
 *   serialization taken at loss — new tile managers, no custom layers.
 *   {@link StaticLayer.restored} waits for the rebuilt style, has the
 *   backend re-probe its tiles (the old view reads a destroyed manager),
 *   re-hides the static layer WITHOUT re-reading the serialized 0 as its
 *   own opacity, and re-installs the custom layer when the effect is active
 *   (a suspended one installs on resume).
 * - **The projection variant** (ml-chh.20): `hide()` and `show()` are the
 *   backend's too — on the sphere of a globe map, where a kind's globe cell
 *   is pending, the backend keeps its custom layer (to see the variant
 *   return) and shows the static layer; back on the flat variant it hides
 *   it again (shared/projection.ts `VariantGate`).
 */

import type { Map as MapLibreMap, CustomLayerInterface } from "maplibre-gl";
import { warnOnce } from "../../log";
import { layerOrder } from "./adapter";

export type Status = "pending" | "active" | "suspended" | "absent" | "detached";

export class StaticLayer {
  /** The layer the custom layer was inserted before (undefined = top). */
  beforeId: string | undefined;
  /** The visibility the last {@link sync} saw, so it can report a change. */
  private seen = true;
  private saved: unknown = undefined;
  private hidden = false;

  /**
   * @param opacity the static layer's opacity paint property (`fill-opacity`, `fill-extrusion-opacity`, `line-opacity`)
   * @param label `<effect type> on "<layer>"`, for warnings
   * @param placed called after each install with whether the slot was taken
   */
  constructor(
    private readonly map: MapLibreMap,
    private readonly layerId: string,
    private readonly custom: CustomLayerInterface,
    private readonly opacity: "fill-opacity" | "fill-extrusion-opacity" | "line-opacity",
    private readonly label: string,
    private readonly placed: (ok: boolean) => void
  ) {}

  /** Add the custom layer in the static layer's slot and hide the static layer. */
  install(): void {
    const map = this.map;
    const id = this.custom.id;
    const order = layerOrder(map);
    const idx = order.indexOf(this.layerId);
    this.beforeId = idx >= 0 && idx < order.length - 1 ? order[idx + 1] : undefined;
    if (this.beforeId === id) this.beforeId = order[idx + 2];
    if (!map.getLayer(id)) map.addLayer(this.custom, this.beforeId && map.getLayer(this.beforeId) ? this.beforeId : undefined);
    this.hide();
    this.seen = this.visible;
    const after = layerOrder(map);
    const at = after.indexOf(id);
    const ok = after[at - 1] === this.layerId && (!this.beforeId || after[at + 1] === this.beforeId);
    this.placed(ok);
    if (!ok) warnOnce(`[effects] ${this.label}: could not take the static layer's slot`);
  }

  /** Remove the custom layer and give the static layer back its opacity. */
  uninstall(): void {
    try {
      if (this.map.getLayer(this.custom.id)) this.map.removeLayer(this.custom.id);
    } catch {
      /* the map may already be removed */
    }
    this.show();
  }

  hide(): void {
    if (this.hidden || !this.map.getLayer(this.layerId)) return;
    this.saved = this.map.getPaintProperty(this.layerId, this.opacity);
    this.map.setPaintProperty(this.layerId, this.opacity, 0);
    this.hidden = true;
  }

  show(): void {
    if (!this.hidden) return;
    this.hidden = false;
    try {
      if (this.map.getLayer(this.layerId)) this.map.setPaintProperty(this.layerId, this.opacity, this.saved as never);
    } catch {
      /* the map may already be removed */
    }
  }

  /**
   * False while the page hides the static layer (`visibility: none`): the
   * effect draws nothing, and casts no ground shadow (casters.ts). Read
   * live, so it holds before the first `styledata` too.
   */
  get visible(): boolean {
    const map = this.map as MapLibreMap & { getLayoutProperty?: (id: string, p: string) => unknown };
    if (typeof map.getLayoutProperty !== "function") return true;
    try {
      return !map.getLayer(this.layerId) || map.getLayoutProperty(this.layerId, "visibility") !== "none";
    } catch {
      return true; // a layer mid-removal: treat as shown
    }
  }

  /**
   * `styledata`: follow the page's edits to the static layer — its
   * visibility, and an opacity set while hidden (recorded for detach, then
   * hidden again). Returns true when the visibility changed.
   */
  sync(): boolean {
    const map = this.map;
    if (!map.getLayer(this.layerId)) return false;
    const was = this.seen;
    this.seen = this.visible;
    if (this.hidden) {
      const now = map.getPaintProperty(this.layerId, this.opacity);
      if (now !== 0) {
        this.saved = now;
        map.setPaintProperty(this.layerId, this.opacity, 0);
      }
    }
    return was !== this.seen;
  }

  /**
   * `webglcontextrestored`: once the rebuilt style has loaded, re-probe
   * (`reprobe` returns a reason when the internals are gone — the effect
   * then declares absence), re-hide, re-install when active — through
   * `reinstall` when the backend does more than take the slot (the
   * extrusions backend re-registers as a shadow caster).
   */
  restored(
    status: () => Status,
    reprobe: () => string | undefined,
    absent: (reason: string) => void,
    reinstall: () => void = () => this.install()
  ): void {
    const map = this.map;
    const again = () => {
      const s = status();
      if (s !== "active" && s !== "suspended") return;
      if (!map.isStyleLoaded()) {
        map.once("idle", again);
        map.triggerRepaint();
        return;
      }
      const reason = reprobe();
      if (reason) return absent(reason);
      // The rebuilt layer carries the opacity it was serialized with — 0
      // while hidden. Hide it again without reading that 0 as its own.
      if (this.hidden && map.getLayer(this.layerId)) map.setPaintProperty(this.layerId, this.opacity, 0);
      this.seen = this.visible;
      if (s === "active" && !map.getLayer(this.custom.id)) reinstall();
    };
    again();
  }
}
