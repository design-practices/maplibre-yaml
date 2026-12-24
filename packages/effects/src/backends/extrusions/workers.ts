/**
 * @file The shared mesh-worker pool, typed for extrusion builds
 * @module @maplibre-yaml/effects/backends/extrusions
 *
 * @description
 * The pool moved to `backends/shared/workers.ts` (ml-3mwb U10, KTD14): one
 * pool and one worker script serve every backend, dispatching on the
 * request's `kind`. A request without a `kind` is an extrusion build, so
 * this facade only fixes the pool's types to the extrusions mesh.
 */
import {
  acquirePool as acquireShared,
  releasePool,
  WorkerUnavailableError,
  type MeshWorkerPool as SharedPool,
} from "../shared/workers";
import type { BuildInput, MeshData } from "./mesh-build";

export { releasePool, WorkerUnavailableError };

export interface BuildResult {
  mesh: MeshData | null;
  ms: number;
}

/** The shared pool, building extrusion meshes. */
export type MeshWorkerPool = SharedPool<BuildInput, MeshData>;

/** Acquire the shared pool (created on first use). */
export const acquirePool = (url: string | URL | undefined): MeshWorkerPool =>
  acquireShared<BuildInput, MeshData>(url);
