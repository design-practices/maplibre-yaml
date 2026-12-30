/**
 * @file The contract matrix's runtime part — generated from contract-matrix.json; do not edit
 * @module @maplibre-yaml/effects
 *
 * @description
 * What the shared guard (backends/shared/guard.ts) reads from
 * `contract-matrix.json` (ml-3mwb.7 U6, KTD3): each cell's status and
 * maplibre-gl floor, for every kind with a built cell. Only those two
 * fields, so the matrix's bead ids, demo pages and notes reach no bundle
 * and no console warning. `tests/guard.test.ts` keeps this file equal to
 * the matrix; `CONTRACT_MATRIX_WRITE=1 pnpm --filter @maplibre-yaml/effects
 * test tests/guard.test.ts` rewrites it after the JSON changes.
 *
 * @internal
 */

/** Kind → projection → the cell's status and the lowest maplibre-gl it runs on. @internal */
export const CONTRACT_MATRIX_RUNTIME = {
  wall: {
    mercator: { status: "built", floor: "5.0.0" },
    globe: { status: "built", floor: "5.24.0" },
    terrain: { status: "pending", floor: "6.23.0" },
  },
  roof: {
    mercator: { status: "built", floor: "5.0.0" },
    globe: { status: "built", floor: "5.24.0" },
    terrain: { status: "pending", floor: "6.23.0" },
  },
  fill: {
    mercator: { status: "built", floor: "5.0.0" },
    globe: { status: "built", floor: "5.24.0" },
    terrain: { status: "pending", floor: "6.23.0" },
  },
  line: {
    mercator: { status: "built", floor: "5.0.0" },
    globe: { status: "built", floor: "5.24.0" },
    terrain: { status: "pending", floor: "6.23.0" },
  },
  frame: {
    mercator: { status: "built", floor: "5.0.0" },
    globe: { status: "built", floor: "5.24.0" },
    terrain: { status: "pending", floor: "6.23.0" },
  },
  tiles: {
    mercator: { status: "built", floor: "5.24.0" },
    globe: { status: "built", floor: "5.24.0" },
    terrain: { status: "pending", floor: "6.23.0" },
  },
} as const;
