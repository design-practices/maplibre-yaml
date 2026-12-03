/**
 * @file Tests for source schemas
 * @module @maplibre-yaml/core/tests/schemas/source
 */

import { describe, it, expect } from 'vitest';
import {
  StreamConfigSchema,
  LoadingConfigSchema,
  GeoJSONSourceSchema,
  VectorSourceSchema,
  RasterSourceSchema,
  RasterDEMSourceSchema,
  ImageSourceSchema,
  VideoSourceSchema,
  LayerSourceSchema,
} from '../../src/schemas/source.schema';
import { YAMLParser } from '../../src/parser';

describe('StreamConfigSchema', () => {
  describe('valid configurations', () => {
    it('accepts websocket configuration', () => {
      const config = {
        type: 'websocket' as const,
        url: 'wss://example.com/stream',
      };
      expect(StreamConfigSchema.parse(config)).toMatchObject(config);
    });

    it('accepts sse configuration', () => {
      const config = {
        type: 'sse' as const,
        url: 'https://example.com/events',
      };
      expect(StreamConfigSchema.parse(config)).toMatchObject(config);
    });

    it('applies default values', () => {
      const config = {
        type: 'websocket' as const,
        url: 'wss://example.com/stream',
      };
      const result = StreamConfigSchema.parse(config);
      expect(result.reconnect).toBe(true);
      expect(result.reconnectDelay).toBe(1000);
      expect(result.reconnectMaxAttempts).toBe(10);
      expect(result.reconnectMaxDelay).toBe(30000);
    });

    it('accepts custom reconnect settings', () => {
      const config = {
        type: 'websocket' as const,
        url: 'wss://example.com/stream',
        reconnectMaxAttempts: 5,
        reconnectDelay: 500,
        reconnectMaxDelay: 10000,
      };
      const result = StreamConfigSchema.parse(config);
      expect(result.reconnectMaxAttempts).toBe(5);
      expect(result.reconnectDelay).toBe(500);
      expect(result.reconnectMaxDelay).toBe(10000);
    });
  });

  describe('invalid configurations', () => {
    it('rejects invalid type', () => {
      expect(() =>
        StreamConfigSchema.parse({
          type: 'invalid',
          url: 'wss://example.com',
        })
      ).toThrow();
    });

    it('rejects invalid URL', () => {
      expect(() =>
        StreamConfigSchema.parse({
          type: 'websocket',
          url: '#not-a-url',
        })
      ).toThrow();
    });

    it('rejects negative reconnectDelay', () => {
      expect(() =>
        StreamConfigSchema.parse({
          type: 'websocket',
          url: 'wss://example.com',
          reconnectDelay: -1,
        })
      ).toThrow();
    });
  });
});

describe('LoadingConfigSchema', () => {
  it('accepts full configuration', () => {
    const config = {
      enabled: true,
      message: 'Loading data...',
      showErrorOverlay: false,
    };
    expect(LoadingConfigSchema.parse(config)).toMatchObject(config);
  });

  it('applies default values', () => {
    const result = LoadingConfigSchema.parse({});
    expect(result.enabled).toBe(false);
    expect(result.showErrorOverlay).toBe(true);
  });

  it('accepts optional message', () => {
    const config = {
      enabled: true,
      message: 'Custom loading message',
    };
    const result = LoadingConfigSchema.parse(config);
    expect(result.message).toBe('Custom loading message');
  });
});

describe('GeoJSONSourceSchema', () => {
  describe('URL source', () => {
    it('accepts basic URL source', () => {
      const source = {
        type: 'geojson' as const,
        url: 'https://example.com/data.geojson',
      };
      const result = GeoJSONSourceSchema.parse(source);
      expect(result.type).toBe('geojson');
      expect(result.url).toBe('https://example.com/data.geojson');
      expect(result.fetchStrategy).toBe('runtime');
    });

    it('rejects fetchStrategy: build and hybrid, naming prefetchedData (ml-cxo)', () => {
      for (const fetchStrategy of ['build', 'hybrid']) {
        const result = GeoJSONSourceSchema.safeParse({
          type: 'geojson',
          url: 'https://example.com/data.geojson',
          fetchStrategy,
        });
        expect(result.success).toBe(false);
        const message = result.error!.issues[0]!.message;
        expect(message).toContain(`"fetchStrategy: ${fetchStrategy}" is not supported`);
        expect(message).toContain('prefetchedData');
      }
    });
  });

  describe('inline data source', () => {
    it('accepts inline GeoJSON', () => {
      const source = {
        type: 'geojson' as const,
        data: {
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              geometry: { type: 'Point', coordinates: [-74.006, 40.7128] },
              properties: { name: 'NYC' },
            },
          ],
        },
      };
      expect(GeoJSONSourceSchema.parse(source)).toMatchObject(source);
    });
  });

  // Regression guard: it's easy for an author to write
  //   source: { type: geojson, data: "./src/data/foo.geojson" }
  // expecting build-time inlining. MapLibre interprets a string `data`
  // as a URL and fetches at runtime, which 404s on deployed sites where
  // `src/` isn't served. The schema rejects the obvious local-path
  // shapes with an actionable error pointing at `url:` and `public/`.
  describe('rejects path-like strings in data:', () => {
    const cases: { name: string; data: string }[] = [
      { name: 'relative ./', data: './src/data/foo.geojson' },
      { name: 'relative ../', data: '../shared/foo.geojson' },
      { name: 'absolute /src/', data: '/src/data/foo.geojson' },
      { name: 'bare src/', data: 'src/data/foo.geojson' },
    ];
    for (const c of cases) {
      it(c.name, () => {
        const result = GeoJSONSourceSchema.safeParse({
          type: 'geojson',
          data: c.data,
        });
        expect(result.success).toBe(false);
        if (!result.success) {
          // Assert on the structured issue, not the JSON-stringified
          // `error.message`. This catches a regression where path: ["data"]
          // gets dropped, which the previous .message-substring check
          // would have silently allowed.
          const issue = result.error.errors.find((e) => e.path[0] === 'data');
          expect(issue).toBeDefined();
          expect(issue!.message).toMatch(/local source-directory path/);
          // Recommends `url:` with a public-served path. This used to
          // recommend `data:` instead, because `url: z.string().url()`
          // rejected root-relative paths and steering users there was a
          // dead-end. `url:` now accepts same-origin paths, so it is the
          // right field to name: `data:` means inline GeoJSON, `url:` means
          // fetched. The round-trip guard below keeps the advice honest.
          expect(issue!.message).toMatch(/url: "\/data\//);
          expect(issue!.message).toMatch(/public\//);
        }
      });
    }

    it('still accepts a remote URL string in data (MapLibre spec-legal)', () => {
      // MapLibre allows a URL string as `data` (treats it as a URL).
      // We only reject obviously-local paths, not remote URLs.
      const result = GeoJSONSourceSchema.safeParse({
        type: 'geojson',
        data: 'https://example.com/data.geojson',
      });
      expect(result.success).toBe(true);
    });

    it('accepts a URL in url: field unchanged', () => {
      const result = GeoJSONSourceSchema.safeParse({
        type: 'geojson',
        url: 'https://example.com/data.geojson',
      });
      expect(result.success).toBe(true);
    });

    it('accepts an inline FeatureCollection in data', () => {
      const result = GeoJSONSourceSchema.safeParse({
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
      expect(result.success).toBe(true);
    });

    // Round-trip guard: the rejection-message-recommended pattern must
    // itself validate. This catches the class of bug where the schema's
    // error message points users at a config that the schema then ALSO
    // rejects -- which is exactly what happened in 0.2.3, when the message
    // recommended `url:` while `z.string().url()` still rejected
    // root-relative paths.
    it("accepts the pattern the rejection message recommends (url: '/data/...')", () => {
      const result = GeoJSONSourceSchema.safeParse({
        type: 'geojson',
        url: '/data/sample.geojson',
      });
      expect(result.success).toBe(true);
    });

    // Still legal: MapLibre treats a `data` string as a URL, and a
    // root-relative one resolves. We only reject source-directory paths.
    it("still accepts data: '/data/...' (spec-legal, just not the advice)", () => {
      const result = GeoJSONSourceSchema.safeParse({
        type: 'geojson',
        data: '/data/sample.geojson',
      });
      expect(result.success).toBe(true);
    });
  });

  describe('streaming source', () => {
    it('accepts WebSocket streaming', () => {
      const source = {
        type: 'geojson' as const,
        url: 'https://example.com/data.geojson',
        stream: {
          type: 'websocket' as const,
          url: 'wss://example.com/stream',
        },
        updateStrategy: 'merge' as const,
        updateKey: 'id',
      };
      expect(GeoJSONSourceSchema.parse(source)).toMatchObject(source);
    });

    it('accepts SSE streaming', () => {
      const source = {
        type: 'geojson' as const,
        url: 'https://example.com/data.geojson',
        stream: {
          type: 'sse' as const,
          url: 'https://example.com/events',
        },
      };
      expect(GeoJSONSourceSchema.parse(source)).toMatchObject(source);
    });
  });

  describe('polling source', () => {
    it('accepts refresh interval', () => {
      const source = {
        type: 'geojson' as const,
        url: 'https://example.com/data.geojson',
        refreshInterval: 15000,
      };
      expect(GeoJSONSourceSchema.parse(source)).toMatchObject(source);
    });

    it('rejects refresh interval < 1000ms', () => {
      expect(() =>
        GeoJSONSourceSchema.parse({
          type: 'geojson',
          url: 'https://example.com/data.geojson',
          refreshInterval: 500,
        })
      ).toThrow();
    });
  });

  describe('clustering', () => {
    it('accepts cluster configuration', () => {
      const source = {
        type: 'geojson' as const,
        url: 'https://example.com/points.geojson',
        cluster: true,
        clusterRadius: 50,
        clusterMaxZoom: 14,
      };
      expect(GeoJSONSourceSchema.parse(source)).toMatchObject(source);
    });
  });

  describe('validation', () => {
    it('rejects source without url, data, or prefetchedData', () => {
      expect(() =>
        GeoJSONSourceSchema.parse({
          type: 'geojson',
        })
      ).toThrow(/requires at least one of: url, data, or prefetchedData/);
    });

    it('applies default values', () => {
      const source = {
        type: 'geojson' as const,
        url: 'https://example.com/data.geojson',
      };
      const result = GeoJSONSourceSchema.parse(source);
      expect(result.fetchStrategy).toBe('runtime');
      // Clustering properties have no defaults - they must be explicitly set
      // This prevents MapLibre from receiving undefined values
      expect(result.clusterRadius).toBeUndefined();
    });
  });

  describe('loading configuration', () => {
    it('accepts loading config', () => {
      const source = {
        type: 'geojson' as const,
        url: 'https://example.com/data.geojson',
        loading: {
          enabled: true,
          message: 'Loading data...',
        },
      };
      expect(GeoJSONSourceSchema.parse(source)).toMatchObject(source);
    });
  });
});

describe('VectorSourceSchema', () => {
  describe('encoding (MLT, 0.10 U4)', () => {
    it('accepts encoding: mlt and encoding: mvt', () => {
      for (const encoding of ['mlt', 'mvt'] as const) {
        const source = { type: 'vector' as const, url: 'https://h.org/lots.pmtiles', encoding };
        expect(VectorSourceSchema.parse(source)).toMatchObject(source);
      }
    });

    it('refuses any other encoding, at the key', () => {
      const result = VectorSourceSchema.safeParse({ type: 'vector', url: 'https://h.org/lots.pmtiles', encoding: 'x' });
      expect(result.success).toBe(false);
      expect(result.error?.issues[0]?.path).toEqual(['encoding']);
    });

    it('a document with encoding: x is refused on its source, naming the key and the choices (as raster-dem encoding)', () => {
      const result = YAMLParser.safeParseMapBlock(`type: map
id: m
config:
  center: [10.2, 42.15]
  zoom: 9
  mapStyle: https://example.com/style.json
sources:
  lots:
    type: vector
    url: data/lots.pmtiles
    encoding: x
layers: []
`);
      expect(result.success).toBe(false);
      expect(result.errors[0]).toMatchObject({ path: 'sources.lots', message: 'encoding: "x" is not one of mvt, mlt.' });
    });
  });

  describe('valid sources', () => {
    it('accepts TileJSON URL', () => {
      const source = {
        type: 'vector' as const,
        url: 'https://api.maptiler.com/tiles.json',
      };
      expect(VectorSourceSchema.parse(source)).toMatchObject(source);
    });

    it('accepts tiles array', () => {
      const source = {
        type: 'vector' as const,
        tiles: ['https://tile.example.com/{z}/{x}/{y}.pbf'],
        minzoom: 0,
        maxzoom: 14,
      };
      expect(VectorSourceSchema.parse(source)).toMatchObject(source);
    });

    it('accepts both URL and tiles', () => {
      const source = {
        type: 'vector' as const,
        url: 'https://api.maptiler.com/tiles.json',
        tiles: ['https://tile.example.com/{z}/{x}/{y}.pbf'],
      };
      expect(VectorSourceSchema.parse(source)).toMatchObject(source);
    });

    it('accepts attribution and bounds', () => {
      const source = {
        type: 'vector' as const,
        url: 'https://api.maptiler.com/tiles.json',
        attribution: '© MapTiler',
        bounds: [-180, -90, 180, 90],
      };
      expect(VectorSourceSchema.parse(source)).toMatchObject(source);
    });
  });

  describe('invalid sources', () => {
    it('rejects source without url or tiles', () => {
      expect(() =>
        VectorSourceSchema.parse({
          type: 'vector',
        })
      ).toThrow();
    });

    it('rejects invalid zoom levels', () => {
      expect(() =>
        VectorSourceSchema.parse({
          type: 'vector',
          url: 'https://example.com',
          minzoom: -1,
        })
      ).toThrow();

      expect(() =>
        VectorSourceSchema.parse({
          type: 'vector',
          url: 'https://example.com',
          maxzoom: 25,
        })
      ).toThrow();
    });
  });
});

describe('RasterSourceSchema', () => {
  describe('valid sources', () => {
    it('accepts TileJSON URL', () => {
      const source = {
        type: 'raster' as const,
        url: 'https://api.maptiler.com/tiles.json',
      };
      expect(RasterSourceSchema.parse(source)).toMatchObject(source);
    });

    it('accepts tiles array', () => {
      const source = {
        type: 'raster' as const,
        tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
        tileSize: 256,
      };
      expect(RasterSourceSchema.parse(source)).toMatchObject(source);
    });

    it('applies default tile size', () => {
      const source = {
        type: 'raster' as const,
        url: 'https://example.com/tiles.json',
      };
      const result = RasterSourceSchema.parse(source);
      expect(result.tileSize).toBe(512);
    });
  });

  describe('invalid sources', () => {
    it('rejects source without url or tiles', () => {
      expect(() =>
        RasterSourceSchema.parse({
          type: 'raster',
        })
      ).toThrow();
    });

    it('rejects invalid tile size', () => {
      expect(() =>
        RasterSourceSchema.parse({
          type: 'raster',
          url: 'https://example.com',
          tileSize: 0,
        })
      ).toThrow();
    });
  });
});

describe('RasterDEMSourceSchema', () => {
  describe('valid sources', () => {
    it('accepts a terrarium-encoded tiles array', () => {
      const source = {
        type: 'raster-dem' as const,
        tiles: ['https://example.com/dem/{z}/{x}/{y}.png'],
        encoding: 'terrarium' as const,
      };
      expect(RasterDEMSourceSchema.parse(source)).toMatchObject(source);
    });

    it('accepts a mapbox-encoded TileJSON URL', () => {
      const source = {
        type: 'raster-dem' as const,
        url: 'https://api.maptiler.com/terrain.json',
        encoding: 'mapbox' as const,
      };
      expect(RasterDEMSourceSchema.parse(source)).toMatchObject(source);
    });

    it('defaults encoding to mapbox, matching MapLibre', () => {
      const result = RasterDEMSourceSchema.parse({
        type: 'raster-dem',
        url: 'https://example.com/terrain.json',
      });
      expect(result.encoding).toBe('mapbox');
    });

    it('accepts custom encoding for non-standard DEM tiles', () => {
      const source = {
        type: 'raster-dem' as const,
        tiles: ['https://example.com/{z}/{x}/{y}.png'],
        encoding: 'custom' as const,
        redFactor: 256,
        baseShift: 0,
      };
      // redFactor/baseShift ride passthrough like other MapLibre source options.
      expect(RasterDEMSourceSchema.parse(source)).toMatchObject(source);
    });
  });

  describe('invalid sources', () => {
    it('rejects a source with neither url nor tiles', () => {
      expect(() =>
        RasterDEMSourceSchema.parse({ type: 'raster-dem' })
      ).toThrow(/Raster DEM source requires either/);
    });

    it('rejects an unknown encoding', () => {
      expect(() =>
        RasterDEMSourceSchema.parse({
          type: 'raster-dem',
          url: 'https://example.com/terrain.json',
          encoding: 'srtm',
        })
      ).toThrow();
    });
  });

  describe('tile URL templates', () => {
    it.each([
      ['absolute', 'https://example.com/dem/{z}/{x}/{y}.png'],
      ['root-relative', '/dem/{z}/{x}/{y}.png'],
      ['explicitly relative', './dem/{z}/{x}/{y}.png'],
    ])('accepts a %s tile template', (_label, tile) => {
      // Self-hosting tiles beside the page is ordinary and MapLibre resolves
      // relative URLs; rejecting them is the defect tracked for
      // GeoJSONSourceSchema.url, which must not be repeated here.
      expect(
        RasterDEMSourceSchema.safeParse({ type: 'raster-dem', tiles: [tile] })
          .success
      ).toBe(true);
    });

    it('still rejects a string that is not a URL or path', () => {
      expect(
        RasterDEMSourceSchema.safeParse({
          type: 'raster-dem',
          tiles: ['?not-a-template'],
        }).success
      ).toBe(false);
    });
  });

  describe('union membership', () => {
    it('parses through LayerSourceSchema', () => {
      const source = {
        type: 'raster-dem' as const,
        tiles: ['https://example.com/dem/{z}/{x}/{y}.png'],
      };
      expect(LayerSourceSchema.parse(source)).toMatchObject(source);
    });
  });
});

describe('ImageSourceSchema', () => {
  describe('valid sources', () => {
    it('accepts complete image source', () => {
      const source = {
        type: 'image' as const,
        url: 'https://example.com/overlay.png',
        coordinates: [
          [-80.425, 46.437],
          [-71.516, 46.437],
          [-71.516, 37.936],
          [-80.425, 37.936],
        ] as [[number, number], [number, number], [number, number], [number, number]],
      };
      expect(ImageSourceSchema.parse(source)).toMatchObject(source);
    });
  });

  describe('invalid sources', () => {
    it('rejects missing URL', () => {
      expect(() =>
        ImageSourceSchema.parse({
          type: 'image',
          coordinates: [
            [-80, 46],
            [-71, 46],
            [-71, 37],
            [-80, 37],
          ],
        })
      ).toThrow();
    });

    it('rejects missing coordinates', () => {
      expect(() =>
        ImageSourceSchema.parse({
          type: 'image',
          url: 'https://example.com/image.png',
        })
      ).toThrow();
    });

    it('rejects wrong number of coordinates', () => {
      expect(() =>
        ImageSourceSchema.parse({
          type: 'image',
          url: 'https://example.com/image.png',
          coordinates: [
            [-80, 46],
            [-71, 46],
          ],
        })
      ).toThrow();
    });

    it('rejects coordinates out of bounds', () => {
      expect(() =>
        ImageSourceSchema.parse({
          type: 'image',
          url: 'https://example.com/image.png',
          coordinates: [
            [-200, 46], // invalid longitude
            [-71, 46],
            [-71, 37],
            [-80, 37],
          ],
        })
      ).toThrow();
    });
  });
});

describe('VideoSourceSchema', () => {
  describe('valid sources', () => {
    it('accepts complete video source', () => {
      const source = {
        type: 'video' as const,
        urls: ['https://example.com/video.mp4', 'https://example.com/video.webm'],
        coordinates: [
          [-122.516, 37.562],
          [-122.515, 37.564],
          [-122.513, 37.563],
          [-122.514, 37.562],
        ] as [[number, number], [number, number], [number, number], [number, number]],
      };
      expect(VideoSourceSchema.parse(source)).toMatchObject(source);
    });

    it('accepts single URL', () => {
      const source = {
        type: 'video' as const,
        urls: ['https://example.com/video.mp4'],
        coordinates: [
          [-122.516, 37.562],
          [-122.515, 37.564],
          [-122.513, 37.563],
          [-122.514, 37.562],
        ] as [[number, number], [number, number], [number, number], [number, number]],
      };
      expect(VideoSourceSchema.parse(source)).toMatchObject(source);
    });
  });

  describe('invalid sources', () => {
    it('rejects empty urls array', () => {
      expect(() =>
        VideoSourceSchema.parse({
          type: 'video',
          urls: [],
          coordinates: [
            [-122, 37],
            [-122, 37],
            [-122, 37],
            [-122, 37],
          ],
        })
      ).toThrow();
    });

    it('rejects missing coordinates', () => {
      expect(() =>
        VideoSourceSchema.parse({
          type: 'video',
          urls: ['https://example.com/video.mp4'],
        })
      ).toThrow();
    });
  });
});

describe('LayerSourceSchema', () => {
  it('accepts geojson source', () => {
    const source = {
      type: 'geojson' as const,
      url: 'https://example.com/data.geojson',
    };
    const result = LayerSourceSchema.parse(source);
    expect(result.type).toBe('geojson');
  });

  it('accepts vector source', () => {
    const source = {
      type: 'vector' as const,
      url: 'https://example.com/tiles.json',
    };
    const result = LayerSourceSchema.parse(source);
    expect(result.type).toBe('vector');
  });

  it('accepts raster source', () => {
    const source = {
      type: 'raster' as const,
      url: 'https://example.com/tiles.json',
    };
    const result = LayerSourceSchema.parse(source);
    expect(result.type).toBe('raster');
  });

  it('accepts image source', () => {
    const source = {
      type: 'image' as const,
      url: 'https://example.com/image.png',
      coordinates: [
        [-80, 46],
        [-71, 46],
        [-71, 37],
        [-80, 37],
      ] as [[number, number], [number, number], [number, number], [number, number]],
    };
    const result = LayerSourceSchema.parse(source);
    expect(result.type).toBe('image');
  });

  it('accepts video source', () => {
    const source = {
      type: 'video' as const,
      urls: ['https://example.com/video.mp4'],
      coordinates: [
        [-122, 37],
        [-122, 37],
        [-122, 37],
        [-122, 37],
      ] as [[number, number], [number, number], [number, number], [number, number]],
    };
    const result = LayerSourceSchema.parse(source);
    expect(result.type).toBe('video');
  });

  it('rejects invalid source type', () => {
    expect(() =>
      LayerSourceSchema.parse({
        type: 'invalid',
        url: 'https://example.com',
      })
    ).toThrow();
  });
});

// GH #39: `z.string().url()` demanded a fully-qualified URL, so self-hosting
// data alongside the page -- an ordinary, documented setup that works at
// runtime -- was a validation dead-end. Every source URL field validates
// against the same predicate now, so the fix cannot regress on one type
// while holding on another.
describe('same-origin paths in source URL fields', () => {
  const accepted = ['/data/points.geojson', './points.geojson', '../shared/points.geojson'];

  describe.each(accepted)('accepts %s', (path) => {
    it('geojson url', () => {
      expect(
        GeoJSONSourceSchema.safeParse({ type: 'geojson', url: path }).success
      ).toBe(true);
    });

    it('vector TileJSON url', () => {
      expect(VectorSourceSchema.safeParse({ type: 'vector', url: path }).success).toBe(
        true
      );
    });

    it('raster TileJSON url', () => {
      expect(RasterSourceSchema.safeParse({ type: 'raster', url: path }).success).toBe(
        true
      );
    });

    it('raster-dem TileJSON url', () => {
      expect(
        RasterDEMSourceSchema.safeParse({ type: 'raster-dem', url: path }).success
      ).toBe(true);
    });

    it('stream endpoint url', () => {
      expect(StreamConfigSchema.safeParse({ type: 'sse', url: path }).success).toBe(
        true
      );
    });
  });

  it('accepts a same-origin image url', () => {
    const coordinates = [
      [-80, 46],
      [-71, 46],
      [-71, 37],
      [-80, 37],
    ];
    expect(
      ImageSourceSchema.safeParse({
        type: 'image',
        url: '/overlays/plan.png',
        coordinates,
      }).success
    ).toBe(true);
  });

  it('accepts same-origin video urls', () => {
    const coordinates = [
      [-80, 46],
      [-71, 46],
      [-71, 37],
      [-80, 37],
    ];
    expect(
      VideoSourceSchema.safeParse({
        type: 'video',
        urls: ['/media/flyover.mp4', '/media/flyover.webm'],
        coordinates,
      }).success
    ).toBe(true);
  });

  it('accepts a same-origin tile template', () => {
    expect(
      RasterSourceSchema.safeParse({
        type: 'raster',
        tiles: ['/tiles/{z}/{x}/{y}.png'],
      }).success
    ).toBe(true);
  });

  // ml-zft: a bare relative path is what fetch() and MapLibre resolve
  // exactly like ./data.geojson — against the page — so it is accepted.
  describe.each(['data.geojson', 'data/cities.geojson', 'my data/x.geojson'])(
    'accepts the bare relative path %s',
    (good) => {
      it('geojson url', () => {
        expect(GeoJSONSourceSchema.safeParse({ type: 'geojson', url: good }).success).toBe(
          true
        );
      });

      it('vector TileJSON url', () => {
        expect(VectorSourceSchema.safeParse({ type: 'vector', url: good }).success).toBe(
          true
        );
      });
    }
  );

  // Still not "accept any string": nothing a browser would fetch as a file.
  describe.each(['', ' data.geojson', '#data', '?x=1', ':data.geojson'])(
    'still rejects %s',
    (bad) => {
      it('geojson url', () => {
        expect(
          GeoJSONSourceSchema.safeParse({ type: 'geojson', url: bad }).success
        ).toBe(false);
      });

      it('vector TileJSON url', () => {
        expect(VectorSourceSchema.safeParse({ type: 'vector', url: bad }).success).toBe(
          false
        );
      });
    }
  );
});

describe('VectorSourceSchema sparse (maplibre-gl 6.17, ml-vwz)', () => {
  it('accepts sparse: true and sparse: false', () => {
    for (const sparse of [true, false]) {
      const source = { type: 'vector' as const, tiles: ['https://h.org/{z}/{x}/{y}.mvt'], sparse };
      expect(VectorSourceSchema.parse(source)).toMatchObject(source);
    }
  });

  it('refuses a non-boolean sparse, at the key', () => {
    const result = VectorSourceSchema.safeParse({ type: 'vector', tiles: ['https://h.org/{z}/{x}/{y}.mvt'], sparse: 'yes' });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(['sparse']);
  });

  it('a document whose vector source sets sparse parses without unknown-key warnings', () => {
    const result = YAMLParser.safeParseMapBlock(`type: map
id: m
config:
  center: [0, 0]
  zoom: 2
  mapStyle: "https://demotiles.maplibre.org/style.json"
layers:
  - id: parcels
    type: fill
    source-layer: parcels
    source:
      type: vector
      tiles: ["https://h.org/{z}/{x}/{y}.mvt"]
      sparse: true
`);
    expect(result.success).toBe(true);
    expect(result.warnings.filter((w) => /Unknown key/.test(w.message))).toEqual([]);
  });
});

describe('stac: a STAC catalog, collection or item instead of a URL (ml-37r.10, U1)', () => {
  const HREF = 'https://data.example.org/catalog/boundaries/collection.json';
  const object = { href: HREF, collection: 'boundaries/us-counties', item: 'r1', asset: 'data', version: '2026-08-26' };
  const typed = [
    ['geojson', GeoJSONSourceSchema],
    ['vector', VectorSourceSchema],
    ['raster', RasterSourceSchema],
    ['raster-dem', RasterDEMSourceSchema],
  ] as const;

  describe.each(typed)('type: %s', (type, schema) => {
    it('accepts the string form and satisfies the url/tiles/data requirement', () => {
      const result = schema.safeParse({ type, stac: HREF });
      expect(result.success, JSON.stringify(result.error?.issues)).toBe(true);
      expect((result.data as Record<string, unknown>)['stac']).toBe(HREF);
    });

    it('accepts the object form with every key', () => {
      const result = schema.safeParse({ type, stac: object });
      expect(result.success, JSON.stringify(result.error?.issues)).toBe(true);
      expect((result.data as Record<string, unknown>)['stac']).toEqual(object);
    });

    it('accepts a relative href (resolved against the document base later)', () => {
      expect(schema.safeParse({ type, stac: 'data/catalog.json' }).success).toBe(true);
      expect(schema.safeParse({ type, stac: { href: './collection.json' } }).success).toBe(true);
    });

    it('the object form requires href', () => {
      const result = schema.safeParse({ type, stac: { collection: 'x' } });
      expect(result.success).toBe(false);
    });

    it('stac: beside url: is an error at stac, naming both keys', () => {
      const result = schema.safeParse({ type, url: 'https://x.org/a.json', stac: HREF });
      expect(result.success).toBe(false);
      const issue = result.error!.issues.find((i) => i.path.join('.') === 'stac');
      expect(issue?.message).toContain('url:');
      expect(issue?.message).toContain('stac:');
      expect(issue?.message).toContain('not both');
    });
  });

  it('stac: beside tiles: (tile sources) and data: (geojson) is the same error', () => {
    for (const [type, schema] of typed.slice(1)) {
      const result = schema.safeParse({ type, tiles: ['https://x.org/{z}/{x}/{y}.pbf'], stac: HREF });
      expect(result.success, type).toBe(false);
      expect(result.error!.issues.find((i) => i.path.join('.') === 'stac')?.message).toMatch(/tiles:.*stac:|stac:.*tiles:/);
    }
    const geo = GeoJSONSourceSchema.safeParse({ type: 'geojson', data: { type: 'FeatureCollection', features: [] }, stac: HREF });
    expect(geo.success).toBe(false);
    expect(geo.error!.issues.find((i) => i.path.join('.') === 'stac')?.message).toMatch(/data:.*stac:|stac:.*data:/);
  });

  it('image, video and grid sources do not take stac (the parser says so, see stac-checks)', () => {
    // The schemas themselves are passthrough; the parse-time check owns the error.
    expect(ImageSourceSchema.shape).not.toHaveProperty('stac');
    expect(VideoSourceSchema.shape).not.toHaveProperty('stac');
  });

  it('a misspelt object key gets a did-you-mean', () => {
    const result = YAMLParser.safeParseMapBlock(`type: map
id: m
config:
  center: [0, 0]
  zoom: 2
  mapStyle: "https://demotiles.maplibre.org/style.json"
sources:
  counties:
    type: geojson
    stac:
      href: ${HREF}
      collecton: boundaries/us-counties
layers: []
`);
    const findings = [...result.errors, ...result.warnings].filter((f) => f.path === 'sources.counties.stac.collecton');
    expect(findings.length, JSON.stringify([...result.errors, ...result.warnings])).toBeGreaterThan(0);
    expect(findings[0]!.suggestion).toBe('collection');
    expect(findings[0]!.message).toContain('collection');
  });

  it('v1: both forms parse with no warnings, on a named and an inline source', () => {
    const result = YAMLParser.safeParseMapBlock(`type: map
id: m
config:
  center: [0, 0]
  zoom: 2
  mapStyle: "https://demotiles.maplibre.org/style.json"
sources:
  counties:
    type: geojson
    stac: ${HREF}
  imagery:
    type: raster
    stac: { href: https://data.example.org/catalog.json, collection: raster/scenes, item: r1c1 }
layers:
  - id: counties
    type: fill
    source: counties
  - id: roads
    type: line
    source-layer: roads
    source:
      type: vector
      stac: { href: ${HREF}, version: 2026-08-26 }
`);
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
    const data = result.data as unknown as { sources: Record<string, Record<string, unknown>>; layers: { source: Record<string, unknown> }[] };
    expect(data.sources['counties']!['stac']).toBe(HREF);
    expect(data.layers[1]!.source['stac']).toEqual({ href: HREF, version: '2026-08-26' });
  });

  it('v2: stac goes under runtime:, on every type, with no warnings', () => {
    const result = YAMLParser.safeParseMapBlock(`version: 2
type: map
id: m
style:
  basemap: "https://demotiles.maplibre.org/style.json"
  center: [0, 0]
  zoom: 2
  sources:
    counties:
      type: geojson
      runtime:
        stac: ${HREF}
    roads:
      type: vector
      runtime:
        stac: { href: ${HREF}, asset: visual }
    imagery:
      type: raster
      runtime:
        stac: { href: ${HREF}, item: r1 }
    terrain:
      type: raster-dem
      runtime:
        stac: ${HREF}
  layers: []
`);
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
    const sources = (result.data as unknown as { style: { sources: Record<string, { runtime: Record<string, unknown> }> } }).style.sources;
    expect(sources['counties']!.runtime['stac']).toBe(HREF);
    expect(sources['imagery']!.runtime['stac']).toEqual({ href: HREF, item: 'r1' });
  });

  it('v2: stac in the style body gets the runtime: hint, not "Unknown key"', () => {
    const result = YAMLParser.safeParseMapBlock(`version: 2
type: map
id: m
style:
  basemap: "https://demotiles.maplibre.org/style.json"
  center: [0, 0]
  zoom: 2
  sources:
    counties:
      type: geojson
      url: https://x.org/a.geojson
      stac: ${HREF}
  layers: []
`);
    const hint = result.warnings.find((w) => w.path === 'style.sources.counties.stac');
    expect(hint, JSON.stringify(result.warnings)).toBeDefined();
    expect(hint!.message).toContain('stac: is a maplibre-yaml key');
    expect(hint!.message).toContain('runtime: { stac: … }');
    expect(hint!.message).not.toMatch(/^Unknown key/);
  });

  it('v2: a geojson or tile source with only runtime.stac satisfies the url/tiles/data guard; url beside it is an error', () => {
    const doc = (body: string) => `version: 2
type: map
id: m
style:
  basemap: "https://demotiles.maplibre.org/style.json"
  sources:
    s:
${body}
  layers: []
`;
    expect(YAMLParser.safeParseMapBlock(doc(`      type: vector\n      runtime: { stac: ${HREF} }`)).success).toBe(true);
    expect(YAMLParser.safeParseMapBlock(doc(`      type: geojson\n      runtime: { stac: ${HREF} }`)).success).toBe(true);
    const clash = YAMLParser.safeParseMapBlock(doc(`      type: raster\n      tiles: ["https://x.org/{z}/{x}/{y}.png"]\n      runtime: { stac: ${HREF} }`));
    expect(clash.success).toBe(false);
    expect(clash.errors.map((e) => e.path)).toContain('style.sources.s.runtime.stac');
    const geo = YAMLParser.safeParseMapBlock(doc(`      type: geojson\n      url: https://x.org/a.geojson\n      runtime: { stac: ${HREF} }`));
    expect(geo.success).toBe(false);
    expect(geo.errors.find((e) => e.path === 'style.sources.s.runtime.stac')?.message).toContain('not both');
  });
});
