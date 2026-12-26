/**
 * @file The tile-seam fix: stitch walls across tile edges
 * @module @maplibre-yaml/effects/backends/extrusions
 *
 * @description
 * A wall's texture coordinate runs 0→1 along the whole wall (Tangram's
 * per-face parametrisation — stroke scale follows the face). A long wall
 * that crosses a tile edge is cut by the vector-tile generator at each
 * tile's buffer, so a tile may not know the true wall: the U12 spike gave
 * each tile its own buffer-cut edge, and the stroke scale stepped at the
 * seam (ml-rzm, "REGRESSION (not fixed)").
 *
 * The worker reports every wall that leaves its tile square (mesh-build
 * `CutWall`), flagging which ends the generator cut. Here, on the main
 * thread, those records are grouped by GEOMETRY — same direction, same line
 * (with a tolerance for the generator's integer rounding), overlapping
 * along it — not by feature id: real tilesets do not keep ids stable across
 * tiles (OpenFreeMap's lower-Manhattan tiles share 9 of 54). Adjacent row
 * houses on one facade line only touch at a corner, so the overlap test
 * keeps them apart. Each record contributes the true (uncut) ends it can
 * see; once a group knows both, every member's `u` and wall length are
 * recomputed from the unclipped wall and patched into its vertices —
 * identical on both sides of the seam.
 *
 * The true ends are a function of the walls held, not of the order they
 * arrived in (ml-x2si). maplibre-gl 6's re-encoded slices give each tile
 * its own copy of a wall, a few units apart, and often several tiles see
 * the same true end; taking the first one registered made the stitch depend
 * on which mesh worker finished first, so two loads of one map drew a
 * wall's ink and windows a pixel apart. Each end is the mean of every
 * member's copy of it (summed in a fixed order), recomputed whenever a
 * member comes or goes; when the ends move, every member is re-patched.
 *
 * A wall stays on its local parametrisation until a tile that sees its far
 * end has loaded; it is only visible on both sides once both have.
 *
 * **`i.feature` across seams (KTD11).** The same groups say which pieces
 * of a building lie in which tiles: members of one group are the same wall,
 * so their features are the same building — when their heights and bases
 * agree (a podium and its tower can share a facade line; their pieces stay
 * apart, as they are where no tile edge cuts them). A union-find over
 * (mesh, feature row) through the groups gives every piece of a split
 * building one hash: that of the least {@link FootprintKey} corner over its
 * pieces' own squares, which is the corner of the whole building — so a
 * building's `i.feature` does not depend on where tile edges cut it, and
 * stays the same as the map crosses tile levels and maplibre-gl 6 cuts new
 * overzoom slices (ml-3mwb.5). It is independent of load order too. A
 * piece whose hash changes is reported through the hash callback, and the
 * backend patches its tile's feature table. Groups never join walls that
 * only touch end to end (row houses), so neighbours stay apart. As with
 * `u`, a piece keeps its local hash until the neighbouring tile has loaded,
 * and reverts to it if that tile is evicted.
 *
 * The union joins only pieces from tiles of the SAME canonical zoom: during
 * a zoom MapLibre caches a z13 tile beside its z14 children, and a
 * generalised z13 wall overlaps the walls of several z14 buildings — joined
 * across levels, those buildings would share one hash, and `i.feature` at
 * z14 would depend on whether the map arrived from z13. Rows whose hash came
 * from `promoteId` take no part (the caller reports no local hash for them):
 * that hash is already the same in every tile and at every zoom.
 *
 * {@link add} and {@link remove} only mark the union stale; the backend calls
 * {@link unify} once per frame, after its uploads and evictions.
 */

import type { CutWall } from "./mesh-build";
import { keyHash, type FootprintKey } from "../shared/feature-hash";
import { VERTEX_BYTES, VB, writeUv, writeFacew, fromHalf } from "./vertex-format";

const EARTH_CIRCUMFERENCE = 40075016.68557849;

type Vec = [number, number];

interface Member {
  meshKey: string;
  /** The tile's canonical zoom: the union never joins two levels. */
  z: number;
  wall: CutWall;
  /** World (mercator 0–1) original edge. */
  a: Vec;
  b: Vec;
  /** World positions of the clipped endpoints. */
  A: Vec;
  B: Vec;
  /**
   * When a clipped endpoint lies on the tile square's edge, that edge as an
   * axis-aligned world line (axis 0: x = value, axis 1: y = value). Tiles that
   * share the edge share the value exactly, so `u` there is taken where the
   * stitched wall crosses it — identical on both sides even when the tiles'
   * copies of the wall disagree by a few units (maplibre-gl 6 slices).
   */
  edgeA?: [0 | 1, number];
  edgeB?: [0 | 1, number];
  /** A private copy of the wall's four packed vertices (4 × VERTEX_BYTES). */
  verts: Uint8Array;
  /** Whether the stitched parametrisation was applied. */
  patched: boolean;
  group: Group;
}

interface Group {
  dir: Vec;
  origin: Vec;
  tol: number;
  members: Set<Member>;
  /** Its walls' height and base (quantised, FootprintKey): copies of one wall share them. */
  h: number;
  b: number;
  /** The buckets the group is filed under (one per member end on a tile edge). */
  buckets: Set<string>;
  start?: Vec;
  end?: Vec;
  resolved: boolean;
  /** Members joined from another group: re-patch them all on the next settle. */
  merged?: boolean;
}

/** Called with a wall's four patched (packed) vertices (first vertex index `vi`). */
export type PatchFn = (meshKey: string, vi: number, verts: Uint8Array) => void;

/** Called when a feature row's unified `i.feature` hash changes. */
export type HashPatchFn = (meshKey: string, fidx: number, hash: number) => void;

interface FeatureNode {
  meshKey: string;
  fidx: number;
  /** The worker's hash for this piece. */
  local: number;
  /** The piece's footprint key (the union combines the `own` corners). */
  key: FootprintKey;
  /** The hash the mesh's table currently holds. */
  applied: number;
}

const nodeKey = (meshKey: string, fidx: number) => `${meshKey}#${fidx}`;

const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1]];
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1];
const cross = (a: Vec, b: Vec) => a[0] * b[1] - a[1] * b[0];

const same = (a: Vec, b: Vec) => a[0] === b[0] && a[1] === b[1];

/** The mean of `points`, summed in sorted order so it does not depend on theirs. */
function mean(points: Vec[]): Vec | undefined {
  if (points.length === 0) return undefined;
  if (points.length === 1) return points[0];
  const sorted = [...points].sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  let x = 0, y = 0;
  for (const p of sorted) {
    x += p[0];
    y += p[1];
  }
  return [x / sorted.length, y / sorted.length];
}

const ANGLE_BIN = (2 * Math.PI) / 360; // 1°
/**
 * The bucket grid, mercator units (2^-19: about 76 m at the equator). A wall
 * that leaves its tile square crosses the square's edge, and every copy of
 * it in the tiles on either side crosses that edge at the same point, to
 * within the generator's rounding and the slices' drift: so a group is filed
 * by its angle and the cell of each such crossing, and a wall looks in the
 * cells around its own. (Filing by the line's offset from the mercator
 * origin, as before ml-3mwb.5, put copies whose directions differ by the
 * rounding of a clip point — a fraction of a degree, over a lever arm of
 * the whole world — hundreds of buckets apart, and they never joined.)
 */
const CELL = 2 ** -19;

/** True when every member's true (uncut) ends are within `t` of the edge's where both see one. */
function endsAgree(members: Iterable<Member>, a: Vec, b: Vec, cutA: boolean, cutB: boolean, t: number): boolean {
  for (const m of members) {
    if (!cutA && !m.wall.cutA && Math.hypot(a[0] - m.a[0], a[1] - m.a[1]) > t) return false;
    if (!cutB && !m.wall.cutB && Math.hypot(b[0] - m.b[0], b[1] - m.b[1]) > t) return false;
  }
  return true;
}

export class SeamRegistry {
  private readonly buckets = new Map<string, Set<Group>>();
  private readonly all = new Set<Group>();
  private readonly byMesh = new Map<string, Member[]>();
  private readonly nodes = new Map<string, FeatureNode>();
  /** Walls whose texture coordinates were rewritten from the unclipped wall. */
  patchedWalls = 0;
  /** Feature-row hash patches the union made (cumulative). */
  unifiedFeatures = 0;
  /** Union passes run (cumulative; at most one per frame in the backend). */
  unifyRuns = 0;
  /** Whether an add or remove changed what the union would find. */
  private stale = false;

  constructor(
    private readonly patch: PatchFn,
    private readonly patchHash?: HashPatchFn
  ) {}

  /** Number of walls known end to end (groups with both true ends). */
  get resolvedGroups(): number {
    let n = 0;
    for (const g of this.groups()) if (g.resolved) n++;
    return n;
  }

  private groups(): Iterable<Group> {
    return this.all;
  }

  /**
   * Register one mesh's boundary walls.
   *
   * @param vertices - the mesh's packed vertices (read for the copies; never retained)
   * @param driftUnits - extra matching tolerance, in tile units, for tiles
   *   whose bytes carry known vertex drift (maplibre-gl 6's re-encoded
   *   overzoom slices; see adapter.ts)
   * @param localHash - a feature row's own `i.feature` hash, or undefined to
   *   keep the row out of the union (a `promoteId` hash); omitted: no union
   */
  add(
    meshKey: string,
    tile: { z: number; x: number; y: number },
    extent: number,
    cuts: CutWall[],
    vertices: Uint8Array,
    driftUnits = 0,
    localHash?: (fidx: number) => number | undefined
  ): void {
    if (cuts.length === 0) return;
    const n = 2 ** tile.z;
    const world = (px: number, py: number): Vec => [(tile.x + px / extent) / n, (tile.y + py / extent) / n];
    // the generator rounds cut points to integer tile units: allow a few
    // units of drift at this tile's zoom (more where the bytes are known to drift)
    const tol = (3 + driftUnits) / (extent * n);
    const eps = 1e-6;
    const snap = (p: number) => (Math.abs(p) < eps ? 0 : Math.abs(p - extent) < eps ? extent : undefined);
    const edge = (px: number, py: number): [0 | 1, number] | undefined => {
      const sx = snap(px);
      if (sx !== undefined) return [0, (tile.x + sx / extent) / n];
      const sy = snap(py);
      return sy !== undefined ? [1, (tile.y + sy / extent) / n] : undefined;
    };
    const members: Member[] = [];
    for (const wall of cuts) {
      const a = world(wall.oax, wall.oay);
      const b = world(wall.obx, wall.oby);
      const d = sub(b, a);
      const len = Math.hypot(d[0], d[1]);
      if (len === 0) continue;
      const dir: Vec = [d[0] / len, d[1] / len];
      const A = world(wall.ax, wall.ay), B = world(wall.bx, wall.by);
      const edgeA = edge(wall.ax, wall.ay), edgeB = edge(wall.bx, wall.by);
      // the clipped ends on the square's edge: where the neighbours' copies cross it too
      const ends = [...(edgeA ? [A] : []), ...(edgeB ? [B] : [])];
      if (ends.length === 0) ends.push(A, B);
      const group = this.join(a, b, wall, dir, tol, ends);
      const member: Member = {
        meshKey,
        z: tile.z,
        wall,
        a,
        b,
        A,
        B,
        edgeA,
        edgeB,
        verts: vertices.slice(wall.vi * VERTEX_BYTES, (wall.vi + 4) * VERTEX_BYTES),
        patched: false,
        group,
      };
      group.members.add(member);
      this.register(group, dir, ends);
      members.push(member);
      if (localHash) {
        const k = nodeKey(meshKey, wall.fidx);
        if (!this.nodes.has(k)) {
          const local = localHash(wall.fidx);
          if (local !== undefined) {
            this.nodes.set(k, { meshKey, fidx: wall.fidx, local, key: wall.key, applied: local });
            this.stale = true;
          }
        }
      }
      this.settle(group, member);
    }
    const existing = this.byMesh.get(meshKey);
    this.byMesh.set(meshKey, existing ? existing.concat(members) : members);
  }

  /** The `i.feature` hash a mesh's feature row holds after the union (undefined: not on a seam). */
  featureHash(meshKey: string, fidx: number): number | undefined {
    return this.nodes.get(nodeKey(meshKey, fidx))?.applied;
  }

  /**
   * Re-run the union-find over every group, if an add or remove made it
   * stale, and report each feature row whose unified hash differs from what
   * its table holds. Returns whether it ran.
   */
  unify(): boolean {
    if (!this.stale) return false;
    this.stale = false;
    if (!this.patchHash) return false;
    this.unifyRuns++;
    const parent = new Map<string, string>();
    const find = (k: string): string => {
      let r = k;
      while (parent.get(r) !== r) r = parent.get(r)!;
      for (let c = k; c !== r; ) {
        const next = parent.get(c)!;
        parent.set(c, r);
        c = next;
      }
      return r;
    };
    for (const g of this.groups()) {
      // one chain per tile zoom: a z13 wall never joins z14 buildings (a
      // group's walls share a height and base: a podium never joins the
      // tower on its facade)
      const first = new Map<number, string>();
      for (const m of g.members) {
        const k = nodeKey(m.meshKey, m.wall.fidx);
        const node = this.nodes.get(k);
        if (!node) continue;
        if (!parent.has(k)) parent.set(k, k);
        const f = first.get(m.z);
        if (f === undefined) first.set(m.z, k);
        else {
          const a = find(f), b = find(k);
          if (a !== b) parent.set(b, a);
        }
      }
    }
    // Per building: the least corner over its pieces' own squares (the whole
    // building's), else — no piece has a vertex in its own square yet — the
    // least local hash.
    const root = (k: string) => (parent.has(k) ? find(k) : k);
    const best = new Map<string, { x: number; y: number; h: number; b: number; local: number }>();
    for (const [k, n] of this.nodes) {
      const r = root(k);
      const cur = best.get(r) ?? { x: Infinity, y: Infinity, h: n.key.h, b: n.key.b, local: Infinity };
      if (n.key.own) {
        cur.x = Math.min(cur.x, n.key.x);
        cur.y = Math.min(cur.y, n.key.y);
      }
      cur.local = Math.min(cur.local, n.local);
      best.set(r, cur);
    }
    const hashes = new Map<string, number>();
    for (const [r, c] of best) hashes.set(r, Number.isFinite(c.x) ? keyHash(c) : c.local);
    for (const [k, n] of this.nodes) {
      const hash = hashes.get(root(k))!;
      if (hash === n.applied) continue;
      this.unifiedFeatures++;
      n.applied = hash;
      this.patchHash(n.meshKey, n.fidx, hash);
    }
    return true;
  }

  /** Forget a mesh's walls (eviction / rebuild). */
  remove(meshKey: string): void {
    const members = this.byMesh.get(meshKey);
    if (!members) return;
    this.byMesh.delete(meshKey);
    const touched = new Set<Group>();
    for (const m of members) {
      const g = m.group;
      g.members.delete(m);
      if (g.members.size === 0) this.unregister(g);
      else touched.add(g);
      // the evicted tile's pieces no longer hold its neighbours' hashes together
      if (this.nodes.delete(nodeKey(meshKey, m.wall.fidx))) this.stale = true;
    }
    // the ends the remaining tiles see (a group that no longer sees both keeps its stitch)
    for (const g of touched) this.settle(g);
  }

  clear(): void {
    this.buckets.clear();
    this.all.clear();
    this.byMesh.clear();
    this.nodes.clear();
    this.stale = false;
  }

  /**
   * The stitched walls, for tests and debugging: per resolved group, each
   * member's texture-coordinate span and wall length after patching.
   */
  report(): Array<{ members: Array<{ meshKey: string; uA: number; uB: number; metres: number; patched: boolean }> }> {
    const out = [];
    for (const g of this.groups()) {
      if (!g.resolved) continue;
      out.push({
        members: [...g.members].map((m) => {
          const dv = new DataView(m.verts.buffer, m.verts.byteOffset, m.verts.byteLength);
          return {
            meshKey: m.meshKey,
            uA: dv.getUint16(VB.uv, true) / 65535,
            uB: dv.getUint16(VERTEX_BYTES + VB.uv, true) / 65535,
            metres: fromHalf(dv.getUint16(VB.facew, true)),
            patched: m.patched,
          };
        }),
      });
    }
    return out;
  }

  /** A wall's angle bin (0–359: walls just either side of due west are neighbours), and the grid cell of a point (mercator units). */
  private static bin(dir: Vec, offset = 0): number {
    return (((Math.round(Math.atan2(dir[1], dir[0]) / ANGLE_BIN) + offset) % 360) + 360) % 360;
  }
  private static cell(p: Vec): [number, number] {
    return [Math.floor(p[0] / CELL), Math.floor(p[1] / CELL)];
  }

  /** File `g` under the bucket of each of `ends` (with the wall's angle bin). */
  private register(g: Group, dir: Vec, ends: Vec[]): void {
    const ka = SeamRegistry.bin(dir);
    for (const p of ends) {
      const [cx, cy] = SeamRegistry.cell(p);
      const key = `${ka}:${cx}:${cy}`;
      if (g.buckets.has(key)) continue;
      g.buckets.add(key);
      let set = this.buckets.get(key);
      if (!set) {
        set = new Set();
        this.buckets.set(key, set);
      }
      set.add(g);
    }
  }

  private unregister(g: Group): void {
    for (const key of g.buckets) {
      const set = this.buckets.get(key);
      set?.delete(g);
      if (set && set.size === 0) this.buckets.delete(key);
    }
    g.buckets.clear();
    this.all.delete(g);
  }

  /**
   * Find (or create) the group this edge belongs to, merging groups it
   * bridges. Candidates come from the buckets around `ends`, the wall's
   * clipped ends on its tile square's edge (see {@link CELL}); a group is
   * the same wall when its height and base are the edge's, it lies on the
   * same line, overlaps the edge along it, and its members' true (uncut)
   * ends match the edge's.
   */
  private join(a: Vec, b: Vec, wall: CutWall, dir: Vec, tol: number, ends: Vec[]): Group {
    const { cutA, cutB, key } = wall;
    const found = new Set<Group>();
    const seen = new Set<Group>();
    for (const p of ends) {
      const [cx, cy] = SeamRegistry.cell(p);
      for (let da = -1; da <= 1; da++) {
        for (let dx = -1; dx <= 1; dx++) {
          for (let dy = -1; dy <= 1; dy++) {
            const set = this.buckets.get(`${SeamRegistry.bin(dir, da)}:${cx + dx}:${cy + dy}`);
            if (!set) continue;
            for (const g of set) {
              if (seen.has(g)) continue;
              seen.add(g);
              if (g.h !== key.h || g.b !== key.b || dot(g.dir, dir) < 0.9995) continue;
              const t = Math.max(tol, g.tol);
              // on the same line …
              if (Math.abs(cross(sub(a, g.origin), g.dir)) > t || Math.abs(cross(sub(b, g.origin), g.dir)) > t) continue;
              // … and overlapping along it (touching end-to-end is a different wall)
              const s0 = dot(sub(a, g.origin), g.dir), s1 = dot(sub(b, g.origin), g.dir);
              let lo = Infinity, hi = -Infinity;
              for (const m of g.members) {
                lo = Math.min(lo, dot(sub(m.a, g.origin), g.dir));
                hi = Math.max(hi, dot(sub(m.b, g.origin), g.dir));
              }
              if (Math.min(s1, hi) - Math.max(s0, lo) <= 2 * t) continue;
              // … and with the same true ends where both copies see one (a
              // different wall on the line — a neighbour's facade, a part
              // over its outline — ends elsewhere)
              if (endsAgree(g.members, a, b, cutA, cutB, t)) found.add(g);
            }
          }
        }
      }
    }
    // A wall cut at both ends can lie on two different walls at once (they
    // overlap along one line): it is either, so it joins neither — merged,
    // the two would stitch to each other's ends.
    const [first, ...others] = found;
    const ambiguous = others.some((o) =>
      [...o.members].some((m) => !endsAgree(first!.members, m.a, m.b, m.wall.cutA, m.wall.cutB, Math.max(o.tol, first!.tol)))
    );
    if (found.size === 0 || ambiguous) {
      const g: Group = { dir, origin: a, tol, members: new Set(), h: key.h, b: key.b, buckets: new Set(), resolved: false };
      this.all.add(g);
      return g;
    }
    const g = first, rest = others;
    for (const other of rest) {
      for (const m of other.members) {
        m.group = g!;
        g!.members.add(m);
      }
      const keys = [...other.buckets];
      this.unregister(other);
      for (const key of keys) {
        g!.buckets.add(key);
        let set = this.buckets.get(key);
        if (!set) {
          set = new Set();
          this.buckets.set(key, set);
        }
        set.add(g!);
      }
      g!.merged = true;
    }
    g!.tol = Math.max(g!.tol, tol);
    return g!;
  }

  /**
   * Recompute the group's true ends from its members (order-free: see the
   * module description). When they moved, re-patch every member; otherwise
   * patch only `fresh`, the member just added. A group that does not see
   * both ends keeps the stitch it had, if any.
   */
  private settle(g: Group, fresh?: Member): void {
    const starts: Vec[] = [];
    const ends: Vec[] = [];
    for (const m of g.members) {
      if (!m.wall.cutA) starts.push(m.a);
      if (!m.wall.cutB) ends.push(m.b);
    }
    const start = mean(starts), end = mean(ends);
    if (!start || !end || dot(sub(end, start), g.dir) <= 0) {
      if (g.resolved && fresh) this.patchMember(g, fresh);
      return;
    }
    const moved = !g.resolved || g.merged || !same(start, g.start!) || !same(end, g.end!);
    g.start = start;
    g.end = end;
    g.resolved = true;
    g.merged = false;
    if (moved) for (const m of g.members) this.patchMember(g, m);
    else if (fresh) this.patchMember(g, fresh);
  }

  private patchMember(g: Group, m: Member): void {
    const d = sub(g.end!, g.start!);
    const L = Math.hypot(d[0], d[1]);
    const dir: Vec = [d[0] / L, d[1] / L];
    // u where the stitched wall crosses a shared tile edge (exact on both
    // sides of the seam), else the endpoint's projection onto the wall
    // The slack is relative (2 %) or the group's matching tolerance,
    // whichever is larger — a short wall in drifting (re-encoded) tiles can
    // miss its true ends by more than 2 % of its length.
    const slack = Math.max(0.02, (2 * g.tol) / L);
    const at = (P: Vec, e: [0 | 1, number] | undefined): number => {
      const projected = dot(sub(P, g.start!), dir) / L;
      if (!e || Math.abs(d[e[0]]) < 1e-12) return projected;
      const crossing = (e[1] - g.start![e[0]]) / d[e[0]];
      // near-parallel to the edge, drift moves the crossing a long way: trust it
      // only when it agrees with the projection
      return Math.abs(crossing - projected) <= slack ? crossing : projected;
    };
    const uA = at(m.A, m.edgeA);
    const uB = at(m.B, m.edgeB);
    // a member that doesn't sit on the stitched wall is a grouping mistake:
    // leave its local parametrisation rather than draw it wrong.
    if (uA < -slack || uB > 1 + slack || uB < uA) return;
    const midLat = Math.atan(Math.sinh(Math.PI * (1 - (g.start![1] + g.end![1]))));
    const metres = L * EARTH_CIRCUMFERENCE * Math.cos(midLat);
    // vertex order per wall: A bottom, B bottom, B top, A top
    const u = [uA, uB, uB, uA];
    const v = [0, 0, 1, 1];
    const dv = new DataView(m.verts.buffer, m.verts.byteOffset, m.verts.byteLength);
    for (let k = 0; k < 4; k++) {
      writeUv(dv, k * VERTEX_BYTES, u[k]!, v[k]!);
      writeFacew(dv, k * VERTEX_BYTES, metres);
    }
    if (!m.patched) this.patchedWalls++;
    m.patched = true;
    this.patch(m.meshKey, m.wall.vi, m.verts);
  }
}
