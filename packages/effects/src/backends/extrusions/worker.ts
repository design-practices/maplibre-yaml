/**
 * @file The mesh worker (bundled to dist/mesh-worker.js, alias dist/extrusions-worker.js)
 * @module @maplibre-yaml/effects/backends/extrusions
 *
 * @description
 * Receives a copy of a tile's raw bytes plus the static layer's filter (and,
 * for extrusions, height/base expressions), builds the mesh off the main
 * thread, and transfers the typed arrays back. No network access: the bytes
 * are MapLibre's own.
 *
 * One worker for every backend (ml-3mwb U10, KTD14), dispatching on the
 * request's `kind`: absent = an extrusion mesh (the pre-U10 protocol),
 * `"fill"` = a fill mesh (backends/fills/mesh-build.ts). Every reply echoes
 * the request's `kind`, so the pool can tell a stale worker file (one that
 * ignores `kind`) from this one.
 */

import { buildTileMesh, type BuildInput } from "./mesh-build";
import { buildFillMesh, type FillBuildInput } from "../fills/mesh-build";

type Request = ((BuildInput & { kind?: undefined }) | FillBuildInput) & { id: number };

const scope = self as unknown as {
  onmessage: ((e: MessageEvent<Request>) => void) | null;
  postMessage(message: unknown, transfer?: Transferable[]): void;
};

scope.onmessage = (e) => {
  const { id, ...input } = e.data;
  const kind = input.kind;
  try {
    const t0 = performance.now();
    if (input.kind === "fill") {
      const mesh = buildFillMesh(input);
      const ms = performance.now() - t0;
      if (mesh) scope.postMessage({ id, kind, mesh, ms }, [mesh.vertices.buffer, mesh.indices.buffer]);
      else scope.postMessage({ id, kind, mesh: null, ms });
      return;
    }
    const mesh = buildTileMesh(input);
    const ms = performance.now() - t0;
    if (mesh) {
      scope.postMessage({ id, kind, mesh, ms }, [mesh.vertices.buffer, mesh.indices.buffer, mesh.cuts.buffer, mesh.table.buffer]);
    } else {
      scope.postMessage({ id, kind, mesh: null, ms });
    }
  } catch (err) {
    scope.postMessage({ id, kind, error: err instanceof Error ? err.message : String(err) });
  }
};
