/**
 * @file The STAC resolver host interface, as the runtime imports it (ADR-002: host interfaces inverted)
 * @module @maplibre-yaml/core/renderer/stac-host
 *
 * @description
 * What the STAC chunk needs from its host is declared by the resolver in
 * formats/stac-host.ts; `resolveStacSources` (data/resolve-stac.ts) builds
 * the host from its options, and the CLI passes its own `fetchJson`. This
 * module re-exports those types so the public re-exports in index.ts stay
 * as they were. Formats code imports from ../formats/stac-host.
 *
 * Types only: importing this module never brings code with it.
 */

export type { StacLimits, StacHost } from "../formats/stac-host";
