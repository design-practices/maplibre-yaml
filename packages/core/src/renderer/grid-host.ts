/**
 * @file The grid reader host interfaces and the decoded field, as the runtime imports them (ADR-002: host interfaces inverted)
 * @module @maplibre-yaml/core/renderer/grid-host
 *
 * @description
 * What the grid chunk needs from its host, and the field it hands back, are
 * declared by the reader in formats/grid-host.ts; the runtime implements
 * the host (`gridHost` in renderer/grid-sources.ts). This module re-exports
 * those types so the runtime's import path, the components' and the public
 * re-exports in index.ts stay as they were. Runtime code imports from here;
 * formats code imports from ../formats/grid-host.
 *
 * Types only: importing this module never brings code with it.
 */

export type {
  GridPosition,
  GridGeometry,
  VectorSample,
  GridFieldBase,
  ScalarGridField,
  VectorGridField,
  GridField,
  GridLimits,
  GridHost,
  GridLoadHost,
} from "../formats/grid-host";
