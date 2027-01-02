/**
 * The future formats plugin's public surface (`maplibre-gl-*` after the
 * geomatico answer), as an internal entry inside core (ADR-002 migration
 * sketch step 6, bead ml-0vdf.23). Not published.
 *
 * What is here: the reader plugin and its registration in the slot, and the
 * root entry's (`src/index.ts`) exports whose source module the package map
 * (scripts/lib/adr-002-package-map.mjs) sends to formats. It imports neither
 * `./document` nor `./runtime`, and its graph must stay in formats files:
 * every edge to a document or runtime file is a knot, listed in
 * `entries/allowlist.json` by `scripts/adr-002-entry-graphs.mjs`.
 */

// The reader plugin, and core's registration of it under the slot's `reader` kind
export { formatsReader, CORE_READER, hostReader, prepareStac } from "../src/formats/register-reader";

// Decoders and header reads tooling calls directly
export { decodeGrid } from "../src/formats/grid";
export type { GridField, ScalarGridField, VectorGridField, GridPosition, VectorSample, GridGeometry } from "../src/formats/grid-host";
export { readCogHeader } from "../src/formats/cog-header";
export type { CogHeader } from "../src/formats/cog-header";

// STAC resolution
export { hasStacSources, resolveStacSources } from "../src/data/resolve-stac";
export type { StacResolveOptions, StacResolveResult, StacResolvedSource, StacResolveFailure } from "../src/data/resolve-stac";
export type { StacHost, StacLimits } from "../src/formats/stac-host";
export type { StacResolution, StacSpec, StacSourceType, StacFormat } from "../src/formats/lib/stac";
