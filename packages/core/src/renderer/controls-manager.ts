/**
 * @file Controls manager for map controls
 * @module @maplibre-yaml/core/renderer
 */

import type { Map as MapLibreMap, IControl } from "maplibre-gl";
import {
  NavigationControl,
  GeolocateControl,
  ScaleControl,
  FullscreenControl,
  GlobeControl,
  TerrainControl,
} from "./maplibre-interop";
import type { z } from "zod/v3";
import { ControlsConfigSchema } from "../schemas";
import { configuredAttributionControl } from "./attribution-control";
import type { TerrainConfig } from "../schemas/map.schema";
import { PlaybackControl, type PlaybackHost, type PlaybackOptions } from "./playback-control";
import { mapLanguage } from "./popup-builder";

type ControlsConfig = z.infer<typeof ControlsConfigSchema>;

/**
 * Manages MapLibre map controls (navigation, geolocate, scale, etc.)
 */
export class ControlsManager {
  private map: MapLibreMap;
  private addedControls: IControl[];
  private beforeAttribution?: () => void;
  /** What `controls.playback` steps and mounts in (ml-nb1.4 U8); without it the control is not shown. */
  private playbackSetup: (PlaybackOptions & { host: PlaybackHost }) | undefined;
  private playback: PlaybackControl | undefined;

  /** The document's `terrain:` — what `controls.terrain` toggles (U15). */
  private terrain: TerrainConfig | undefined;

  /**
   * @param options.terrain - the document's `terrain:` (what `controls.terrain` toggles).
   * @param options.beforeAttribution - called immediately before an attribution
   *   control is added; the renderer passes its attribution guard's `scrub`,
   *   because the control renders source attributions synchronously in `onAdd`.
   * @param options.playback - what `controls.playback` plays (ml-nb1.4 U8):
   *   the renderer's state methods (`host`), its strings, the document's
   *   `parameters:` and its chrome corners (`mount`).
   */
  constructor(
    map: MapLibreMap,
    options: {
      terrain?: TerrainConfig;
      beforeAttribution?: () => void;
      playback?: PlaybackOptions & { host: PlaybackHost };
    } = {}
  ) {
    this.map = map;
    this.playbackSetup = options.playback;
    this.addedControls = [];
    this.terrain = options.terrain;
    this.beforeAttribution = options.beforeAttribution;
  }

  /**
   * Add controls to the map based on configuration
   *
   * @param options.attribution - `false`: leave `controls.attribution` out
   *   (the renderer adds that one itself, in the entry).
   */
  addControls(config: ControlsConfig, options: { attribution?: boolean } = {}): void {
    if (!config) return;

    if (config.navigation) {
      const options =
        typeof config.navigation === "object" ? config.navigation : {};
      const position = (options as any).position || "top-right";
      const control = new NavigationControl();
      this.map.addControl(control, position as any);
      this.addedControls.push(control);
    }

    if (config.geolocate) {
      const options =
        typeof config.geolocate === "object" ? config.geolocate : {};
      const position = (options as any).position || "top-right";
      const control = new GeolocateControl({
        positionOptions: { enableHighAccuracy: true },
        trackUserLocation: true,
      });
      this.map.addControl(control, position as any);
      this.addedControls.push(control);
    }

    if (config.scale) {
      const options = typeof config.scale === "object" ? config.scale : {};
      const position = (options as any).position || "bottom-left";
      const control = new ScaleControl();
      this.map.addControl(control, position as any);
      this.addedControls.push(control);
    }

    if (config.fullscreen) {
      const options =
        typeof config.fullscreen === "object" ? config.fullscreen : {};
      const position = (options as any).position || "top-right";
      const control = new FullscreenControl();
      this.map.addControl(control, position as any);
      this.addedControls.push(control);
    }

    // 3D toggles (U15). Both are feature-detected: a runtime without the
    // control class declares the absence with one warning rather than
    // throwing on `new undefined`.
    if (config.globe) {
      const options = typeof config.globe === "object" ? config.globe : {};
      const position = (options as any).position || "top-right";
      if (GlobeControl) {
        const control = new GlobeControl();
        this.map.addControl(control, position as any);
        this.addedControls.push(control);
      } else {
        console.warn(
          "[maplibre-yaml] `controls.globe` needs maplibre-gl 5.0 or later (`GlobeControl`); " +
            "the control isn't shown."
        );
      }
    }

    if (config.terrain) {
      const options = typeof config.terrain === "object" ? config.terrain : {};
      const position = (options as any).position || "top-right";
      if (!this.terrain) {
        console.warn(
          "[maplibre-yaml] `controls.terrain` toggles the document's `terrain:`, " +
            "which this document does not declare; the control is not shown."
        );
      } else if (!TerrainControl) {
        console.warn(
          "[maplibre-yaml] `controls.terrain` needs a maplibre-gl with TerrainControl; " +
            "the control is not shown."
        );
      } else {
        const control = new TerrainControl({
          source: this.terrain.source,
          ...(this.terrain.exaggeration !== undefined
            ? { exaggeration: this.terrain.exaggeration }
            : {}),
        });
        this.map.addControl(control, position as any);
        this.addedControls.push(control);
      }
    }

    // Playback (ml-nb1.4 U8): document chrome in a chrome corner, not a
    // MapLibre control, stepping a time parameter through the renderer.
    if (config.playback) {
      const setup = this.playbackSetup;
      if (!setup) {
        console.warn("[maplibre-yaml] `controls.playback` needs a map renderer; the control is not shown.");
      } else {
        this.playback?.destroy();
        this.playback = new PlaybackControl(setup.host, config.playback, { ...setup, language: mapLanguage(this.map) });
      }
    }

    // The configured attribution (renderer/attribution-control, in the
    // entry): last, as always. `MapRenderer` adds it itself (`attribution:
    // false` here), so a map's credit never waits for this module's chunk.
    const attribution = options.attribution === false ? undefined : configuredAttributionControl(config.attribution);
    if (attribution) {
      this.beforeAttribution?.();
      this.map.addControl(attribution.control, attribution.position as any);
      this.addedControls.push(attribution.control);
    }
  }

  /**
   * Remove all controls from the map
   */
  removeAllControls(): void {
    for (const control of this.addedControls) {
      this.map.removeControl(control);
    }
    this.addedControls = [];
    this.playback?.destroy();
    this.playback = undefined;
  }
}
