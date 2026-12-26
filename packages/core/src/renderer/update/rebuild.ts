/**
 * @file Live documents: the fallback classification the renderer and `<ml-map>` share (KTD7, KTD13)
 * @module @maplibre-yaml/core/renderer/update
 *
 * @description
 * Decided synchronously in the entry, before the engine chunk is awaited and
 * before anything is mutated: a changed `mapStyle`, or a change to a Map
 * constructor option without a setter, means the update is a rebuild. The
 * element classifies the same way so it can flip its readiness state in the
 * same turn as the assignment (KTD8). `fallbackReason` in `diff.ts` mirrors
 * this inside the chunk (which may import nothing) and names the key.
 *
 * Also home to the empty hints and the empty summary the renderer and the
 * element share, since both import this file and nothing in the chunk does.
 *
 * Types only from the rest of core: this file lives in `update/` and keeps
 * its import rule.
 */

import type { MapConfig } from "../../schemas/map.schema";
import type { DiffHints, UpdateSummary } from "./types";

/** No hints (KTD1): an unchanged document is a no-op. */
export const NO_HINTS: DiffHints = { failedSources: new Set(), urlsRebased: false };

/** An update summary with nothing in it — or, for a rebuild, every document layer as added. */
export function emptySummary(rebuild = false, added: string[] = []): UpdateSummary {
  return { added, removed: [], moved: [], replaced: [], propertiesSet: [], sourcesReplaced: [], cameraMoved: false, rebuild, failures: [] };
}

/** `config:` keys an update applies in place: the camera (KTD13), `fitTo`, and the options with a setter (KTD7). */
export const IN_PLACE_CONFIG_KEYS: ReadonlySet<string> = new Set([
  "center",
  "zoom",
  "bearing",
  "pitch",
  "fitTo",
  "minZoom",
  "maxZoom",
  "maxBounds",
  "dragRotate",
  "verticalFieldOfView",
]);

/**
 * The `config:` keys under camera ownership (KTD13): the camera values plus
 * `fitTo`, which frames it. Wider than the differ's `CAMERA_KEYS` (diff.ts),
 * which names only the values a `cameraSet` carries.
 */
const CAMERA_OWNERSHIP_KEYS = ["center", "zoom", "bearing", "pitch", "fitTo"] as const;

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/**
 * Whether `next` forces a rebuild (KTD7): a changed `mapStyle`, or any Map
 * constructor option without a setter (interaction handlers,
 * `canvasContextAttributes`, `renderWorldCopies`, ...).
 */
export function needsRebuild(applied: MapConfig, next: MapConfig): boolean {
  const a = applied as Record<string, unknown>;
  const b = next as Record<string, unknown>;
  return Object.keys({ ...a, ...b }).some((key) => !IN_PLACE_CONFIG_KEYS.has(key) && !same(a[key], b[key]));
}

/** Whether the document's camera keys differ between `applied` and `next` (KTD13): a fallback rebuild keeps the current camera otherwise. */
export function cameraChanged(applied: MapConfig, next: MapConfig): boolean {
  const a = applied as Record<string, unknown>;
  const b = next as Record<string, unknown>;
  return CAMERA_OWNERSHIP_KEYS.some((key) => !same(a[key], b[key]));
}
