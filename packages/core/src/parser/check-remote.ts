/**
 * @file `checkRemote(document, reader)`: the checked phase of validation (RFC 2026-12-28-003 §4c as amended; ml-0vdf.9 U4)
 * @module @maplibre-yaml/core/parser/check-remote
 *
 * @description
 * **Experimental** (0.13; exported on the provisional answer to question 3
 * of the reader plan's §7, `docs/plans/2027-01-01-001-reader-interface-plan.md`).
 *
 * Validation has two phases. The offline one is the parser
 * (`parseDocumentText`): network-free, always run. This is the other: the
 * checks that need a file's bytes or a catalog's JSON, run on a document
 * the parser accepted, through a {@link Reader} the caller supplies (the
 * CLI's, a page's, an editor's). It never fetches anything itself, and it
 * answers in the parser's shapes: errors are `ParseError`s, warnings and
 * notes `ValidationWarning`s, each with the {@link RemoteCheck} that found it.
 *
 * | Check | Reads | Reports |
 * | --- | --- | --- |
 * | `stac` | each `stac:` source's catalog, walked to its asset | error at the `stac` key, in the resolver's words (what `mlym validate --resolve` has said since 0.10) |
 * | `pmtiles` | each PMTiles archive's header | error when the header can't be read; with `maplibreVersion`, MLT tiles below maplibre-gl 6 (warning, the map's notice, loaded from the reader chunk) or below the int64 floor (note) |
 * | `cog` | each COG's TIFF header | error when it can't be read, has no map coordinates, is mislabelled or rotated; warning when it isn't cloud-optimized (the map's words) |
 * | `columns` | each GeoParquet file's footer | warning for a `columns:` entry the file doesn't have |
 * | `grid` | each `type: grid` file, decoded | error when it doesn't decode as the document describes it (geometry, bands, encoding), in the grid reader's words |
 *
 * A caller picks the checks it runs (`checks`, default all): `mlym
 * validate` runs `stac` only, and only with `--resolve`, as before.
 * Without a reader, each selected check that the document gives something
 * to check reports one note, "not checked: no reader", at the first place
 * it would have looked, so an integration that cannot fetch is honest
 * rather than silent; a reader check never fails the document.
 *
 * Document side (scripts/lib/adr-002-package-map.mjs): it knows the
 * document and the words; the reader knows the formats and the network.
 */

import { sitesOf, isV2, isObj } from "../data/stac-sites";
import { MLT_INT64_RUNTIME_FLOOR, meetsVersion } from "../capabilities";
import { formatOfSource, stripScheme, type CloudFormat } from "../formats/detect";
import type { FormatFailure } from "../formats/errors";
import type { Probe, Reader, StacLimits } from "../formats/reader";
import { describeCogFailure } from "../formats/wording/cog";
import { MLT_TILES_DOCS } from "../formats/wording/mlt-docs";
// The map's MLT notice, worded in the reader chunk (formats/lib/pmtiles) and loaded from it, as the
// map loads it: the one formats import here, until the reader wording moves to this side (reader U5).
import { mltNotice } from "../formats/pmtiles";
import { sourcesOf } from "./sources-of";
import type { ValidationWarning } from "./validation-utils";
import type { ParseError } from "./yaml-parser";

type Obj = Record<string, unknown>;
type Path = (string | number)[];

/**
 * The checks that need bytes, by what they read.
 *
 * @experimental
 */
export const REMOTE_CHECKS = ["stac", "pmtiles", "cog", "columns", "grid"] as const;

/** @experimental */
export type RemoteCheck = (typeof REMOTE_CHECKS)[number];

/**
 * What {@link checkRemote} takes beside the document and the reader.
 *
 * @experimental
 */
export interface CheckRemoteOptions {
  /** The checks to run (default: every one in {@link REMOTE_CHECKS}). */
  checks?: readonly RemoteCheck[] | undefined;
  /** What a relative file URL and `stac:` href resolve against (absent: the reader's transport decides). */
  baseUrl?: string | undefined;
  /**
   * The maplibre-gl version the map will run on. Given, the `pmtiles` check
   * says when its tiles are MLT that version can't draw; absent, it doesn't.
   */
  maplibreVersion?: string | undefined;
  /** Aborts every read still running; the call then rejects with the reason. */
  signal?: AbortSignal | undefined;
  /** The STAC walk's caps (default: the reader's, with a 20 s timeout per source, as `resolveStacSources`). */
  stacLimits?: Partial<StacLimits> | undefined;
  /** Reads at a time (default 4). */
  concurrency?: number | undefined;
}

/** An error {@link checkRemote} found: the parser's `ParseError`, and the check. @experimental */
export type RemoteCheckError = ParseError & { check: RemoteCheck };

/**
 * A warning or note {@link checkRemote} found: the parser's
 * `ValidationWarning`, and the check. A note (`kind: "note"`) is
 * information: "not checked: no reader", or a fact the header can't settle.
 *
 * @experimental
 */
export type RemoteCheckWarning = ValidationWarning & { check: RemoteCheck };

/** What {@link checkRemote} returns, in the document's order. @experimental */
export interface RemoteCheckResult {
  errors: RemoteCheckError[];
  warnings: RemoteCheckWarning[];
}

/** The words for a check the caller could not run. */
export const NOT_CHECKED_NO_READER = "not checked: no reader";

/** One thing to read: where it is reported, and the read. */
interface Target {
  check: RemoteCheck;
  /** Where a failure to read it is reported (and the no-reader note). */
  path: string;
  run(reader: Reader): Promise<Finding[]>;
}

type Finding = { error: string; path?: string } | { warning: string; path?: string; note?: true };

const pathOf = (path: Path) => path.join(".");

/** What a reader threw, as one line. */
const wordsOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Where a `stac:` sits, as `mlym validate --resolve` has always reported it
 * (the CLI's `stacSourcePath`): `sources.<id>.stac`, or the inline source's
 * `layers.<i>.source.stac`; under `style.` and `runtime.stac` in format v2.
 */
function stacPath(doc: Obj, sourceId: string, layerId: string | undefined): string {
  const v2 = isV2(doc);
  const root = (v2 ? doc["style"] : doc) as Obj;
  const prefix = v2 ? "style." : "";
  const stacKey = (source: unknown) => (isObj(source) && isObj(source["runtime"]) && source["runtime"]["stac"] !== undefined ? "runtime.stac" : "stac");
  const layers = root["layers"];
  if (layerId !== undefined && Array.isArray(layers)) {
    const index = layers.findIndex((layer) => isObj(layer) && layer["id"] === layerId);
    const layer = layers[index];
    if (isObj(layer) && isObj(layer["source"])) return `${prefix}layers.${index}.source.${stacKey(layer["source"])}`;
  }
  const sources = isObj(root["sources"]) ? root["sources"] : {};
  return `${prefix}sources.${sourceId}.${stacKey(sources[sourceId])}`;
}

/** What the header can't settle below the int64 floor: whether the MLT tiles have 64-bit integer columns. */
function mltInt64Note(archive: string, runtime: string): string {
  return (
    `\`${archive}\` holds MLT tiles; maplibre-gl draws their 64-bit integer columns from version 6.21, and this ` +
    `map runs ${runtime}. If the archive has such columns, use maplibre-gl 6.21 or later, write those columns as ` +
    `doubles or strings, or build MVT tiles. More: ${MLT_TILES_DOCS}`
  );
}

/** What a COG's header says that the map would refuse or warn about (the map's preflight, formats/lib/cog-reader). */
function cogFindings(url: string, probe: Probe): Finding[] {
  const header = (isObj(probe.header) ? probe.header : {}) as {
    crs?: string;
    webMercator?: boolean;
    mislabelled?: true;
    rotated?: boolean;
    datum?: string;
  };
  const failure = (extra: Partial<FormatFailure>) =>
    describeCogFailure({ code: "crs", format: "cog", url, ...extra } as FormatFailure) ?? "";
  // Projected files are drawn through the projection chunk, which only the map loads: not judged here.
  if (header.crs === undefined && !header.webMercator) return [{ error: failure({}) }];
  if (header.mislabelled) return [{ error: failure({ crs: header.crs, mislabelled: true }) }];
  if (header.rotated) return [{ error: failure({ ...(header.crs ? { crs: header.crs } : {}), method: "a rotated pixel grid" }) }];
  if (probe.cloudOptimized === false) {
    return [{ warning: describeCogFailure({ code: "not-cloud-optimized", format: "cog", url }) ?? "" }];
  }
  return [];
}

/** What to read for each selected check, in the document's order. */
function targetsOf(document: unknown, options: CheckRemoteOptions): Target[] {
  if (!isObj(document)) return [];
  const checks = new Set<RemoteCheck>(options.checks ?? REMOTE_CHECKS);
  const targets: Target[] = [];
  const absolute = (url: string) => {
    const bare = stripScheme(url);
    if (options.baseUrl === undefined) return bare;
    try {
      return new URL(bare, options.baseUrl).href;
    } catch {
      return bare;
    }
  };
  const signal = options.signal ? { signal: options.signal } : {};

  if (checks.has("stac")) {
    const limits = { timeoutMs: 20_000, ...options.stacLimits };
    for (const { sourceId, layerId, spec, type } of sitesOf(document)) {
      targets.push({
        check: "stac",
        path: stacPath(document, sourceId, layerId),
        run: async (reader) => {
          await reader.resolveStac(spec, {
            sourceType: type,
            limits,
            ...(options.baseUrl !== undefined ? { base: options.baseUrl } : {}),
            ...signal,
          });
          return [];
        },
      });
    }
  }

  const version = isV2(document) ? 2 : 1;
  for (const { source, path, runtime } of sourcesOf(document, version)) {
    const type = source["type"];
    const url = source["url"];
    if (typeof url !== "string" || url === "") continue;
    const format: CloudFormat | undefined = formatOfSource(source);
    const urlPath = pathOf([...path, "url"]);
    const file = absolute(url);
    const probe = (reader: Reader, as: CloudFormat) => reader.probe(file, { format: as, ...(typeof type === "string" ? { type } : {}) });

    if (format === "pmtiles" && checks.has("pmtiles")) {
      targets.push({
        check: "pmtiles",
        path: urlPath,
        run: async (reader) => {
          const { encoding } = await probe(reader, "pmtiles");
          const runtime = options.maplibreVersion;
          if (encoding !== "mlt" || runtime === undefined) return [];
          if (!meetsVersion(runtime, "6.0.0")) {
            // The chunk loaded for the probe; its notice is the map's, word for word.
            return [{ warning: (await mltNotice(file, runtime)) ?? `\`${file}\` holds MLT tiles, which maplibre-gl ${runtime} can't draw.` }];
          }
          if (!meetsVersion(runtime, MLT_INT64_RUNTIME_FLOOR)) return [{ warning: mltInt64Note(file, runtime), note: true }];
          return [];
        },
      });
    }

    if (format === "cog" && (type === "raster" || type === "raster-dem") && checks.has("cog")) {
      targets.push({ check: "cog", path: urlPath, run: async (reader) => cogFindings(file, await probe(reader, "cog")) });
    }

    if (format === "geoparquet" && checks.has("columns")) {
      // `columns:` flat (v1) or under `runtime:` (v2); only a list names columns the file must have.
      const key = source["columns"] !== undefined ? [...path, "columns"] : [...path, "runtime", "columns"];
      const listed = source["columns"] ?? runtime["columns"];
      if (Array.isArray(listed) && listed.some((c) => typeof c === "string")) {
        targets.push({
          check: "columns",
          path: pathOf(key),
          run: async (reader) => {
            const { columns } = await probe(reader, "geoparquet");
            if (!columns) return [];
            const has = new Set(columns);
            const out: Finding[] = [];
            listed.forEach((name, i) => {
              if (typeof name !== "string" || has.has(name)) return;
              out.push({
                warning: `"${name}" is not a column of \`${file}\`, so columns: reads nothing for it; its columns are: ${columns.join(", ")}.`,
                path: pathOf([...key, i]),
              });
            });
            return out;
          },
        });
      }
    }

    if (type === "grid" && checks.has("grid")) {
      targets.push({
        check: "grid",
        path: urlPath,
        run: async (reader) => {
          // The runtime passes the whole source as the spec; the reader reads the decode keys from it.
          await reader.decodeGrid(file, { spec: source as never, ...signal });
          return [];
        },
      });
    }
  }
  return targets;
}

/**
 * The checked phase of validation: read what the document names, through
 * `reader`, and compare it with what the document says (see the file note
 * for what each check reads and reports). Run it on a document the parser
 * accepted (`parseDocumentText(...).result.data`).
 *
 * Without a reader, each selected check that has something to read in the
 * document reports one note, {@link NOT_CHECKED_NO_READER}, at the first
 * place it would have read; nothing is fetched.
 *
 * @param document - The parsed map or story document (v1 or v2).
 * @param reader - A reader on the caller's transport (`plugin("reader")?.impl.createReader(transport)`), or `undefined`.
 * @param options - Which checks, the base URL, the map's maplibre-gl version, the signal.
 * @returns Errors and warnings in the parser's shapes, in the document's order.
 * @throws The abort reason when `options.signal` aborts; every other failure is a diagnostic.
 *
 * @experimental
 */
export async function checkRemote(
  document: unknown,
  reader: Reader | undefined,
  options: CheckRemoteOptions = {}
): Promise<RemoteCheckResult> {
  const result: RemoteCheckResult = { errors: [], warnings: [] };
  const targets = targetsOf(document, options);
  if (!reader) {
    const noted = new Set<RemoteCheck>();
    for (const { check, path } of targets) {
      if (noted.has(check)) continue;
      noted.add(check);
      result.warnings.push({ check, path, message: NOT_CHECKED_NO_READER, kind: "note" });
    }
    return result;
  }
  const { signal } = options;
  const found: Finding[][] = new Array(targets.length);
  let next = 0;
  const worker = async () => {
    for (let i: number; (i = next++) < targets.length; ) {
      const target = targets[i]!;
      try {
        found[i] = (await target.run(reader)).map((f) => ({ ...f, path: f.path ?? target.path }));
      } catch (error) {
        if (signal?.aborted) throw (signal as { reason?: unknown }).reason ?? error;
        found[i] = [{ error: wordsOf(error), path: target.path }];
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(Math.max(1, options.concurrency ?? 4), targets.length) }, worker));
  found.forEach((findings, i) => {
    const { check } = targets[i]!;
    for (const f of findings) {
      const path = f.path!;
      if ("error" in f) result.errors.push({ check, path, message: f.error });
      else result.warnings.push({ check, path, message: f.warning, ...(f.note ? { kind: "note" as const } : {}) });
    }
  });
  return result;
}
