/**
 * MapRenderer with Protomaps' hosted basemap (ml-wvt.2): `mapStyle: { key }`
 * builds the generated style on api.protomaps.com's TileJSON; the page's key
 * (`protomapsKey`, from `<ml-map protomaps-key>`) wins over the document's;
 * the page's allowedOrigins check the hosted URL like any other; and the key
 * never reaches a notice or the console.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("maplibre-gl", () => {
  class MockMap {
    private events = new Map<string, Set<Function>>();
    public ctorOptions: any;
    public setStyle = vi.fn();
    public addControl = vi.fn();
    public getSource = vi.fn();
    public container: HTMLElement;
    public canvas?: HTMLCanvasElement;
    constructor(options?: any) {
      this.ctorOptions = options;
      this.container = options.container;
    }
    getContainer() {
      return this.container;
    }
    getCanvas() {
      return (this.canvas ??= document.createElement("canvas"));
    }
    on(event: string, cb: Function) {
      if (!this.events.has(event)) this.events.set(event, new Set());
      this.events.get(event)!.add(cb);
    }
    off(event: string, cb: Function) {
      this.events.get(event)?.delete(cb);
    }
    emit(event: string, data?: any) {
      this.events.get(event)?.forEach((cb) => cb(data));
    }
    remove() {}
  }
  const AttributionControl = vi.fn(() => ({ type: "attribution" }));
  return { default: { Map: MockMap, AttributionControl }, Map: MockMap, AttributionControl };
});

const pmtiles = vi.hoisted(() => ({ metadata: vi.fn(async (): Promise<unknown> => ({ version: "4.13.0" })) }));
vi.mock("../../src/formats/pmtiles", async (load) => ({
  ...(await load<object>()),
  archiveMetadata: pmtiles.metadata,
}));
vi.mock("../../src/formats/decoders", async (load) => {
  const actual = await load<typeof import("../../src/formats/decoders")>();
  return { ...actual, prefetchDecoder: vi.fn(actual.prefetchDecoder), getDecoder: vi.fn(actual.getDecoder) };
});

import { MapRenderer } from "../../src/renderer/map-renderer";
import { getDecoder, prefetchDecoder } from "../../src/formats/decoders";

const KEY = "pk_doc_0123456789abcdef";
const PAGE_KEY = "pk_page_fedcba9876543210";
const HOSTED = "https://api.protomaps.com/tiles/v4.json";

const until = async (check: () => boolean) => {
  for (let i = 0; i < 100 && !check(); i++) await new Promise((r) => setTimeout(r, 5));
};

function render(mapStyle: unknown, options: Record<string, unknown> = {}) {
  const onError = vi.fn();
  const container = document.createElement("div");
  document.body.appendChild(container);
  const renderer = new MapRenderer(container, { center: [-73.99, 40.7], zoom: 14, mapStyle } as never, [], {
    onError,
    ...options,
  });
  return { renderer, map: renderer.getMap() as any, onError };
}

/** Every string the renderer logged or reported. */
function said(onError: ReturnType<typeof vi.fn>): string {
  const logged = [...vi.mocked(console.warn).mock.calls, ...vi.mocked(console.error).mock.calls].flat().map(String);
  const reported = onError.mock.calls.flatMap(([error]) => [error.message, String(error.url ?? "")]);
  return [...logged, ...reported].join("\n");
}

describe("MapRenderer: Protomaps' hosted basemap (key:)", () => {
  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.mocked(prefetchDecoder).mockClear();
    pmtiles.metadata.mockClear();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("builds the map without a style, then sets the generated one on the hosted TileJSON with the document's key", async () => {
    const { map } = render({ key: KEY, flavor: "dark" });
    expect(map.ctorOptions.style).toBeUndefined();
    await until(() => map.setStyle.mock.calls.length > 0);
    const style = map.setStyle.mock.calls[0][0];
    expect(style.sources.protomaps.type).toBe("vector");
    expect(style.sources.protomaps.url).toBe(`${HOSTED}?key=${KEY}`);
    expect(style.sprite).toMatch(/sprites\/v4\/dark$/);
    // The style generator downloads; the PMTiles reader does not.
    const prefetched = vi.mocked(prefetchDecoder).mock.calls.map(([name]) => name);
    expect(prefetched).toContain("protomaps-basemap");
    expect(prefetched).not.toContain("pmtiles");
  });

  it("the page's key wins over the document's, and fills in a keyless shorthand", async () => {
    const both = render({ key: KEY }, { protomapsKey: PAGE_KEY });
    await until(() => both.map.setStyle.mock.calls.length > 0);
    expect(both.map.setStyle.mock.calls[0][0].sources.protomaps.url).toBe(`${HOSTED}?key=${PAGE_KEY}`);
    const pageOnly = render({ flavor: "white" }, { protomapsKey: PAGE_KEY });
    await until(() => pageOnly.map.setStyle.mock.calls.length > 0);
    expect(pageOnly.map.setStyle.mock.calls[0][0].sources.protomaps.url).toBe(`${HOSTED}?key=${PAGE_KEY}`);
    // A pmtiles: basemap keeps its file.
    const file = render({ pmtiles: "https://h/nyc.pmtiles" }, { protomapsKey: PAGE_KEY });
    await until(() => file.map.setStyle.mock.calls.length > 0);
    expect(file.map.setStyle.mock.calls[0][0].sources.protomaps.url).toBe("pmtiles://https://h/nyc.pmtiles");
  });

  it("neither key: nor pmtiles: and no page key: a plain background and the basemap's notice, worded", async () => {
    const { map, onError } = render({ flavor: "dark" });
    await until(() => onError.mock.calls.some((c) => c[2]?.kind === "basemap"));
    const notice = onError.mock.calls.find((c) => c[2]?.kind === "basemap")!;
    expect(notice[0].message).toMatch(/neither key: nor pmtiles:/);
    expect(notice[0].message).toMatch(/protomaps-key/);
    const standIn = map.setStyle.mock.calls.at(-1)[0];
    expect(standIn.sources).toEqual({});
  });

  it("no PMTiles checks for the hosted tiles: no archive metadata read, no PMTiles notice", async () => {
    const { map, onError } = render({ key: KEY });
    await until(() => map.setStyle.mock.calls.length > 0);
    map.getSource.mockReturnValue({ vectorLayerIds: ["earth", "water", "roads", "places"], url: `${HOSTED}?key=${KEY}` });
    map.emit("sourcedata", { sourceId: "protomaps", sourceDataType: "metadata" });
    await new Promise((r) => setTimeout(r, 30));
    expect(pmtiles.metadata).not.toHaveBeenCalled();
    expect(onError.mock.calls.filter((c) => c[2]?.kind === "basemap")).toEqual([]);
  });

  it("a hosted request that fails is the basemap's notice: the key redacted, and what a refused key means", async () => {
    const { map, onError } = render({ key: KEY });
    await until(() => map.setStyle.mock.calls.length > 0);
    map.emit("style.load");
    map.emit("error", {
      sourceId: "protomaps",
      error: Object.assign(new Error(`AJAXError: Forbidden (403): ${HOSTED}?key=${KEY}`), { status: 403, url: `${HOSTED}?key=${KEY}` }),
    });
    const [error, , context] = onError.mock.calls.at(-1)!;
    expect(context).toEqual({ kind: "source", sourceId: "protomaps", basemap: true });
    expect(error.message).toContain(`${HOSTED}?key=…`);
    expect(error.message).toMatch(/Protomaps refused the key/);
    expect(said(onError)).not.toContain(KEY);
  });

  it("a hosted tile that fails (e.tile set) stays off the notice (no context), and what reaches onError carries no key", async () => {
    const { map, onError } = render({ key: KEY });
    await until(() => map.setStyle.mock.calls.length > 0);
    map.emit("style.load");
    const tileUrl = `https://api.protomaps.com/tiles/v4/14/4823/6160.mvt?key=${KEY}`;
    map.emit("error", {
      sourceId: "protomaps",
      tile: { tileID: { canonical: { z: 14, x: 4823, y: 6160 } } },
      error: Object.assign(new Error(`AJAXError: Forbidden (403): ${tileUrl}`), { status: 403, url: tileUrl }),
    });
    const [error, fatal, context] = onError.mock.calls.at(-1)!;
    // Not the map's notice: <ml-map> logs it (console.error) and fires ml-map:error with this error.
    expect(context).toBeUndefined();
    expect(fatal).toBe(false);
    expect(error.message).toContain("key=…");
    expect(error.message).not.toContain(KEY);
    // Nothing the console would print alongside it carries the key either.
    expect(error.cause).toBeUndefined();
    expect(JSON.stringify(error)).not.toContain(KEY);
    expect(said(onError)).not.toContain(KEY);
  });

  it("the basemap chunk failed to load, then a hosted source error: a generic message, no URL, no key, no throw", async () => {
    const actual = vi.mocked(getDecoder).getMockImplementation()!;
    vi.mocked(getDecoder).mockImplementation(((name: string) =>
      name === "protomaps-basemap" ? Promise.reject(new Error("chunk failed")) : actual(name as never)) as never);
    try {
      const { map, onError } = render({ key: KEY });
      await new Promise((r) => setTimeout(r, 20));
      expect(() =>
        map.emit("error", {
          sourceId: "protomaps",
          error: Object.assign(new Error(`AJAXError: Forbidden (403): ${HOSTED}?key=${KEY}`), { status: 403 }),
        })
      ).not.toThrow();
      const hosted = onError.mock.calls.find(([error]) => /Protomaps/.test(error.message) && !/chunk failed/.test(error.message));
      expect(hosted).toBeDefined();
      expect(hosted![0].message).not.toContain("api.protomaps.com");
      expect(said(onError)).not.toContain(KEY);
    } finally {
      vi.mocked(getDecoder).mockImplementation(actual);
    }
  });

  it("allowedOrigins without api.protomaps.com: the hosted URL is never requested, refused in the existing words, key redacted", () => {
    const policy = { trust: "untrusted" as const, allowedOrigins: ["https://data.test"] };
    const { map, onError } = render({ key: KEY }, { capabilities: policy, protomapsKey: PAGE_KEY });
    expect(map.ctorOptions.style).toEqual({ version: 8, sources: {}, layers: [expect.objectContaining({ type: "background" })] });
    map.emit("load");
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ name: "OriginRefused" }), false, { kind: "basemap" });
    expect(onError.mock.calls[0][0].message).toBe(
      `The basemap didn't load: \`${HOSTED}?key=…\` wasn't requested: its origin, https://api.protomaps.com, isn't in the page's allowed origins (\`allowed-origins\` on <ml-map>, \`allowedOrigins\` on the Astro components).`
    );
    expect(said(onError)).not.toContain(KEY);
    expect(said(onError)).not.toContain(PAGE_KEY);
  });

  it("allowedOrigins with api.protomaps.com: the hosted basemap loads", async () => {
    const policy = {
      trust: "untrusted" as const,
      allowedOrigins: ["https://api.protomaps.com", "https://protomaps.github.io"],
    };
    const { map, onError } = render({ key: KEY }, { capabilities: policy });
    await until(() => map.setStyle.mock.calls.length > 0);
    expect(map.setStyle.mock.calls[0][0].sources.protomaps.url).toBe(`${HOSTED}?key=${KEY}`);
    map.emit("load");
    expect(onError).not.toHaveBeenCalled();
  });
});
