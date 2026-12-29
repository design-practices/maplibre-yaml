/**
 * @file `<ml-scrollytelling>`'s shell (ml-7qa.5 U1): the element before its code has loaded
 *
 * @description
 * The element is defined synchronously, but what it does lives in
 * components/story-element.ts, loaded on connect through the seam
 * (`getDecoder("story")`, `chunks/story.js` on the CDN). These tests hold
 * the code back, or fail it, and check the shell's promises:
 *
 * - while it loads, the getters read `null`, `mapReady()` waits, the
 *   element keeps a screen of height, and the `src` fetch has already
 *   started (in parallel, and used once the code arrives);
 * - a `story` assignment, a `goToChapter()` and attribute changes made
 *   meanwhile all land once it does;
 * - a blocked download shows one card and fires `ml-scrollytelling:error`,
 *   the waiting calls reject, and connecting again asks for the file again.
 *
 * The shell keeps the loaded module for every later element on the page,
 * so each test starts from a fresh module graph (`vi.resetModules`) and
 * defines its own tag. Everything the element does once loaded is
 * ml-scrollytelling.test.ts's.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";

vi.mock("maplibre-gl", () => {
  const Map = vi.fn(() => ({ on: vi.fn(), off: vi.fn(), remove: vi.fn() }));
  return { default: { Map }, Map };
});

/** Every story map's (fake) renderer, across the module graphs. */
const renderers: any[] = [];
vi.mock("../../src/renderer/map-renderer", () => ({
  MapRenderer: vi.fn().mockImplementation((_container, config, layers, options, sources) => {
    const map = {
      flyTo: vi.fn(),
      easeTo: vi.fn(),
      jumpTo: vi.fn(),
      fitBounds: vi.fn(),
      rotateTo: vi.fn(),
      getBearing: () => 0,
      getCenter: () => ({ lng: 0, lat: 0 }),
      getZoom: () => 2,
      getPitch: () => 0,
      resize: vi.fn(),
      getLayer: () => undefined,
      setFilter: vi.fn(),
      setPaintProperty: vi.fn(),
      setLayoutProperty: vi.fn(),
      once: vi.fn(),
      on: vi.fn(),
      off: vi.fn(),
    };
    const handlers = new Map<string, (payload?: unknown) => void>();
    const renderer = {
      handlers,
      map,
      getMap: () => map,
      destroy: vi.fn(),
      on: (name: string, fn: () => void) => handlers.set(name, fn),
      getDocument: () => ({ config, layers, sources: sources ?? {}, options }),
      failedSources: () => new Set<string>(),
      pause: vi.fn(),
      getGrid: vi.fn(() => undefined),
      hasGrid: vi.fn(() => false),
      gridReady: vi.fn(),
    };
    renderers.push(renderer);
    return renderer;
  }),
}));

vi.mock("../../src/formats/decoders", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/formats/decoders")>();
  return { ...actual, getDecoder: vi.fn(actual.getDecoder) };
});

import type { MLScrollytelling } from "../../src/components/ml-scrollytelling";
import { storyChunkCard } from "../../src/components/chunk-cards";
import { foreignChunk } from "../../src/formats/decoders";
import { FormatError } from "../../src/formats/errors";

const settle = (ms = 60) => new Promise((r) => setTimeout(r, ms));

const STORY_YAML = `type: scrollytelling
id: tour
config:
  center: [0, 0]
  zoom: 2
  mapStyle: "https://demotiles.maplibre.org/style.json"
chapters:
  - id: one
    title: First
    center: [1, 1]
    zoom: 3
  - id: two
    title: Second
    center: [2, 2]
    zoom: 4
`;

const storyObject = () => ({
  type: "scrollytelling",
  id: "obj",
  config: { center: [0, 0], zoom: 2, mapStyle: "https://demotiles.maplibre.org/style.json" },
  chapters: [
    { id: "a", title: "A", center: [0, 0], zoom: 3 },
    { id: "b", title: "B", center: [5, 5], zoom: 4 },
  ],
});

type GetDecoder = (name: string) => Promise<unknown>;

/** The seam's real getDecoder (the mocked module, and so its spy, outlives vi.resetModules). */
let real: GetDecoder | undefined;

/**
 * A fresh shell module (no implementation loaded yet), defined as `tag`,
 * and its seam's `getDecoder` (a spy around the real one).
 */
async function freshShell(tag: string): Promise<{ getDecoder: ReturnType<typeof vi.fn>; actual: GetDecoder }> {
  vi.resetModules();
  const decoders = await import("../../src/formats/decoders");
  const shell = await import("../../src/components/ml-scrollytelling");
  const mlMap = await import("../../src/components/ml-map");
  if (!customElements.get("ml-map")) customElements.define("ml-map", mlMap.MLMap);
  customElements.define(tag, shell.MLScrollytelling);
  const getDecoder = vi.mocked(decoders.getDecoder) as unknown as ReturnType<typeof vi.fn>;
  real ??= getDecoder.getMockImplementation() as GetDecoder;
  getDecoder.mockClear();
  getDecoder.mockImplementation(real);
  return { getDecoder, actual: real };
}

beforeAll(() => {
  // jsdom has no layout: give elements a scrollIntoView to call.
  Element.prototype.scrollIntoView = vi.fn();
});

beforeEach(() => {
  document.body.innerHTML = "";
  renderers.length = 0;
});

const spies: Array<{ mockRestore(): void }> = [];
afterEach(() => {
  while (spies.length) spies.pop()!.mockRestore();
  vi.unstubAllGlobals();
});

describe("before its code has loaded", () => {
  it("getters read null, promises wait, src is already fetching; a story, a goToChapter() and attribute changes all land once it arrives", async () => {
    const { getDecoder, actual } = await freshShell("ml-story-early");
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    getDecoder.mockImplementation((name: string) => (name === "story" ? held.then(() => actual(name)) : actual(name)));
    const fetchMock = vi.fn(() =>
      Promise.resolve({
        ok: true,
        status: 200,
        statusText: "OK",
        url: "http://localhost/stories/tour.yaml",
        headers: new Headers({ "content-type": "text/yaml" }),
        text: () => Promise.resolve(STORY_YAML),
      })
    );
    vi.stubGlobal("fetch", fetchMock);

    const fromSrc = document.createElement("ml-story-early") as MLScrollytelling;
    fromSrc.setAttribute("src", "/stories/tour.yaml");
    const fromValue = document.createElement("ml-story-early") as MLScrollytelling;
    fromValue.story = storyObject() as never;
    document.body.append(fromSrc, fromValue);

    // Defined at once; the code is on its way, and so is the story file (in parallel).
    expect(getDecoder).toHaveBeenCalledWith("story");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fromSrc.classList.contains("scrollytelling-container")).toBe(true);
    // A screen of height meanwhile: one rule, once per page.
    expect(fromSrc.hasAttribute("data-ml-pending")).toBe(true);
    expect(document.querySelectorAll("#ml-scrollytelling-pending")).toHaveLength(1);
    expect(document.getElementById("ml-scrollytelling-pending")!.textContent).toContain("min-height");

    for (const el of [fromSrc, fromValue]) {
      expect(el.story).toBeNull();
      expect(el.config).toBeNull();
      expect(el.activeChapterId).toBeNull();
      expect(el.mapElement).toBeNull();
      expect(el.getMap()).toBeNull();
      expect(el.getGrid("field")).toBeUndefined();
      expect(el.hasGrid("field")).toBe(false);
    }
    let ready: unknown = "waiting";
    void fromSrc.mapReady().then((map) => (ready = map));
    fromSrc.goToChapter("two");
    fromSrc.setAttribute("debug", "");
    await settle();
    expect(ready).toBe("waiting");
    expect(fromSrc.querySelector(".scrolly-chapter")).toBeNull();

    release();
    await vi.waitFor(() => expect(fromSrc.story?.id).toBe("tour"));
    expect(fromSrc.hasAttribute("data-ml-pending")).toBe(false);
    // The fetch started at connect is the one the story came from.
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fromValue.story?.id).toBe("obj");
    expect(fromValue.querySelectorAll(".scrolly-chapter")).toHaveLength(2);
    // The attribute set meanwhile reached the story's map.
    expect(fromSrc.querySelector("ml-map")!.hasAttribute("debug")).toBe(true);
    // goToChapter() was made once the chapters were there.
    expect(fromSrc.activeChapterId).toBe("two");
    expect(fromSrc.querySelector('[data-chapter-id="two"]')!.classList.contains("is-active")).toBe(true);
    // mapReady() resolves once the story's map loads.
    for (const r of renderers) r.handlers.get("load")?.();
    await vi.waitFor(() => expect(ready).toBe(fromSrc.getMap()));
    expect(ready).not.toBeNull();
    // A story connected after the code is here starts in the same turn.
    const asked = getDecoder.mock.calls.filter(([n]) => n === "story").length;
    const later = document.createElement("ml-story-early") as MLScrollytelling;
    later.story = storyObject() as never;
    document.body.appendChild(later);
    expect(later.story?.id).toBe("obj");
    expect(later.hasAttribute("data-ml-pending")).toBe(false);
    expect(getDecoder.mock.calls.filter(([n]) => n === "story")).toHaveLength(asked);
  });
});

describe("its code blocked (offline, a content blocker, a copy without chunks/)", () => {
  it("one card and the error event, waiting calls rejected; connecting again asks again and the story renders", async () => {
    const { getDecoder, actual } = await freshShell("ml-story-blocked");
    const blocked = () =>
      Promise.reject(
        new FormatError({
          code: "chunk",
          format: "story" as never,
          url: "https://cdn.test/dist/chunks/story.js",
          detail: "Failed to fetch dynamically imported module",
        })
      );
    getDecoder.mockImplementation((name: string) => (name === "story" ? blocked() : actual(name)));
    spies.push(vi.spyOn(console, "error").mockImplementation(() => {}));
    const errors: CustomEvent[] = [];
    document.addEventListener("ml-scrollytelling:error", (e) => errors.push(e as CustomEvent), { once: true });

    const el = document.createElement("ml-story-blocked") as MLScrollytelling;
    el.story = storyObject() as never;
    const ready = el.mapReady();
    document.body.appendChild(el);
    await expect(ready).rejects.toThrow(/chunks\/story\.js/);

    const cards = el.querySelectorAll(".ml-map-error");
    expect(cards).toHaveLength(1);
    const card = cards[0]!;
    expect(card.getAttribute("role")).toBe("alert");
    expect(card.textContent).toContain("Couldn't show the story");
    expect(card.textContent).toContain("https://cdn.test/dist/chunks/story.js");
    expect(card.textContent).toContain("copy the whole dist/ folder");
    expect(el.hasAttribute("data-ml-pending")).toBe(false);
    expect(errors).toHaveLength(1);
    expect(errors[0]!.detail.errors[0].message).toMatch(/chunks\/story\.js/);
    expect(errors[0]!.detail.warnings).toEqual([]);
    // A call made after the failure is told at once, as the element always did (review P2-1).
    const hung = () => settle(300).then(() => "still waiting");
    await expect(Promise.race([el.mapReady(), hung()])).rejects.toThrow(/chunks\/story\.js/);
    await expect(Promise.race([el.gridReady("field"), hung()])).rejects.toThrow(/chunks\/story\.js/);

    // Back online: connecting again asks for the file again, and the story kept its value.
    getDecoder.mockImplementation(actual);
    el.remove();
    document.body.appendChild(el);
    await vi.waitFor(() => expect(el.story?.id).toBe("obj"));
    expect(el.querySelector(".ml-map-error")).toBeNull();
    expect(el.querySelectorAll(".scrolly-chapter")).toHaveLength(2);
    expect(getDecoder.mock.calls.filter(([n]) => n === "story")).toHaveLength(2);
  });

  it("a src fetch that failed while the code was blocked is fetched again once both are back (review P2-3)", async () => {
    const { getDecoder, actual } = await freshShell("ml-story-refetch");
    getDecoder.mockImplementation((name: string) =>
      name === "story" ? Promise.reject(new FormatError({ code: "chunk", format: "story" as never, url: "chunks/story.js", detail: "offline" })) : actual(name)
    );
    spies.push(vi.spyOn(console, "error").mockImplementation(() => {}));
    const offline = vi.fn(() => Promise.reject(new TypeError("Failed to fetch")));
    vi.stubGlobal("fetch", offline);
    const el = document.createElement("ml-story-refetch") as MLScrollytelling;
    el.setAttribute("src", "/stories/tour.yaml");
    document.body.appendChild(el);
    await vi.waitFor(() => expect(el.querySelector(".ml-map-error")).not.toBeNull());
    expect(offline).toHaveBeenCalledTimes(1);

    // The network is back: the story file and the code both download now.
    const online = vi.fn(() =>
      Promise.resolve({
        ok: true,
        status: 200,
        statusText: "OK",
        url: "http://localhost/stories/tour.yaml",
        headers: new Headers({ "content-type": "text/yaml" }),
        text: () => Promise.resolve(STORY_YAML),
      })
    );
    vi.stubGlobal("fetch", online);
    getDecoder.mockImplementation(actual);
    el.remove();
    document.body.appendChild(el);
    await vi.waitFor(() => expect(el.story?.id).toBe("tour"));
    expect(online).toHaveBeenCalledTimes(1);
    expect(el.querySelector(".ml-map-error, .scrolly-error")).toBeNull();
  });

  it("over a server-rendered story (Astro), the card takes the chapters' place, and they come back with the code (review)", async () => {
    const { getDecoder, actual } = await freshShell("ml-story-ssr");
    getDecoder.mockImplementation((name: string) =>
      name === "story" ? Promise.reject(new FormatError({ code: "chunk", format: "story" as never, url: "chunks/story.js", detail: "offline" })) : actual(name)
    );
    spies.push(vi.spyOn(console, "error").mockImplementation(() => {}));
    document.body.innerHTML =
      `<ml-story-ssr config='${JSON.stringify(storyObject())}'>` +
      '<div class="scrolly-chapters"><section class="scrolly-chapter" data-chapter-id="a"><div class="chapter-content">A</div></section>' +
      '<section class="scrolly-chapter" data-chapter-id="b"><div class="chapter-content">B</div></section></div></ml-story-ssr>';
    const el = document.querySelector("ml-story-ssr") as MLScrollytelling;
    await vi.waitFor(() => expect(el.querySelector(".ml-map-error")).not.toBeNull());
    expect(el.firstElementChild!.classList.contains("ml-map-error")).toBe(true);
    expect((el.querySelector(".scrolly-chapters") as HTMLElement).hidden).toBe(true);

    getDecoder.mockImplementation(actual);
    el.remove();
    document.body.appendChild(el);
    await vi.waitFor(() => expect(el.story?.id).toBe("obj"));
    expect(el.querySelector(".ml-map-error")).toBeNull();
    expect((el.querySelector(".scrolly-chapters") as HTMLElement).hidden).toBe(false);
  });

  it("a chunks/ folder from another version says so (the host link's handshake, ml-7qa.8)", () => {
    const content = storyChunkCard(foreignChunk("story"));
    expect(content.title).toBe("Couldn't show the story");
    expect(content.errors[0]!.message).toContain("chunks/story.js");
    expect(content.errors[0]!.message).toContain("another maplibre-yaml version");
    expect(content.errors[0]!.message).toContain("copy the whole dist/ folder");
    // A CDN range (jsDelivr serves @0.10 unredirected) can mix versions: pinning one exact version fixes it too (review P2-4).
    expect(content.errors[0]!.message).toContain("pin an exact version in the script URL");
  });
});

describe("the shell's own bookkeeping", () => {
  it("adds no enumerable properties to the element; the implementation is behind an internal symbol", async () => {
    const { actual } = await freshShell("ml-story-props");
    void actual;
    const el = document.createElement("ml-story-props") as MLScrollytelling;
    el.story = storyObject() as never;
    document.body.appendChild(el);
    await vi.waitFor(() => expect(el.story?.id).toBe("obj"));
    expect(Object.keys(el)).toEqual([]);
    const impl = (el as unknown as Record<symbol, unknown>)[Symbol.for("maplibre-yaml.story-impl")];
    expect(impl).toBeTruthy();
    expect(Object.getOwnPropertySymbols(el)).not.toContain(Symbol.for("maplibre-yaml.story-impl"));
  });
});
