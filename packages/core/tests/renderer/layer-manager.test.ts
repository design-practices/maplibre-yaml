import { describe, it, expect, beforeEach, vi, afterEach } from "vitest";
import { LayerManager } from "../../src/renderer/layer-manager";

describe("LayerManager", () => {
  let mockMap: any;
  let manager: LayerManager;
  let callbacks: any;

  beforeEach(() => {
    mockMap = {
      addSource: vi.fn(),
      getSource: vi.fn(),
      addLayer: vi.fn(),
      getLayer: vi.fn(),
      removeLayer: vi.fn(),
      removeSource: vi.fn(),
      setLayoutProperty: vi.fn(),
    };

    callbacks = {
      onDataLoading: vi.fn(),
      onDataLoaded: vi.fn(),
      onDataError: vi.fn(),
    };

    manager = new LayerManager(mockMap, callbacks);
  });

  describe("addLayer", () => {
    it("adds a layer with inline GeoJSON data", async () => {
      const layer = {
        id: "test-layer",
        type: "circle" as const,
        visible: true,
        toggleable: false,
        source: {
          type: "geojson" as const,
          data: {
            type: "FeatureCollection" as const,
            features: [],
          },
        },
        paint: {
          "circle-radius": 10,
        },
      };

      await manager.addLayer(layer);

      expect(mockMap.addSource).toHaveBeenCalledWith(
        "test-layer-source",
        expect.objectContaining({
          type: "geojson",
          data: layer.source.data,
        })
      );

      expect(mockMap.addLayer).toHaveBeenCalledWith(
        expect.objectContaining({
          id: "test-layer",
          type: "circle",
          source: "test-layer-source",
          paint: { "circle-radius": 10 },
        }),
        undefined
      );
    });

    it("adds a layer with vector source", async () => {
      const layer = {
        id: "vector-layer",
        type: "fill" as const,
        visible: true,
        toggleable: false,
        source: {
          type: "vector" as const,
          url: "https://example.com/tiles.json",
        },
      };

      await manager.addLayer(layer);

      expect(mockMap.addSource).toHaveBeenCalledWith(
        "vector-layer-source",
        expect.objectContaining({
          type: "vector",
          url: "https://example.com/tiles.json",
        })
      );
    });

    it("wraps a literal colour in a feature-state case for hover.highlight", async () => {
      const layer = {
        id: "pts",
        type: "circle" as const,
        visible: true,
        toggleable: false,
        source: {
          type: "geojson" as const,
          data: { type: "FeatureCollection" as const, features: [] },
        },
        paint: { "circle-color": "#ff0000" },
        interactive: { hover: { highlight: true } },
      };

      await manager.addLayer(layer as any);

      // Without this, setFeatureState fires but nothing renders differently.
      const spec = mockMap.addLayer.mock.calls[0][0];
      expect(spec.paint["circle-color"]).toEqual([
        "case",
        ["boolean", ["feature-state", "hover"], false],
        expect.any(String),
        "#ff0000",
      ]);
    });

    it("leaves an authored expression untouched and warns", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const authored = ["get", "color"];
      const layer = {
        id: "pts",
        type: "circle" as const,
        visible: true,
        toggleable: false,
        source: {
          type: "geojson" as const,
          data: { type: "FeatureCollection" as const, features: [] },
        },
        paint: { "circle-color": authored },
        interactive: { hover: { highlight: true } },
      };

      await manager.addLayer(layer as any);

      // Overwriting would silently discard the author's data-driven styling.
      const spec = mockMap.addLayer.mock.calls[0][0];
      expect(spec.paint["circle-color"]).toEqual(authored);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("expression"));
      warn.mockRestore();
    });

    it("wraps a classify-generated colour too, without a warning, and leaves layer.paint as it was", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const { resolveClassify, applyClassifyToSpec } = await import("../../src/classify/compile");
      const record = resolveClassify({ field: "v", breaks: [10], colors: ["#000000", "#ffffff"] }, "circle");
      const layer = applyClassifyToSpec(
        {
          id: "pts",
          type: "circle",
          visible: true,
          toggleable: false,
          source: { type: "geojson", data: { type: "FeatureCollection", features: [] } },
          interactive: { hover: { highlight: true } },
        },
        record
      ) as any;
      const classified = layer.paint["circle-color"];

      await manager.addLayer(layer);

      const spec = mockMap.addLayer.mock.calls[0][0];
      expect(spec.paint["circle-color"]).toEqual([
        "case",
        ["boolean", ["feature-state", "hover"], false],
        expect.any(String),
        classified,
      ]);
      expect(warn).not.toHaveBeenCalledWith(expect.stringContaining("already an expression"));
      // The renderer's layer keeps the plain classified colour (a re-add or
      // computed breaks must not wrap twice).
      expect(layer.paint["circle-color"]).toEqual(classified);
      warn.mockRestore();
    });

    it("does not rewrite paint when highlight is absent", async () => {
      const layer = {
        id: "pts",
        type: "circle" as const,
        visible: true,
        toggleable: false,
        source: {
          type: "geojson" as const,
          data: { type: "FeatureCollection" as const, features: [] },
        },
        paint: { "circle-color": "#ff0000" },
      };

      await manager.addLayer(layer as any);

      const spec = mockMap.addLayer.mock.calls[0][0];
      expect(spec.paint["circle-color"]).toBe("#ff0000");
    });

    it("enables generateId, quietly, when the source has no id strategy", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const layer = {
        id: "pts",
        type: "circle" as const,
        visible: true,
        toggleable: false,
        source: {
          type: "geojson" as const,
          data: { type: "FeatureCollection" as const, features: [] },
        },
        interactive: { hover: { highlight: true } },
      };

      await manager.addLayer(layer as any);

      expect(mockMap.addSource).toHaveBeenCalledWith(
        "pts-source",
        expect.objectContaining({ generateId: true })
      );
      // Ids are the library's job here, not the author's: nothing to warn.
      expect(warn).not.toHaveBeenCalledWith(expect.stringContaining("generateId"));
      warn.mockRestore();
    });

    it("respects an authored promoteId instead of generating ids", async () => {
      const layer = {
        id: "pts",
        type: "circle" as const,
        visible: true,
        toggleable: false,
        source: {
          type: "geojson" as const,
          data: { type: "FeatureCollection" as const, features: [] },
          promoteId: "stationId",
        },
        interactive: { hover: { highlight: true } },
      };

      await manager.addLayer(layer as any);

      const spec = mockMap.addSource.mock.calls[0][1];
      expect(spec.promoteId).toBe("stationId");
      expect(spec.generateId).toBeUndefined();
    });

    it("forwards lineMetrics and friends on an inline geojson source (ml-tfd.8 family)", async () => {
      // Dropping schema-accepted options silently disabled the features
      // that read them — line-gradient needs lineMetrics (gallery find).
      await manager.addLayer({
        id: "grad",
        type: "line",
        visible: true,
        toggleable: false,
        source: {
          type: "geojson",
          lineMetrics: true,
          tolerance: 0.4,
          buffer: 64,
          maxzoom: 12,
          attribution: "test",
          data: { type: "FeatureCollection", features: [] },
        },
      } as any);

      const spec = mockMap.addSource.mock.calls[0][1];
      expect(spec).toEqual(
        expect.objectContaining({
          lineMetrics: true,
          tolerance: 0.4,
          buffer: 64,
          maxzoom: 12,
          attribution: "test",
        })
      );
    });

    it("sanitizes source attribution before MapLibre sees it (GHSA-jrc7-96c5-q579)", async () => {
      // MapLibre renders attribution as HTML through a bypassable sanitizer;
      // every source path funnels through one sanitizing addSource.
      await manager.addLayer({
        id: "attr",
        type: "fill",
        visible: true,
        toggleable: false,
        source: {
          type: "vector",
          tiles: ["https://tiles.test/{z}/{x}/{y}.pbf"],
          attribution: '<b>x</b> <a href="https://ok.test/" title="t">ok</a>',
        },
      } as any);

      const spec = mockMap.addSource.mock.calls[0][1];
      expect(spec.attribution).toBe('&lt;b&gt;x&lt;/b&gt; <a href="https://ok.test/">ok</a>');
    });

    it("sanitizes attribution on named sources too", () => {
      manager.registerSources({
        named: { type: "raster", tiles: ["https://t.test/{z}/{x}/{y}.png"], attribution: "<i>n</i>" },
      });
      const spec = mockMap.addSource.mock.calls[0][1];
      expect(spec.attribution).toBe("&lt;i&gt;n&lt;/i&gt;");
    });

    it("throws a clear error for a $ref source instead of silently skipping (ml-tfd.8)", async () => {
      // Falling through addSource's type chain left the layer pointing at a
      // source that was never added; MapLibre then killed the document with
      // an opaque style error.
      await expect(
        manager.addLayer({
          id: "p",
          type: "circle",
          visible: true,
          toggleable: false,
          source: { $ref: "#/sources/cities" },
        } as any)
      ).rejects.toThrow(/"\$ref" reference, which only the parser resolves/);
    });

    it("adds a background layer without resolving any source (ml-chf)", async () => {
      const layer = {
        id: "backdrop",
        type: "background" as const,
        visible: true,
        toggleable: false,
        paint: { "background-color": "#cfe8c9", "background-opacity": 0.8 },
      };

      // Previously this dereferenced `layer.source.type` on undefined and
      // threw — a schema-valid background layer killed the whole document.
      await manager.addLayer(layer as any);

      expect(mockMap.addSource).not.toHaveBeenCalled();
      const spec = mockMap.addLayer.mock.calls[0][0];
      expect(spec).toEqual(
        expect.objectContaining({ id: "backdrop", type: "background" })
      );
      expect(spec).not.toHaveProperty("source");
      expect(spec.paint["background-color"]).toBe("#cfe8c9");
    });

    it("removes a background layer without touching any source", async () => {
      await manager.addLayer({
        id: "backdrop",
        type: "background",
        visible: true,
        toggleable: false,
      } as any);
      mockMap.getLayer.mockReturnValue(true);
      mockMap.getSource = vi.fn(() => undefined);

      manager.removeLayer("backdrop");

      expect(mockMap.removeLayer).toHaveBeenCalledWith("backdrop");
      expect(mockMap.removeSource).not.toHaveBeenCalled();
    });

    it("adds a hillshade layer with a raster-dem source", async () => {
      const layer = {
        id: "terrain",
        type: "hillshade" as const,
        visible: true,
        toggleable: false,
        source: {
          type: "raster-dem" as const,
          tiles: ["https://example.com/dem/{z}/{x}/{y}.png"],
          encoding: "terrarium" as const,
          tileSize: 256,
        },
      };

      await manager.addLayer(layer as any);

      expect(mockMap.addSource).toHaveBeenCalledWith(
        "terrain-source",
        expect.objectContaining({
          type: "raster-dem",
          tiles: ["https://example.com/dem/{z}/{x}/{y}.png"],
          encoding: "terrarium",
          tileSize: 256,
        })
      );
      expect(mockMap.addLayer).toHaveBeenCalledWith(
        expect.objectContaining({ id: "terrain", type: "hillshade" }),
        undefined
      );
    });

    it("forwards every raster-dem field, including custom-encoding factors", async () => {
      const layer = {
        id: "terrain",
        type: "hillshade" as const,
        visible: true,
        toggleable: false,
        source: {
          type: "raster-dem" as const,
          url: "https://example.com/terrain.json",
          encoding: "custom" as const,
          redFactor: 256,
          greenFactor: 1,
          blueFactor: 1 / 256,
          baseShift: 32768,
          tileSize: 512,
          minzoom: 2,
          maxzoom: 14,
          bounds: [-180, -85, 180, 85],
          attribution: "© Example Terrain",
        },
      };

      await manager.addLayer(layer as any);

      // Exact equality, not objectContaining: a dropped field would make
      // `encoding: custom` decode as mapbox with no diagnostic.
      expect(mockMap.addSource).toHaveBeenCalledWith("terrain-source", {
        type: "raster-dem",
        url: "https://example.com/terrain.json",
        encoding: "custom",
        redFactor: 256,
        greenFactor: 1,
        blueFactor: 1 / 256,
        baseShift: 32768,
        tileSize: 512,
        minzoom: 2,
        maxzoom: 14,
        bounds: [-180, -85, 180, 85],
        attribution: "© Example Terrain",
      });
    });

    it("sets initial visibility to none when visible is false", async () => {
      const layer = {
        id: "hidden-layer",
        type: "circle" as const,
        visible: false,
        toggleable: false,
        source: {
          type: "geojson" as const,
          data: { type: "FeatureCollection" as const, features: [] },
        },
      };

      await manager.addLayer(layer);

      expect(mockMap.addLayer).toHaveBeenCalledWith(
        expect.objectContaining({
          layout: expect.objectContaining({
            visibility: "none",
          }),
        }),
        undefined
      );
    });

    it("adds layer with before parameter", async () => {
      const layer = {
        id: "ordered-layer",
        type: "circle" as const,
        visible: true,
        toggleable: false,
        source: {
          type: "geojson" as const,
          data: { type: "FeatureCollection" as const, features: [] },
        },
        before: "existing-layer",
      };

      mockMap.getLayer.mockImplementation((id: string) => (id === "existing-layer" ? { id } : undefined));
      await manager.addLayer(layer);

      expect(mockMap.addLayer).toHaveBeenCalledWith(
        expect.anything(),
        "existing-layer"
      );
    });

    it("a before: naming no layer on the map adds the layer on top, with a did-you-mean hint (ml-aot.119)", async () => {
      callbacks.onLayerHint = vi.fn();
      mockMap.getLayer.mockImplementation((id: string) =>
        ["places_subplace", "water"].includes(id) ? { id } : undefined
      );
      mockMap.getStyle = () => ({ layers: [{ id: "water" }, { id: "places_subplace" }] });
      await manager.addLayer({
        id: "dot",
        type: "circle" as const,
        visible: true,
        toggleable: false,
        source: { type: "geojson" as const, data: { type: "FeatureCollection" as const, features: [] } },
        before: "places_subplaces",
      });
      // Added, on top — not refused by MapLibre and lost.
      expect(mockMap.addLayer).toHaveBeenCalledWith(expect.objectContaining({ id: "dot" }), undefined);
      expect(callbacks.onLayerHint).toHaveBeenCalledWith(
        "dot",
        "Layer `dot`: `before: places_subplaces` names no layer on this map, so the layer is drawn on top instead. " +
          "Did you mean `places_subplace`?"
      );
    });

    it("a before: naming another of the document's layers, not added yet, is kept", async () => {
      callbacks.onLayerHint = vi.fn();
      // `later` is claimed first (its source still loading), then `dot` asks to go under it.
      let release!: () => void;
      const slow = new Promise<void>((r) => (release = r));
      const original = mockMap.addSource;
      mockMap.addSource = vi.fn(async () => slow);
      const first = manager.addLayer({
        id: "later",
        type: "circle" as const,
        visible: true,
        toggleable: false,
        source: { type: "geojson" as const, data: { type: "FeatureCollection" as const, features: [] } },
      });
      mockMap.addSource = original;
      await manager.addLayer({
        id: "dot",
        type: "circle" as const,
        visible: true,
        toggleable: false,
        source: { type: "geojson" as const, data: { type: "FeatureCollection" as const, features: [] } },
        before: "later",
      });
      release();
      await first;
      expect(mockMap.addLayer).toHaveBeenCalledWith(expect.objectContaining({ id: "dot" }), "later");
      expect(callbacks.onLayerHint).not.toHaveBeenCalled();
    });

    it("includes optional layer properties", async () => {
      const layer = {
        id: "complex-layer",
        type: "circle" as const,
        visible: true,
        toggleable: false,
        source: {
          type: "geojson" as const,
          data: { type: "FeatureCollection" as const, features: [] },
        },
        minzoom: 5,
        maxzoom: 15,
        filter: ["==", "type", "point"],
      };

      await manager.addLayer(layer);

      expect(mockMap.addLayer).toHaveBeenCalledWith(
        expect.objectContaining({
          minzoom: 5,
          maxzoom: 15,
          filter: ["==", "type", "point"],
        }),
        undefined
      );
    });
  });

  describe("named sources (U7)", () => {
    /** A block-level named source, as `sources:` declares it. */
    const namedGeojson = (extra: Record<string, unknown> = {}) => ({
      type: "geojson" as const,
      data: { type: "FeatureCollection" as const, features: [] },
      ...extra,
    });

    it("registers a named source once for two referencing layers", async () => {
      manager.registerSources({ shared: namedGeojson() });

      expect(mockMap.addSource).toHaveBeenCalledTimes(1);
      expect(mockMap.addSource).toHaveBeenCalledWith(
        "shared",
        expect.objectContaining({ type: "geojson" })
      );
    });

    it("scrubs YAML-only keys before handing the spec to MapLibre", async () => {
      manager.registerSources({
        shared: namedGeojson({
          refresh: { refreshInterval: 5000, updateStrategy: "replace" },
          cache: { enabled: true },
          prefetchedData: { type: "FeatureCollection", features: [] },
        }),
      });

      const [, spec] = mockMap.addSource.mock.calls[0];
      // These drive our own machinery; MapLibre would reject or ignore them.
      expect(spec).not.toHaveProperty("refresh");
      expect(spec).not.toHaveProperty("cache");
      expect(spec).not.toHaveProperty("prefetchedData");
      expect(spec).toHaveProperty("data");
    });

    it("updateData reaches a named source, not a derived one", async () => {
      manager.registerSources({ shared: namedGeojson() });
      const setData = vi.fn();
      mockMap.getSource = vi.fn((id: string) =>
        id === "shared" ? { setData } : undefined
      );

      await manager.addLayer({
        id: "a",
        type: "circle",
        visible: true,
        toggleable: false,
        source: "shared",
      } as any);

      const next = { type: "FeatureCollection", features: [] } as any;
      manager.updateData("a", next);

      // Previously resolved `a-source`, which does not exist for a named
      // source, so the update silently did nothing.
      expect(setData).toHaveBeenCalledWith(next);
    });

    it("updating through one layer is visible to its siblings on the same source", async () => {
      manager.registerSources({ shared: namedGeojson() });
      const setData = vi.fn();
      mockMap.getSource = vi.fn((id: string) =>
        id === "shared" ? { setData } : undefined
      );

      for (const id of ["a", "b"]) {
        await manager.addLayer({
          id,
          type: "circle",
          visible: true,
          toggleable: false,
          source: "shared",
        } as any);
      }

      manager.updateData("a", { type: "FeatureCollection", features: [] } as any);

      // One source backs both layers, so one setData serves both. Documented
      // behaviour, not an accident.
      expect(setData).toHaveBeenCalledTimes(1);
      expect(manager.getSourceIdForLayer("b")).toBe("shared");
    });

    it("stops polling only when the last referencing layer is removed", async () => {
      manager.registerSources({
        shared: namedGeojson({
          url: "https://example.com/d.geojson",
          refresh: { refreshInterval: 5000, updateStrategy: "replace" },
        }),
      });
      mockMap.getSource = vi.fn(() => ({ setData: vi.fn() }));

      for (const id of ["a", "b"]) {
        await manager.addLayer({
          id,
          type: "circle",
          visible: true,
          toggleable: false,
          source: "shared",
        } as any);
      }

      expect(manager.isRefreshing("shared")).toBe(true);
      manager.removeLayer("a");
      expect(manager.isRefreshing("shared")).toBe(true); // b still needs it
      manager.removeLayer("b");
      expect(manager.isRefreshing("shared")).toBe(false);
    });

    it("a file read by view stops reading — and its zoom-in line goes — with its last layer, and resumes with the next (ml-cnv.32)", async () => {
      manager.registerSources({ parcels: namedGeojson() });
      mockMap.getSource = vi.fn(() => ({ setData: vi.fn() }));
      const loader = { readsByView: true, extent: undefined, minzoom: 10, start: vi.fn(), destroy: vi.fn(), suspend: vi.fn(), resume: vi.fn() };
      (manager as any).formatLoaders.set("parcels", loader);
      const add = (id: string) =>
        manager.addLayer({ id, type: "fill", visible: true, toggleable: false, source: "parcels" } as any);
      await add("lots");
      await add("outlines");
      expect(loader.resume).toHaveBeenCalledTimes(1); // the first layer (a no-op unless suspended)
      manager.removeLayer("lots");
      expect(loader.suspend).not.toHaveBeenCalled(); // outlines still draws it
      manager.removeLayer("outlines");
      expect(loader.suspend).toHaveBeenCalledTimes(1);
      await add("lots-again");
      expect(loader.resume).toHaveBeenCalledTimes(2);
    });

    // `url` is our key, not MapLibre's — a geojson source spec carrying it
    // fails style validation and aborted the whole render. The named path
    // must route through the DataFetcher like inline layer sources do.
    describe("named source with url", () => {
      const remoteFC = {
        type: "FeatureCollection" as const,
        features: [
          {
            type: "Feature" as const,
            geometry: { type: "Point" as const, coordinates: [0, 0] },
            properties: { mag: 3 },
          },
        ],
      };

      const okResponse = () => ({
        ok: true,
        status: 200,
        statusText: "OK",
        headers: { get: () => null },
        json: async () => remoteFC,
      });

      afterEach(() => {
        vi.unstubAllGlobals();
      });

      it("adds the source without the url key, with initial data and cluster options", async () => {
        vi.stubGlobal("fetch", vi.fn(async () => okResponse()));

        manager.registerSources({
          quakes: {
            type: "geojson",
            url: "https://example.com/quakes.geojson",
            cluster: true,
            clusterRadius: 50,
          },
        });

        // The source lands synchronously so string-ref layers can attach.
        expect(mockMap.addSource).toHaveBeenCalledTimes(1);
        const [id, spec] = mockMap.addSource.mock.calls[0];
        expect(id).toBe("quakes");
        expect(spec).not.toHaveProperty("url");
        expect(spec.data).toEqual({ type: "FeatureCollection", features: [] });
        expect(spec.cluster).toBe(true);
        expect(spec.clusterRadius).toBe(50);
      });

      it("resolves the fetch into setData and fires data events keyed by the source id", async () => {
        vi.stubGlobal("fetch", vi.fn(async () => okResponse()));
        const setData = vi.fn();

        // registerSources consults getSource BEFORE adding (idempotence
        // pre-check), so it must see nothing during registration — only the
        // later fetch resolution should find the live source.
        manager.registerSources({
          quakes: { type: "geojson", url: "https://example.com/quakes.geojson" },
        });
        mockMap.getSource = vi.fn((id: string) =>
          id === "quakes" ? { setData } : undefined
        );

        await vi.waitFor(() => {
          expect(setData).toHaveBeenCalledWith(remoteFC);
        });
        expect(callbacks.onDataLoading).toHaveBeenCalledWith("quakes");
        expect(callbacks.onDataLoaded).toHaveBeenCalledWith("quakes", 1);
      });

      it("reports a failed fetch through onDataError instead of throwing", async () => {
        vi.stubGlobal(
          "fetch",
          // 404: non-retryable per isRetryableError, so the error surfaces
          // immediately instead of after the retry backoff schedule.
          vi.fn(async () => ({
            ok: false,
            status: 404,
            statusText: "Not Found",
            headers: { get: () => null },
            json: async () => ({}),
          }))
        );

        manager.registerSources({
          quakes: { type: "geojson", url: "https://example.com/quakes.geojson" },
        });

        await vi.waitFor(() => {
          expect(callbacks.onDataError).toHaveBeenCalledWith(
            "quakes",
            expect.anything()
          );
        });
      });

      it("awaits a load the host already started instead of fetching again (ml-aot.75)", async () => {
        const fetch = vi.fn(async () => okResponse());
        vi.stubGlobal("fetch", fetch);
        const setData = vi.fn();
        let land!: (fc: typeof remoteFC) => void;
        const pending = new Promise<typeof remoteFC>((resolve) => (land = resolve));
        const prefetched = new LayerManager(mockMap, callbacks, { pending: { quakes: pending } });
        prefetched.registerSources({
          quakes: { type: "geojson", url: "https://example.com/quakes.geojson" },
        });
        mockMap.getSource = vi.fn((id: string) => (id === "quakes" ? { setData } : undefined));
        expect(callbacks.onDataLoading).toHaveBeenCalledWith("quakes");
        land(remoteFC);
        await vi.waitFor(() => expect(setData).toHaveBeenCalledWith(remoteFC));
        expect(callbacks.onDataLoaded).toHaveBeenCalledWith("quakes", 1);
        expect(prefetched.getSourceData("quakes")).toEqual(remoteFC);
        expect(fetch).not.toHaveBeenCalled();
      });

      it("a pending load that fails is reported like a failed fetch", async () => {
        const failed = Promise.reject(Object.assign(new Error("HTTP 404: Not Found for q"), { url: "q" }));
        failed.catch(() => {});
        const prefetched = new LayerManager(mockMap, callbacks, { pending: { quakes: failed } });
        prefetched.registerSources({ quakes: { type: "geojson", url: "q" } });
        await vi.waitFor(() =>
          expect(callbacks.onDataError).toHaveBeenCalledWith("quakes", expect.objectContaining({ url: "q" }))
        );
      });
    });
  });

  describe("removeLayer", () => {
    it("removes layer and source", () => {
      mockMap.getLayer.mockReturnValue(true);
      mockMap.getSource.mockReturnValue(true);

      manager.removeLayer("test-layer");

      expect(mockMap.removeLayer).toHaveBeenCalledWith("test-layer");
      expect(mockMap.removeSource).toHaveBeenCalledWith("test-layer-source");
    });

    it("handles missing layer gracefully", () => {
      mockMap.getLayer.mockReturnValue(null);
      mockMap.getSource.mockReturnValue(null);

      expect(() => manager.removeLayer("nonexistent")).not.toThrow();
    });
  });

  describe("setVisibility", () => {
    it("shows a layer", () => {
      mockMap.getLayer.mockReturnValue(true);

      manager.setVisibility("test-layer", true);

      expect(mockMap.setLayoutProperty).toHaveBeenCalledWith(
        "test-layer",
        "visibility",
        "visible"
      );
    });

    it("hides a layer", () => {
      mockMap.getLayer.mockReturnValue(true);

      manager.setVisibility("test-layer", false);

      expect(mockMap.setLayoutProperty).toHaveBeenCalledWith(
        "test-layer",
        "visibility",
        "none"
      );
    });

    it("does nothing for nonexistent layer", () => {
      mockMap.getLayer.mockReturnValue(null);

      manager.setVisibility("nonexistent", true);

      expect(mockMap.setLayoutProperty).not.toHaveBeenCalled();
    });
  });

  describe("updateData", () => {
    it("updates GeoJSON source data", () => {
      const mockSource = {
        setData: vi.fn(),
      };
      mockMap.getSource.mockReturnValue(mockSource);

      const newData = {
        type: "FeatureCollection" as const,
        features: [
          {
            type: "Feature" as const,
            geometry: { type: "Point" as const, coordinates: [0, 0] },
            properties: {},
          },
        ],
      };

      manager.updateData("test-layer", newData);

      expect(mockMap.getSource).toHaveBeenCalledWith("test-layer-source");
      expect(mockSource.setData).toHaveBeenCalledWith(newData);
    });

    it("handles missing source gracefully", () => {
      mockMap.getSource.mockReturnValue(null);

      const newData = {
        type: "FeatureCollection" as const,
        features: [],
      };

      expect(() => manager.updateData("test-layer", newData)).not.toThrow();
    });
  });

  describe("destroy", () => {
    it("cleans up all resources", () => {
      manager.destroy();

      // Verify no errors thrown
      expect(true).toBe(true);
    });

    it("a first-render layer whose url: is still downloading never reaches the map, and its download is aborted (ml-r89)", async () => {
      let signal: AbortSignal | undefined;
      let respond!: () => void;
      vi.stubGlobal(
        "fetch",
        vi.fn((_url: string, init?: { signal?: AbortSignal }) => {
          signal = init?.signal;
          return new Promise((resolve, reject) => {
            respond = () =>
              resolve({
                ok: true,
                status: 200,
                statusText: "OK",
                headers: { get: () => null },
                json: async () => ({ type: "FeatureCollection", features: [] }),
              });
            init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
          });
        })
      );
      try {
        const added = manager.addLayer({
          id: "late",
          type: "circle",
          source: { type: "geojson", url: "https://example.com/late.geojson" },
        } as any);
        await new Promise((r) => setTimeout(r, 0));
        expect(signal).toBeDefined();
        manager.destroy();
        expect(signal!.aborted).toBe(true);
        respond();
        await added;
        expect(mockMap.addLayer).not.toHaveBeenCalled();
        expect(callbacks.onDataError).not.toHaveBeenCalled();
      } finally {
        vi.unstubAllGlobals();
      }
    });
  });

  describe("duplicate layer ids (review F3)", () => {
    const inline = (id: string, type: "line" | "circle") => ({
      id,
      type,
      visible: true,
      toggleable: false,
      source: { type: "geojson" as const, data: { type: "FeatureCollection" as const, features: [] } },
    });

    it("the first layer wins; the repeat is refused before it touches any source, with a plain message", async () => {
      const first = manager.addLayer(inline("walk", "line") as any);
      const second = manager.addLayer(inline("walk", "circle") as any);
      await first;
      await expect(second).rejects.toThrow(
        "Another layer already has id `walk`: the first one is drawn and this one is skipped. Give each layer its own id."
      );
      expect(mockMap.addSource).toHaveBeenCalledTimes(1);
      expect(mockMap.addLayer).toHaveBeenCalledTimes(1);
      expect(mockMap.addLayer.mock.calls[0][0]).toMatchObject({ id: "walk", type: "line" });
    });

    it("a layer that failed to add does not hold its id", async () => {
      const bad = { id: "walk", type: "line", visible: true, toggleable: false, source: "nope" };
      await expect(manager.addLayer(bad as any)).rejects.toThrow("Source `nope` doesn't exist.");
      await expect(manager.addLayer(inline("walk", "line") as any)).resolves.toBeUndefined();
    });

    it("a removed layer's id can be used again", async () => {
      await manager.addLayer(inline("walk", "line") as any);
      manager.removeLayer("walk");
      await expect(manager.addLayer(inline("walk", "circle") as any)).resolves.toBeUndefined();
    });
  });
  // ml-aot.141: a `merge` refresh whose features have no key used to drop
  // them all. They are kept now, and the source says why, once.
  describe("merge updates with keyless features", () => {
    const fc = (features: any[]) => ({ type: "FeatureCollection" as const, features });
    const keyless = (n: number) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: [n, n] },
      properties: { mag: n, place: `p${n}`, time: n },
    });

    it("keeps the features and hints once per source, naming the key and real properties", async () => {
      const setData = vi.fn();
      mockMap.getSource.mockReturnValue({ setData });
      const onSourceHint = vi.fn();
      manager = new LayerManager(mockMap, { ...callbacks, onSourceHint });
      // Updates arrive only from a running pipeline, which has the live chunk in.
      await (manager as any).loadLive("quakes-layer", "quakes");
      const update = (data: any) =>
        (manager as any).handleDataUpdate("quakes", "quakes-layer", data, {
          strategy: "merge",
          updateKey: "eventId",
        });

      update(fc([keyless(1), keyless(2)]));
      update(fc([keyless(3), keyless(4), keyless(5)]));

      // The second update's keyless batch replaced the first's: not 0, not 5.
      expect(setData.mock.calls.at(-1)[0].features).toHaveLength(3);
      expect(callbacks.onDataLoaded).toHaveBeenLastCalledWith("quakes-layer", 3);
      expect(onSourceHint).toHaveBeenCalledTimes(1);
      const [sourceId, message] = onSourceHint.mock.calls[0];
      expect(sourceId).toBe("quakes");
      expect(message).toContain("`eventId`");
      expect(message).toContain("`mag`, `place`, `time`");
    });

    it("says nothing when every feature has a key (property or top-level id)", async () => {
      mockMap.getSource.mockReturnValue({ setData: vi.fn() });
      const onSourceHint = vi.fn();
      manager = new LayerManager(mockMap, { ...callbacks, onSourceHint });
      await (manager as any).loadLive("quakes-layer", "quakes");
      (manager as any).handleDataUpdate(
        "quakes",
        "quakes-layer",
        fc([{ ...keyless(1), id: "ci1" }, { ...keyless(2), properties: { id: "x" } }]),
        { strategy: "merge", updateKey: "id" }
      );
      expect(onSourceHint).not.toHaveBeenCalled();
    });
  });
  // ml-aot.142: feature ids for hover.highlight came only to inline data. A
  // file loaded by `url:` — the usual way a student's data arrives — got a
  // console warning and no highlight.
  describe("feature ids for hover.highlight on every GeoJSON source path", () => {
    const fc = { type: "FeatureCollection" as const, features: [] as any[] };
    const okResponse = () => ({
      ok: true,
      status: 200,
      statusText: "OK",
      headers: { get: () => null },
      json: async () => fc,
    });
    const highlighted = (source: unknown, extra: Record<string, unknown> = {}) => ({
      id: "pts",
      type: "circle" as const,
      visible: true,
      toggleable: false,
      source,
      interactive: { hover: { highlight: true } },
      ...extra,
    });
    const specFor = (id: string) =>
      mockMap.addSource.mock.calls.find((c: any[]) => c[0] === id)?.[1];

    beforeEach(() => {
      vi.stubGlobal("fetch", vi.fn(async () => okResponse()));
    });
    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it("an inline layer source loaded from url:", async () => {
      await manager.addLayer(
        highlighted({ type: "geojson", url: "https://example.com/pts.geojson" }) as any
      );
      expect(specFor("pts-source")).toMatchObject({ generateId: true });
    });

    it("a named source loaded from url:, when a highlighted layer draws from it", () => {
      manager = new LayerManager(mockMap, callbacks, {
        namedSourcesNeedingIds: new Set(["quakes"]),
      });
      manager.registerSources({
        quakes: { type: "geojson", url: "https://example.com/quakes.geojson" },
        plain: { type: "geojson", url: "https://example.com/plain.geojson" },
      });
      expect(specFor("quakes")).toMatchObject({ generateId: true });
      // Only where a layer needs feature-state: other sources keep their ids.
      expect(specFor("plain").generateId).toBeUndefined();
    });

    it("a named source with inline data", () => {
      manager = new LayerManager(mockMap, callbacks, {
        namedSourcesNeedingIds: new Set(["inline"]),
      });
      manager.registerSources({ inline: { type: "geojson", data: fc } });
      expect(specFor("inline")).toMatchObject({ generateId: true });
    });

    it("a FlatGeobuf url: decoded into a GeoJSON source", async () => {
      // The source is added (with its ids) before the reader starts; the
      // reader itself needs a real map, so its failure here is irrelevant.
      await manager
        .addLayer(highlighted({ type: "geojson", url: "https://example.com/pts.fgb" }) as any)
        .catch(() => {});
      expect(specFor("pts-source")).toMatchObject({ generateId: true });
    });

    it("the author's generateId or promoteId wins, generateId: false included", async () => {
      manager = new LayerManager(mockMap, callbacks, {
        namedSourcesNeedingIds: new Set(["off", "promoted"]),
      });
      manager.registerSources({
        off: { type: "geojson", url: "https://example.com/a.geojson", generateId: false },
        promoted: { type: "geojson", url: "https://example.com/b.geojson", promoteId: "code" },
      });
      await manager.addLayer(
        highlighted({ type: "geojson", data: fc, generateId: false }) as any
      );
      expect(specFor("off").generateId).toBe(false);
      expect(specFor("promoted")).toMatchObject({ promoteId: "code" });
      expect(specFor("promoted").generateId).toBeUndefined();
      expect(specFor("pts-source").generateId).toBe(false);
    });

    it("a url: source with a merge refresh still gets generated ids", async () => {
      // Merge keeps keyed features in place, so index ids stay stable; and
      // promoteId on the key would miss features keyed by a top-level id.
      await manager.addLayer(
        highlighted({
          type: "geojson",
          url: "https://example.com/pts.geojson",
          refresh: { refreshInterval: 60_000, updateStrategy: "merge", updateKey: "id" },
        }) as any
      );
      expect(specFor("pts-source")).toMatchObject({ generateId: true });
      expect(specFor("pts-source").promoteId).toBeUndefined();
      manager.destroy();
    });
  });
  describe("live documents (U2): replaceLayer, moveLayer, setLayerProperty, settlement", () => {
    /** A map double with a real layer order and source table. */
    const styleMap = (basemap: string[] = ["land"]) => {
      const layers: any[] = basemap.map((id) => ({ id, type: "fill", source: "basemap" }));
      const sources: Record<string, any> = { basemap: { type: "vector" } };
      const find = (id: string) => layers.findIndex((l) => l.id === id);
      return {
        order: () => layers.map((l) => l.id),
        getStyle: vi.fn(() => ({ layers: layers.map((l) => ({ ...l })), sources: { ...sources } })),
        getLayer: vi.fn((id: string) => layers[find(id)]),
        addLayer: vi.fn((spec: any, before?: string) => {
          if (before === undefined) layers.push({ ...spec });
          else {
            const index = find(before);
            if (index < 0) throw new Error(`Layer with id "${before}" does not exist on this map.`);
            layers.splice(index, 0, { ...spec });
          }
        }),
        removeLayer: vi.fn((id: string) => {
          if (find(id) >= 0) layers.splice(find(id), 1);
        }),
        moveLayer: vi.fn((id: string, before?: string) => {
          const [entry] = layers.splice(find(id), 1);
          if (before === undefined) layers.push(entry);
          else layers.splice(find(before), 0, entry);
        }),
        addSource: vi.fn((id: string, spec: any) => {
          sources[id] = { ...spec, setData: vi.fn() };
        }),
        removeSource: vi.fn((id: string) => {
          delete sources[id];
        }),
        getSource: vi.fn((id: string) => sources[id]),
        setPaintProperty: vi.fn(),
        setLayoutProperty: vi.fn(),
        setFilter: vi.fn(),
        setLayerZoomRange: vi.fn(),
      };
    };
    const circle = (id: string, extra: Record<string, unknown> = {}) =>
      ({
        id,
        type: "circle",
        visible: true,
        toggleable: false,
        source: { type: "geojson", data: { type: "FeatureCollection", features: [] } },
        paint: { "circle-color": "#f00" },
        ...extra,
      }) as any;
    const namedGeojson = (extra: Record<string, unknown> = {}) => ({
      type: "geojson" as const,
      data: { type: "FeatureCollection" as const, features: [] },
      ...extra,
    });

    let map: ReturnType<typeof styleMap>;
    let hints: string[];

    beforeEach(() => {
      map = styleMap();
      hints = [];
      manager = new LayerManager(map as any, { ...callbacks, onLayerHint: (_id, message) => hints.push(message) });
    });

    it("addLayer takes an explicit before id that wins over the layer's own before:", async () => {
      await manager.addLayer(circle("a"));
      await manager.addLayer(circle("b"));
      await manager.addLayer(circle("x", { before: "b" }), "a");
      expect(map.order()).toEqual(["land", "x", "a", "b"]);
    });

    it("an explicit before id the map lacks falls back to the layer's own before: handling", async () => {
      await manager.addLayer(circle("a"));
      await manager.addLayer(circle("x", { before: "a" }), "missing");
      await manager.addLayer(circle("y"), "missing");
      expect(map.order()).toEqual(["land", "x", "a", "y"]);
    });

    it("ownsLayer tells document layers from host layers", async () => {
      await manager.addLayer(circle("a"));
      map.addLayer({ id: "h", type: "line", source: "basemap" });
      expect(manager.ownsLayer("a")).toBe(true);
      expect(manager.ownsLayer("h")).toBe(false);
      manager.removeLayer("a");
      expect(manager.ownsLayer("a")).toBe(false);
    });

    it("replaceLayer re-adds through the claim path: hover.highlight wraps paint and the source gets ids", async () => {
      await manager.addLayer(circle("a"));
      await manager.addLayer(circle("b"));
      map.addSource.mockClear();

      await manager.replaceLayer(circle("a", { interactive: { hover: { highlight: true } } }), "b");

      expect(map.removeLayer).toHaveBeenCalledWith("a");
      expect(map.removeSource).toHaveBeenCalledWith("a-source");
      expect(map.addSource).toHaveBeenCalledWith("a-source", expect.objectContaining({ generateId: true }));
      const [spec, before] = map.addLayer.mock.calls.at(-1)!;
      expect(before).toBe("b");
      expect(spec.paint["circle-color"]).toEqual(["case", ["boolean", ["feature-state", "hover"], false], expect.anything(), "#f00"]);
      expect(manager.ownsLayer("a")).toBe(true);
      expect(map.order()).toEqual(["land", "a", "b"]);
    });

    it("replaceLayer with no before id keeps the layer's slot on the map", async () => {
      await manager.addLayer(circle("a"));
      await manager.addLayer(circle("b"));
      map.addLayer({ id: "h", type: "line", source: "basemap" });

      await manager.replaceLayer(circle("b", { type: "fill", paint: {} }));

      expect(map.order()).toEqual(["land", "a", "b", "h"]);
    });

    it("replaceLayer re-adds a layer the host removed from the map", async () => {
      await manager.addLayer(circle("a"));
      await manager.addLayer(circle("b"));
      map.removeLayer("a");
      map.removeLayer.mockClear();

      await manager.replaceLayer(circle("a"), "b");

      expect(map.order()).toEqual(["land", "a", "b"]);
      expect(manager.ownsLayer("a")).toBe(true);
    });

    it("moveLayer moves only a document layer, before an anchor the map has or to the top", async () => {
      await manager.addLayer(circle("a"));
      await manager.addLayer(circle("b"));
      map.addLayer({ id: "h", type: "line", source: "basemap" });

      manager.moveLayer("b", "a");
      expect(map.order()).toEqual(["land", "b", "a", "h"]);
      manager.moveLayer("b", "missing");
      expect(map.order()).toEqual(["land", "a", "h", "b"]);
      manager.moveLayer("a");
      expect(map.order()).toEqual(["land", "h", "b", "a"]);
      expect(() => manager.moveLayer("h", "a")).toThrow(/not declared by the document/);
      expect(map.order()).toEqual(["land", "h", "b", "a"]);
    });

    it("setLayerProperty routes each target to its setter", async () => {
      await manager.addLayer(circle("a"));
      manager.setLayerProperty("a", "paint", "circle-color", "#0f0");
      manager.setLayerProperty("a", "layout", "circle-sort-key", 2);
      manager.setLayerProperty("a", "filter", "filter", ["==", "x", 1]);
      manager.setLayerProperty("a", "filter", "filter", undefined);
      manager.setLayerProperty("a", "zoom", "minzoom", 3);
      manager.setLayerProperty("a", "zoom", "maxzoom", undefined);
      manager.setLayerProperty("a", "visibility", "visibility", "none");
      expect(map.setPaintProperty).toHaveBeenCalledWith("a", "circle-color", "#0f0");
      expect(map.setLayoutProperty).toHaveBeenCalledWith("a", "circle-sort-key", 2);
      expect(map.setFilter).toHaveBeenCalledWith("a", ["==", "x", 1]);
      expect(map.setFilter).toHaveBeenCalledWith("a", null);
      expect(map.setLayerZoomRange).toHaveBeenCalledWith("a", 3, null);
      expect(map.setLayerZoomRange).toHaveBeenCalledWith("a", null, 24);
      expect(map.setLayoutProperty).toHaveBeenCalledWith("a", "visibility", "none");
      expect(() => manager.setLayerProperty("nope", "paint", "circle-color", "#000")).toThrow(/not declared by the document/);
      // Declared, then taken off the map by a host: no setter to call.
      map.removeLayer("a");
      expect(() => manager.setLayerProperty("a", "paint", "circle-color", "#000")).toThrow(/not on the map/);
    });

    it("setLayerProperty refuses a host's layer, as moveLayer does: no setter runs against it (KTD1)", async () => {
      await manager.addLayer(circle("a"));
      map.addLayer({ id: "h", type: "line", source: "basemap" });
      map.setPaintProperty.mockClear();
      map.setLayoutProperty.mockClear();

      expect(() => manager.setLayerProperty("h", "paint", "line-color", "#000")).toThrow(/"h" was not declared by the document, so "line-color" is not set/);
      expect(() => manager.setLayerProperty("h", "visibility", "visibility", "none")).toThrow(/not declared by the document/);
      expect(() => manager.setLayerProperty("h", "filter", "filter", ["==", "x", 1])).toThrow(/not declared by the document/);
      expect(map.setPaintProperty).not.toHaveBeenCalled();
      expect(map.setLayoutProperty).not.toHaveBeenCalled();
      expect(map.setFilter).not.toHaveBeenCalled();
    });

    it("addLayer with awaitData: false places a url-sourced layer before its fetch answers; the data still lands under its generation", async () => {
      let resolveFetch!: (value: { data: unknown; fromCache: boolean; featureCount: number; duration: number }) => void;
      const fetcher = { fetch: vi.fn(() => new Promise((resolve) => (resolveFetch = resolve))) };
      const callbacks = { onDataLoading: vi.fn(), onDataLoaded: vi.fn(), onDataError: vi.fn() };
      const lazy = new LayerManager(map, callbacks, { fetcher: fetcher as any });
      const layer = circle("quakes", { source: { type: "geojson", url: "https://example.com/quakes.geojson" } });

      let placed = false;
      const add = lazy.addLayer(layer, undefined, { awaitData: false }).then(() => (placed = true));
      await Promise.resolve();
      await add;
      expect(placed).toBe(true);
      expect(map.order()).toEqual(["land", "quakes"]);
      expect(map.getSource("quakes-source")).toBeDefined();
      expect(fetcher.fetch).toHaveBeenCalledTimes(1);
      expect(callbacks.onDataLoaded).not.toHaveBeenCalled();

      const data = { type: "FeatureCollection", features: [{ type: "Feature", geometry: null, properties: {} }] };
      resolveFetch({ data, fromCache: false, featureCount: 1, duration: 0 });
      await new Promise((done) => setTimeout(done, 0));
      expect(map.getSource("quakes-source").setData).toHaveBeenCalledWith(data);
      expect(callbacks.onDataLoaded).toHaveBeenCalledWith("quakes", 1);

      // The default keeps first render's contract: the add resolves with the data in.
      let resolveSecond!: typeof resolveFetch;
      fetcher.fetch.mockImplementationOnce(() => new Promise((resolve) => (resolveSecond = resolve)));
      let done = false;
      const awaited = lazy.addLayer(circle("other", { source: { type: "geojson", url: "https://example.com/other.geojson" } })).then(() => (done = true));
      await new Promise((tick) => setTimeout(tick, 0));
      expect(done).toBe(false);
      resolveSecond({ data, fromCache: false, featureCount: 1, duration: 0 });
      await awaited;
      expect(done).toBe(true);
      lazy.destroy();
    });

    it("releases deferred by beginSourceSettlement settle only at settleSources, so a swap keeps the pipeline", async () => {
      manager.registerSources({
        s1: namedGeojson({ url: "https://example.com/s1.geojson", refresh: { refreshInterval: 5000, updateStrategy: "replace" } }),
        s2: namedGeojson(),
      });
      await manager.addLayer(circle("a", { source: "s1" }));
      await manager.addLayer(circle("b", { source: "s2" }));
      expect(manager.isRefreshing("s1")).toBe(true);

      manager.beginSourceSettlement();
      await manager.replaceLayer(circle("a", { source: "s2" }), "b");
      expect(manager.isRefreshing("s1")).toBe(true); // nothing torn down mid-diff
      expect(manager.sourceRefCount("s1")).toBe(1); // the release is pending
      await manager.replaceLayer(circle("b", { source: "s1" }));
      const settled = manager.settleSources();

      expect(settled).toEqual([]);
      expect(manager.sourceRefCount("s1")).toBe(1);
      expect(manager.sourceRefCount("s2")).toBe(1);
      expect(manager.isRefreshing("s1")).toBe(true);
      expect(map.removeSource).not.toHaveBeenCalled();
    });

    it("settleSources stops the pipeline of a source that reached zero and names it", async () => {
      manager.registerSources({
        s1: namedGeojson({ url: "https://example.com/s1.geojson", refresh: { refreshInterval: 5000, updateStrategy: "replace" } }),
      });
      await manager.addLayer(circle("a", { source: "s1" }));
      manager.beginSourceSettlement();
      manager.removeLayer("a");
      expect(manager.isRefreshing("s1")).toBe(true);
      expect(manager.settleSources()).toEqual(["s1"]);
      expect(manager.isRefreshing("s1")).toBe(false);
      expect(manager.sourceRefCount("s1")).toBe(0);
      // Outside a settlement window releases are immediate, as before.
      await manager.addLayer(circle("a", { source: "s1" }));
      manager.removeLayer("a");
      expect(manager.isRefreshing("s1")).toBe(false);
    });

    it("a failed add rolls back its named-source claim", async () => {
      manager.registerSources({ s1: namedGeojson() });
      await manager.addLayer(circle("a", { source: "s1" }));
      map.addLayer.mockImplementationOnce(() => {
        throw new Error("boom");
      });
      await expect(manager.addLayer(circle("b", { source: "s1" }))).rejects.toThrow("boom");
      expect(manager.sourceRefCount("s1")).toBe(1);
      expect(manager.ownsLayer("b")).toBe(false);
      expect(manager.getSourceIdForLayer("b")).toBeUndefined();
    });

    it("removeSource refuses a source a document layer or a host layer still draws, and removes an unused one", async () => {
      manager.registerSources({ s1: namedGeojson(), s2: namedGeojson() });
      await manager.addLayer(circle("a", { source: "s1" }));
      map.addLayer({ id: "h", type: "line", source: "s2" });

      expect(() => manager.removeSource("s1")).toThrow(/still drawn by/);
      expect(() => manager.removeSource("s2")).toThrow(/"h"/);
      expect(map.removeSource).not.toHaveBeenCalled();

      manager.removeLayer("a");
      manager.removeSource("s1");
      expect(map.removeSource).toHaveBeenCalledWith("s1");
      expect(map.getSource("s1")).toBeUndefined();
    });

    it("the before: hint fires once per layer and anchor across re-adds", async () => {
      await manager.addLayer(circle("a", { before: "nope" }));
      await manager.replaceLayer(circle("a", { before: "nope" }));
      expect(hints).toHaveLength(1);
      expect(hints[0]).toMatch(/before: nope/);
    });
  });
});
