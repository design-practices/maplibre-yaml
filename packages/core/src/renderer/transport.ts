/**
 * @file The runtime's {@link Transport}: `fetch`, the page's capabilities policy, and the static-host workarounds (ml-0vdf.9 U2)
 * @module @maplibre-yaml/core/renderer/transport
 *
 * @description
 * The host half of the reader interface (RFC 2026-12-28-003 §4a, as the
 * implementation plan amends it): what the formats reader
 * (formats/reader-plugin.ts) reaches the network through when
 * `resolveStacSources` and the grid sources build their reader (U3). Not
 * exported from the entry.
 *
 * Built from what the runtime already does, not a new path:
 *
 * - the policy is `capabilities.ts`'s {@link originRefusal}, read at call
 *   time as `MapRenderer#refuseUrl` reads it; every method refuses a URL
 *   the policy refuses before any request is made;
 * - whole and JSON reads are `formats/http.ts`'s `fetchWhole` with the cap,
 *   as `data/resolve-stac.ts` and `renderer/grid-sources.ts` read today;
 * - ranged reads start with `fetchTail`, which already survives Fastly's
 *   416 on an oversized suffix range and a hidden `Content-Range`: the tail
 *   it returns gives the file's size and serves any slice inside it; a
 *   slice before it is one plain `Range:` request;
 * - relative URLs resolve against the page, as the STAC host's do.
 */

import { originRefusal, type CapabilityPolicy } from "../capabilities";
import { BodyTooLarge, discardBody, fetchTail, fetchWhole, httpError, isEncodedRange, rangeRepliesUnreadable } from "../formats/http";
import type { AsyncBuffer, BoundedTransportOptions, Transport, TransportOptions } from "../formats/reader";

/**
 * The suffix {@link Transport.open} reads first: the file's size comes with
 * it, a footer-first format (GeoParquet) often needs no second request, and
 * a file this small is in memory whole. Also the most read whole when the
 * host can't serve a range.
 */
export const TAIL_BYTES = 64 * 1024;

/** Options for {@link createRuntimeTransport}. */
export interface RuntimeTransportOptions {
  /**
   * The capabilities policy in force, asked at every call (a map's policy
   * can change after the transport is built). Absent, every URL is allowed.
   */
  capabilities?: (() => CapabilityPolicy | undefined) | undefined;
  /** What a relative URL resolves against when no `base` is given. Default: the page (`document.baseURI`). */
  baseUrl?: string | undefined;
}

/**
 * Why a ranged read failed other than by status: the host can't serve
 * ranges (`no-range`), or sent fewer bytes than the range asked for
 * (`short-read`). The CLI's `FileBufferError` uses the same two codes.
 */
function rangeError(message: string, code: "no-range" | "short-read"): Error & { code: string } {
  return Object.assign(new Error(message), { name: "RangeReadError", code });
}

/** `[start, end)` normalized as `ArrayBuffer.prototype.slice` does (negatives from the end, clamped). */
function bounds(size: number, start: number, end: number = size): [number, number] {
  const at = (n: number) => (n < 0 ? Math.max(size + n, 0) : Math.min(n, size));
  const from = at(Math.trunc(start) || 0);
  return [from, Math.max(at(Math.trunc(end)), from)];
}

/**
 * The runtime's transport. Throws what `fetch` and `formats/http` throw
 * (the `HTTP <status>` shape with `status`, `BodyTooLarge` with `size`, a
 * `SyntaxError` for JSON that isn't, the abort), the policy's
 * `OriginRefused`, and, from {@link Transport.open}, a `RangeReadError`
 * whose `code` is `no-range` or `short-read`.
 */
export function createRuntimeTransport(options: RuntimeTransportOptions = {}): Transport {
  const allowsUrl = (url: string) => originRefusal(options.capabilities?.(), [url]);
  const guard = (url: string) => {
    const refused = allowsUrl(url);
    if (refused) throw refused;
  };

  const whole = async (url: string, { maxBytes, signal }: BoundedTransportOptions): Promise<ArrayBuffer> => {
    guard(url);
    // No finite cap is no cap: the body is read as one buffer, as `formats/http` does without one.
    const cap = Number.isFinite(maxBytes) ? { maxWholeBytes: maxBytes } : {};
    return (await fetchWhole(url, { ...(signal ? { signal } : {}), ...cap })).bytes;
  };

  return {
    async open(url: string, { signal }: TransportOptions = {}): Promise<AsyncBuffer> {
      guard(url);
      const init = signal ? { signal } : {};
      let tail;
      try {
        tail = await fetchTail(url, TAIL_BYTES, { ...init, maxWholeBytes: TAIL_BYTES });
      } catch (error) {
        // The host sent (or would have to send) the whole file, and it is
        // bigger than a tail: no ranges from this host. The reader falls back.
        if (error instanceof BodyTooLarge) {
          throw rangeError(
            error.ranges === false
              ? `${url}: the server ignores range requests, so only the whole file could be read`
              : `${url}: the server's range replies can't be placed in the file (compressed, or no size), so only the whole file could be read`,
            "no-range"
          );
        }
        throw error;
      }
      const { start: tailStart, bytes: tailBytes, size } = tail;
      return {
        byteLength: size,
        async slice(begin: number, end?: number): Promise<ArrayBuffer> {
          const [from, to] = bounds(size, begin, end);
          if (to === from) return new ArrayBuffer(0);
          if (from >= tailStart && to <= tailStart + tailBytes.byteLength) {
            return tailBytes.slice(from - tailStart, to - tailStart);
          }
          guard(url);
          const response = await fetch(url, { ...init, headers: { Range: `bytes=${from}-${to - 1}` } });
          if (!response.ok) {
            discardBody(response);
            throw httpError(response, url);
          }
          if (response.status !== 206 || isEncodedRange(response)) {
            discardBody(response);
            throw rangeError(`${url}: the server answered a range request with the whole file or a compressed part`, "no-range");
          }
          const bytes = await response.arrayBuffer();
          if (bytes.byteLength !== to - from) {
            throw rangeError(`${url}: asked for ${to - from} bytes at ${from}, got ${bytes.byteLength}`, "short-read");
          }
          return bytes;
        },
      };
    },

    fetchWhole: whole,

    async fetchJson(url: string, bounded: BoundedTransportOptions): Promise<unknown> {
      return JSON.parse(new TextDecoder().decode(await whole(url, bounded))) as unknown;
    },

    absoluteUrl(href: string, base?: string): string {
      try {
        return new URL(href, base ?? options.baseUrl ?? (typeof document === "undefined" ? undefined : document.baseURI)).href;
      } catch {
        throw new Error(`\`${href}\` is relative, and there is no base URL to resolve it against`);
      }
    },

    allowsUrl,

    // The `HEAD` today's GeoParquet reader asks before its whole-file retry; a refused URL can't tell.
    rangesUnreadable: (url: string) => (allowsUrl(url) ? Promise.resolve(false) : rangeRepliesUnreadable(url)),
  };
}
