/**
 * `mlym emit`, `mlym preview` and 3D Tiles (ml-3mwb.7.17 U2).
 *
 * - emit: a `3d-tiles` layer exports its fallback (lossy: `--strict`
 *   refuses); the source rides metadata; a Google key is a placeholder
 *   unless `--include-key`, which covers every provider's key at once; the
 *   emitted style is spec-valid; emit never requests the tileset.
 * - preview: `--google-maps-key` / `GOOGLE_MAPS_KEY` reach the page's element.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { validateStyleMin } from '@maplibre/maplibre-gl-style-spec';
import { YAMLParser } from '@maplibre-yaml/core';
import { emitStyle } from '../src/commands/emit';

const KEY = 'AIza_secret_0123456789';
const PM_KEY = 'pk_secret_0123456789abcdef';
const STASH = 'maplibre-yaml:3d-tiles-sources';

const parse = (yaml: string) => {
  const result = YAMLParser.safeParseMapBlock(yaml);
  if (!result.success) throw new Error(JSON.stringify(result.errors));
  return result.data;
};

const CITY = `
type: map
id: city
config:
  center: [139.7, 35.69]
  zoom: 15
  mapStyle: { version: 8, sources: {}, layers: [{ id: bg, type: background, paint: { background-color: "#fff" } }] }
sources:
  city:
    type: 3d-tiles
    url: https://tiles.example.com/city/tileset.json
  footprints:
    type: geojson
    data: { type: FeatureCollection, features: [] }
layers:
  - id: city
    type: 3d-tiles
    source: city
    fallback:
      type: fill-extrusion
      source: footprints
      paint: { fill-extrusion-color: "#bbb", fill-extrusion-height: 20 }
`;

const GOOGLE = `
type: map
id: g
config:
  center: [0, 0]
  zoom: 2
  mapStyle: { version: 8, sources: {}, layers: [{ id: bg, type: background, paint: { background-color: "#000" } }] }
sources:
  photoreal: { type: 3d-tiles, provider: google, key: ${KEY} }
layers:
  - id: photoreal
    type: 3d-tiles
    source: photoreal
`;

afterEach(() => vi.restoreAllMocks());

describe('emit: 3d-tiles', () => {
  it('with-fallbacks: the fallback under the layer id, a spec-valid style, one lossy warning', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const { style, warnings } = await emitStyle(parse(CITY), 'with-fallbacks', { trust: 'untrusted' });
    expect((style.layers as Array<{ id: string; type: string }>).find((l) => l.id === 'city')?.type).toBe('fill-extrusion');
    expect(Object.keys(style.sources as object)).toEqual(['footprints']);
    expect((style.metadata as Record<string, unknown>)[STASH]).toEqual({
      city: { type: '3d-tiles', url: 'https://tiles.example.com/city/tileset.json' },
    });
    expect(warnings.filter((w) => w.kind === 'lossy').map((w) => w.construct)).toEqual(['layer.3d-tiles']);
    expect(validateStyleMin(style as never)).toEqual([]);
    // Emit never requests the tileset (R11: no fetching, caching or bundling of tiles).
    expect(fetchSpy.mock.calls.map((c) => String(c[0])).filter((u) => u.includes('tiles.example.com'))).toEqual([]);
  });

  it('--strict refuses: a 3d-tiles layer changes what the map shows', async () => {
    await expect(emitStyle(parse(CITY), 'strict', { trust: 'untrusted' })).rejects.toThrow(/strict/);
  });

  it('a Google key is a placeholder unless --include-key; the key is never in a warning', async () => {
    const out = await emitStyle(parse(GOOGLE), 'with-fallbacks', { trust: 'untrusted' });
    expect(JSON.stringify(out.style)).not.toContain(KEY);
    expect(JSON.stringify(out.warnings)).not.toContain(KEY);
    expect(((out.style.metadata as Record<string, Record<string, { key?: string }>>)[STASH]!.photoreal!).key).toBe('YOUR_GOOGLE_MAPS_KEY');
    const included = await emitStyle(parse(GOOGLE), 'with-fallbacks', { trust: 'untrusted' }, { includeGoogleMapsKey: true });
    expect(((included.style.metadata as Record<string, Record<string, { key?: string }>>)[STASH]!.photoreal!).key).toBe(KEY);
  });

  it('--include-key covers every provider: the CLI passes both keys through', async () => {
    const { readFileSync } = await import('node:fs');
    const source = readFileSync(new URL('../src/commands/emit.ts', import.meta.url), 'utf8');
    expect(source).toMatch(/includeProtomapsKey: args\['include-key'\] === true,\s*includeGoogleMapsKey: args\['include-key'\] === true/);
    void PM_KEY;
  });
});

describe('preview: the page Google Maps key', () => {
  it('--google-maps-key, else GOOGLE_MAPS_KEY; the flag wins', async () => {
    const { googleMapsKeyFor } = await import('../src/commands/preview.js');
    expect(googleMapsKeyFor({}, { GOOGLE_MAPS_KEY: KEY })).toBe(KEY);
    expect(googleMapsKeyFor({ 'google-maps-key': 'AIza_flag' }, { GOOGLE_MAPS_KEY: KEY })).toBe('AIza_flag');
    expect(googleMapsKeyFor({}, {})).toBeUndefined();
    expect(googleMapsKeyFor({}, { GOOGLE_MAPS_KEY: '  ' })).toBeUndefined();
  });

  it('the <ml-map> (or <ml-scrollytelling>) itself carries google-maps-key', async () => {
    const { createPreviewHTML } = await import('../src/preview/server.js');
    const base = {
      config: { type: 'map' },
      error: null,
      configPath: 'map.yaml',
      coreUrl: '/core.js',
      maplibre: { moduleUrl: '/m.js', cssUrl: '/m.css' },
    };
    const map = createPreviewHTML({ ...base, googleMapsKey: 'AIza_"x' });
    expect(map).toContain('const googleMapsKey = "AIza_\\"x";');
    expect(map).toMatch(/if \(googleMapsKey\) mapEl\.setAttribute\('google-maps-key', googleMapsKey\);[^]*appendChild\(mapEl\)/);
    const story = createPreviewHTML({ ...base, kind: 'scrollytelling', googleMapsKey: KEY });
    expect(story).toMatch(/if \(googleMapsKey\) el\.setAttribute\('google-maps-key', googleMapsKey\);[^]*appendChild\(el\)/);
    expect(createPreviewHTML(base)).toContain('const googleMapsKey = null;');
  });
});
