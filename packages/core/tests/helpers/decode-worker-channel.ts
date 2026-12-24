/**
 * Vitest setup for the decode-worker parity project
 * (vitest.config.decode-worker.ts, ml-37r.18 U4): every FlatGeobuf and
 * GeoParquet read the reader suites make goes through the decode worker's
 * protocol — its worker half on this thread, over a `MessageChannel`, so
 * every argument, result, transfer and error crosses the same structured
 * clone a worker's would. The suites' own expectations, unchanged, are the
 * parity check: what the worker gives is what the page gives.
 *
 * A suite that reads lon/lat files by range must actually have used the
 * worker (or the run proves nothing): checked after its last test.
 */
import { afterAll, expect } from "vitest";
import { decodeWorkerStats } from "../../src/formats/lib/decode-worker";

(globalThis as { __MAPLIBRE_YAML_DECODE_WORKER__?: unknown }).__MAPLIBRE_YAML_DECODE_WORKER__ = "channel";

/** The suites whose reads must reach the worker. */
const MUST_USE_THE_WORKER = /tests\/formats\/(flatgeobuf|geoparquet|whole-file-guard)\.test\.ts$/;

afterAll(() => {
  const file = expect.getState().testPath ?? "";
  if (MUST_USE_THE_WORKER.test(file.split("\\").join("/"))) {
    expect(decodeWorkerStats.jobs, `${file} never read through the decode worker`).toBeGreaterThan(0);
  }
});
