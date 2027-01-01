/**
 * @file Configuration validator
 */

import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'pathe';
import {
  bigIntegerWarnings,
  checkRemote,
  parseDocumentText,
  plugin,
  stripBom,
  type DocumentFormat,
  type DocumentTextResult,
  type ParseError,
  type Reader,
  type ReaderPlugin,
  type Transport,
} from '@maplibre-yaml/core';
import type { ValidationResult, ValidationError } from '../types.js';
import { tomlReaderFailureMessage } from './formatter.js';
import { fetchJsonNode, withFileGuard, type StacFetchJson } from './stac.js';
import { nodeTransport } from './transport.js';

/** What `validateFile` may be asked beyond the parse. */
export interface ValidateFileOptions {
  /**
   * `--resolve`: read each `stac:` source's catalog and report a source that
   * doesn't resolve, or resolves to an asset its type can't read, as an
   * error. Off by default — `mlym validate` never touches the network
   * unless asked (R19).
   */
  resolve?: boolean | undefined;
  /** An injectable JSON fetch for the resolution, for tests. */
  fetchJson?: StacFetchJson | undefined;
}

/**
 * Validate a single map or story document, in YAML, JSON or TOML (the file
 * extension picks the format; a file with another extension is sniffed).
 */
export async function validateFile(filePath: string, options: ValidateFileOptions = {}): Promise<ValidationResult> {
  const absolutePath = resolve(filePath);
  
  // Check file exists
  if (!existsSync(absolutePath)) {
    return {
      file: filePath,
      valid: false,
      errors: [{
        path: '',
        message: `File not found: ${filePath}`,
        severity: 'error',
      }],
      warnings: [],
    };
  }

  // Read file
  let content: string;
  try {
    content = await readFile(absolutePath, 'utf-8');
  } catch (error) {
    return {
      file: filePath,
      valid: false,
      errors: [{
        path: '',
        message: `Failed to read file: ${error instanceof Error ? error.message : String(error)}`,
        severity: 'error',
      }],
      warnings: [],
    };
  }

  // Detect the document type (map or scrollytelling) and validate
  // against the matching schema. The front door strips a byte-order mark,
  // which Node's readFile keeps, and words errors for the file's format.
  let parsed: DocumentTextResult;
  try {
    parsed = await parseDocumentText(content, { kind: 'any', signals: { fileName: absolutePath } });
  } catch (error) {
    // Only a failed load of the TOML reader rejects (KTD1).
    return {
      file: filePath,
      valid: false,
      errors: [{
        path: '',
        message: tomlReaderFailureMessage(error),
        severity: 'error',
      }],
      warnings: [],
    };
  }
  const { result, format } = parsed;

  // Advisory findings (unknown keys, deprecations, expression hints) flow
  // through the parser's warnings channel in both the valid and invalid cases.
  const warnings: ValidationError[] = result.warnings.map((warning) => ({
    path: warning.path,
    message: warning.message,
    line: warning.line,
    column: warning.column,
    // A note explains how a valid value is read: information, not a warning.
    severity: warning.kind === 'note' ? ('note' as const) : ('warning' as const),
    ...(warning.kind ? { kind: warning.kind } : {}),
  }));
  // Integers past 2^53 that read as other digits (ml-4cn.12). The parser
  // warns for TOML's (in the browser too); YAML's and JSON's are found here
  // only, so the CDN entry doesn't carry the walk.
  if (format !== 'toml') {
    // A note like TOML's: --strict never promotes it (a patch must not fail CI).
    for (const { path, message, line, column } of bigIntegerWarnings(content)) {
      warnings.push({ path, message, line, column, severity: 'note', kind: 'note' });
    }
  }

  if (result.success) {
    // --resolve (R19): the parse is the offline half; this is the half that
    // reads the catalogs. A failure is an error, not a warning — the map
    // would show the source empty — in the resolver's words, at the stac key.
    const errors = options.resolve
      ? await resolveStacErrors(result.data, absolutePath, options.fetchJson)
      : [];
    return {
      file: filePath,
      valid: errors.length === 0,
      errors,
      warnings,
    };
  }

  // Convert parse errors to validation errors
  const lines = stripBom(content).split(/\r?\n/);
  const errors: ValidationError[] = result.errors.map((err: ParseError) => {
    const located = isRootFallback(err, lines, format)
      ? {}
      : { line: err.line, column: err.column };
    return {
      path: err.path,
      message: err.message,
      ...located,
      severity: 'error' as const,
    };
  });

  return {
    file: filePath,
    valid: false,
    errors,
    warnings,
  };
}

/**
 * The errors `--resolve` finds: each `stac:` source whose catalog couldn't
 * be read or doesn't hold what it asked for (the resolver's message, which
 * lists what the catalog has), and each that resolved to an asset the
 * source type cannot read (`asset: visual` — PMTiles — on a `geojson`
 * source). Core's checked phase, `checkRemote`, runs the walk (its `stac`
 * check only: `mlym validate` reads no data file); nothing is fetched for a
 * document without `stac:` sources.
 */
async function resolveStacErrors(
  document: unknown,
  documentPath: string,
  fetchJson: StacFetchJson | undefined
): Promise<ValidationError[]> {
  const reader = stacReader(document, pathToFileURL(documentPath).href, fetchJson ?? fetchJsonNode);
  const { errors } = await checkRemote(document, reader, { checks: ['stac'] });
  return errors.map(({ path, message }) => ({ path, message, severity: 'error' as const, kind: 'resolve' as const }));
}

/**
 * The reader the STAC walk runs on: the plugin slot's (core's own, which
 * the package registers as it loads) on the CLI's transport, set up as
 * `resolveDocumentStac` sets up core's resolver: JSON through `fetchJson`
 * behind the local-file guard, a relative href against the document's own
 * location, and no origin policy (the walk refuses what it can't read).
 */
function stacReader(document: unknown, baseUrl: string, fetchJson: StacFetchJson): Reader {
  const registered = plugin<ReaderPlugin>('reader');
  if (!registered) throw new Error('no reader is registered (@maplibre-yaml/core registers one as it loads)');
  const transport: Transport = {
    ...nodeTransport,
    fetchJson: withFileGuard(fetchJson, document, baseUrl),
    absoluteUrl: (href, base) => {
      try {
        return new URL(href, base ?? baseUrl).href;
      } catch {
        throw new Error(`\`${href}\` is relative and no baseUrl was given`);
      }
    },
    allowsUrl: () => undefined,
  };
  return registered.impl.createReader(transport);
}

/**
 * Whether an error's location is only the document's first key, standing in
 * for a top-level key that is missing (`config: Expected object, got
 * undefined` "at line 1, column 1"). The parser points at the nearest node
 * that exists; for a missing top-level key that is the root mapping, which
 * tells the reader nothing (ml-aot.54). A real top-level key at column 1
 * keeps its location: `type: mapp` in YAML, `"type": "mapp"` in JSON, and
 * `type = "mapp"` or a `[config]` table header in TOML.
 */
function isRootFallback(err: ParseError, lines: string[], format: DocumentFormat): boolean {
  if (err.line === undefined || err.column !== 1 || !err.path) return false;
  const key = `["']?${err.path.split('.')[0]!.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["']?`;
  const text = lines[err.line - 1] ?? '';
  const keyLine =
    format === 'toml'
      ? new RegExp(`^(?:${key}\\s*[=.]|\\[\\[?\\s*${key}\\s*[.\\]])`)
      : new RegExp(`^${key}\\s*:`);
  return !keyLine.test(text);
}

/**
 * Validate multiple files
 */
export async function validateFiles(filePaths: string[], options: ValidateFileOptions = {}): Promise<ValidationResult[]> {
  return Promise.all(filePaths.map((file) => validateFile(file, options)));
}

/**
 * Validate files in parallel with concurrency limit
 */
export async function validateFilesParallel(
  files: string[],
  concurrency = 10,
  options: ValidateFileOptions = {}
): Promise<ValidationResult[]> {
  const results: ValidationResult[] = [];

  // Process in batches
  for (let i = 0; i < files.length; i += concurrency) {
    const batch = files.slice(i, i + concurrency);
    const batchResults = await Promise.all(
      batch.map(file => validateFile(file, options))
    );
    results.push(...batchResults);
  }

  return results;
}
