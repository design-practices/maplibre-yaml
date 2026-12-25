/**
 * @file The along stitch: `i.along` continuous across tile seams
 * @module @maplibre-yaml/effects/backends/lines
 *
 * @description
 * ml-3mwb U9 (R16, AE11). The vector-tile generator cuts every line at
 * each tile's buffer, so a tile only ever sees a piece of a road, and the
 * worker counts `along` from that piece's first vertex (mesh-build.ts).
 * MapLibre's own `line-progress` (`lineMetrics`) exists only for GeoJSON
 * sources, computed before tiling; for vector tiles there is nothing to
 * read, so the backend stitches its own, the way the extrusions backend
 * stitches walls (extrusions/seams.ts): by GEOMETRY, on the main thread.
 *
 * The worker reports each place a piece crosses its tile square's
 * boundary: the edge, the position along it, the direction, whether it
 * leaves or enters, and the piece's `along` there. The true line crosses
 * the seam between two tiles once; the piece on each side crosses its own
 * square there, one leaving and one entering, at (nearly) the same point —
 * the tiles round the generator's clip points independently, and
 * maplibre-gl 6's re-encoded overzoom slices drift a few units
 * (adapter.ts), hence the tolerances. A match says
 * `offset(B) − offset(A) = along_A − along_B` at the crossing. Matches
 * join pieces into chains (a weighted union by breadth-first search over
 * the matches); each chain's offsets are fixed from its first piece in
 * key order (offset 0), and every piece whose offset changed is patched
 * into its mesh (one `bufferSubData` per piece).
 *
 * Honest limits, documented in the guide:
 *
 * - a piece keeps its local `along` (restarting at the seam) until the
 *   tile across the seam has loaded, and reverts to it if that tile is
 *   evicted;
 * - when a newly loaded tile joins two chains, one chain's `along` shifts
 *   by a constant (its pulses jump once);
 * - `along` restarts at each feature's start — tilesets split roads into
 *   many features (OSM ways end at junctions), as `line-progress` does;
 * - pieces join only within one zoom level (as walls do).
 *
 * {@link add} and {@link remove} only mark the chains stale; the backend
 * calls {@link stitch} once per frame, after its uploads and evictions.
 */

import { CROSSING_FLOATS } from "./mesh-build";

/** Called when a piece's along offset (tile units) changes. */
export type OffsetPatchFn = (meshKey: string, piece: number, offset: number) => void;

interface Crossing {
  node: Node;
  axis: 0 | 1;
  /** Global edge-line index: x of a vertical line, y of a horizontal one (tiles at this zoom). */
  line: number;
  /** Position along the edge line, global tile units at this zoom. */
  pos: number;
  along: number;
  dx: number;
  dy: number;
  outbound: boolean;
  /** Which side of the line the crossing's tile lies on (0: west/north, 1: east/south). */
  side: 0 | 1;
  /** The bucket it is looked up from, and every bucket it is filed in. */
  home: string;
  filed: string[];
}

interface Node {
  key: string;
  meshKey: string;
  piece: number;
  /** The offset its mesh holds now. */
  applied: number;
  hash: number;
}

interface MeshEntry {
  level: string;
  nodes: Node[];
  crossings: Crossing[];
  tol: number;
}

/** Same direction within ~8° (clip rounding on short pieces, maplibre-gl 6 slice drift). */
const MIN_DOT = Math.cos((8 * Math.PI) / 180);
/** Bucket length along an edge line, global tile units. */
const BUCKET = 256;
/** The widest position tolerance a mesh may ask for, tile units. */
export const MAX_TOL = 8;

export class LineSeams {
  private readonly meshes = new Map<string, MeshEntry>();
  private readonly buckets = new Map<string, Set<Crossing>>();
  private stale = false;
  /** Crossings matched in the last stitch. */
  matched = 0;
  /** Pieces whose offset the stitch changed (cumulative). */
  patchedPieces = 0;
  /** Stitch passes run (cumulative; at most one per frame in the backend). */
  stitchRuns = 0;

  constructor(private readonly patch: OffsetPatchFn) {}

  /**
   * Register a tile mesh's pieces and crossings.
   *
   * @param level what may join: tiles of one overscaled and canonical zoom
   * @param tol position tolerance, tile units (wider for re-encoded slices)
   * @param hashes each piece's `i.feature` hash (a tie-break between coincident lines)
   */
  add(
    meshKey: string,
    tile: { z: number; x: number; y: number; level: string },
    extent: number,
    pieceCount: number,
    crossings: Float64Array,
    hashes: ArrayLike<number>,
    tol = 2
  ): void {
    this.remove(meshKey);
    const nodes: Node[] = [];
    for (let p = 0; p < pieceCount; p++) {
      nodes.push({ key: `${tile.level}/${tile.x}/${tile.y}#${String(p).padStart(6, "0")}`, meshKey, piece: p, applied: 0, hash: hashes[p] ?? 0 });
    }
    const list: Crossing[] = [];
    for (let i = 0; i + CROSSING_FLOATS <= crossings.length; i += CROSSING_FLOATS) {
      const piece = crossings[i]!, edge = crossings[i + 1]!, pos = crossings[i + 2]!;
      const node = nodes[piece];
      if (!node) continue;
      const axis: 0 | 1 = edge < 2 ? 0 : 1;
      const far = edge === 1 || edge === 3;
      const line = axis === 0 ? tile.x + (far ? 1 : 0) : tile.y + (far ? 1 : 0);
      const c: Crossing = {
        node,
        axis,
        line,
        pos: (axis === 0 ? tile.y : tile.x) * extent + pos,
        along: crossings[i + 3]!,
        dx: crossings[i + 4]!,
        dy: crossings[i + 5]!,
        outbound: crossings[i + 6]! === 1,
        // a tile's west/north edge has the tile on its east/south side
        side: far ? 0 : 1,
        home: "",
        filed: [],
      };
      list.push(c);
      c.home = this.bucketKey(tile.level, axis, line, c.pos);
      for (const k of this.bucketKeys(tile.level, axis, line, c.pos)) {
        let set = this.buckets.get(k);
        if (!set) this.buckets.set(k, (set = new Set()));
        set.add(c);
        c.filed.push(k);
      }
    }
    this.meshes.set(meshKey, { level: tile.level, nodes, crossings: list, tol });
    this.stale = true;
  }

  /** Forget a mesh (evicted, rebuilt, or its GL buffers lost). */
  remove(meshKey: string): void {
    const m = this.meshes.get(meshKey);
    if (!m) return;
    for (const c of m.crossings) {
      for (const k of c.filed) {
        const set = this.buckets.get(k);
        set?.delete(c);
        if (set?.size === 0) this.buckets.delete(k);
      }
    }
    this.meshes.delete(meshKey);
    this.stale = true;
  }

  /** Forget everything (context loss). */
  clear(): void {
    this.meshes.clear();
    this.buckets.clear();
    this.stale = false;
  }

  /** The bucket a crossing is looked up from: {@link BUCKET} tile units along one edge line. */
  private bucketKey(level: string, axis: number, line: number, pos: number): string {
    return `${level}|${axis}|${line}|${Math.floor(pos / BUCKET)}`;
  }

  /** Where a crossing is filed: its own bucket and, within a tolerance of its edge, the neighbour. */
  private bucketKeys(level: string, axis: number, line: number, pos: number): string[] {
    const b = Math.floor(pos / BUCKET);
    const r = pos - b * BUCKET;
    const keys = [`${level}|${axis}|${line}|${b}`];
    if (r < MAX_TOL) keys.push(`${level}|${axis}|${line}|${b - 1}`);
    if (r > BUCKET - MAX_TOL) keys.push(`${level}|${axis}|${line}|${b + 1}`);
    return keys;
  }

  /** The offsets the last stitch gave (for tests and the HUD). */
  offsets(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const m of this.meshes.values()) for (const n of m.nodes) if (n.applied !== 0) out[n.key] = n.applied;
    return out;
  }

  /** Re-chain every registered piece if anything changed, and patch what moved. */
  stitch(): void {
    if (!this.stale) return;
    this.stale = false;
    this.stitchRuns++;
    // 1. match each outbound crossing to the best inbound one across the line
    const edges = new Map<Node, Array<[Node, number]>>();
    const link = (a: Node, b: Node, delta: number) => {
      // offset(b) = offset(a) + delta
      let la = edges.get(a);
      if (!la) edges.set(a, (la = []));
      la.push([b, delta]);
      let lb = edges.get(b);
      if (!lb) edges.set(b, (lb = []));
      lb.push([a, -delta]);
    };
    let matched = 0;
    const taken = new Set<Crossing>();
    for (const m of this.meshes.values()) {
      for (const c of m.crossings) {
        if (!c.outbound) continue;
        const pool = this.buckets.get(c.home);
        if (!pool) continue;
        let best: Crossing | undefined;
        let bestScore = Infinity;
        for (const o of pool) {
          if (o.outbound || o.side === c.side || taken.has(o) || o.node.meshKey === c.node.meshKey) continue;
          const tol = Math.max(m.tol, this.meshes.get(o.node.meshKey)?.tol ?? 0);
          const dp = Math.abs(o.pos - c.pos);
          if (dp > tol) continue;
          const dot = o.dx * c.dx + o.dy * c.dy;
          if (dot < MIN_DOT) continue;
          const score = dp + (1 - dot) * 50 + (o.node.hash === c.node.hash ? 0 : 0.5);
          if (score < bestScore) {
            bestScore = score;
            best = o;
          }
        }
        if (!best) continue;
        taken.add(best);
        matched++;
        link(c.node, best.node, c.along - best.along);
      }
    }
    this.matched = matched;
    // 2. chains: breadth-first from each chain's first piece in key order
    const all: Node[] = [];
    for (const m of this.meshes.values()) all.push(...m.nodes);
    all.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    const offset = new Map<Node, number>();
    for (const root of all) {
      if (offset.has(root)) continue;
      offset.set(root, 0);
      const queue = [root];
      while (queue.length) {
        const n = queue.shift()!;
        const base = offset.get(n)!;
        for (const [o, delta] of edges.get(n) ?? []) {
          if (offset.has(o)) continue; // a loop: the first path wins
          offset.set(o, base + delta);
          queue.push(o);
        }
      }
    }
    // 3. patch what moved
    for (const n of all) {
      const off = offset.get(n) ?? 0;
      if (Math.abs(off - n.applied) < 1e-6) continue;
      n.applied = off;
      this.patchedPieces++;
      this.patch(n.meshKey, n.piece, off);
    }
  }
}
