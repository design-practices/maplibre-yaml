/**
 * @file The cloud reader host interfaces, as the runtime imports them (ADR-002: host interfaces inverted)
 * @module @maplibre-yaml/core/renderer/cloud-host
 *
 * @description
 * What the FlatGeobuf, GeoParquet, COG and PMTiles reader chunks need from
 * their host is declared by the readers, in formats/cloud-host.ts: the
 * plugin defines its options and callback types, the runtime implements
 * them (`cloudHost` in renderer/cloud-sources.ts, `cogHost` in
 * formats/cog-protocol.ts, `pmtilesHost` in formats/pmtiles.ts). This module
 * re-exports those types so the runtime's import path and the public
 * re-exports in index.ts stay as they were. Runtime code imports from here;
 * formats code imports from ../formats/cloud-host.
 *
 * Types only: importing this module never brings code with it.
 */

export type {
  ColumnChoice,
  SizeLimits,
  StartedOpen,
  StartedTail,
  FlatGeobufCallbacks,
  FormatLoader,
  CloudHttp,
  CloudHost,
  CogHost,
  PmtilesHost,
} from "../formats/cloud-host";
