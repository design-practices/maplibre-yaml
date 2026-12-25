/**
 * @file The tile-mesh cache's eviction, by count and by bytes (ml-06fe)
 * @module @maplibre-yaml/effects/backends/shared
 *
 * @description
 * A pan visits tile after tile; each effect keeps the meshes it built so a
 * pan back is instant. Until ml-06fe only a count limit bounded that cache,
 * whatever each mesh weighed — and a dense city's building meshes weigh
 * about a megabyte a tile, which a phone's shared JS+GPU budget feels. The
 * byte budget evicts the least recently used meshes past it; the meshes in
 * view stay, whatever they weigh.
 *
 * Every custom-layer backend's cache reads it — extrusions since ml-06fe,
 * fills and lines since ml-9jwu (through their deps, fills/deps.ts and
 * lines/deps.ts) — each effect against its own budget. An evicted tile
 * rebuilds when the view comes back to it, its nearest cached ancestor or
 * children drawing meanwhile (pipeline.ts drawFallback).
 */

/** Meshes the cache keeps at most, whatever they weigh (the pre-ml-06fe limit). */
export const MESH_CACHE_MAX = 96;

/** Bytes of GPU buffers and tables one effect's mesh cache keeps at most, beyond the meshes in view. */
export const MESH_CACHE_BYTES = 48 * 1024 * 1024;

/** A mesh unused for this many frames is stale (about 10 s of continuous drawing). */
export const MESH_STALE_FRAMES = 600;

/** What {@link meshEvictions} reads of one cached mesh (null: a tile that built to nothing). */
export interface CachedMesh {
  lastUsed: number;
  bytes: number;
}

/** Bytes the cache holds, over every mesh (what a backend's `stats.meshBytes` reports). */
export function cachedBytes(cache: Map<unknown, CachedMesh | null>): number {
  let bytes = 0;
  for (const m of cache.values()) bytes += m?.bytes ?? 0;
  return bytes;
}

/**
 * The cache keys to evict this frame, oldest first. Nothing is evicted
 * while the cache is within both limits. Over either, stale meshes go
 * first (unused for {@link MESH_STALE_FRAMES}, and empty entries); then,
 * while still over the byte budget, the least recently used — never a mesh
 * drawn this frame, so the meshes in view stay however much they weigh.
 */
export function meshEvictions<K>(
  cache: Map<K, CachedMesh | null>,
  frame: number,
  maxCount = MESH_CACHE_MAX,
  maxBytes = MESH_CACHE_BYTES
): K[] {
  let bytes = cachedBytes(cache);
  if (cache.size <= maxCount && bytes <= maxBytes) return [];
  const out: K[] = [];
  const rest: Array<[K, CachedMesh]> = [];
  for (const [k, m] of cache) {
    if (!m || frame - m.lastUsed > MESH_STALE_FRAMES) {
      out.push(k);
      bytes -= m?.bytes ?? 0;
    } else rest.push([k, m]);
  }
  if (bytes > maxBytes) {
    rest.sort((a, b) => a[1].lastUsed - b[1].lastUsed);
    for (const [k, m] of rest) {
      if (bytes <= maxBytes || m.lastUsed >= frame) break;
      out.push(k);
      bytes -= m.bytes;
    }
  }
  return out;
}
