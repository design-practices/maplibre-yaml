/**
 * @file Shadow casters — the extrusion layers a map's ground shadows come from
 * @module @maplibre-yaml/effects/backends/extrusions
 *
 * @description
 * ml-3mwb U7 (KTD4). Every extrusion effect, and every plain extrusion a
 * scene's `shadows.layers` names, registers here while it draws. The shadow
 * layer reads the registry to place itself (directly below the lowest
 * caster) and, each frame, draws every caster's prepared tiles into its mask
 * — the casters' own meshes, so shadows cost no second mesh and no worker
 * work. Its own module so the backend and the shadow layer import it without
 * importing each other.
 */

import type { Map as MapLibreMap } from "maplibre-gl";
import type { MeshData } from "./mesh-build";

/** What a caster's tile draw exposes to the shadow pass. */
export interface CasterMesh {
  vao: WebGLVertexArrayObject;
  /** Index count. */
  count: number;
  /** Tile units per packed position unit. */
  unit: number;
  /** The overscaled zoom the mesh was built at. */
  zoom: number;
  interp: MeshData["interp"];
  /** Its stored heights' scale (mesh-build.ts `MeshData.zs`): 1 but on the globe past 4096 m. */
  zs: number;
  /** Tile units per tile (the vertex positions' extent). */
  extent: number;
}

/** One tile of a caster's frame. */
export interface FrameDraw {
  mesh: CasterMesh;
  /** The tile drawn (its canonical coordinates and world copy): a globe frame's per-tile projection. */
  tile: { z: number; x: number; y: number; wrap: number };
  /** Tile units (x, y) + metres (z) → clip. */
  matrix: Float32Array;
  /** Metres per tile unit at the anchor (the colour pass's `fx_v_world`, fixed at attach). */
  mpu: number;
  /**
   * Metres per tile unit at the CURRENT map centre — `1 / (zMerc · n ·
   * extent)`, the scale the heights draw at (fill-extrusion's metres →
   * mercator at the centre), so a shadow is h·cot(altitude) long against
   * the drawn height at any latitude the map flies to.
   */
  groundMpu: number;
  origin: [number, number];
}

/** A caster's frame, prepared once however many passes ask. */
export interface PreparedFrame {
  draws: FrameDraw[];
  zoom: number;
  /** The effect's height scale at this zoom. */
  zex: number;
  /** Metres → mercator at the map centre: the heights' factor in each tile's matrix. */
  zMerc: number;
}

/** An extrusion layer that casts. */
export interface ShadowCaster {
  /** The static layer it draws (a fill-extrusion). */
  readonly layerId: string;
  /** The layer in the map the shadow layer goes directly below. */
  readonly slotId: string;
  /** False while the layer a reader sees it through has `visibility: none`: it casts nothing. */
  visible(): boolean;
  /** This frame's tiles (idempotent per frame). */
  prepareFrame(gl: WebGL2RenderingContext, args: unknown): PreparedFrame | null;
}

interface Registry {
  casters: Set<ShadowCaster>;
  listeners: Set<() => void>;
  /** The last reason a caster stopped for good (absence), for the shadows' own warning. */
  absence?: string;
}

const registries = new WeakMap<MapLibreMap, Registry>();

function registry(map: MapLibreMap): Registry {
  let r = registries.get(map);
  if (!r) registries.set(map, (r = { casters: new Set(), listeners: new Set() }));
  return r;
}

function notify(r: Registry): void {
  for (const fn of [...r.listeners]) fn();
}

/** A caster started drawing (or re-installed after a context restore). */
export function addCaster(map: MapLibreMap, caster: ShadowCaster): void {
  const r = registry(map);
  r.casters.add(caster);
  notify(r);
}

/** A caster stopped drawing; `absence` when it stopped for good. */
export function removeCaster(map: MapLibreMap, caster: ShadowCaster, absence?: string): void {
  const r = registry(map);
  const had = r.casters.delete(caster);
  if (absence) r.absence = absence;
  if (had || absence) notify(r);
}

/** The map's casters, in registration order. */
export function castersOf(map: MapLibreMap): ShadowCaster[] {
  return [...(registries.get(map)?.casters ?? [])];
}

/** Why the last caster that stopped for good stopped. */
export function casterAbsence(map: MapLibreMap): string | undefined {
  return registries.get(map)?.absence;
}

/** Call `fn` whenever the map's casters change. Returns the unsubscribe. */
export function onCasters(map: MapLibreMap, fn: () => void): () => void {
  const r = registry(map);
  r.listeners.add(fn);
  return () => r.listeners.delete(fn);
}
