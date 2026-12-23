/**
 * @file Time steps prefetch the next frame and swap without a blank frame (ml-nb1.4, U7, R15, AE2)
 * @module @maplibre-yaml/core/tests/renderer
 *
 * @description
 * After each applied time value the next value's grid frame is fetched into
 * the decode cache (wrapping to the first), so the step to it costs no
 * second fetch; a prefetch is never aborted by a later step, never requests
 * a URL `allowedOrigins` refuses, and skips a source whose cache is off. An
 * `image` source preloads its next URL through a detached `Image` before
 * `updateImage`, so the old image draws until the new one is in. And
 * `timeSettled()` resolves once every source the latest write retargeted has
 * settled — a grid on its load or error, an image on its preload, a raster
 * tile template at once, a refused frame at once — naming the sources whose
 * frame failed, so playback (U8) can await it without stalling.
 *
 * The real grid chunk runs under jsdom, with `fetch` stubbed to serve the
 * committed 1° frames (examples/verification/null-earth/data).
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

vi.mock("maplibre-gl", () => {
  class MockMap {
    private events = new Map<string, Set<Function>>();
    private layers: Array<Record<string, unknown>> = [];
    private sources: Record<string, any> = {};
    public container: HTMLElement;
    public addControl = vi.fn();
    public removeControl = vi.fn();
    public setFilter = vi.fn();
    public setLayerZoomRange = vi.fn();
    public setGlobalStateProperty = vi.fn();
    public triggerRepaint = vi.fn();
    public hasImage = vi.fn(() => false);
    public addImage = vi.fn();
    constructor(options?: any) {
      this.container = options.container;
    }
    getContainer = () => this.container;
    getCanvasContainer = () => this.container;
    getCanvas = () => ({ style: { cursor: "" } });
    getStyle = () => ({ layers: this.layers.map((l) => ({ ...l })), sources: { ...this.sources } });
    getLayer = (id: string) => this.layers.find((l) => l["id"] === id);
    addLayer = vi.fn((spec: any) => {
      this.layers.push({ paint: {}, layout: {}, ...spec });
    });
    removeLayer = vi.fn();
    moveLayer = vi.fn();
    addSource = vi.fn((id: string, spec: any) => {
      const setters = spec.type === "image" ? { updateImage: vi.fn() } : { setTiles: vi.fn(), setUrl: vi.fn() };
      this.sources[id] = { ...spec, setData: vi.fn(), ...setters };
    });
    removeSource = vi.fn((id: string) => {
      delete this.sources[id];
    });
    getSource = (id: string) => this.sources[id];
    setPaintProperty = vi.fn();
    setLayoutProperty = vi.fn();
    getLayoutProperty = () => undefined;
    on(event: string, cb: Function) {
      if (!this.events.has(event)) this.events.set(event, new Set());
      this.events.get(event)!.add(cb);
    }
    off(event: string, cb: Function) {
      this.events.get(event)?.delete(cb);
    }
    emit(event: string, data?: unknown) {
      this.events.get(event)?.forEach((cb) => cb(data));
    }
    remove() {}
  }
  const control = (type: string) => vi.fn(() => ({ type }));
  const exports = {
    Map: MockMap,
    NavigationControl: control("navigation"),
    AttributionControl: control("attribution"),
    Popup: vi.fn(),
    Marker: vi.fn(),
  };
  return { ...exports, default: exports };
});

import { MapRenderer, type MapRendererOptions } from "../../src/renderer/map-renderer";
import type { Layer } from "../../src/schemas/layer.schema";
import { clearGridCache } from "../../src/formats/lib/grid";

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "../../../../examples/verification/null-earth/data");
const fixture = (name: string): Uint8Array => new Uint8Array(readFileSync(join(FIXTURES, name)));
const CONFIG = { center: [0, 0] as [number, number], zoom: 2, mapStyle: "https://example.com/style.json" };
const HOURS = ["f000", "f003", "f006"];
const time = (values: string[] = HOURS, initial?: string) => ({
  state: { time: initial ? { default: initial } : {} },
  parameters: { time: { type: "time", values } },
});

/** A test's own URL space: the chunk's decode cache is module level. */
let run = 0;
const wind = (extra: Record<string, unknown> = {}) => ({
  type: "grid",
  url: `data/${run}/2026111400-{time}-wind-10m.png`,
  encoding: "rg-uv",
  range: [-40, 40],
  grid: { nx: 360, ny: 181, lo1: -180, la1: 90, dx: 1, dy: 1 },
  ...extra,
});

interface Gate {
  open(): void;
  opened: Promise<void>;
}
function gate(): Gate {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { open, opened };
}

let fetchSpy: ReturnType<typeof vi.spyOn>;
/** Serve the committed frames by file name; a gate holds a file's response; `status` fails one. */
function serve(options: { gate?: Record<string, Gate>; status?: Record<string, number> } = {}) {
  fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const file = String(input).split("/").pop()!;
    if (options.gate?.[file]) await options.gate[file]!.opened;
    const status = options.status?.[file];
    if (status) return new Response("nope", { status, statusText: "Not Found" });
    return new Response(fixture(file) as unknown as BodyInit, { status: 200 });
  });
}
/** How many times a URL ending in `hour`'s file was fetched. */
const fetches = (hour: string) => fetchSpy.mock.calls.filter(([input]) => String(input).endsWith(`/${run}/2026111400-${hour}-wind-10m.png`)).length;

/** A detached `Image` the test loads or fails by hand. */
class FakeImage {
  static made: FakeImage[] = [];
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  crossOrigin: string | null = null;
  src = "";
  constructor() {
    FakeImage.made.push(this);
  }
}

const renderers: MapRenderer[] = [];
async function loaded(sources: Record<string, unknown>, options: MapRendererOptions = {}, layers: Layer[] = []) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const onError = vi.fn();
  const renderer = new MapRenderer(container, CONFIG, layers, { onError, ...time(), ...options }, sources as never);
  renderers.push(renderer);
  const map = renderer.getMap() as any;
  const ready = new Promise<void>((resolve) => renderer.on("load", () => resolve()));
  map.emit("load");
  await ready;
  return { renderer, map, onError };
}

/** Let microtasks, the chunk's import and the stubbed fetches run. */
const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
};

/** Whether `promise` has settled yet. */
async function isDone(promise: Promise<unknown>): Promise<boolean> {
  let done = false;
  void promise.then(
    () => (done = true),
    () => (done = true)
  );
  await settle();
  return done;
}

beforeEach(() => {
  run++;
  FakeImage.made = [];
  vi.stubGlobal("Image", FakeImage);
});
afterEach(() => {
  for (const r of renderers.splice(0)) r.destroy();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

describe("prefetch (R15)", () => {
  it("the next frame is fetched once after each applied value, and the step to it is served from the cache", async () => {
    serve();
    const { renderer } = await loaded({ wind: wind() });
    await renderer.gridReady("wind");
    await settle();
    expect(fetches("f000")).toBe(1);
    expect(fetches("f003")).toBe(1); // prefetched
    expect(fetches("f006")).toBe(0);
    renderer.setState({ time: "f003" });
    await renderer.timeSettled();
    await settle();
    expect(fetches("f003")).toBe(1); // no second fetch
    expect(fetches("f006")).toBe(1); // the next one, prefetched
  });

  it("wraps to the first value after the last", async () => {
    clearGridCache();
    serve();
    const { renderer } = await loaded({ wind: wind() }, time(HOURS, "f006"));
    await renderer.gridReady("wind");
    await settle();
    expect(fetches("f006")).toBe(1);
    expect(fetches("f000")).toBe(1);
  });

  it("a prefetch is never aborted by a later step", async () => {
    const held = gate();
    serve({ gate: { "2026111400-f003-wind-10m.png": held } });
    const { renderer } = await loaded({ wind: wind() });
    await renderer.gridReady("wind");
    await settle();
    renderer.setState({ time: "f006" });
    await renderer.timeSettled();
    const prefetch = fetchSpy.mock.calls.find(([input]) => String(input).endsWith("f003-wind-10m.png"))!;
    expect((prefetch[1] as RequestInit | undefined)?.signal?.aborted ?? false).toBe(false);
    held.open();
    await settle();
    renderer.setState({ time: "f003" });
    await renderer.timeSettled();
    expect(fetches("f003")).toBe(1);
  });

  it("never requests a next frame allowedOrigins refuse, and reports nothing for it until it is stepped to", async () => {
    serve();
    const { renderer, onError } = await loaded(
      { wind: wind({ url: `https://{time}.test/${run}/2026111400-f000-wind-10m.png` }) },
      { ...time(["ok", "evil"]), capabilities: { trust: "untrusted", allowedOrigins: ["https://ok.test"] } }
    );
    await renderer.gridReady("wind");
    await settle();
    expect(fetchSpy.mock.calls.map(([input]) => String(input))).toEqual([`https://ok.test/${run}/2026111400-f000-wind-10m.png`]);
    expect(onError.mock.calls.filter(([, , context]) => context?.sourceId === "wind")).toEqual([]);
  });

  it("skips a source whose cache is off: it would fetch each frame twice", async () => {
    serve();
    const { renderer } = await loaded({ wind: wind({ cache: { enabled: false } }) });
    await renderer.gridReady("wind");
    await settle();
    expect(fetches("f000")).toBe(1);
    expect(fetches("f003")).toBe(0);
  });
});

describe("AE2: steps faster than decode", () => {
  it("the old field draws until the newest requested frame lands; an older frame arriving late is discarded", async () => {
    clearGridCache();
    const g3 = gate();
    const g6 = gate();
    serve({ gate: { "2026111400-f003-wind-10m.png": g3, "2026111400-f006-wind-10m.png": g6 } });
    const { renderer } = await loaded({ wind: wind() });
    const first = await renderer.gridReady("wind");
    renderer.setState({ time: "f003" });
    await settle();
    renderer.setState({ time: "f006" });
    await settle();
    expect(renderer.getGrid("wind")).toBe(first);
    g6.open();
    await renderer.timeSettled();
    const newest = renderer.getGrid("wind");
    expect(newest).not.toBe(first);
    g3.open();
    await settle();
    expect(renderer.getGrid("wind")).toBe(newest);
  });
});

describe("images", () => {
  const image = () => ({ type: "image", url: `https://img.test/${run}/{time}.png`, coordinates: [[0, 1], [1, 1], [1, 0], [0, 0]] });
  const layer = { id: "img-layer", type: "raster", source: "img" } as Layer;
  /** The first frame, preloaded at registration (timeSettled waits for it): loaded. */
  const firstFrame = () => FakeImage.made.find((img) => img.src === `https://img.test/${run}/f000.png`)!.onload!();

  it("the first frame is preloaded, and the load's settle waits for it", async () => {
    serve();
    const { renderer } = await loaded({ img: image() }, {}, [layer]);
    const settled = renderer.timeSettled();
    expect(await isDone(settled)).toBe(false);
    firstFrame();
    expect(await settled).toEqual([]);
  });


  it("an image retargeted by time preloads the new URL; updateImage waits until it loads, and the write settles then", async () => {
    serve();
    const { renderer, map } = await loaded({ img: image() }, {}, [layer]);
    await settle();
    firstFrame();
    const updateImage = map.getSource("img").updateImage;
    renderer.setState({ time: "f003" });
    const settled = renderer.timeSettled();
    await settle();
    const preload = FakeImage.made.find((img) => img.src === `https://img.test/${run}/f003.png`)!;
    expect(preload).toBeDefined();
    expect(updateImage).not.toHaveBeenCalled();
    expect(await isDone(settled)).toBe(false);
    preload.onload!();
    expect(await settled).toEqual([]);
    expect(updateImage).toHaveBeenCalledWith({ url: `https://img.test/${run}/f003.png` });
  });

  it("an image that fails to load keeps the old one, settles, and is reported", async () => {
    serve();
    const { renderer, map, onError } = await loaded({ img: image() }, {}, [layer]);
    await settle();
    firstFrame();
    renderer.setState({ time: "f003" });
    const settled = renderer.timeSettled();
    await settle();
    FakeImage.made.find((img) => img.src.endsWith("/f003.png"))!.onerror!();
    expect(await settled).toEqual(["img"]);
    expect(map.getSource("img").updateImage).not.toHaveBeenCalled();
    expect(onError.mock.calls.some(([, , context]) => context?.sourceId === "img")).toBe(true);
  });

  it("an older image arriving after a newer one is not applied", async () => {
    serve();
    const { renderer, map } = await loaded({ img: image() }, {}, [layer]);
    await settle();
    firstFrame();
    renderer.setState({ time: "f003" });
    await settle();
    renderer.setState({ time: "f006" });
    const settled = renderer.timeSettled();
    await settle();
    FakeImage.made.find((img) => img.src.endsWith("/f006.png"))!.onload!();
    await settled;
    FakeImage.made.find((img) => img.src.endsWith("/f003.png"))!.onload!();
    await settle();
    expect(map.getSource("img").updateImage.mock.calls).toEqual([[{ url: `https://img.test/${run}/f006.png` }]]);
  });
  it("A→B→A within one preload: the newest requested frame wins; the unwanted one is neither applied nor reported", async () => {
    serve();
    const { renderer, map, onError } = await loaded({ img: image() }, {}, [layer]);
    await settle();
    firstFrame();
    renderer.setState({ time: "f003" });
    await settle();
    renderer.setState({ time: "f000" });
    expect(await renderer.timeSettled()).toEqual([]);
    FakeImage.made.find((img) => img.src.endsWith("/f003.png"))!.onerror!();
    await settle();
    expect(map.getSource("img").updateImage).not.toHaveBeenCalled();
    expect(onError.mock.calls.filter(([, , context]) => context?.sourceId === "img")).toEqual([]);
    // The same again, the unwanted frame loading this time: still not applied, and B can be stepped to after.
    renderer.setState({ time: "f003" });
    await settle();
    renderer.setState({ time: "f000" });
    await settle();
    FakeImage.made.filter((img) => img.src.endsWith("/f003.png")).at(-1)!.onload!();
    await settle();
    expect(map.getSource("img").updateImage).not.toHaveBeenCalled();
    renderer.setState({ time: "f003" });
    const settled = renderer.timeSettled();
    await settle();
    FakeImage.made.filter((img) => img.src.endsWith("/f003.png")).at(-1)!.onload!();
    expect(await settled).toEqual([]);
    expect(map.getSource("img").updateImage.mock.calls).toEqual([[{ url: `https://img.test/${run}/f003.png` }]]);
  });

  it("a source removed and added again under its id is not retargeted by the old source's preload", async () => {
    serve();
    const { renderer, map } = await loaded({ img: image() });
    await settle();
    firstFrame();
    renderer.setState({ time: "f003" });
    await settle();
    const first = renderer.getDocument();
    expect((await renderer.update({ ...first, sources: {} })).outcome).toBe("applied");
    expect(map.getSource("img")).toBeUndefined();
    const fixed = { ...image(), url: `https://img.test/${run}/fixed.png` };
    expect((await renderer.update({ ...first, sources: { img: fixed } })).outcome).toBe("applied");
    const replaced = map.getSource("img");
    expect(replaced.url).toBe(`https://img.test/${run}/fixed.png`);
    FakeImage.made.find((img) => img.src.endsWith("/f003.png"))!.onload!();
    await settle();
    expect(replaced.updateImage).not.toHaveBeenCalled();
  });
});

describe("playback's first frame", () => {
  it("autoplay waits until frame 0 has loaded before it steps", async () => {
    clearGridCache();
    const g0 = gate();
    serve({ gate: { "2026111400-f000-wind-10m.png": g0 } });
    const { renderer } = await loaded({ wind: wind() }, { controls: { playback: { parameter: "time", autoplay: true, interval: 10 } } } as MapRendererOptions);
    await new Promise((r) => setTimeout(r, 120));
    expect(renderer.getState()["time"]).toBe("f000");
    g0.open();
    await renderer.gridReady("wind");
    await new Promise((r) => setTimeout(r, 120));
    expect(renderer.getState()["time"]).not.toBe("f000");
  });
});

describe("timeSettled()", () => {
  it("resolves at once with nothing written, and after a grid's load", async () => {
    const held = gate();
    serve({ gate: { "2026111400-f006-wind-10m.png": held } });
    const { renderer } = await loaded({ wind: wind() });
    await renderer.gridReady("wind");
    expect(await renderer.timeSettled()).toEqual([]);
    renderer.setState({ time: "f006" });
    const settled = renderer.timeSettled();
    expect(await isDone(settled)).toBe(false);
    held.open();
    expect(await settled).toEqual([]);
    expect(renderer.getGrid("wind")).toBe(await renderer.gridReady("wind"));
  });

  it("resolves after a grid's error, naming the source", async () => {
    serve({ status: { "2026111400-f006-wind-10m.png": 404 } });
    const { renderer, onError } = await loaded({ wind: wind() });
    await renderer.gridReady("wind");
    renderer.setState({ time: "f006" });
    expect(await renderer.timeSettled()).toEqual(["wind"]);
    expect(onError).toHaveBeenCalled();
  });

  it("resolves at once for a refused frame, naming it", async () => {
    serve();
    const { renderer, onError } = await loaded(
      { wind: wind({ url: `https://{time}.test/${run}/2026111400-f000-wind-10m.png` }) },
      { ...time(["ok", "evil"]), capabilities: { trust: "untrusted", allowedOrigins: ["https://ok.test"] } }
    );
    await renderer.gridReady("wind");
    renderer.setState({ time: "evil" });
    expect(await renderer.timeSettled()).toEqual(["wind"]);
    expect(onError.mock.calls.map(([error]) => (error as { url?: string }).url)).toContain(`https://evil.test/${run}/2026111400-f000-wind-10m.png`);
  });

  it("resolves at once for a raster tile template (setTiles)", async () => {
    serve();
    const { renderer, map } = await loaded({ sat: { type: "raster", tiles: [`https://tiles.test/{time}/{z}/{x}/{y}.png`] } }, {}, [
      { id: "sat-layer", type: "raster", source: "sat" } as Layer,
    ]);
    renderer.setState({ time: "f003" });
    expect(await renderer.timeSettled()).toEqual([]);
    expect(map.getSource("sat").setTiles).toHaveBeenCalledWith(["https://tiles.test/f003/{z}/{x}/{y}.png"]);
  });

  it("coalesced writes settle once, for the last value", async () => {
    clearGridCache();
    const held = gate();
    serve({ gate: { "2026111400-f006-wind-10m.png": held } });
    const { renderer } = await loaded({ wind: wind() });
    await renderer.gridReady("wind");
    renderer.setState({ time: "f003" });
    const a = renderer.timeSettled();
    renderer.setState({ time: "f006" });
    const b = renderer.timeSettled();
    expect(a).toBe(b);
    expect(await isDone(b)).toBe(false);
    held.open();
    expect(await b).toEqual([]);
    expect(renderer.getGrid("wind")).toBe(await renderer.gridReady("wind"));
    expect(fetches("f006")).toBe(1);
  });
});
