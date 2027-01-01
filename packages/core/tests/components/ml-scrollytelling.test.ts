/**
 * @file `<ml-scrollytelling>` (ml-aot.1) in jsdom
 *
 * @description
 * The element's loading model and DOM contract: the three ways to give it a
 * story (inline YAML, `src`, the `story`/`config` property and attribute),
 * what it renders (a sticky `<ml-map>` carrying the story's map document,
 * the chapter column, the rail, the footer), hydration of server-rendered
 * markup (Astro), the single error card (ml-aot.7, ml-4al), slots, and the
 * rail's click and keyboard handling. The camera/scroll behaviour itself is
 * proven in a real browser (e2e/scrollytelling.spec.ts).
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";

vi.mock("maplibre-gl", () => {
  const Map = vi.fn(() => ({ on: vi.fn(), off: vi.fn(), remove: vi.fn() }));
  return { default: { Map }, Map };
});

const fakeMaps: any[] = [];
vi.mock("../../src/renderer/map-renderer", () => ({
  MapRenderer: vi.fn().mockImplementation((_container, config, layers, options, sources) => {
    const calls: unknown[][] = [];
    const map = {
      calls,
      flyTo: (o: unknown) => calls.push(["flyTo", o]),
      easeTo: (o: unknown) => calls.push(["easeTo", o]),
      jumpTo: (o: unknown) => calls.push(["jumpTo", o]),
      fitBounds: (...a: unknown[]) => calls.push(["fitBounds", ...a]),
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
    fakeMaps.push(map);
    const handlers = new Map<string, (payload?: unknown) => void>();
    const renderer = {
      handlers,
      config,
      layers,
      options,
      getMap: () => map,
      destroy: vi.fn(),
      on: (name: string, fn: () => void) => handlers.set(name, fn),
      // Live documents (0.10): the story re-sets the inner map's config per render; the map updates in place.
      getDocument: () => ({ config: renderer.config, layers: renderer.layers, sources: sources ?? {}, options: renderer.options }),
      update: vi.fn(async (next: any) => {
        renderer.config = next.config;
        renderer.layers = next.layers;
        return { outcome: "applied", summary: { added: [], removed: [], moved: [], replaced: [], propertiesSet: [], sourcesReplaced: [], cameraMoved: false, rebuild: false, failures: [] } };
      }),
      failedSources: () => new Set<string>(),
      // A base change that moves `mapStyle` is a basemap change: a rebuild (KTD8).
      pause: vi.fn(),
      resume: vi.fn(),
      rebuildSeed: () => ({ initialState: {}, initialVisibility: {} }),
      // Grid sources (U4): the story forwards getGrid / hasGrid / gridReady to its map.
      getGrid: vi.fn(() => undefined),
      hasGrid: vi.fn(() => false),
      gridReady: vi.fn(async (sourceId: string) => ({ kind: "scalar", sourceId })),
    };
    return renderer;
  }),
}));

// The runtime seam's chunks (classify), failed per test (U2); the real chunk otherwise.
vi.mock("../../src/formats/decoders", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/formats/decoders")>();
  return { ...actual, getDecoder: vi.fn(actual.getDecoder) };
});
// The document side's seam (formats/document-loaders, ADR-002 decoders split step 3):
// the TOML reader is held or failed per test through it; the real chunk otherwise.
vi.mock("../../src/formats/document-loaders", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/formats/document-loaders")>();
  return { ...actual, getDecoder: vi.fn(actual.getDecoder) };
});

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { registerMLScrollytelling, MLScrollytelling } from "../../src/components/ml-scrollytelling";
import { MapRenderer } from "../../src/renderer/map-renderer";
import { YAMLParser } from "../../src/parser/yaml-parser";
import { getDecoder } from "../../src/formats/decoders";
import { getDecoder as getDocumentDecoder } from "../../src/formats/document-loaders";
import { FormatError } from "../../src/formats/errors";

const settle = (ms = 60) => new Promise((r) => setTimeout(r, ms));

const STORY_YAML = `type: scrollytelling
id: tour
theme: dark
showMarkers: true
markerColor: "#ff5500"
config:
  center: [0, 0]
  zoom: 2
  mapStyle: "https://demotiles.maplibre.org/style.json"
layers:
  - id: pts
    type: circle
    source:
      type: geojson
      data: { type: FeatureCollection, features: [] }
chapters:
  - id: one
    title: First
    description: "<p>Read <a href='https://example.com'>more</a></p>"
    center: [1, 1]
    zoom: 3
  - id: two
    title: Second
    center: [2, 2]
    zoom: 4
    alignment: left
footer: "<p>The end</p>"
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

function inline(yaml: string): MLScrollytelling {
  const el = document.createElement("ml-scrollytelling");
  const script = document.createElement("script");
  script.type = "text/yaml";
  script.textContent = yaml;
  el.appendChild(script);
  return el;
}

beforeAll(async () => {
  registerMLScrollytelling();
  // jsdom has no layout: give elements a scrollIntoView to call.
  Element.prototype.scrollIntoView = vi.fn();
  // The element's implementation loads on demand (ml-7qa.5 U1; its own
  // tests are in ml-scrollytelling-shell.test.ts). Load it once, so every
  // element below starts in the turn it connects, as every story after the
  // first on a page does.
  const first = document.createElement("ml-scrollytelling");
  first.story = storyObject() as never;
  document.body.appendChild(first);
  await vi.waitFor(() => expect(first.story).not.toBeNull());
  first.remove();
});

beforeEach(() => {
  document.body.innerHTML = "";
  fakeMaps.length = 0;
  vi.mocked(MapRenderer).mockClear();
});

/** Console spies to restore (vi.restoreAllMocks would also wipe the module mocks). */
const spies: Array<{ mockRestore(): void }> = [];
const mute = (method: "warn" | "error") => {
  const spy = vi.spyOn(console, method).mockImplementation(() => {});
  spies.push(spy);
  return spy;
};

afterEach(() => {
  while (spies.length) spies.pop()!.mockRestore();
  vi.unstubAllGlobals();
});

describe("rendering a story", () => {
  it("inline YAML: a sticky <ml-map> with the story's map document, chapters, rail and footer", async () => {
    const el = inline(STORY_YAML);
    document.body.appendChild(el);

    expect(el.classList.contains("scrollytelling-container")).toBe(true);
    expect(el.classList.contains("theme-dark")).toBe(true);
    expect(el.classList.contains("has-markers")).toBe(true);

    const map = el.querySelector(":scope > .scrolly-map-container > ml-map")!;
    expect(map).not.toBeNull();
    const doc = JSON.parse(map.getAttribute("config")!);
    expect(doc).toMatchObject({ type: "map", id: "tour-map", layers: [{ id: "pts" }] });
    // The story map's own gestures are off, so the wheel scrolls the story.
    expect(doc.config).toMatchObject({ scrollZoom: false, dragPan: false, center: [0, 0] });

    const sections = el.querySelectorAll(".scrolly-chapters > .scrolly-chapter");
    expect([...sections].map((s) => (s as HTMLElement).dataset.chapterId)).toEqual(["one", "two"]);
    expect(sections[0]!.classList.contains("is-active")).toBe(true);
    expect(sections[0]!.classList.contains("theme-dark")).toBe(true);
    expect(sections[1]!.classList.contains("align-left")).toBe(true);
    expect(el.querySelector(".chapter-description a")!.getAttribute("href")).toBe("https://example.com");
    expect(el.querySelector(".scrolly-footer")!.innerHTML).toBe("<p>The end</p>");

    const dots = el.querySelectorAll<HTMLButtonElement>(".chapter-markers .chapter-marker");
    expect(dots).toHaveLength(2);
    expect(dots[0]!.getAttribute("aria-label")).toBe("Go to chapter 1: First");
    expect(dots[0]!.style.getPropertyValue("--ml-marker-color")).toBe("#ff5500");

    // The stylesheet is in the page once, ahead of the page's own CSS.
    expect(document.querySelectorAll("#ml-scrollytelling-styles")).toHaveLength(1);
    expect(document.head.firstElementChild!.id).toBe("ml-scrollytelling-styles");
    await settle();
    expect(el.querySelector(".scrolly-error, .ml-map-error")).toBeNull();
  });

  // ml-4cn.2: the same media types as <ml-map>, read by the one parser.
  it.each([
    ["text/yaml", STORY_YAML],
    ["application/yaml", STORY_YAML],
    ["text/x-yaml", STORY_YAML],
    ["application/x-yaml", STORY_YAML],
    ["application/json", JSON.stringify(storyObject(), null, 2)],
    ["text/json", JSON.stringify(storyObject())],
  ])("an inline <script type=%j> story renders", async (type, text) => {
    const el = document.createElement("ml-scrollytelling");
    const script = document.createElement("script");
    script.setAttribute("type", type);
    script.textContent = text;
    el.appendChild(script);
    document.body.appendChild(el);

    expect(el.querySelector(":scope > .scrolly-map-container > ml-map")).not.toBeNull();
    expect(el.querySelectorAll(".scrolly-chapters > .scrolly-chapter")).toHaveLength(2);
    await settle();
    expect(el.querySelector(".scrolly-error, .ml-map-error")).toBeNull();
  });

  it("an inline JSON story with a syntax error says JSON, with its line", async () => {
    mute("error");
    mute("warn");
    const el = document.createElement("ml-scrollytelling");
    el.innerHTML = '<script type="application/json">{\n  "type": "scrollytelling",\n  "id": "x"\n  "chapters": []\n}</script>';
    document.body.appendChild(el);
    await settle();
    const card = el.querySelector(".scrolly-error")!;
    expect(card.textContent).toContain("JSON syntax error");
    expect(card.textContent).not.toContain("YAML syntax error");
    expect(card.textContent).toMatch(/line \d+/);
  });

  it("the story property, assigned before the element connects", async () => {
    const el = document.createElement("ml-scrollytelling");
    el.story = storyObject() as never;
    document.body.appendChild(el);
    expect(el.story?.id).toBe("obj");
    expect(el.querySelectorAll(".scrolly-chapter")).toHaveLength(2);
    await settle();
    expect(el.querySelector(".scrolly-error")).toBeNull();
  });

  it("the config attribute (JSON), as Astro renders it", () => {
    const el = document.createElement("ml-scrollytelling");
    el.setAttribute("config", JSON.stringify(storyObject()));
    document.body.appendChild(el);
    expect(el.querySelectorAll(".scrolly-chapter")).toHaveLength(2);
  });

  it("a JSON-equal story assigned again does not re-render", () => {
    const el = document.createElement("ml-scrollytelling");
    document.body.appendChild(el);
    el.story = storyObject() as never;
    const first = el.querySelector(".scrolly-chapter");
    el.story = storyObject() as never;
    expect(el.querySelector(".scrolly-chapter")).toBe(first);
  });

  it("geo sugar on a story layer's source is expanded (ml-ddg)", () => {
    const el = inline(`type: scrollytelling
id: sugar
config: { center: [138.7, 35.3], zoom: 5, mapStyle: "https://demotiles.maplibre.org/style.json" }
layers:
  - id: fuji
    type: circle
    source:
      type: geojson
      location: { coordinates: [138.7274, 35.3606], name: Fuji }
chapters:
  - { id: a, title: A, center: [138.7, 35.3], zoom: 6 }
`);
    document.body.appendChild(el);
    expect(el.querySelector(".scrolly-error")).toBeNull();
    const doc = JSON.parse(el.querySelector("ml-map")!.getAttribute("config")!);
    expect(doc.layers[0].source.data).toMatchObject({ type: "Feature", geometry: { type: "Point" } });
  });

  it("map-level keys reach the story's map (ml-t2x)", () => {
    const el = inline(`type: scrollytelling
id: full
config: { center: [0, 0], zoom: 2, mapStyle: "https://demotiles.maplibre.org/style.json" }
sources:
  pts:
    type: geojson
    data: { type: FeatureCollection, features: [] }
layers:
  - { id: dots, type: circle, source: pts }
markers:
  - at: [0, 0]
    popup:
      - p:
          - str: Origin
legend:
  title: Key
  items:
    - { color: "#f00", label: Dots }
chapters:
  - { id: a, title: A, center: [0, 0], zoom: 3 }
`);
    const warn = mute("warn");
    document.body.appendChild(el);
    expect(el.querySelector(".scrolly-error")).toBeNull();
    expect(warn.mock.calls.map((c) => String(c[0])).filter((m) => /Unknown key/.test(m))).toEqual([]);
    const doc = JSON.parse(el.querySelector("ml-map")!.getAttribute("config")!);
    expect(Object.keys(doc)).toEqual(expect.arrayContaining(["sources", "markers"]));
    // The legend is the story's own, pinned above the cards (0.8.1 review).
    expect(doc).not.toHaveProperty("legend");
    expect(el.querySelector(":scope > .scrolly-legend-layer .scrolly-legend-toggle")).not.toBeNull();
  });

  it("a slot=\"legend\" child fills the story's pinned legend, not the map's corner (0.8.1 review)", () => {
    const el = inline(STORY_YAML);
    const key = document.createElement("div");
    key.slot = "legend";
    key.textContent = "My key";
    el.appendChild(key);
    document.body.appendChild(el);
    expect(key.closest(".scrolly-legend-panel")).not.toBeNull();
    expect(key.closest("ml-map")).toBeNull();
  });

  it("slot children are handed to the story's map", () => {
    const el = inline(STORY_YAML);
    const caption = document.createElement("p");
    caption.slot = "bottom-left";
    caption.textContent = "Caption";
    el.appendChild(caption);
    document.body.appendChild(el);
    expect(caption.parentElement!.tagName).toBe("ML-MAP");
  });

  it("debug reaches the story's map, so its hints show wherever it is served (ml-aot.57)", () => {
    const el = inline(STORY_YAML);
    el.setAttribute("debug", "");
    document.body.appendChild(el);
    const map = el.querySelector("ml-map")!;
    expect(map.hasAttribute("debug")).toBe(true);
    el.removeAttribute("debug");
    expect(map.hasAttribute("debug")).toBe(false);
    el.setAttribute("debug", "");
    expect(map.hasAttribute("debug")).toBe(true);
  });
});

describe("one error card (ml-aot.7, ml-4al)", () => {
  it("an invalid story: the errors with line numbers and the did-you-mean hint, and no map", async () => {
    const errors: CustomEvent[] = [];
    document.addEventListener("ml-scrollytelling:error", (e) => errors.push(e as CustomEvent), { once: true });
    mute("error");
    mute("warn");
    const el = inline(`type: scrollytelling
id: broken
config: { center: [0, 0], zoom: 2, mapStyle: "https://demotiles.maplibre.org/style.json" }
chapters:
  - id: a
    title: A
    centre: [0, 0]
    zoom: 3
`);
    document.body.appendChild(el);
    await settle();

    const cards = document.querySelectorAll(".scrolly-error, .ml-map-error");
    expect(cards).toHaveLength(1);
    const card = cards[0] as HTMLElement;
    expect(card.getAttribute("role")).toBe("alert");
    expect(card.textContent).toMatch(/Chapter 1 \("a"\).*centre/);
    expect(card.textContent).not.toContain("chapters.0.centre");
    expect(card.textContent).toMatch(/line \d+/);
    expect(card.textContent).toMatch(/centre[\s\S]*center/); // the did-you-mean hint
    expect(card.textContent).not.toContain("No configuration provided");
    expect(el.querySelector("ml-map")).toBeNull();
    expect(errors).toHaveLength(1);
    await expect(el.mapReady()).rejects.toThrow(/Chapter 1 \("a"\).*centre/);
  });

  it("src: no <ml-map> exists (so none can complain) until the story has arrived", async () => {
    let release!: (text: string) => void;
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve({
          ok: true,
          status: 200,
          statusText: "OK",
          text: () => new Promise<string>((r) => (release = r)),
        })
      )
    );
    const mapErrors: Event[] = [];
    document.addEventListener("ml-map:error", (e) => mapErrors.push(e));
    const el = document.createElement("ml-scrollytelling");
    el.setAttribute("src", "/stories/tour.yaml");
    document.body.appendChild(el);

    await settle(700); // past <ml-map>'s 500 ms empty-config fallback
    expect(el.querySelector(".chapters-loading")).not.toBeNull();
    expect(el.querySelector("ml-map")).toBeNull();

    release(STORY_YAML);
    await settle();
    expect(el.querySelector(".chapters-loading")).toBeNull();
    expect(el.querySelectorAll(".scrolly-chapter")).toHaveLength(2);
    expect(el.querySelector("ml-map")!.getAttribute("config")).toContain("tour-map");
    await settle(700);
    expect(mapErrors).toEqual([]);
    expect(document.querySelector(".ml-map-error")).toBeNull();
  });

  it("src that 404s: one 'Story file not found' card naming the URL, with <ml-map>'s advice", async () => {
    mute("error");
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve({ ok: false, status: 404, statusText: "Not Found", text: () => Promise.resolve("") }))
    );
    const el = document.createElement("ml-scrollytelling");
    el.setAttribute("src", "/missing.yaml");
    document.body.appendChild(el);
    await settle();
    const cards = document.querySelectorAll(".scrolly-error, .ml-map-error");
    expect(cards).toHaveLength(1);
    expect(cards[0]!.textContent).toContain("Story file not found");
    expect(cards[0]!.textContent).toContain("How to fix it");
    expect(cards[0]!.textContent).toContain("/missing.yaml");
    expect(cards[0]!.textContent).toContain("404");
  });

  it("src that 404s under base while the page is outside it: the card names base and the local-preview fix (ml-aot.36)", async () => {
    mute("error");
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve({ ok: false, status: 404, statusText: "Not Found", text: () => Promise.resolve("") }))
    );
    const el = document.createElement("ml-scrollytelling");
    el.setAttribute("base", "/my-repo/");
    el.setAttribute("src", "story.yaml");
    document.body.appendChild(el);
    await settle();
    const text = document.querySelector(".scrolly-error, .ml-map-error")!.textContent!;
    expect(text).toContain("Story file not found");
    expect(text).toContain('base="/my-repo/"');
    expect(text).toContain("previewing locally");
    expect(text).not.toContain("relative to this page's folder");
  });

  it("no story at all: one card that says how to give it one", async () => {
    mute("error");
    const el = document.createElement("ml-scrollytelling");
    document.body.appendChild(el);
    await settle(700);
    const cards = document.querySelectorAll(".scrolly-error, .ml-map-error");
    expect(cards).toHaveLength(1);
    expect(cards[0]!.textContent).toContain("No story provided");
    expect(cards[0]!.textContent).toContain('src="story.yaml"');
  });

  it("a story assigned later replaces the error card", async () => {
    mute("error");
    const el = document.createElement("ml-scrollytelling");
    document.body.appendChild(el);
    await settle(700);
    el.story = storyObject() as never;
    expect(el.querySelector(".scrolly-error")).toBeNull();
    expect(el.querySelectorAll(".scrolly-chapter")).toHaveLength(2);
  });
});

describe("base: a story on a site under a subpath (GitHub Pages)", () => {
  const BASE_STORY = `type: scrollytelling
id: based
config: { center: [0, 0], zoom: 2, mapStyle: "/styles/basemap.json" }
layers:
  - id: pts
    type: circle
    source: { type: geojson, url: "/data/cities.geojson" }
chapters:
  - id: a
    title: A
    image: "/images/a.png"
    video: "./clips/a.mp4"
    center: [0, 0]
    zoom: 3
  - { id: b, title: B, image: "https://example.com/b.png", center: [1, 1], zoom: 4 }
`;

  it("src, chapter media and the inner <ml-map> all use the base", async () => {
    const fetchMock = vi.fn(() =>
      Promise.resolve({
        ok: true,
        status: 200,
        statusText: "OK",
        headers: { get: () => "text/yaml" },
        text: () => Promise.resolve(BASE_STORY),
      })
    );
    vi.stubGlobal("fetch", fetchMock);
    const el = document.createElement("ml-scrollytelling");
    el.setAttribute("base", "/my-repo/");
    el.setAttribute("src", "/stories/story.yaml");
    document.body.appendChild(el);
    await settle();

    expect(fetchMock).toHaveBeenCalledWith("/my-repo/stories/story.yaml");
    const imgs = [...el.querySelectorAll<HTMLImageElement>(".chapter-media img")].map((i) => i.getAttribute("src"));
    expect(imgs).toEqual(["/my-repo/images/a.png", "https://example.com/b.png"]);
    expect(el.querySelector("video")!.getAttribute("src")).toBe("/my-repo/clips/a.mp4");
    // The map document's own paths are <ml-map base>'s job: it gets the base.
    expect(el.querySelector("ml-map")!.getAttribute("base")).toBe("/my-repo/");
  });

  it("the base property, and changing it re-resolves the media", () => {
    const el = inline(BASE_STORY);
    document.body.appendChild(el);
    expect(el.querySelector(".chapter-media img")!.getAttribute("src")).toBe("/images/a.png");
    expect(el.querySelector("ml-map")!.hasAttribute("base")).toBe(false);
    el.base = "/my-repo";
    expect(el.getAttribute("base")).toBe("/my-repo");
    expect(el.querySelector(".chapter-media img")!.getAttribute("src")).toBe("/my-repo/images/a.png");
    expect(el.querySelector("ml-map")!.getAttribute("base")).toBe("/my-repo");
  });

  it("a path already under the base is not doubled", () => {
    const el = inline(BASE_STORY.replace('"/images/a.png"', '"/my-repo/images/a.png"'));
    el.setAttribute("base", "/my-repo/");
    document.body.appendChild(el);
    expect(el.querySelector(".chapter-media img")!.getAttribute("src")).toBe("/my-repo/images/a.png");
  });
});

describe("hydrating server-rendered markup (Astro <Scrollytelling config>)", () => {
  it("keeps the rendered chapters and leaves the already-loading <ml-map> alone", () => {
    const story = storyObject();
    document.body.innerHTML = `<ml-scrollytelling class="scrollytelling-container" config='${JSON.stringify(story)}'>
      <div class="scrolly-map-container"><ml-map id="ssr-map" config='{"type":"map","id":"ssr","config":{"center":[0,0],"zoom":2,"mapStyle":"https://demotiles.maplibre.org/style.json"},"layers":[]}'></ml-map></div>
      <div class="scrolly-chapters"><section class="scrolly-chapter is-active" data-chapter-id="a"><div class="chapter-content">A</div></section><section class="scrolly-chapter" data-chapter-id="b"><div class="chapter-content">B</div></section></div>
    </ml-scrollytelling>`;
    const el = document.querySelector("ml-scrollytelling")!;
    // Upgraded synchronously (already defined) with the markup in place.
    const first = el.querySelector(".scrolly-chapter");
    expect(el.story?.id).toBe("obj");
    expect(el.querySelector(".scrolly-chapter")).toBe(first);
    expect(el.querySelector(".chapter-content")!.textContent).toBe("A");
    expect(el.querySelector("ml-map")!.getAttribute("config")).toContain('"id":"ssr"');
    expect(el.querySelectorAll("ml-map")).toHaveLength(1);
  });
});

describe("chapter media that settled before the element listened (review N5)", () => {
  /** A server-rendered chapter image that has already finished, as given. */
  function settledImage(decodes: boolean): HTMLImageElement {
    const img = document.createElement("img");
    img.setAttribute("src", decodes ? "icon.svg" : "Missing.JPG");
    Object.defineProperty(img, "complete", { value: true });
    // An SVG with no width/height reports 0 on some browsers although it
    // drew fine; only decode() tells a failure apart.
    Object.defineProperty(img, "naturalWidth", { value: 0 });
    img.decode = decodes ? () => Promise.resolve() : () => Promise.reject(new Error("broken"));
    return img;
  }

  it("a good image without an intrinsic size gets no 'didn't load' note; a broken one does", async () => {
    mute("warn");
    const story = storyObject();
    document.body.innerHTML = `<ml-scrollytelling config='${JSON.stringify(story)}'></ml-scrollytelling>`;
    const el = document.querySelector("ml-scrollytelling")! as any;
    await settle();
    const media = (img: HTMLImageElement) => {
      const holder = document.createElement("div");
      holder.className = "chapter-media";
      holder.appendChild(img);
      el.querySelector(".chapter-content")!.prepend(holder);
      return holder;
    };
    const good = media(settledImage(true));
    const bad = media(settledImage(false));
    el[Symbol.for("maplibre-yaml.story-impl")].checkMediaLoaded();
    await settle();
    expect(good.querySelector(".chapter-media-missing")).toBeNull();
    expect(bad.querySelector(".chapter-media-missing")?.textContent).toContain("Missing.JPG");
  });
});

describe("map hand-off", () => {
  it("mapReady() resolves with the story's map once it loads, and the active chapter lands", async () => {
    const el = inline(STORY_YAML);
    document.body.appendChild(el);
    const ready = el.mapReady();
    await settle();
    const renderer = vi.mocked(MapRenderer).mock.results[0]!.value as any;
    renderer.handlers.get("load")();
    const map = await ready;
    expect(map).toBe(fakeMaps[0]);
    expect(el.getMap()).toBe(fakeMaps[0]);
  });

  it("getGrid, hasGrid and gridReady forward to the story's map; a gridReady before the story has rendered waits for it (grid source, U4)", async () => {
    const el = inline(STORY_YAML);
    // Before the story has rendered (connecting renders it): nothing to answer with, and the promise waits for its map.
    expect(el.getGrid("field")).toBeUndefined();
    expect(el.hasGrid("field")).toBe(false);
    const early = el.gridReady("field");
    document.body.appendChild(el);
    await settle();
    const renderer = vi.mocked(MapRenderer).mock.results[0]!.value as any;
    const field = { kind: "scalar", units: "m" };
    renderer.getGrid.mockReturnValue(field);
    renderer.gridReady.mockResolvedValue(field);
    expect(el.getGrid("field")).toBe(field);
    expect(renderer.getGrid).toHaveBeenCalledWith("field");
    renderer.hasGrid.mockReturnValue(true);
    expect(el.hasGrid("field")).toBe(true);
    expect(renderer.hasGrid).toHaveBeenCalledWith("field");
    renderer.handlers.get("load")();
    await expect(early).resolves.toBe(field);
    await expect(el.gridReady("field")).resolves.toBe(field);
    expect(renderer.gridReady).toHaveBeenCalledWith("field");
  });
});

describe("the rail", () => {
  it("a click goes to the chapter: it becomes active and is scrolled into view", async () => {
    const el = inline(STORY_YAML);
    document.body.appendChild(el);
    const events: string[] = [];
    el.addEventListener("ml-scrollytelling:chapter", (e) => events.push(e.detail.chapterId));
    const dot = el.querySelector<HTMLButtonElement>('.chapter-marker[data-chapter-id="two"]')!;
    dot.click();
    expect(el.dataset.activeChapter).toBe("two");
    expect(el.activeChapterId).toBe("two");
    expect(dot.classList.contains("active")).toBe(true);
    expect(dot.getAttribute("aria-current")).toBe("step");
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
  });

  it("arrow keys move along the rail and go to the chapter", () => {
    const el = inline(STORY_YAML);
    document.body.appendChild(el);
    const [first, second] = el.querySelectorAll<HTMLButtonElement>(".chapter-marker");
    first!.focus();
    first!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    expect(document.activeElement).toBe(second);
    expect(el.dataset.activeChapter).toBe("two");
    second!.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
    expect(document.activeElement).toBe(first);
    expect(el.dataset.activeChapter).toBe("one");
  });

  it("the rail's clicks and keys go through the element's goToChapter, so a subclass's override runs (review)", () => {
    const calls: string[] = [];
    class Tracked extends MLScrollytelling {
      override goToChapter(chapterId: string): void {
        calls.push(chapterId);
        super.goToChapter(chapterId);
      }
    }
    if (!customElements.get("ml-story-tracked")) customElements.define("ml-story-tracked", Tracked);
    const el = document.createElement("ml-story-tracked") as Tracked;
    el.innerHTML = `<script type="text/yaml">${STORY_YAML}</script>`;
    document.body.appendChild(el);
    el.querySelector<HTMLButtonElement>('.chapter-marker[data-chapter-id="two"]')!.click();
    expect(calls).toEqual(["two"]);
    expect(el.activeChapterId).toBe("two");
    const [first] = el.querySelectorAll<HTMLButtonElement>(".chapter-marker");
    first!.focus();
    first!.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
    expect(calls).toEqual(["two", "two"]);
  });
});

describe("goToChapter() before the story has arrived (review P2-2)", () => {
  it("with the element's code already here, a call right after connect lands once the src story renders", async () => {
    let release!: (text: string) => void;
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve({
          ok: true,
          status: 200,
          statusText: "OK",
          url: "http://localhost/stories/tour.yaml",
          headers: new Headers({ "content-type": "text/yaml" }),
          text: () => new Promise<string>((r) => (release = r)),
        })
      )
    );
    const el = document.createElement("ml-scrollytelling");
    el.setAttribute("src", "/stories/tour.yaml");
    document.body.appendChild(el);
    el.goToChapter("two");
    await settle();
    expect(el.querySelector(".scrolly-chapter")).toBeNull();
    release(STORY_YAML);
    await vi.waitFor(() => expect(el.story?.id).toBe("tour"));
    expect(el.activeChapterId).toBe("two");
    expect(el.querySelector('.scrolly-chapter[data-chapter-id="two"]')!.classList.contains("is-active")).toBe(true);
  });
});

// U4 (ml-4cn): a story in YAML, JSON or TOML, through the shared ingest.
describe("stories in any format (U4)", () => {
  const STORY_TOML = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../fixtures/toml/story.toml"), "utf8");
  const realGetDecoder = vi.mocked(getDecoder).getMockImplementation()!;
  const realGetDocumentDecoder = vi.mocked(getDocumentDecoder).getMockImplementation()!;
  afterEach(() => {
    vi.mocked(getDecoder).mockImplementation(realGetDecoder);
    vi.mocked(getDocumentDecoder).mockImplementation(realGetDocumentDecoder);
  });
  /** Wait for the chapters or the card (the TOML reader is a dynamic import). */
  const settled = async (el: Element) => {
    for (let i = 0; i < 200 && !el.querySelector(".scrolly-chapter, .scrolly-error"); i++) await settle(5);
  };
  const tomlResponse = () =>
    Promise.resolve({ ok: true, status: 200, url: "", headers: { get: () => "application/toml" }, text: () => Promise.resolve(STORY_TOML) });

  it("a story from a TOML src renders its chapters, and the inner map never parses text", async () => {
    vi.stubGlobal("fetch", vi.fn(tomlResponse));
    const mapText = vi.spyOn(YAMLParser, "safeParseMapBlock");
    const anyText = vi.spyOn(YAMLParser, "safeParseAny");
    const el = document.createElement("ml-scrollytelling");
    el.setAttribute("src", "stories/ring.toml");
    document.body.appendChild(el);
    await settled(el);
    await settle();
    expect([...el.querySelectorAll<HTMLElement>(".scrolly-chapter")].map((s) => s.dataset.chapterId)).toEqual(
      expect.arrayContaining(["intro", "japan"])
    );
    const mapEl = el.querySelector<any>(":scope > .scrolly-map-container > ml-map")!;
    expect(mapEl.getRenderer()).toBeTruthy();
    expect(mapEl.config).toMatchObject({ type: "map", id: "ring-of-fire-map" });
    // The document reaches the map as a value: no second parse of any text.
    expect(mapText).not.toHaveBeenCalled();
    expect(anyText).not.toHaveBeenCalled();
    // The attribute still carries it, for a story moved in the DOM.
    expect(JSON.parse(mapEl.getAttribute("config")!)).toEqual(JSON.parse(JSON.stringify(mapEl.config)));
    mapText.mockRestore();
    anyText.mockRestore();
  });

  it("an inline application/toml story renders, and the stylesheet hides the script", async () => {
    const el = document.createElement("ml-scrollytelling");
    el.innerHTML = `<script type="application/toml">${STORY_TOML}</script>`;
    document.body.appendChild(el);
    await settled(el);
    expect(el.querySelector(".scrolly-error")).toBeNull();
    expect(el.querySelectorAll(".scrolly-chapter").length).toBeGreaterThan(1);
    expect(document.getElementById("ml-scrollytelling-styles")!.textContent).toContain(
      'ml-scrollytelling > script[type="application/toml"]'
    );
  });

  it("the config attribute takes TOML text too; the same text again is a no-op", async () => {
    const el = document.createElement("ml-scrollytelling") as MLScrollytelling;
    el.setAttribute("config", STORY_TOML);
    document.body.appendChild(el);
    await settled(el);
    expect(el.story?.id).toBe("ring-of-fire");
    const shown = el.story;
    el.story = STORY_TOML;
    await settle();
    expect(el.story).toBe(shown);
  });

  it("the TOML reader can't be downloaded: one card naming it, and no map", async () => {
    mute("error");
    // A `.toml` src: the ingest prefetches the reader through the runtime seam
    // (formats/decoders, which delegates) and a rejected prefetch is the card; the
    // parser would read through the document seam. Both fail here, since a spy on
    // one seam does not see a call that enters through the other (see
    // ml-map-update.test.ts, gateTomlReader).
    const offline = () => Promise.reject(new FormatError({ code: "chunk", format: "toml" as never, url: "chunks/toml.js", detail: "offline" }));
    vi.mocked(getDecoder).mockImplementation(((name: string) => (name === "toml" ? offline() : realGetDecoder(name as never))) as never);
    vi.mocked(getDocumentDecoder).mockImplementation(((name: string) =>
      name === "toml" ? offline() : realGetDocumentDecoder(name as never)) as never);
    vi.mocked(getDecoder).mockClear();
    vi.mocked(getDocumentDecoder).mockClear();
    vi.stubGlobal("fetch", vi.fn(tomlResponse));
    const el = document.createElement("ml-scrollytelling");
    el.setAttribute("src", "stories/ring.toml");
    document.body.appendChild(el);
    await settled(el);
    const card = el.querySelector(".scrolly-error")!.textContent!;
    expect(card).toContain("Couldn't read the TOML document");
    expect(card).toContain("the TOML reader (chunks/toml.js) couldn't be downloaded");
    expect(el.querySelector("ml-map")).toBeNull();
    // The card came from the rejected prefetch, the path a page takes: the parse never ran.
    expect(vi.mocked(getDecoder)).toHaveBeenCalledWith("toml");
    expect(vi.mocked(getDocumentDecoder)).not.toHaveBeenCalledWith("toml");
  });

  it("a story object with classify: waits for chunks/classify.js (ml-7qa.5 U2): the card when it can't be downloaded, the story once it can", async () => {
    mute("error");
    const { emptyExtensionSlotsForTests } = await import("../../src/extension-slots");
    const slots = emptyExtensionSlotsForTests();
    try {
      vi.mocked(getDecoder).mockImplementation(((name: string) =>
        name === "classify"
          ? Promise.reject(new FormatError({ code: "chunk", format: name as never, url: "chunks/classify.js", detail: "offline" }))
          : realGetDecoder(name as never)) as never);
      const classified = () => ({
        ...storyObject(),
        layers: [
          {
            id: "pts",
            type: "circle",
            source: { type: "geojson", data: { type: "FeatureCollection", features: [] } },
            classify: { field: "pop", breaks: [10] },
          },
        ],
      });
      const el = document.createElement("ml-scrollytelling") as MLScrollytelling;
      el.story = classified() as never;
      document.body.appendChild(el);
      await settled(el);
      const card = el.querySelector(".scrolly-error")!.textContent!;
      expect(card).toContain("Couldn't read the document");
      expect(card).toContain("(chunks/classify.js) couldn't be downloaded");
      // A story element has no reload(): the card doesn't send the reader to one.
      expect(card).not.toContain("reload()");
      vi.mocked(getDecoder).mockImplementation(realGetDecoder);
      el.story = classified() as never;
      for (let i = 0; i < 200 && !el.querySelector(".scrolly-chapter"); i++) await settle(5);
      expect(el.querySelectorAll(".scrolly-chapter").length).toBe(2);
      expect(el.querySelector(".scrolly-error")).toBeNull();
    } finally {
      slots.restore();
    }
  });

  it("a story object still waiting for its chunk when the element disconnects doesn't render detached; reconnected, it renders (review P3)", async () => {
    const { emptyExtensionSlotsForTests } = await import("../../src/extension-slots");
    const slots = emptyExtensionSlotsForTests();
    try {
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      vi.mocked(getDecoder).mockImplementation(((name: string) =>
        name === "classify" ? gate.then(() => realGetDecoder(name as never)) : realGetDecoder(name as never)) as never);
      const el = document.createElement("ml-scrollytelling") as MLScrollytelling;
      document.body.appendChild(el);
      el.story = {
        ...storyObject(),
        layers: [{ id: "pts", type: "circle", source: { type: "geojson", data: { type: "FeatureCollection", features: [] } }, classify: { field: "pop", breaks: [10] } }],
      } as never;
      el.remove();
      release();
      await settle();
      expect(el.querySelector(".scrolly-chapter")).toBeNull();
      expect(el.querySelector("ml-map")).toBeNull();
      expect(el.story).toBeNull();
      document.body.appendChild(el);
      for (let i = 0; i < 200 && !el.querySelector(".scrolly-chapter"); i++) await settle(5);
      expect(el.querySelectorAll(".scrolly-chapter").length).toBe(2);
    } finally {
      slots.restore();
    }
  });

  it("an unsupported story script type is named instead of 'No story provided' (R5)", async () => {
    mute("error");
    const el = document.createElement("ml-scrollytelling");
    el.innerHTML = `<script type="application/json5">{}</script>`;
    document.body.appendChild(el);
    await settle(600);
    const card = el.querySelector(".scrolly-error")!.textContent!;
    expect(card).toContain('<script type="application/json5">');
    expect(card).not.toContain("No story provided");
  });
});

// KTD8, mirroring ml-map-update.test.ts's "one ingest path, the newest wins":
// a story waiting on the TOML reader never lands over a newer story.
describe("stories in any format: one ingest path, the newest wins (KTD8)", () => {
  const STORY_TOML = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../fixtures/toml/story.toml"), "utf8");
  const realGetDecoder = vi.mocked(getDecoder).getMockImplementation()!;
  const realGetDocumentDecoder = vi.mocked(getDocumentDecoder).getMockImplementation()!;
  afterEach(() => {
    vi.mocked(getDecoder).mockImplementation(realGetDecoder);
    vi.mocked(getDocumentDecoder).mockImplementation(realGetDocumentDecoder);
  });

  /**
   * Hold the TOML reader's download until `release()`, through either seam:
   * the ingest's prefetch for a `.toml` src (formats/decoders) and the
   * parser's read (formats/document-loaders).
   */
  function holdTomlReader(): () => void {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    vi.mocked(getDecoder).mockImplementation(((name: string) =>
      name === "toml" ? gate.then(() => realGetDecoder(name as never)) : realGetDecoder(name as never)) as never);
    vi.mocked(getDocumentDecoder).mockImplementation(((name: string) =>
      name === "toml" ? gate.then(() => realGetDocumentDecoder(name as never)) : realGetDocumentDecoder(name as never)) as never);
    return release;
  }
  const chapterIds = (el: Element) => [...el.querySelectorAll<HTMLElement>(".scrolly-chapter")].map((s) => s.dataset.chapterId);
  const tomlResponse = () =>
    Promise.resolve({ ok: true, status: 200, url: "", headers: { get: () => "application/toml" }, text: () => Promise.resolve(STORY_TOML) });

  it("race: a TOML src story waits for its reader, a YAML story is assigned: the YAML shows and the TOML never renders", async () => {
    const release = holdTomlReader();
    vi.stubGlobal("fetch", vi.fn(tomlResponse));
    const el = document.createElement("ml-scrollytelling") as MLScrollytelling;
    el.setAttribute("src", "stories/ring.toml");
    document.body.appendChild(el);
    // The fetch is done; the read waits on the reader.
    await settle();
    expect(el.story).toBeNull();
    el.story = STORY_YAML;
    await settle();
    expect(el.story?.id).toBe("tour");
    expect(chapterIds(el)).toEqual(["one", "two"]);
    const maps = vi.mocked(MapRenderer).mock.calls.length;
    release();
    await settle();
    await settle();
    expect(el.story?.id).toBe("tour");
    expect(chapterIds(el)).toEqual(["one", "two"]);
    expect(el.querySelector(".scrolly-error")).toBeNull();
    // No map was built (or rebuilt) for the stale story.
    expect(vi.mocked(MapRenderer).mock.calls.length).toBe(maps);
  });

  it("race: TOML text waiting for its reader, then a YAML story: the TOML text is dropped", async () => {
    const el = document.createElement("ml-scrollytelling") as MLScrollytelling;
    document.body.appendChild(el);
    const release = holdTomlReader();
    el.story = STORY_TOML;
    el.story = STORY_YAML;
    await settle();
    expect(el.story?.id).toBe("tour");
    release();
    await settle();
    await settle();
    expect(el.story?.id).toBe("tour");
    expect(chapterIds(el)).toEqual(["one", "two"]);
  });

  it("the same TOML text assigned twice while it is being read starts one read", async () => {
    const el = document.createElement("ml-scrollytelling") as MLScrollytelling;
    document.body.appendChild(el);
    const release = holdTomlReader();
    vi.mocked(getDocumentDecoder).mockClear();
    el.story = STORY_TOML;
    el.setAttribute("config", STORY_TOML);
    el.story = STORY_TOML;
    await settle();
    expect(vi.mocked(getDocumentDecoder).mock.calls.filter((c) => c[0] === "toml")).toHaveLength(1);
    expect(el.story).toBeNull();
    release();
    for (let i = 0; i < 200 && !el.querySelector(".scrolly-chapter, .scrolly-error"); i++) await settle(5);
    expect(el.story?.id).toBe("ring-of-fire");
    expect(vi.mocked(getDocumentDecoder).mock.calls.filter((c) => c[0] === "toml")).toHaveLength(1);
  });
});

describe("protomaps-key: the story hands the page's Protomaps key to its map (ml-wvt)", () => {
  const keyless = () => ({
    ...storyObject(),
    config: { center: [0, 0], zoom: 2, mapStyle: { flavor: "dark" } },
  });

  it("forwards the story's key to its <ml-map>, which builds with it", async () => {
    mute("warn");
    const el = document.createElement("ml-scrollytelling");
    el.setAttribute("protomaps-key", "pk_story_1111");
    el.story = keyless() as never;
    document.body.appendChild(el);
    await settle();
    expect(el.querySelector("ml-map")!.getAttribute("protomaps-key")).toBe("pk_story_1111");
    expect(vi.mocked(MapRenderer).mock.calls.at(-1)![3]).toMatchObject({ protomapsKey: "pk_story_1111" });
  });

  it("a changed or removed story key reaches the map", async () => {
    mute("warn");
    const el = document.createElement("ml-scrollytelling");
    el.setAttribute("protomaps-key", "pk_story_1111");
    el.story = keyless() as never;
    document.body.appendChild(el);
    await settle();
    el.setAttribute("protomaps-key", "pk_story_2222");
    expect(el.querySelector("ml-map")!.getAttribute("protomaps-key")).toBe("pk_story_2222");
    el.removeAttribute("protomaps-key");
    expect(el.querySelector("ml-map")!.hasAttribute("protomaps-key")).toBe(false);
  });
});
