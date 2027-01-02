/**
 * @file The CLI's transport: every network and `file:` read the CLI makes for a document's data (ml-0vdf.9 U2)
 * @module @maplibre-yaml/cli/lib/transport
 *
 * @description
 * The Node half of the reader interface's host layer (core
 * `formats/reader.ts`, `Transport`; RFC 2026-12-28-003 §4a as the
 * implementation plan amends it). One place for what three modules each
 * did with a private `fetch`: the COG header read at export
 * (`cog-refs.ts`), the STAC JSON reads (`stac.ts`) and the data loads for
 * classify breaks (`data-loader.ts`). They now call this, keeping their own
 * messages; `mlym prepare` keeps calling `file-buffer.ts` directly, which
 * this builds on.
 *
 * - `http:` and `https:` URLs through `fetch` (injectable), each request
 *   under the CLI's export timeout (30 s) and the caller's signal.
 * - `file:` URLs from disk. Local *paths* are not URLs: a caller finds the
 *   file first (`localDataCandidates`, the site's own resolution rules) and
 *   passes its `file:` URL.
 * - Nothing else: {@link NodeTransport.allowsUrl} refuses any other scheme.
 *
 * Its methods reject as core's readers classify (the STAC resolver's
 * `classify`): an error status is an `Error` carrying `status` and
 * `statusText`, a body over `maxBytes` is `BodyTooLarge` with `size`, a
 * JSON body that isn't JSON is the `SyntaxError`, a request that outlived
 * the timeout is the `TimeoutError`, the caller's abort passes through.
 * Ranged reads are `file-buffer.ts`'s buffers, with its `FileBufferError`
 * codes.
 *
 * The declared type extends core's exported `Transport` (reader U6; before,
 * core didn't export it and this was declared structurally), and core's
 * `tests/fixtures/reader-types/contract.ts` proves the built object is one
 * without a cast.
 */

import { readFile, stat } from 'node:fs/promises';
import { sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { AsyncBuffer, Transport } from '@maplibre-yaml/core';
import { openUrlBuffer, requestSignal, withFileBuffer } from './file-buffer.js';

/** How long one request (its reply and its body) may take at export. */
export const FETCH_TIMEOUT_MS = 30_000;

/** What a JSON read asks for, as the STAC reads always have. */
const JSON_ACCEPT = 'application/json, application/geo+json;q=0.9, */*;q=0.1';

/** Options for one transport call. */
export interface NodeTransportCallOptions {
  signal?: AbortSignal | undefined;
}

/** A whole-body read's options: the cap (`Infinity` for none). */
export interface NodeBoundedOptions extends NodeTransportCallOptions {
  maxBytes: number;
}

/** The CLI's transport: core's `Transport`, plus `fetchHead` (see the file note). */
export interface NodeTransport extends Transport {
  /** Ranged reads: a `file:` URL by positional reads, an http(s) URL by `Range:` requests (`openUrlBuffer`). */
  open(url: string, options?: NodeTransportCallOptions): Promise<AsyncBuffer>;
  /** The whole body, not read past `maxBytes`. */
  fetchWhole(url: string, options: NodeBoundedOptions): Promise<ArrayBuffer>;
  /** The whole body, parsed as JSON. */
  fetchJson(url: string, options: NodeBoundedOptions): Promise<unknown>;
  /**
   * The file's first `length` bytes (fewer for a shorter file), from one
   * request whose body is read only that far: a server that ignores
   * `Range:` sends the whole file, and the rest is cancelled. Not part of
   * core's `Transport`: the COG header check at export (`cog-refs.ts`).
   */
  fetchHead(url: string, options: NodeTransportCallOptions & { length: number }): Promise<Uint8Array>;
  /** `href` against `base`, else the transport's `baseUrl` (default: the working directory). */
  absoluteUrl(href: string, base?: string): string;
  /** `undefined` for an http(s) or `file:` URL, else the error to report. */
  allowsUrl(url: string): Error | undefined;
}

/** Options for {@link createNodeTransport}. */
export interface NodeTransportOptions {
  /** The fetch to use (default: the global one, looked up at each call). */
  fetch?: typeof fetch;
  /** Per request, give up after this many milliseconds (default {@link FETCH_TIMEOUT_MS}). */
  timeoutMs?: number;
  /** What a relative URL resolves against when no `base` is given (default: the working directory). */
  baseUrl?: string;
}

/** The shape core's readers read as `too-large`. */
function tooLarge(size: number): Error {
  return Object.assign(new Error(`the document is ${size} bytes`), { name: 'BodyTooLarge', size });
}

/** `bytes` as an ArrayBuffer of exactly its own bytes (a Node Buffer may sit in a shared pool). */
function ownBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
    ? (bytes.buffer as ArrayBuffer)
    : (bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
}

/** A response body, read until it ends or passes `max` (then cancelled). */
async function readCapped(response: Response, max: number): Promise<ArrayBuffer> {
  const declared = Number(response.headers.get('content-length') ?? NaN);
  if (Number.isFinite(declared) && declared > max) {
    void response.body?.cancel().catch(() => undefined);
    throw tooLarge(declared);
  }
  if (!response.body) return response.arrayBuffer();
  const reader = response.body.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      void reader.cancel().catch(() => undefined);
      throw tooLarge(total);
    }
    parts.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.byteLength;
  }
  return out.buffer;
}

/** A response body's first `length` bytes (fewer when it ends sooner); the rest is cancelled. */
async function readPrefix(response: Response, length: number): Promise<Uint8Array> {
  const out = new Uint8Array(length);
  let at = 0;
  const reader = response.body?.getReader();
  if (!reader) {
    return new Uint8Array(await response.arrayBuffer()).subarray(0, length);
  }
  while (at < length) {
    const { done, value } = await reader.read();
    if (done) break;
    const part = value.subarray(0, length - at);
    out.set(part, at);
    at += part.byteLength;
  }
  await reader.cancel().catch(() => undefined);
  return out.subarray(0, at);
}

/** The CLI's transport (see the file note). */
export function createNodeTransport(options: NodeTransportOptions = {}): NodeTransport {
  const timeoutMs = options.timeoutMs ?? FETCH_TIMEOUT_MS;
  const isFile = (url: string) => /^file:/i.test(url);

  const allowsUrl = (url: string): Error | undefined =>
    isFile(url) || /^https?:\/\//i.test(url)
      ? undefined
      : new Error(`only http(s) URLs (or a file beside the document) can be read, not \`${url}\``);
  const guard = (url: string) => {
    const refused = allowsUrl(url);
    if (refused) throw refused;
  };

  /** One `GET` under the timeout and the caller's signal; an error status rejects with `status` and `statusText`. */
  const get = async (url: string, signal: AbortSignal | undefined, headers?: Record<string, string>): Promise<Response> => {
    const response = await (options.fetch ?? fetch)(url, {
      signal: requestSignal(AbortSignal.timeout(timeoutMs), signal),
      ...(headers ? { headers } : {}),
    });
    if (!response.ok) {
      void response.body?.cancel().catch(() => undefined);
      throw Object.assign(new Error(`HTTP ${response.status} ${response.statusText}`.trim()), {
        status: response.status,
        statusText: response.statusText,
      });
    }
    return response;
  };

  const whole = async (url: string, { maxBytes, signal }: NodeBoundedOptions, accept?: string): Promise<ArrayBuffer> => {
    guard(url);
    if (isFile(url)) {
      const path = fileURLToPath(url);
      if (Number.isFinite(maxBytes)) {
        const { size } = await stat(path);
        if (size > maxBytes) throw tooLarge(size);
      }
      return ownBuffer(await readFile(path));
    }
    return readCapped(await get(url, signal, accept ? { accept } : undefined), maxBytes);
  };

  return {
    async open(url, { signal } = {}) {
      guard(url);
      if (!isFile(url)) {
        return openUrlBuffer(url, {
          ...(options.fetch ? { fetch: options.fetch } : {}),
          ...(signal ? { signal } : {}),
          timeoutMs,
        });
      }
      // One handle per slice, so a buffer nobody closes holds no descriptor.
      const path = fileURLToPath(url);
      const byteLength = await withFileBuffer(path, async (file) => file.byteLength);
      return {
        byteLength,
        slice: (start, end = byteLength) => withFileBuffer(path, (file) => file.slice(start, end)),
      };
    },
    fetchWhole: (url, bounded) => whole(url, bounded),
    async fetchJson(url, bounded) {
      return JSON.parse(new TextDecoder().decode(await whole(url, bounded, JSON_ACCEPT))) as unknown;
    },
    async fetchHead(url, { length, signal }) {
      guard(url);
      if (isFile(url)) {
        return withFileBuffer(fileURLToPath(url), async (file) => new Uint8Array(await file.slice(0, length)));
      }
      const response = await get(url, signal, { Range: `bytes=0-${length - 1}` });
      return readPrefix(response, length);
    },
    absoluteUrl(href, base) {
      return new URL(href, base ?? options.baseUrl ?? pathToFileURL(process.cwd() + sep).href).href;
    },
    allowsUrl,
  };
}

/** The transport the CLI's commands share (global `fetch`, the export timeout). */
export const nodeTransport: NodeTransport = createNodeTransport();
