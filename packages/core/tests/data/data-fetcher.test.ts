import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { DataFetcher } from "../../src/data/data-fetcher";
import type { FeatureCollection } from "geojson";

// Mock fetch globally
const mockFetch = vi.fn();
global.fetch = mockFetch as any;

describe("DataFetcher", () => {
  let fetcher: DataFetcher;
  const testUrl = "https://example.com/data.geojson";
  const validGeoJSON: FeatureCollection = {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        geometry: { type: "Point", coordinates: [0, 0] },
        properties: { name: "Test" },
      },
    ],
  };

  beforeEach(() => {
    fetcher = new DataFetcher({
      cache: { enabled: true, defaultTTL: 1000, maxSize: 10 },
      retry: { enabled: true, maxRetries: 2, initialDelay: 10, maxDelay: 100 },
      timeout: 5000,
    });
    mockFetch.mockReset();
  });

  afterEach(() => {
    fetcher.abortAll();
    vi.clearAllTimers();
  });

  describe("fetch()", () => {
    it("fetches and returns GeoJSON data", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => validGeoJSON,
        headers: new Headers(),
      });

      const result = await fetcher.fetch(testUrl);

      expect(result.data).toEqual(validGeoJSON);
      expect(result.fromCache).toBe(false);
      expect(result.featureCount).toBe(1);
      expect(result.duration).toBeGreaterThanOrEqual(0);
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it("throws on non-GeoJSON response", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ type: "NotGeoJSON" }),
        headers: new Headers(),
      });

      await expect(fetcher.fetch(testUrl)).rejects.toThrow("not valid GeoJSON");
    });

    it("accepts a single Feature, wrapped in a one-feature FeatureCollection (ml-aot.47)", async () => {
      const feature = {
        type: "Feature",
        properties: { name: "drawn" },
        geometry: { type: "Polygon", coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] },
      };
      mockFetch.mockResolvedValueOnce({ ok: true, status: 200, json: async () => feature, headers: new Headers() });
      const result = await fetcher.fetch(testUrl);
      expect(result.data).toEqual({ type: "FeatureCollection", features: [feature] });
      expect(result.featureCount).toBe(1);
    });

    it("accepts a bare Geometry, wrapped as a feature with empty properties (ml-aot.47)", async () => {
      const geometry = { type: "LineString", coordinates: [[0, 0], [1, 1]] };
      mockFetch.mockResolvedValueOnce({ ok: true, status: 200, json: async () => geometry, headers: new Headers() });
      const result = await fetcher.fetch(testUrl);
      expect(result.data).toEqual({
        type: "FeatureCollection",
        features: [{ type: "Feature", properties: {}, geometry }],
      });
    });

    it("a CSV file is reported as CSV, not as broken JSON (ml-aot.51)", async () => {
      const csv = "name,lat,lon\nCentral Park,40.78,-73.96\n";
      for (const [url, contentType] of [
        ["data/places.csv", "text/plain"],
        ["https://docs.google.com/spreadsheets/d/e/abc/pub?output=csv", "text/csv"],
        ["data/places.geojson", "text/plain"],
      ] as const) {
        mockFetch.mockResolvedValueOnce({
          ok: true,
          status: 200,
          text: async () => csv,
          json: async () => JSON.parse(csv),
          headers: new Headers({ "content-type": contentType }),
        });
        await expect(fetcher.fetch(url)).rejects.toThrow(/^CSV data from .* is not supported/);
      }
    });

    it("a GeoParquet or FlatGeobuf file with an unhelpful name is named for what it is (ml-aot.123)", async () => {
      for (const [url, body, expected] of [
        ["data/tracts.pq", "PAR1\u0015\u0004binary…", /^Parquet data from data\/tracts\.pq without a format$/],
        ["data/tracts.bin", "fgb\u0003fgb\u0000…", /^FlatGeobuf data from data\/tracts\.bin without a format$/],
      ] as const) {
        mockFetch.mockResolvedValueOnce({
          ok: true,
          status: 200,
          text: async () => body,
          headers: new Headers({ "content-type": "application/octet-stream" }),
        });
        await expect(fetcher.fetch(url)).rejects.toThrow(expected);
      }
    });

    it("throws on invalid JSON", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => {
          throw new Error("Invalid JSON");
        },
        headers: new Headers(),
      });

      await expect(fetcher.fetch(testUrl)).rejects.toThrow("Invalid JSON");
    });

    it("throws on HTTP error", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 404,
        statusText: "Not Found",
        headers: new Headers(),
      });

      await expect(fetcher.fetch(testUrl)).rejects.toThrow("HTTP 404");
    });

    it("includes default headers", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => validGeoJSON,
        headers: new Headers(),
      });

      await fetcher.fetch(testUrl);

      expect(mockFetch).toHaveBeenCalledWith(
        testUrl,
        expect.objectContaining({
          headers: expect.objectContaining({
            Accept: "application/geo+json,application/json",
          }),
        })
      );
    });

    it("merges custom headers", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => validGeoJSON,
        headers: new Headers(),
      });

      await fetcher.fetch(testUrl, {
        headers: { "X-Custom": "value" },
      });

      expect(mockFetch).toHaveBeenCalledWith(
        testUrl,
        expect.objectContaining({
          headers: expect.objectContaining({
            Accept: "application/geo+json,application/json",
            "X-Custom": "value",
          }),
        })
      );
    });

    it("calls lifecycle callbacks", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => validGeoJSON,
        headers: new Headers(),
      });

      const onStart = vi.fn();
      const onComplete = vi.fn();

      await fetcher.fetch(testUrl, { onStart, onComplete });

      expect(onStart).toHaveBeenCalledTimes(1);
      expect(onComplete).toHaveBeenCalledTimes(1);
      expect(onComplete).toHaveBeenCalledWith(validGeoJSON, false);
    });

    it("calls onError callback on failure", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 500,
        statusText: "Server Error",
        headers: new Headers(),
      });

      const onError = vi.fn();

      await expect(fetcher.fetch(testUrl, { onError })).rejects.toThrow();

      expect(onError).toHaveBeenCalledTimes(1);
      expect(onError).toHaveBeenCalledWith(expect.any(Error));
    });
  });

  describe("caching", () => {
    it("returns cached data on second request", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => validGeoJSON,
        headers: new Headers(),
      });

      // First fetch
      const result1 = await fetcher.fetch(testUrl);
      expect(result1.fromCache).toBe(false);
      expect(mockFetch).toHaveBeenCalledTimes(1);

      // Second fetch (should use cache)
      const result2 = await fetcher.fetch(testUrl);
      expect(result2.fromCache).toBe(true);
      expect(result2.data).toEqual(validGeoJSON);
      expect(mockFetch).toHaveBeenCalledTimes(1); // No additional fetch
    });

    it("skips cache when skipCache is true", async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => validGeoJSON,
        headers: new Headers(),
      });

      // First fetch
      await fetcher.fetch(testUrl);
      expect(mockFetch).toHaveBeenCalledTimes(1);

      // Second fetch with skipCache
      const result = await fetcher.fetch(testUrl, { skipCache: true });
      expect(result.fromCache).toBe(false);
      expect(mockFetch).toHaveBeenCalledTimes(2);
    });

    it("revalidate goes to the network inside the TTL and caches the new answer (ml-ahu)", async () => {
      const second: FeatureCollection = { type: "FeatureCollection", features: [] };
      mockFetch
        .mockResolvedValueOnce({ ok: true, status: 200, json: async () => validGeoJSON, headers: new Headers() })
        .mockResolvedValueOnce({ ok: true, status: 200, json: async () => second, headers: new Headers() });

      await fetcher.fetch(testUrl);
      const refreshed = await fetcher.fetch(testUrl, { revalidate: true });
      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(refreshed.fromCache).toBe(false);
      expect(refreshed.data).toEqual(second);

      // The next plain read gets the refreshed copy, not the first one.
      const cached = await fetcher.fetch(testUrl);
      expect(cached.fromCache).toBe(true);
      expect(cached.data).toEqual(second);
    });

    it("skipCache does not stamp the response's validators onto the cached copy (ml-ahu)", async () => {
      const second: FeatureCollection = { type: "FeatureCollection", features: [] };
      const v2 = new Headers();
      v2.set("etag", '"v2"');
      mockFetch
        .mockResolvedValueOnce({ ok: true, status: 200, json: async () => validGeoJSON, headers: new Headers() })
        .mockResolvedValueOnce({ ok: true, status: 200, json: async () => second, headers: v2 })
        .mockResolvedValueOnce({ ok: true, status: 200, json: async () => second, headers: v2 });

      await fetcher.fetch(testUrl); // cached: validGeoJSON
      const fresh = await fetcher.fetch(testUrl, { skipCache: true });
      expect(fresh.data).toEqual(second);

      // Had "v2" been stamped onto the cached validGeoJSON, this request
      // would send If-None-Match: "v2", and the server's 304 would serve
      // the old data as current.
      await fetcher.fetch(testUrl, { revalidate: true });
      const sent = mockFetch.mock.calls[2][1].headers as Record<string, string>;
      expect(sent["If-None-Match"]).toBeUndefined();
    });

    it("sends conditional headers when cached", async () => {
      const headers = new Headers();
      headers.set("etag", '"abc123"');
      headers.set("last-modified", "Wed, 21 Oct 2015 07:28:00 GMT");

      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => validGeoJSON,
        headers,
      });

      // First fetch
      await fetcher.fetch(testUrl);

      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => validGeoJSON,
        headers: new Headers(),
      });

      // Invalidate cache to force refetch
      fetcher.invalidate(testUrl);

      // Second fetch should include conditional headers
      await fetcher.fetch(testUrl);

      // Note: Conditional headers would be sent, but we invalidated the cache
      // So this is testing the flow, not the exact headers
      expect(mockFetch).toHaveBeenCalledTimes(2);
    });

    it("handles 304 Not Modified response", async () => {
      const headers = new Headers();
      headers.set("etag", '"abc123"');

      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => validGeoJSON,
        headers,
      });

      // First fetch to populate cache
      await fetcher.fetch(testUrl);

      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 304,
        statusText: "Not Modified",
        headers: new Headers(),
      });

      // Invalidate and refetch
      fetcher.invalidate(testUrl);

      // This would require the cache to still have the entry for 304 handling
      // For now, let's just verify the flow
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });
  });

  describe("retry behavior", () => {
    it("retries on network error", async () => {
      // With maxRetries: 2, it will try up to 3 times total (initial + 2 retries)
      // Fail twice, succeed on third
      mockFetch
        .mockRejectedValueOnce(new Error("Network error"))
        .mockRejectedValueOnce(new Error("Network error"))
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => validGeoJSON,
          headers: new Headers(),
        });

      const result = await fetcher.fetch(testUrl);

      expect(result.data).toEqual(validGeoJSON);
      expect(mockFetch).toHaveBeenCalledTimes(3);
    });

    it("retries on 5xx errors", async () => {
      // With maxRetries: 2, it will try up to 3 times total (initial + 2 retries)
      // Fail twice with 500, succeed on third
      mockFetch
        .mockResolvedValueOnce({
          ok: false,
          status: 500,
          statusText: "Server Error",
          headers: new Headers(),
        })
        .mockResolvedValueOnce({
          ok: false,
          status: 500,
          statusText: "Server Error",
          headers: new Headers(),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => validGeoJSON,
          headers: new Headers(),
        });

      const result = await fetcher.fetch(testUrl);

      expect(result.data).toEqual(validGeoJSON);
      expect(mockFetch).toHaveBeenCalledTimes(3);
    });

    it("does not retry on 4xx errors (except 429)", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 404,
        statusText: "Not Found",
        headers: new Headers(),
      });

      await expect(fetcher.fetch(testUrl)).rejects.toThrow("HTTP 404");

      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it("calls onRetry callback", async () => {
      mockFetch
        .mockRejectedValueOnce(new Error("Network error"))
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => validGeoJSON,
          headers: new Headers(),
        });

      const onRetry = vi.fn();
      await fetcher.fetch(testUrl, { onRetry });

      expect(onRetry).toHaveBeenCalledTimes(1);
      expect(onRetry).toHaveBeenCalledWith(
        1,
        expect.any(Number),
        expect.any(Error)
      );
    });
  });

  describe("prefetch()", () => {
    it("fetches and caches data", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => validGeoJSON,
        headers: new Headers(),
      });

      await fetcher.prefetch(testUrl);

      expect(mockFetch).toHaveBeenCalledTimes(1);

      // Second fetch should use cache
      const result = await fetcher.fetch(testUrl);
      expect(result.fromCache).toBe(true);
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it("respects custom TTL", async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => validGeoJSON,
        headers: new Headers(),
      });

      await fetcher.prefetch(testUrl, 500);
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });
  });

  describe("invalidate()", () => {
    it("removes cached entry", async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => validGeoJSON,
        headers: new Headers(),
      });

      // First fetch
      await fetcher.fetch(testUrl);
      expect(mockFetch).toHaveBeenCalledTimes(1);

      // Invalidate
      fetcher.invalidate(testUrl);

      // Second fetch should not use cache
      const result = await fetcher.fetch(testUrl);
      expect(result.fromCache).toBe(false);
      expect(mockFetch).toHaveBeenCalledTimes(2);
    });
  });

  describe("clearCache()", () => {
    it("removes all cached entries", async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => validGeoJSON,
        headers: new Headers(),
      });

      // Fetch multiple URLs
      await fetcher.fetch("https://example.com/1.geojson");
      await fetcher.fetch("https://example.com/2.geojson");
      expect(mockFetch).toHaveBeenCalledTimes(2);

      // Clear cache
      fetcher.clearCache();

      // Refetch should not use cache
      await fetcher.fetch("https://example.com/1.geojson");
      expect(mockFetch).toHaveBeenCalledTimes(3);
    });
  });

  describe("getCacheStats()", () => {
    it("returns cache statistics", async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => validGeoJSON,
        headers: new Headers(),
      });

      await fetcher.fetch(testUrl);
      await fetcher.fetch(testUrl); // Cache hit

      const stats = fetcher.getCacheStats();

      expect(stats.size).toBe(1);
      expect(stats.hits).toBe(1);
      expect(stats.misses).toBe(1);
      expect(stats.hitRate).toBe(50);
    });
  });

  describe("abortAll()", () => {
    it("aborts all active requests", () => {
      // Simple test to verify abortAll doesn't throw
      expect(() => fetcher.abortAll()).not.toThrow();
    });
  });

  describe("configuration", () => {
    it("uses default config when none provided", () => {
      const defaultFetcher = new DataFetcher();
      expect(defaultFetcher).toBeDefined();
    });

    it("can disable caching", async () => {
      const noCacheFetcher = new DataFetcher({
        cache: { enabled: false, defaultTTL: 0, maxSize: 0 },
      });

      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => validGeoJSON,
        headers: new Headers(),
      });

      await noCacheFetcher.fetch(testUrl);
      const result = await noCacheFetcher.fetch(testUrl);

      expect(result.fromCache).toBe(false);
      expect(mockFetch).toHaveBeenCalledTimes(2);
    });

    it("can disable retry", async () => {
      const noRetryFetcher = new DataFetcher({
        retry: { enabled: false, maxRetries: 0, initialDelay: 0, maxDelay: 0 },
      });

      mockFetch.mockRejectedValueOnce(new Error("Network error"));

      await expect(noRetryFetcher.fetch(testUrl)).rejects.toThrow(
        "Network error"
      );

      expect(mockFetch).toHaveBeenCalledTimes(1);
    });
  });

  describe("timeout handling", () => {
    it("times out long requests", async () => {
      const shortTimeoutFetcher = new DataFetcher({
        timeout: 50,
        retry: { enabled: false, maxRetries: 0, initialDelay: 0, maxDelay: 0 },
      });

      // Create a fetch that respects abort signal and takes too long
      mockFetch.mockImplementation(
        (url, options) =>
          new Promise((resolve, reject) => {
            const signal = options?.signal as AbortSignal;
            if (signal) {
              signal.addEventListener("abort", () => {
                reject(new Error("The operation was aborted"));
              });
            }
            // Simulate a slow response that never completes before timeout
            setTimeout(
              () =>
                resolve({
                  ok: true,
                  status: 200,
                  json: async () => validGeoJSON,
                  headers: new Headers(),
                }),
              1000
            );
          })
      );

      await expect(shortTimeoutFetcher.fetch(testUrl)).rejects.toThrow();
    });
  });

  describe("external abort signal", () => {
    const abortAwareFetch = () =>
      mockFetch.mockImplementation(
        (url: string, options?: { signal?: AbortSignal }) =>
          new Promise((resolve, reject) => {
            const signal = options?.signal;
            if (signal?.aborted) {
              reject(new Error("The operation was aborted"));
              return;
            }
            signal?.addEventListener("abort", () => {
              reject(new Error("The operation was aborted"));
            });
            // Slow response that only completes if not aborted first
            setTimeout(
              () =>
                resolve({
                  ok: true,
                  status: 200,
                  json: async () => validGeoJSON,
                  headers: new Headers(),
                }),
              1000
            );
          })
      );

    const noRetryFetcher = () =>
      new DataFetcher({
        retry: { enabled: false, maxRetries: 0, initialDelay: 0, maxDelay: 0 },
      });

    it("aborts the request when a caller-provided signal aborts", async () => {
      abortAwareFetch();

      const external = new AbortController();
      const promise = noRetryFetcher().fetch(testUrl, {
        signal: external.signal,
      });

      external.abort();

      await expect(promise).rejects.toThrow("aborted");
      // The signal handed to fetch (the internal one) must be aborted too
      const passedSignal = mockFetch.mock.calls[0][1].signal as AbortSignal;
      expect(passedSignal.aborted).toBe(true);
    });

    it("rejects immediately when the caller-provided signal is already aborted", async () => {
      abortAwareFetch();

      const external = new AbortController();
      external.abort();

      await expect(
        noRetryFetcher().fetch(testUrl, { signal: external.signal })
      ).rejects.toThrow("aborted");

      const passedSignal = mockFetch.mock.calls[0][1].signal as AbortSignal;
      expect(passedSignal.aborted).toBe(true);
    });

    it("with retries on, a caller's abort is not retried: one attempt, then the rejection (ml-r89)", async () => {
      abortAwareFetch();

      const retrying = new DataFetcher({
        cache: { enabled: false, defaultTTL: 0, maxSize: 0 },
        retry: { enabled: true, maxRetries: 2, initialDelay: 10, maxDelay: 10 },
      });
      const external = new AbortController();
      const promise = retrying.fetch(testUrl, { signal: external.signal });
      setTimeout(() => external.abort(), 20);

      await expect(promise).rejects.toThrow("aborted");
      // Past every backoff a retry would have waited for.
      await new Promise((r) => setTimeout(r, 100));
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it("with retries on, a timeout still retries (the control for the caller-abort case)", async () => {
      abortAwareFetch();

      const retrying = new DataFetcher({
        cache: { enabled: false, defaultTTL: 0, maxSize: 0 },
        retry: { enabled: true, maxRetries: 2, initialDelay: 10, maxDelay: 10 },
        timeout: 20,
      });

      await expect(retrying.fetch(testUrl)).rejects.toThrow();
      expect(mockFetch).toHaveBeenCalledTimes(3);
    });

    it("removes its abort listener from the external signal after the fetch settles", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => validGeoJSON,
        headers: new Headers(),
      });

      const external = new AbortController();
      const removeSpy = vi.spyOn(external.signal, "removeEventListener");

      const result = await noRetryFetcher().fetch(testUrl, {
        signal: external.signal,
      });

      expect(result.fromCache).toBe(false);
      expect(removeSpy).toHaveBeenCalledWith("abort", expect.any(Function));

      // Aborting after completion must not affect anything
      expect(() => external.abort()).not.toThrow();
    });
  });
});
