/**
 * @file A map destroyed while the grid chunk is still downloading starts nothing afterwards (ml-vuqw)
 * @module @maplibre-yaml/core/tests/renderer
 *
 * @description
 * The grid chunk's import is held on a gate, so a test can destroy the map
 * (or remove the source) while it is pending and then let it land. Once it
 * lands nothing may follow: no warm-up download of a time parameter's next
 * frame (`GridSourceManager.prefetch`), no download of the source's own
 * frame (`set` — a cached load carries no abort signal, so the re-check is
 * all that stops it), no field applied, no callback. One level up, the
 * layer manager's time-source hooks — the next-frame prefetch and the
 * first-frame wait, each run a microtask after the fill — ask for nothing
 * once the map is destroyed: neither a grid download (through a grid
 * manager made after destroy()) nor an image preload.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

/** The grid chunk's import, held until a test opens it. */
let hold: { opened: Promise<void>; open(): void };
function holdImport(): void {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => (open = resolve));
  hold = { opened, open };
}
holdImport();

vi.mock("../../src/formats/decoders", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/formats/decoders")>();
  return {
    ...actual,
    getDecoder: ((name: never) => hold.opened.then(() => actual.getDecoder(name))) as typeof actual.getDecoder,
  };
});

import { GridSourceManager, gridReader, gridTransport } from "../../src/renderer/grid-sources";
import { LayerManager } from "../../src/renderer/layer-manager";
import { clearGridCache } from "../../src/formats/lib/grid";
import type { Reader, Transport } from "../../src/formats/reader";
import type { GridSource } from "../../src/schemas/source.schema";

/** A test's own URL space: the chunk's decode cache is module level. */
let run = 0;
const wind = (hour = "f000", extra: Record<string, unknown> = {}) =>
  ({
    type: "grid",
    url: `https://grid.test/${run}/2026111400-${hour}-wind-10m.png`,
    encoding: "rg-uv",
    range: [-40, 40],
    grid: { nx: 360, ny: 181, lo1: -180, la1: 90, dx: 1, dy: 1 },
    ...extra,
  }) as unknown as GridSource;

/** Let the gate's continuation, the chunk's own import and anything it starts run. */
const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
};

let fetchWhole: ReturnType<typeof vi.fn>;
let host: Reader;
const callbacks = () => ({ onLoaded: vi.fn(), onError: vi.fn() });

beforeEach(() => {
  run++;
  clearGridCache();
  holdImport();
  // Never answers: a download that started is what each test looks for.
  fetchWhole = vi.fn(() => new Promise(() => undefined));
  // The grid manager's reader (ml-0vdf.9 U3) on a transport whose whole read is the stub.
  host = gridReader({ ...gridTransport, fetchWhole: fetchWhole as unknown as Transport["fetchWhole"] });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("GridSourceManager while the grid chunk is still importing (ml-vuqw)", () => {
  it("control: once the import lands, prefetch downloads the frame", async () => {
    const grids = new GridSourceManager(callbacks(), host);
    grids.prefetch(wind("f003"));
    hold.open();
    await settle();
    expect(fetchWhole).toHaveBeenCalledTimes(1);
  });

  it("prefetch: a map destroyed mid-import starts no warm-up download", async () => {
    const grids = new GridSourceManager(callbacks(), host);
    grids.prefetch(wind("f003"));
    grids.destroy();
    hold.open();
    await settle();
    expect(fetchWhole).not.toHaveBeenCalled();
  });

  it("set: a map destroyed mid-import downloads nothing, applies no field and calls back nothing — a cached load has no signal to abort", async () => {
    const cb = callbacks();
    const grids = new GridSourceManager(cb, host);
    grids.set("wind", wind());
    const ready = grids.ready("wind");
    grids.destroy();
    await expect(ready).rejects.toThrow(/destroyed/);
    hold.open();
    await settle();
    expect(fetchWhole).not.toHaveBeenCalled();
    expect(grids.get("wind")).toBeUndefined();
    expect(cb.onLoaded).not.toHaveBeenCalled();
    expect(cb.onError).not.toHaveBeenCalled();
  });

  it("set: a source removed mid-import downloads nothing either, and its load counts as dropped", async () => {
    const cb = callbacks();
    const grids = new GridSourceManager(cb, host);
    const spec = wind();
    grids.set("wind", spec);
    grids.remove("wind");
    hold.open();
    await settle();
    expect(fetchWhole).not.toHaveBeenCalled();
    expect(cb.onLoaded).not.toHaveBeenCalled();
    expect(cb.onError).not.toHaveBeenCalled();
    expect(grids.dropped.get(`wind ${String(spec.url)}`)).toBe(1);
  });

  it("set after destroy() starts nothing", async () => {
    const cb = callbacks();
    const grids = new GridSourceManager(cb, host);
    grids.destroy();
    grids.set("wind", wind());
    hold.open();
    await settle();
    expect(fetchWhole).not.toHaveBeenCalled();
    expect(grids.has("wind")).toBe(false);
    await expect(grids.ready("wind")).rejects.toThrow(/destroyed/);
  });
});

describe("LayerManager's time-source hooks after destroy() (ml-vuqw)", () => {
  /** Enough map for registerSources: sources held by id. */
  function fakeMap() {
    const sources: Record<string, unknown> = {};
    return {
      addSource: vi.fn((id: string, spec: unknown) => (sources[id] = spec)),
      getSource: (id: string) => sources[id],
      removeSource: vi.fn(),
      getLayer: () => undefined,
      getStyle: () => ({ layers: [], sources }),
      on: vi.fn(),
      off: vi.fn(),
    };
  }
  const timeData = () => ({
    timeValue: (key: string) => (key === "time" ? "f000" : undefined),
    timeNext: (key: string) => (key === "time" ? "f003" : undefined),
  });

  it("a templated grid registered and then destroyed in the same turn fetches neither its frame nor the next one", async () => {
    const fetchSpy = vi.fn(() => new Promise(() => undefined));
    vi.stubGlobal("fetch", fetchSpy);
    const manager = new LayerManager(fakeMap() as never, {}, timeData());
    manager.registerSources({
      wind: { ...wind("{time}"), url: `https://grid.test/${run}/2026111400-{time}-wind-10m.png` },
    });
    // The next-frame prefetch and the first-frame wait are each a microtask away.
    manager.destroy();
    hold.open();
    await settle();
    expect(fetchSpy).not.toHaveBeenCalled();
    await expect(manager.gridReady("wind")).rejects.toThrow(/destroyed/);
    await settle();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("a templated image registered and then destroyed in the same turn preloads no first frame", async () => {
    const made: string[] = [];
    class FakeImage {
      crossOrigin: string | null = null;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(url: string) {
        made.push(url);
      }
    }
    vi.stubGlobal("Image", FakeImage);
    const manager = new LayerManager(fakeMap() as never, {}, timeData());
    manager.registerSources({
      img: { type: "image", url: `https://img.test/${run}/{time}.png`, coordinates: [[0, 1], [1, 1], [1, 0], [0, 0]] },
    });
    manager.destroy();
    hold.open();
    await settle();
    expect(made).toEqual([]);
  });
});
