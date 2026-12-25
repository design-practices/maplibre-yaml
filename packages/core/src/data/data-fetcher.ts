/**
 * @file HTTP data fetcher with caching and retry support
 * @module @maplibre-yaml/core/data
 */

import { MemoryCache, type CacheEntry, type CacheStats } from "./memory-cache";
import { RetryManager } from "./retry-manager";
import type { FeatureCollection } from "geojson";

/**
 * Configuration for DataFetcher
 */
export interface FetcherConfig {
  /**
   * Cache configuration
   */
  cache: {
    /** Whether caching is enabled */
    enabled: boolean;
    /** Default TTL in milliseconds */
    defaultTTL: number;
    /** Maximum number of cached entries */
    maxSize: number;
  };

  /**
   * Retry configuration
   */
  retry: {
    /** Whether retry is enabled */
    enabled: boolean;
    /** Maximum number of retry attempts */
    maxRetries: number;
    /** Initial delay in milliseconds */
    initialDelay: number;
    /** Maximum delay in milliseconds */
    maxDelay: number;
  };

  /**
   * Request timeout in milliseconds
   * @default 30000
   */
  timeout: number;

  /**
   * Default headers to include in all requests
   */
  defaultHeaders: Record<string, string>;
}

/**
 * Options for individual fetch requests
 */
export interface FetchOptions {
  /**
   * Custom TTL for this request (overrides default)
   */
  ttl?: number;

  /**
   * Skip cache and force fresh fetch
   * @default false
   */
  skipCache?: boolean;

  /**
   * Go to the network even when a fresh copy is cached, then cache the
   * response.
   *
   * @remarks
   * For a refresh: the caller wants the server's current answer, not the one
   * cached a moment ago, and later readers of the cache should see it too.
   * Has no effect with `skipCache` (which neither reads nor writes).
   * @default false
   */
  revalidate?: boolean;

  /**
   * AbortSignal for request cancellation
   */
  signal?: AbortSignal;

  /**
   * Additional headers for this request
   */
  headers?: Record<string, string>;

  /**
   * Callback before each retry attempt
   */
  onRetry?: (attempt: number, delay: number, error: Error) => void;

  /**
   * Callback when fetch starts
   */
  onStart?: () => void;

  /**
   * Callback when fetch completes successfully
   */
  onComplete?: (data: FeatureCollection, fromCache: boolean) => void;

  /**
   * Callback when fetch fails
   */
  onError?: (error: Error) => void;
}

/**
 * Result of a fetch operation
 */
export interface FetchResult {
  /** The fetched GeoJSON data */
  data: FeatureCollection;

  /** Whether data came from cache */
  fromCache: boolean;

  /** Number of features in the collection */
  featureCount: number;

  /** Duration of fetch operation in milliseconds */
  duration: number;
}

/**
 * A response whose body reached the size limit {@link DataFetcher.fetchOrStream}
 * was given (large GeoJSON, ml-37r.18): nothing of it is parsed. `head` is
 * what was read (at least the limit, starting with `{`), `reader` the rest.
 * Whoever takes it reads the rest — or {@link readRest} reads and parses it
 * here as {@link DataFetcher.fetch} would — and calls {@link done} (or
 * {@link cancel}), which ends the request's timeout.
 */
export interface LargeResponse {
  readonly large: true;
  readonly url: string;
  readonly head: Uint8Array[];
  readonly reader: ReadableStreamDefaultReader<Uint8Array>;
  /** Read the rest here, then parse and cache it as `fetch()` does. */
  readRest(): Promise<FeatureCollection>;
  /** The body was read to its end elsewhere. */
  done(): void;
  /** Nobody will read it. */
  cancel(): void;
}

/** Whether a load is a {@link LargeResponse}. */
export function isLargeResponse(value: unknown): value is LargeResponse {
  return (value as { large?: unknown } | null)?.large === true;
}

/** Bytes as text, as `Response.text()` decodes them. */
function decodeBytes(parts: readonly Uint8Array[]): string {
  const decoder = new TextDecoder();
  let text = "";
  for (const part of parts) text += decoder.decode(part, { stream: true });
  return text + decoder.decode();
}

/** Whether the first byte of `parts` that is not whitespace (or a byte-order mark) is `{`. */
function startsWithObject(parts: readonly Uint8Array[]): boolean {
  for (const part of parts) {
    for (const byte of part) {
      if (byte === 0x7b) return true;
      if (byte !== 0x20 && byte !== 0x0a && byte !== 0x0d && byte !== 0x09 && byte !== 0xef && byte !== 0xbb && byte !== 0xbf) return false;
    }
  }
  return false;
}

const GEOMETRY_TYPES = new Set([
  "Point",
  "MultiPoint",
  "LineString",
  "MultiLineString",
  "Polygon",
  "MultiPolygon",
  "GeometryCollection",
]);

/**
 * A single GeoJSON Feature or bare Geometry as a one-feature
 * FeatureCollection (ml-aot.47); anything else unchanged.
 */
export function toFeatureCollection(data: unknown): unknown {
  if (typeof data !== "object" || data === null) return data;
  const obj = data as Record<string, unknown>;
  if (obj.type === "Feature") return { type: "FeatureCollection", features: [obj] };
  if (typeof obj.type === "string" && GEOMETRY_TYPES.has(obj.type)) {
    return { type: "FeatureCollection", features: [{ type: "Feature", properties: {}, geometry: obj }] };
  }
  return data;
}

/**
 * Whether a body that failed to parse as JSON is CSV: a `.csv` path, a
 * spreadsheet export URL (`output=csv`, `format=csv`), a CSV content type, or
 * a first line of comma-separated column names (ml-aot.51).
 */
export function looksLikeCsv(url: string, contentType: string | null, body: string): boolean {
  if (/\.csv(?:$|[?#])/i.test(url) || /[?&](?:output|format|tqx=out:)=?csv\b/i.test(url)) return true;
  if (/text\/csv|application\/csv/i.test(contentType ?? "")) return true;
  const firstLine = body.trimStart().split(/\r?\n/, 1)[0] ?? "";
  if (/^[<{[]/.test(firstLine)) return false;
  const columns = firstLine.split(",");
  return columns.length >= 2 && columns.every((c) => c.trim().length > 0 && c.length < 80);
}

/**
 * HTTP data fetcher with caching and retry support.
 *
 * @remarks
 * Features:
 * - In-memory caching with TTL
 * - Conditional requests (If-None-Match, If-Modified-Since)
 * - Automatic retry with exponential backoff
 * - Request timeout and cancellation
 * - GeoJSON validation
 * - Lifecycle callbacks
 *
 * @example
 * ```typescript
 * const fetcher = new DataFetcher({
 *   cache: { enabled: true, defaultTTL: 300000, maxSize: 100 },
 *   retry: { enabled: true, maxRetries: 3, initialDelay: 1000, maxDelay: 10000 },
 *   timeout: 30000,
 * });
 *
 * // Fetch with caching
 * const result = await fetcher.fetch('https://example.com/data.geojson');
 * console.log(`Fetched ${result.featureCount} features in ${result.duration}ms`);
 *
 * // Prefetch for later use
 * await fetcher.prefetch('https://example.com/data2.geojson');
 *
 * // Force fresh fetch
 * const fresh = await fetcher.fetch(url, { skipCache: true });
 * ```
 */
export class DataFetcher {
  private static readonly DEFAULT_CONFIG: FetcherConfig = {
    cache: {
      enabled: true,
      defaultTTL: 300000, // 5 minutes
      maxSize: 100,
    },
    retry: {
      enabled: true,
      maxRetries: 3,
      initialDelay: 1000,
      maxDelay: 10000,
    },
    timeout: 30000,
    defaultHeaders: {
      Accept: "application/geo+json,application/json",
    },
  };

  private config: FetcherConfig;
  private cache: MemoryCache<FeatureCollection>;
  private retryManager: RetryManager;
  private activeRequests = new Map<string, AbortController>();

  /**
   * Create a new DataFetcher instance
   *
   * @param config - Fetcher configuration
   */
  constructor(config?: Partial<FetcherConfig>) {
    this.config = this.mergeConfig(config);

    this.cache = new MemoryCache<FeatureCollection>({
      maxSize: this.config.cache.maxSize,
      defaultTTL: this.config.cache.defaultTTL,
      useConditionalRequests: true,
    });

    this.retryManager = new RetryManager({
      maxRetries: this.config.retry.maxRetries,
      initialDelay: this.config.retry.initialDelay,
      maxDelay: this.config.retry.maxDelay,
    });
  }

  /**
   * Fetch GeoJSON data from a URL
   *
   * @param url - URL to fetch from
   * @param options - Fetch options
   * @returns Fetch result with data and metadata
   * @throws {Error} On network error, timeout, invalid JSON, or non-GeoJSON response
   *
   * @example
   * ```typescript
   * const result = await fetcher.fetch(
   *   'https://example.com/data.geojson',
   *   {
   *     ttl: 60000, // 1 minute cache
   *     onRetry: (attempt, delay, error) => {
   *       console.log(`Retry ${attempt} in ${delay}ms: ${error.message}`);
   *     },
   *   }
   * );
   * ```
   */
  async fetch(url: string, options: FetchOptions = {}): Promise<FetchResult> {
    return this.load(url, options) as Promise<FetchResult>;
  }

  /**
   * {@link fetch}, unless the response's body reaches `limit` bytes (decoded)
   * and starts with `{`: then nothing of it is parsed or cached here, and the
   * {@link LargeResponse} is returned for its reader (large GeoJSON,
   * ml-37r.18). Retries cover the request up to that point; the request's
   * timeout runs until the large body is read.
   */
  fetchOrStream(url: string, options: FetchOptions, limit: number): Promise<FetchResult | LargeResponse> {
    return this.load(url, options, limit);
  }

  private async load(url: string, options: FetchOptions, limit?: number): Promise<FetchResult | LargeResponse> {
    const startTime = Date.now();

    options.onStart?.();

    try {
      // Check cache first (unless skipCache or revalidate is set)
      if (this.config.cache.enabled && !options.skipCache && !options.revalidate) {
        const cached = this.cache.get(url);
        if (cached) {
          const result: FetchResult = {
            data: cached.data,
            fromCache: true,
            featureCount: cached.data.features.length,
            duration: Date.now() - startTime,
          };
          options.onComplete?.(cached.data, true);
          return result;
        }
      }

      // Fetch fresh data
      const data = await this.fetchWithRetry(url, options, limit);
      if (isLargeResponse(data)) return data;

      // Cache the result
      if (this.config.cache.enabled && !options.skipCache) {
        const cacheEntry: CacheEntry<FeatureCollection> = {
          data,
          timestamp: Date.now(),
          ttl: options.ttl,
        };
        this.cache.set(url, cacheEntry);
      }

      const result: FetchResult = {
        data,
        fromCache: false,
        featureCount: data.features.length,
        duration: Date.now() - startTime,
      };

      options.onComplete?.(data, false);
      return result;
    } catch (error) {
      const err = error instanceof Error ? error : new Error(String(error));
      // Carry the requested URL on every failure (a network error's own
      // message has none), so a host can say WHICH file did not load.
      const tagged = err as Error & { url?: string };
      if (tagged.url === undefined) {
        try {
          tagged.url = url;
        } catch {
          // A frozen error: the message still says what failed.
        }
      }
      options.onError?.(err);
      throw err;
    }
  }

  /**
   * Prefetch data and store in cache
   *
   * @remarks
   * Useful for preloading data that will be needed soon.
   * Does not return the data.
   *
   * @param url - URL to prefetch
   * @param ttl - Optional custom TTL for cached entry
   *
   * @example
   * ```typescript
   * // Prefetch data for quick access later
   * await fetcher.prefetch('https://example.com/data.geojson', 600000);
   * ```
   */
  async prefetch(url: string, ttl?: number): Promise<void> {
    await this.fetch(url, { ttl, skipCache: false });
  }

  /**
   * Invalidate cached entry for a URL
   *
   * @param url - URL to invalidate
   *
   * @example
   * ```typescript
   * // Force next fetch to get fresh data
   * fetcher.invalidate('https://example.com/data.geojson');
   * ```
   */
  invalidate(url: string): void {
    this.cache.delete(url);
  }

  /**
   * Clear all cached entries
   */
  clearCache(): void {
    this.cache.clear();
  }

  /**
   * Get cache statistics
   *
   * @returns Cache stats including size, hits, misses, and hit rate
   */
  getCacheStats(): CacheStats {
    return this.cache.getStats();
  }

  /**
   * Abort all active requests
   */
  abortAll(): void {
    for (const controller of this.activeRequests.values()) {
      controller.abort();
    }
    this.activeRequests.clear();
  }

  /**
   * Fetch with retry logic
   */
  private async fetchWithRetry(
    url: string,
    options: FetchOptions,
    limit?: number
  ): Promise<FeatureCollection | LargeResponse> {
    if (!this.config.retry.enabled) {
      return this.performFetch(url, options, limit);
    }

    return this.retryManager.execute(
      () => this.performFetch(url, options, limit),
      {
        onRetry: options.onRetry,
        // A caller that aborted wants no further attempt (ml-r89).
        isRetryable: (error) => !options.signal?.aborted && this.isRetryableError(error),
      }
    );
  }

  /**
   * Perform the actual HTTP fetch
   */
  private async performFetch(
    url: string,
    options: FetchOptions,
    limit?: number
  ): Promise<FeatureCollection | LargeResponse> {
    // Internal controller drives the actual fetch; it aborts on timeout,
    // on abortAll(), or when a caller-provided signal aborts.
    const controller = new AbortController();

    // Honor a caller-provided signal by linking it to the internal controller.
    const externalSignal = options.signal;
    const onExternalAbort = () => controller.abort(externalSignal?.reason);
    if (externalSignal) {
      if (externalSignal.aborted) {
        // Already aborted: the "abort" event will never fire, abort directly.
        controller.abort(externalSignal.reason);
      } else {
        externalSignal.addEventListener("abort", onExternalAbort, {
          once: true,
        });
      }
    }

    // Set timeout
    const timeoutId = setTimeout(() => {
      controller.abort();
    }, this.config.timeout);

    this.activeRequests.set(url, controller);
    /** Ends this request: its timeout and its listeners. */
    const release = () => {
      clearTimeout(timeoutId);
      // Avoid accumulating listeners on a long-lived external signal
      // across retries / multiple fetches.
      externalSignal?.removeEventListener("abort", onExternalAbort);
      this.activeRequests.delete(url);
    };
    /** A large body handed to its reader, which releases the request once it has read it. */
    let handedOff = false;

    try {
      // Prepare headers
      const headers = {
        ...this.config.defaultHeaders,
        ...options.headers,
      };

      // Add conditional headers if we have cached entry. Not when the
      // caller skips the cache: a 304 would answer with the cached copy.
      if (this.config.cache.enabled && !options.skipCache && this.cache.has(url)) {
        const conditionalHeaders = this.cache.getConditionalHeaders(url);
        Object.assign(headers, conditionalHeaders);
      }

      // Perform fetch
      const response = await fetch(url, {
        signal: controller.signal,
        headers,
      });

      // Handle 304 Not Modified
      if (response.status === 304) {
        const cached = this.cache.get(url);
        if (cached) {
          // Touch to update access order
          this.cache.touch(url);
          return cached.data;
        }
        // Fallback: shouldn't happen, but handle gracefully
        throw new Error("304 Not Modified but no cached data available");
      }

      // Handle HTTP errors
      if (!response.ok) {
        throw new Error(
          `HTTP ${response.status}: ${response.statusText} for ${url}`
        );
      }

      const contentType = response.headers?.get?.("content-type") ?? null;
      const body = (response as Partial<Response>).body;
      let data: FeatureCollection;
      if (limit !== undefined && body && typeof body.getReader === "function") {
        // Read up to `limit` bytes: a large GeoJSON object goes to its reader unparsed.
        const reader = body.getReader();
        const head: Uint8Array[] = [];
        let size = 0;
        let object: boolean | undefined;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          head.push(value);
          size += value.byteLength;
          if (size >= limit && (object ??= startsWithObject(head))) {
            handedOff = true;
            return this.largeResponse(url, contentType, head, reader, options, release);
          }
        }
        data = this.parseBody(url, contentType, decodeBytes(head));
      } else if (typeof (response as Partial<Response>).text === "function") {
        // Read as text when possible, so a CSV file (a published
        // spreadsheet, data/places.csv) can be named for what it is rather
        // than reported as broken JSON (ml-aot.51).
        data = this.parseBody(url, contentType, await response.text());
      } else {
        let parsed: unknown;
        try {
          parsed = await response.json();
        } catch {
          throw new Error(`Invalid JSON response from ${url}`);
        }
        data = this.checkGeoJSON(url, parsed);
      }

      // Update cache metadata with response headers. Not when the caller
      // skips the cache: the new validators would be stamped onto the
      // cached (older) data, and a later 304 would serve that data again.
      if (this.config.cache.enabled && !options.skipCache) {
        const etag = response.headers.get("etag");
        const lastModified = response.headers.get("last-modified");

        if (etag || lastModified) {
          const cached = this.cache.get(url);
          if (cached) {
            // Update existing cache entry with new headers
            this.cache.set(url, {
              ...cached,
              etag: etag || cached.etag,
              lastModified: lastModified || cached.lastModified,
            });
          }
        }
      }

      return data;
    } finally {
      if (!handedOff) release();
    }
  }

  /** A body read to its end as text: JSON, normalised and checked as GeoJSON. */
  private parseBody(url: string, contentType: string | null, body: string): FeatureCollection {
    let data: unknown;
    try {
      data = JSON.parse(body);
    } catch {
      if (looksLikeCsv(url, contentType, body)) {
        throw new Error(`CSV data from ${url} is not supported`);
      }
      // A GeoParquet or FlatGeobuf file whose name doesn't say so (a
      // `.pq` file): read as JSON because nothing named its format.
      if (body.startsWith("PAR1")) throw new Error(`Parquet data from ${url} without a format`);
      if (body.startsWith("fgb\u0003")) throw new Error(`FlatGeobuf data from ${url} without a format`);
      throw new Error(`Invalid JSON response from ${url}`);
    }
    return this.checkGeoJSON(url, data);
  }

  /** Parsed JSON as a FeatureCollection, or the not-GeoJSON error. */
  private checkGeoJSON(url: string, data: unknown): FeatureCollection {
    // A single Feature or a bare Geometry is valid GeoJSON, and MapLibre
    // accepts it; normalise to a FeatureCollection (ml-aot.47).
    data = toFeatureCollection(data);
    if (!this.isValidGeoJSON(data)) {
      throw new Error(`Response from ${url} is not valid GeoJSON`);
    }
    return data;
  }

  /** The {@link LargeResponse} for a body that reached its limit (see {@link fetchOrStream}). */
  private largeResponse(
    url: string,
    contentType: string | null,
    head: Uint8Array[],
    reader: ReadableStreamDefaultReader<Uint8Array>,
    options: FetchOptions,
    release: () => void
  ): LargeResponse {
    return {
      large: true,
      url,
      head,
      reader,
      readRest: async () => {
        try {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            head.push(value);
          }
          const data = this.parseBody(url, contentType, decodeBytes(head));
          head.length = 0;
          if (this.config.cache.enabled && !options.skipCache) this.cache.set(url, { data, timestamp: Date.now(), ttl: options.ttl });
          return data;
        } catch (error) {
          const tagged = error as Error & { url?: string };
          if (tagged && typeof tagged === "object" && tagged.url === undefined) tagged.url = url;
          throw error;
        } finally {
          release();
        }
      },
      done: release,
      cancel: () => {
        reader.cancel().catch(() => undefined);
        release();
      },
    };
  }

  /**
   * Check if an error should trigger a retry
   */
  private isRetryableError(error: Error): boolean {
    const message = error.message.toLowerCase();

    // Don't retry on client errors (except 429 rate limit)
    if (message.includes("http 4") && !message.includes("429")) {
      return false;
    }

    // Don't retry on invalid JSON or GeoJSON
    if (
      message.includes("invalid json") ||
      message.includes("csv data") ||
      message.includes("without a format") ||
      message.includes("not valid geojson")
    ) {
      return false;
    }

    // Retry on network errors, timeouts, and server errors
    return true;
  }

  /**
   * Validate that data is a GeoJSON FeatureCollection
   */
  private isValidGeoJSON(data: unknown): data is FeatureCollection {
    if (typeof data !== "object" || data === null) {
      return false;
    }

    const obj = data as Record<string, unknown>;

    return (
      obj.type === "FeatureCollection" && Array.isArray(obj.features)
    );
  }

  /**
   * Merge partial config with defaults
   */
  private mergeConfig(partial?: Partial<FetcherConfig>): FetcherConfig {
    if (!partial) return DataFetcher.DEFAULT_CONFIG;

    return {
      cache: { ...DataFetcher.DEFAULT_CONFIG.cache, ...partial.cache },
      retry: { ...DataFetcher.DEFAULT_CONFIG.retry, ...partial.retry },
      timeout: partial.timeout ?? DataFetcher.DEFAULT_CONFIG.timeout,
      defaultHeaders: {
        ...DataFetcher.DEFAULT_CONFIG.defaultHeaders,
        ...partial.defaultHeaders,
      },
    };
  }
}
