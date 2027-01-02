/**
 * The future `@nolli/runtime` package's public surface, as an internal entry
 * inside core (ADR-002 migration sketch step 6, bead ml-0vdf.23). Not
 * published. `<ml-map>` and `<ml-scrollytelling>`, the renderer,
 * interactions, data loading, live documents, UI.
 *
 * What is here: the root entry's (`src/index.ts`) exports whose source module
 * the package map (scripts/lib/adr-002-package-map.mjs) sends to the runtime,
 * plus the `components` and `scrollytelling` subpaths. The runtime depends on
 * the document package, so its graph may reach document files (and this
 * entry may import `./document`); the formats plugin only through a dynamic
 * `import()`. `scripts/adr-002-entry-graphs.mjs` checks that against
 * `entries/allowlist.json`; `build:entries` builds it with every document
 * and formats file external.
 *
 * Core's reader registration (`src/formats/register-reader.ts`, which the
 * root entry imports for its side effect) is the formats plugin's, so it is
 * in `entries/formats.ts`, not here.
 */

// The runtime's extension slots (`extras`, `messages`), registered at import.
import "../src/runtime-extensions-eager";

export * from "../src/renderer";
export * from "../src/interactions";
export * from "../src/data";
export * from "../src/ui";
export * from "../src/components";
export * from "../src/scrollytelling";

export { EventEmitter } from "../src/utils/event-emitter";
export type { EventHandler } from "../src/utils/event-emitter";

// Thin async wrappers over the on-demand readers, and the COG runtime probe
export { decodeFlatGeobuf, decodeGeoParquet, readFlatGeobufFacts, readGeoParquetFacts } from "../src/renderer/cloud-sources";
export type { AsyncBuffer, FlatGeobufFacts, GeoParquetFacts, GeoParquetLevelFacts } from "../src/renderer/cloud-sources";
export { cogRuntimeDraws } from "../src/formats/cog-runtime";
