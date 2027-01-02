/**
 * Type-level checks of the reader contract (formats/reader.ts; ml-0vdf.9 U1),
 * compiled by `tsc` from tests/formats/reader-types.test.ts — never run.
 * Every `expectTypeOf` line is a compile error when it fails; the
 * `@ts-expect-error` lines prove the checker is live (they fail when the
 * line they mark compiles).
 *
 * What it pins:
 *  1. The Transport's ranged reads are the existing public `AsyncBuffer`
 *     (formats/lib/cloud-reader.ts, hyparquet's shape), and the CLI's file
 *     and URL buffers satisfy it without a cast.
 *  2. The runtime code list equals the `FormatFailureCode` union.
 *  3. Every contract type the formats side also declares is the same type,
 *     member for member (the plugin keeps a copy after the split).
 *  4. A `reader` registration fits the plugin slot at `READER_PROTOCOL`.
 *  5. The two transports (U2) are `Transport`s without a cast: the
 *     runtime's (renderer/transport.ts) and the CLI's (lib/transport.ts),
 *     which declares its type as an extension of core's exported
 *     `Transport` (structurally, before U6).
 *  6. A basemap is read through a Transport's `fetchJson` (U6): both
 *     transports are `BasemapTransport`s, and `resolveBasemap` still takes
 *     the deprecated `BasemapFetcher` function.
 */
import { expectTypeOf } from "vitest";
import type { AsyncBuffer as HyparquetAsyncBuffer } from "hyparquet";
import type { AsyncBuffer as ChunkAsyncBuffer } from "../../../src/formats/lib/cloud-reader";
import type {
  ColumnChoice as HostColumnChoice,
  FlatGeobufCallbacks as HostFlatGeobufCallbacks,
  SizeLimits as HostSizeLimits,
} from "../../../src/formats/cloud-host";
import type {
  GridField as HostGridField,
  GridFieldBase as HostGridFieldBase,
  GridGeometry as HostGridGeometry,
  GridLimits as HostGridLimits,
  GridPosition as HostGridPosition,
  ScalarGridField as HostScalarGridField,
  VectorGridField as HostVectorGridField,
  VectorSample as HostVectorSample,
} from "../../../src/formats/grid-host";
import type { StacLimits as HostStacLimits } from "../../../src/formats/stac-host";
import type {
  StacFormat as ChunkStacFormat,
  StacResolution as ChunkStacResolution,
  StacSourceType as ChunkStacSourceType,
  StacSpec as ChunkStacSpec,
} from "../../../src/formats/lib/stac";
import type { FormatFailureCode } from "../../../src/formats/errors";
import { READER_PROTOCOL, type Registered } from "../../../src/plugins";
import { openFileBuffer, openUrlBuffer, type FileBuffer } from "../../../../cli/src/lib/file-buffer";
import { createNodeTransport, nodeTransport } from "../../../../cli/src/lib/transport";
import { createRuntimeTransport } from "../../../src/renderer/transport";
import { resolveBasemap, type BasemapFetcher, type BasemapTransport } from "../../../src/emitter/basemap";
import {
  FORMAT_FAILURE_CODES,
  type AsyncBuffer,
  type ColumnChoice,
  type GridField,
  type GridFieldBase,
  type GridGeometry,
  type GridLimits,
  type GridPosition,
  type ReadCallbacks,
  type ReaderPlugin,
  type ScalarGridField,
  type SizeLimits,
  type StacFormat,
  type StacLimits,
  type StacRef,
  type StacResolution,
  type StacSourceType,
  type Transport,
  type VectorGridField,
  type VectorSample,
} from "../../../src/formats/reader";

// 1. Ranged reads are the existing public shape, and the CLI's buffers are one.
expectTypeOf<AsyncBuffer>().toEqualTypeOf<ChunkAsyncBuffer>();
expectTypeOf<AsyncBuffer>().toEqualTypeOf<HyparquetAsyncBuffer>();
expectTypeOf<FileBuffer>().toMatchTypeOf<AsyncBuffer>();
expectTypeOf<Awaited<ReturnType<typeof openUrlBuffer>>>().toMatchTypeOf<AsyncBuffer>();
// The CLI's openers are assignable to `Transport.open` as they stand: no
// wrapper, no cast. (At the type level: the CLI's transport, U2, still has to
// dispatch a `file:` URL to openFileBuffer, which takes a path and no signal.)
const openUrl: Transport["open"] = openUrlBuffer;
const openFile: Transport["open"] = openFileBuffer;
void openUrl;
void openFile;
// The checker is live: a buffer without a size is not an AsyncBuffer.
// @ts-expect-error byteLength is required
expectTypeOf<{ slice(start: number, end?: number): Promise<ArrayBuffer> }>().toMatchTypeOf<AsyncBuffer>();

// 2. The code list is the union, both ways.
expectTypeOf<(typeof FORMAT_FAILURE_CODES)[number]>().toEqualTypeOf<FormatFailureCode>();
// @ts-expect-error a code the union lacks
expectTypeOf<"bogus">().toMatchTypeOf<(typeof FORMAT_FAILURE_CODES)[number]>();

// 3. The formats side's declarations and the document side's are the same types.
expectTypeOf<ColumnChoice>().toEqualTypeOf<HostColumnChoice>();
expectTypeOf<SizeLimits>().toEqualTypeOf<HostSizeLimits>();
expectTypeOf<ReadCallbacks>().toEqualTypeOf<Omit<HostFlatGeobufCallbacks, "onData" | "onError">>();
expectTypeOf<StacLimits>().toEqualTypeOf<HostStacLimits>();
expectTypeOf<StacSourceType>().toEqualTypeOf<ChunkStacSourceType>();
expectTypeOf<StacFormat>().toEqualTypeOf<ChunkStacFormat>();
expectTypeOf<StacRef>().toEqualTypeOf<ChunkStacSpec>();
expectTypeOf<StacResolution>().toEqualTypeOf<ChunkStacResolution>();
expectTypeOf<GridLimits>().toEqualTypeOf<HostGridLimits>();
expectTypeOf<GridPosition>().toEqualTypeOf<HostGridPosition>();
expectTypeOf<GridGeometry>().toEqualTypeOf<HostGridGeometry>();
expectTypeOf<VectorSample>().toEqualTypeOf<HostVectorSample>();
expectTypeOf<GridFieldBase>().toEqualTypeOf<HostGridFieldBase>();
expectTypeOf<ScalarGridField>().toEqualTypeOf<HostScalarGridField>();
expectTypeOf<VectorGridField>().toEqualTypeOf<HostVectorGridField>();
expectTypeOf<GridField>().toEqualTypeOf<HostGridField>();

// 4. A reader registration, as the formats plugin will write it.
declare const plugin: ReaderPlugin;
const registration: Registered<ReaderPlugin> = {
  kind: "reader",
  protocol: READER_PROTOCOL,
  name: "@maplibre-yaml/formats",
  version: "0.0.0",
  documentVersions: { min: 1 },
  impl: plugin,
};
void registration;

// 5. The two transports, as built: no cast, no wrapper.
const runtimeTransport: Transport = createRuntimeTransport({ baseUrl: "https://example.org/" });
const cliTransport: Transport = createNodeTransport({ timeoutMs: 1000 });
const cliShared: Transport = nodeTransport;
void runtimeTransport;
void cliTransport;
void cliShared;
// The checker is live: a transport without the policy is not a Transport.
// @ts-expect-error allowsUrl is required
const partial: Transport = { ...createRuntimeTransport(), allowsUrl: undefined };
void partial;

// 6. A basemap is read through a Transport's `fetchJson` (U6): both transports
// fit `resolveBasemap`'s parameter as they stand, and the function form it
// took before (`BasemapFetcher`, deprecated) still does.
const runtimeBasemap: BasemapTransport = runtimeTransport;
const cliBasemap: BasemapTransport = cliTransport;
void runtimeBasemap;
void cliBasemap;
expectTypeOf<BasemapTransport>().toEqualTypeOf<Pick<Transport, "fetchJson">>();
expectTypeOf<BasemapFetcher>().toMatchTypeOf<Parameters<typeof resolveBasemap>[1]>();
expectTypeOf<BasemapTransport>().toMatchTypeOf<Parameters<typeof resolveBasemap>[1]>();
// The checker is live: a transport without `fetchJson` is not one.
// @ts-expect-error fetchJson is required
const noJson: BasemapTransport = { fetchWhole: runtimeTransport.fetchWhole };
void noJson;
