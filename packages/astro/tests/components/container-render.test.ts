/**
 * @file Container-API behavioral render tests (ml-qxt)
 * @module @maplibre-yaml/astro/tests/components/container-render
 *
 * @description
 * The other component suites validate prop TYPES; nothing rendered an actual
 * component until this file. Astro's (experimental) Container API renders
 * each `.astro` component server-side against the CURRENT workspace core —
 * exactly the pairing a release ships — so a core change that breaks a
 * component's contract fails here instead of in a consumer's build.
 * (Enabled by routing vitest through `getViteConfig`; see vitest.config.ts.)
 */

import { describe, it, expect, beforeAll, vi } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { experimental_AstroContainer as AstroContainer } from "astro/container";
import Map from "../../src/components/Map.astro";
import FullPageMap from "../../src/components/FullPageMap.astro";
import Scrollytelling from "../../src/components/Scrollytelling.astro";
import Chapter from "../../src/components/Chapter.astro";
import { buildPolygonMapConfig } from "../../src/utils/map-builders";
import { parseDocumentText } from "@maplibre-yaml/core";

/**
 * The attributes of the first `<name ...>` open tag, values as written.
 * (Attribute values may hold `>` -- a story's HTML footer does -- so a
 * `[^>]*` regex cannot find the end of the tag.)
 */
function openTag(html: string, name: string): Record<string, string> {
  const start = html.indexOf(`<${name}`);
  expect(start).toBeGreaterThan(-1);
  const attrs: Record<string, string> = {};
  const re = /\s([\w:-]+)(?:="([^"]*)")?/y;
  re.lastIndex = start + name.length + 1;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) attrs[m[1]] = m[2] ?? "";
  return attrs;
}

let container: AstroContainer;
beforeAll(async () => {
  container = await AstroContainer.create();
});

const MAP_CONFIG = {
  type: "map",
  id: "test-map",
  config: {
    center: [0, 0] as [number, number],
    zoom: 2,
    mapStyle: "https://demotiles.maplibre.org/style.json",
  },
  layers: [
    {
      id: "pts",
      type: "circle",
      source: {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
      },
      paint: { "circle-radius": 5 },
    },
  ],
};

describe("Map", () => {
  it("renders an <ml-map> carrying the serialized config", async () => {
    const html = await container.renderToString(Map as any, {
      props: { config: MAP_CONFIG, height: "512px" },
    });

    expect(html).toContain("<ml-map");
    // The config attribute carries the whole document (attribute-escaped).
    expect(html).toContain("test-map");
    expect(html).toContain("circle-radius");
    // Height prop lands on the container element.
    expect(html).toContain("height: 512px");
  });

  it("hands a runtime src straight to <ml-map src>", async () => {
    const html = await container.renderToString(Map as any, {
      props: { src: "/configs/demo.yaml" },
    });

    expect(html).toMatch(/<ml-map[^>]*\ssrc="\/configs\/demo.yaml"/);
    // The old engine was an is:inline script doing import("@maplibre-yaml/core"):
    // a bare specifier no browser resolves, so every <Map src> failed.
    expect(html).not.toContain('import("@maplibre-yaml/core")');
    expect(html).not.toContain("data-src");
  });

  it("prefers config when given both, and does not also set src", async () => {
    const html = await container.renderToString(Map as any, {
      props: { src: "/configs/demo.yaml", config: MAP_CONFIG },
    });

    expect(html).toMatch(/<ml-map[^>]*\sconfig="/);
    expect(html).not.toMatch(/<ml-map[^>]*\ssrc=/);
  });

  it("throws without either src or config", async () => {
    await expect(
      container.renderToString(Map as any, { props: {} })
    ).rejects.toThrow(/requires either 'src' or 'config'/);
  });
});

describe("an open-longitude maxBounds survives the trip into the config attribute (ml-vwz review P1)", () => {
  /** The attribute text, entity-decoded, as the element's attribute parser receives it. */
  function attrText(html: string, tag = "ml-map"): string {
    const m = html.match(new RegExp(`<${tag}[^>]*\\sconfig="([^"]*)"`));
    expect(m, `${tag} carries a config attribute`).toBeTruthy();
    return m![1].replace(/&#34;|&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  }
  const OPEN = { ...MAP_CONFIG, config: { ...MAP_CONFIG.config, maxBounds: [-Infinity, -60, Infinity, 75] } };

  it("Map: the attribute reads back with the infinities, not null", async () => {
    const html = await container.renderToString(Map as any, { props: { config: OPEN } });
    const text = attrText(html);
    expect(text).toContain("[-.inf,-60,.inf,75]");
    const read = await parseDocumentText(text, { kind: "map" });
    expect(read.success, JSON.stringify(read)).toBe(true);
    expect((read as any).data.config.maxBounds).toEqual([-Infinity, -60, Infinity, 75]);
  });

  it("FullPageMap: the same", async () => {
    const html = await container.renderToString(FullPageMap as any, { props: { config: OPEN } });
    const read = await parseDocumentText(attrText(html), { kind: "map" });
    expect(read.success, JSON.stringify(read)).toBe(true);
    expect((read as any).data.config.maxBounds).toEqual([-Infinity, -60, Infinity, 75]);
  });

  it("Scrollytelling: both the story attribute and the pre-rendered map document", async () => {
    const story = {
      type: "scrollytelling",
      id: "tour",
      config: { center: [0, 30] as [number, number], zoom: 2, maxBounds: [-Infinity, -60, Infinity, 75], mapStyle: "https://demotiles.maplibre.org/style.json" },
      layers: [],
      chapters: [{ id: "a", title: "A", center: [0, 0] as [number, number], zoom: 2 }],
    };
    const html = await container.renderToString(Scrollytelling as any, { props: { config: story } });
    const storyRead = await parseDocumentText(attrText(html, "ml-scrollytelling"), { kind: "story" });
    expect(storyRead.success, JSON.stringify(storyRead)).toBe(true);
    expect((storyRead as any).data.config.maxBounds).toEqual([-Infinity, -60, Infinity, 75]);
    const mapRead = await parseDocumentText(attrText(html, "ml-map"), { kind: "map" });
    expect(mapRead.success, JSON.stringify(mapRead)).toBe(true);
    expect((mapRead as any).data.config.maxBounds).toEqual([-Infinity, -60, Infinity, 75]);
  });
});

describe("FullPageMap", () => {
  /** The document the <ml-map config> attribute carries (entity-decoded). */
  function configAttr(html: string): any {
    const m = html.match(/<ml-map[^>]*\sconfig="([^"]*)"/);
    expect(m, "ml-map carries a config attribute").toBeTruthy();
    const json = m![1]
      .replace(/&#34;|&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&amp;/g, "&");
    return JSON.parse(json);
  }

  it("puts the zoom/reset controls in <ml-map>'s top-right slot (U9)", async () => {
    const html = await container.renderToString(FullPageMap as any, {
      props: { config: MAP_CONFIG },
    });

    // The controls are a slot child OF the element, not a sibling overlay —
    // the element's corner system places them.
    const inner = html.slice(html.indexOf("<ml-map"), html.indexOf("</ml-map>"));
    expect(inner).toContain('slot="top-right"');
    for (const action of ["zoom-in", "zoom-out", "reset"]) {
      expect(inner).toContain(`data-action="${action}"`);
    }
    // The dead pre-0.7 wiring (a `.map` read the element never had) is gone.
    expect(html).not.toContain("mapElement.map");
  });

  it("showControls={false} renders no controls slot", async () => {
    const html = await container.renderToString(FullPageMap as any, {
      props: { config: MAP_CONFIG, showControls: false },
    });
    expect(html).not.toContain('slot="top-right"');
  });

  it("showLegend with no legend entries warns at build time (no empty box)", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await container.renderToString(FullPageMap as any, { props: { config: MAP_CONFIG, showLegend: true } });
    expect(warn.mock.calls.some((c) => String(c[0]).includes("no layer declares `legend:`"))).toBe(true);
    warn.mockClear();

    const withEntries = {
      ...MAP_CONFIG,
      layers: [{ ...MAP_CONFIG.layers[0], legend: { label: "Points", color: "#f00" } }],
    };
    await container.renderToString(FullPageMap as any, { props: { config: withEntries, showLegend: true } });
    expect(warn.mock.calls.some((c) => String(c[0]).includes("no layer declares"))).toBe(false);

    // A classify: layer makes its own entries (0.9) — no warning either.
    const classified = {
      ...MAP_CONFIG,
      layers: [{ ...MAP_CONFIG.layers[0], classify: { field: "v", breaks: [1] } }],
    };
    await container.renderToString(FullPageMap as any, { props: { config: classified, showLegend: true } });
    expect(warn.mock.calls.some((c) => String(c[0]).includes("no layer declares"))).toBe(false);
    warn.mockRestore();
  });

  it("showLegend adds core's legend at legendPosition when the document has none", async () => {
    const html = await container.renderToString(FullPageMap as any, {
      props: { config: MAP_CONFIG, showLegend: true, legendPosition: "bottom-left" },
    });
    expect(configAttr(html).legend).toEqual({ position: "bottom-left" });
  });

  it("an authored legend wins over showLegend's default", async () => {
    const html = await container.renderToString(FullPageMap as any, {
      props: {
        config: { ...MAP_CONFIG, legend: { position: "top-left", title: "Mine" } },
        showLegend: true,
      },
    });
    expect(configAttr(html).legend).toEqual({ position: "top-left", title: "Mine" });
  });

  it("showLegend targets runtime.legend on a format-v2 document", async () => {
    const v2 = { version: 2, type: "map", id: "v2", style: {}, runtime: {} };
    const html = await container.renderToString(FullPageMap as any, {
      props: { config: v2, showLegend: true },
    });
    const doc = configAttr(html);
    expect(doc.runtime.legend).toEqual({ position: "top-right" });
    expect(doc.legend).toBeUndefined();
  });

  it("the src variant hands the URL to <ml-map> itself", async () => {
    const html = await container.renderToString(FullPageMap as any, {
      props: { src: "/configs/demo.yaml" },
    });
    expect(html).toMatch(/<ml-map[^>]*\ssrc="\/configs\/demo.yaml"/);
    expect(html).not.toContain("data-src=");
  });
});

describe("Scrollytelling", () => {
  const SCROLLY_CONFIG = {
    type: "scrollytelling",
    id: "story",
    config: {
      center: [0, 0] as [number, number],
      zoom: 2,
      mapStyle: "https://demotiles.maplibre.org/style.json",
    },
    theme: "light",
    showMarkers: true,
    markerColor: "#ff0000",
    layers: [],
    chapters: [
      { id: "c1", title: "First stop", center: [0, 0], zoom: 3 },
      { id: "c2", title: "Second stop", center: [10, 10], zoom: 4 },
    ],
    footer: "<p>The end</p>",
  };

  it("server-renders every chapter, the marker rail, and the raw-HTML footer", async () => {
    const html = await container.renderToString(Scrollytelling as any, {
      props: { config: SCROLLY_CONFIG },
    });

    expect(html).toContain("First stop");
    expect(html).toContain("Second stop");
    expect(html).toContain("chapter-markers");
    // footer is injected via set:html — the markup must arrive unescaped.
    expect(html).toContain("<p>The end</p>");
  });

  it("renders core's <ml-scrollytelling> with the story, the map document and the chapters", async () => {
    const html = await container.renderToString(Scrollytelling as any, {
      props: { config: SCROLLY_CONFIG, debug: true },
    });
    // One engine (ml-aot.1): the element a plain HTML page uses, server-
    // rendered here and taken over in the browser.
    const tag = openTag(html, "ml-scrollytelling");
    expect(tag.class.split(" ")).toEqual(
      expect.arrayContaining(["scrollytelling-container", "theme-light", "debug", "has-markers"])
    );
    expect(JSON.parse(tag.config.replace(/&#34;|&quot;/g, '"')).chapters).toHaveLength(2);
    // The sticky map, its document, and core's chapter markup.
    expect(html).toMatch(/class="scrolly-map-container"[^>]*>\s*<ml-map[^>]*\sconfig="/);
    expect(html).toContain('class="scrolly-chapter align-center theme-light is-active" data-chapter-id="c1"');
    expect(html).toContain('<nav class="chapter-markers" aria-label="Story chapters">');
    expect(html).toContain("--ml-marker-color: #ff0000");
    // No per-instance browser script: the element is the runtime.
    expect(html).not.toMatch(/<script[^>]*is:inline/);
  });

  it("the map document turns the map's own gestures off so the wheel scrolls the story", async () => {
    const html = await container.renderToString(Scrollytelling as any, {
      props: { config: SCROLLY_CONFIG },
    });
    const attr = html.match(/<ml-map[^>]*\sconfig="([^"]*)"/)![1];
    const doc = JSON.parse(attr.replace(/&#34;|&quot;/g, '"').replace(/&amp;/g, "&"));
    expect(doc.config).toMatchObject({ scrollZoom: false, dragPan: false, touchZoomRotate: false });
  });

  it("imports core's stylesheet, so a server-rendered story is styled before any script runs", () => {
    // Container rendering doesn't emit component CSS, so read the sources.
    for (const file of ["Scrollytelling.astro", "Chapter.astro"]) {
      const source = readFileSync(
        fileURLToPath(new URL(`../../src/components/${file}`, import.meta.url)),
        "utf8"
      );
      expect(source).toContain('import "@maplibre-yaml/core/scrollytelling.css"');
      // The rules live in core, once, for every path.
      expect(source).not.toMatch(/\.scrolly-chapter\s*\{/);
    }
  });
});

describe("Scrollytelling src (ml-euv)", () => {
  it("renders a loading shell the bundled loader fills -- no inline bare import", async () => {
    const html = await container.renderToString(Scrollytelling as any, {
      props: { src: "/stories/tour.yaml" },
    });
    const tag = openTag(html, "ml-scrollytelling");
    expect(tag.class).toBe("scrollytelling-container");
    expect(tag.src).toBe("/stories/tour.yaml");
    expect(tag.config).toBeUndefined();
    expect(html).toContain("Loading story...");
    // No <ml-map> until the story has loaded and validated: an empty map
    // would report "No configuration provided" meanwhile (ml-4al, ml-aot.7).
    expect(html).not.toContain("<ml-map");
    // The old loader: an is:inline script doing import("@maplibre-yaml/core"),
    // a bare specifier no browser resolves.
    expect(html).not.toContain('import("@maplibre-yaml/core")');
    expect(html).not.toMatch(/<script[^>]*is:inline/);
  });

  it("a config story carries the block's className and style", async () => {
    const html = await container.renderToString(Scrollytelling as any, {
      props: {
        config: {
          type: "scrollytelling",
          id: "s",
          className: "my-story",
          style: "--accent: red",
          config: { center: [0, 0], zoom: 1, mapStyle: "https://x/style.json" },
          chapters: [{ id: "c", title: "C", center: [0, 0], zoom: 2 }],
        },
      },
    });
    expect(html).toMatch(/class="[^"]*\bmy-story\b/);
    expect(html).toContain("--accent: red");
  });
});

describe("corner slots reach <ml-map> (ml-l4y.3)", () => {
  /** The markup between <ml-map ...> and </ml-map>. */
  const inner = (html: string) => html.slice(html.indexOf("<ml-map"), html.indexOf("</ml-map>"));
  // (The Container API escapes string slot content; markup is not the point.)
  const SLOTS = {
    "top-left": "Caption text",
    "bottom-right": "About this map",
    legend: "Custom legend",
  };

  it.each([
    ["Map", Map, { config: MAP_CONFIG }],
    ["FullPageMap", FullPageMap, { config: MAP_CONFIG }],
    [
      "Scrollytelling",
      Scrollytelling,
      {
        config: {
          type: "scrollytelling",
          id: "s",
          config: MAP_CONFIG.config,
          chapters: [{ id: "c", title: "C", center: [0, 0], zoom: 2 }],
        },
      },
    ],
  ])("%s forwards named slots as <ml-map> slot children", async (_name, component, props) => {
    const html = await container.renderToString(component as any, { props, slots: SLOTS });
    const body = inner(html);
    for (const [name, markup] of Object.entries(SLOTS)) {
      // A story pins its own legend above the cards (0.8.1 review): the
      // legend slot stays on <ml-scrollytelling>, outside the map.
      const where = _name === "Scrollytelling" && name === "legend" ? html.slice(html.indexOf("</ml-map>")) : body;
      expect(where).toMatch(new RegExp(`<div\\sslot="${name}"[^>]*>\\s*${markup}\\s*</div>`));
    }
    if (_name === "Scrollytelling") expect(body).not.toContain('slot="legend"');
    // Unused corners emit nothing (no empty corner boxes).
    expect(body).not.toContain('data-ml-slot="top-right"');
    expect(body).not.toContain('data-ml-slot="bottom-left"');
  });

  it("Scrollytelling src puts slot children on <ml-scrollytelling>, which hands them to its map", async () => {
    const html = await container.renderToString(Scrollytelling as any, {
      props: { src: "/stories/tour.yaml" },
      slots: SLOTS,
    });
    const story = html.slice(html.indexOf("<ml-scrollytelling"), html.indexOf("</ml-scrollytelling>"));
    for (const [name, markup] of Object.entries(SLOTS)) {
      expect(story).toMatch(new RegExp(`<div\\sslot="${name}"[^>]*>\\s*${markup}\\s*</div>`));
    }
  });

  it("Map without slot children renders no slot wrappers", async () => {
    const html = await container.renderToString(Map as any, { props: { config: MAP_CONFIG } });
    expect(html).not.toContain("ml-astro-slot");
  });

  it("FullPageMap stacks author top-right content with its own controls", async () => {
    const html = await container.renderToString(FullPageMap as any, {
      props: { config: MAP_CONFIG },
      slots: { "top-right": "Mine" },
    });
    const body = inner(html);
    expect(body.match(/\sslot="top-right"/g)).toHaveLength(2);
    expect(body.indexOf("ml-map-controls")).toBeLessThan(body.indexOf("Mine"));
  });
});

describe("Chapter", () => {
  it("renders title and raw-HTML description", async () => {
    const html = await container.renderToString(Chapter as any, {
      props: {
        id: "solo",
        title: "A chapter",
        description: "<em>styled body</em>",
      },
    });

    expect(html).toContain("A chapter");
    expect(html).toContain("<em>styled body</em>");
  });
});

describe("builder output renders (regression: ml-qxt smoke find)", () => {
  it("buildPolygonMapConfig renders with an inline outline source, no bare-name ref", async () => {
    const config = buildPolygonMapConfig({
      region: {
        coordinates: [
          [
            [0, 0],
            [1, 0],
            [1, 1],
            [0, 0],
          ],
        ],
      },
      mapStyle: "https://demotiles.maplibre.org/style.json",
    } as any);

    // Structural: the outline layer must carry its own source object — the
    // old bare-name reference ("region-fill", a LAYER id) resolved against
    // nothing and the outline never rendered.
    const outline: any = (config as any).layers.find(
      (l: any) => l.id === "region-outline"
    );
    expect(outline).toBeDefined();
    expect(typeof outline.source).toBe("object");
    expect(outline.source.type).toBe("geojson");

    // Behavioral: the built config round-trips through the Map component.
    const html = await container.renderToString(Map as any, {
      props: { config },
    });
    expect(html).toContain("region-outline");
    expect(html).not.toContain("&quot;source&quot;:&quot;region-fill&quot;");
  });
});

describe("quiet reaches the element (ml-aot.64)", () => {
  // A finished site had no way to hide the non-fatal notice: none of the
  // three components passed `quiet` on.
  const STORY = {
    type: "scrollytelling",
    id: "q-story",
    config: { center: [0, 0] as [number, number], zoom: 2, mapStyle: "https://demotiles.maplibre.org/style.json" },
    layers: [],
    chapters: [{ id: "c1", title: "One", center: [0, 0] as [number, number], zoom: 3 }],
  };

  it("Map: quiet sets <ml-map quiet>; without it, no attribute", async () => {
    const on = await container.renderToString(Map as any, { props: { config: MAP_CONFIG, quiet: true } });
    expect(openTag(on, "ml-map")).toHaveProperty("quiet");
    const off = await container.renderToString(Map as any, { props: { config: MAP_CONFIG } });
    expect(openTag(off, "ml-map")).not.toHaveProperty("quiet");
  });

  it("FullPageMap: quiet sets <ml-map quiet>", async () => {
    const on = await container.renderToString(FullPageMap as any, { props: { src: "/configs/x.yaml", quiet: true } });
    expect(openTag(on, "ml-map")).toHaveProperty("quiet");
    const off = await container.renderToString(FullPageMap as any, { props: { src: "/configs/x.yaml" } });
    expect(openTag(off, "ml-map")).not.toHaveProperty("quiet");
  });

  it("Scrollytelling: quiet sets <ml-scrollytelling quiet> and the server-rendered story map's quiet", async () => {
    const on = await container.renderToString(Scrollytelling as any, { props: { config: STORY, quiet: true } });
    expect(openTag(on, "ml-scrollytelling")).toHaveProperty("quiet");
    expect(openTag(on, "ml-map")).toHaveProperty("quiet");
    const src = await container.renderToString(Scrollytelling as any, { props: { src: "/stories/x.yaml", quiet: true } });
    expect(openTag(src, "ml-scrollytelling")).toHaveProperty("quiet");
    const off = await container.renderToString(Scrollytelling as any, { props: { config: STORY } });
    expect(openTag(off, "ml-scrollytelling")).not.toHaveProperty("quiet");
    expect(openTag(off, "ml-map")).not.toHaveProperty("quiet");
  });
});

describe("protomapsKey reaches the element as protomaps-key (ml-wvt.3)", () => {
  const KEY = "pk_page_fedcba9876543210";
  const KEYLESS = {
    ...MAP_CONFIG,
    config: { ...MAP_CONFIG.config, mapStyle: { flavor: "dark" } },
  };
  const STORY = {
    type: "scrollytelling",
    id: "k-story",
    config: { center: [0, 0] as [number, number], zoom: 2, mapStyle: { flavor: "dark" } },
    layers: [],
    chapters: [{ id: "c1", title: "One", center: [0, 0] as [number, number], zoom: 3 }],
  };

  it("Map: protomapsKey sets <ml-map protomaps-key>, and a keyless document renders; without it, no attribute", async () => {
    const on = await container.renderToString(Map as any, { props: { config: KEYLESS, protomapsKey: KEY } });
    expect(openTag(on, "ml-map")["protomaps-key"]).toBe(KEY);
    const off = await container.renderToString(Map as any, { props: { config: MAP_CONFIG } });
    expect(openTag(off, "ml-map")).not.toHaveProperty("protomaps-key");
  });

  it("FullPageMap: protomapsKey sets <ml-map protomaps-key>", async () => {
    const on = await container.renderToString(FullPageMap as any, { props: { src: "/configs/x.yaml", protomapsKey: KEY } });
    expect(openTag(on, "ml-map")["protomaps-key"]).toBe(KEY);
  });

  it("Scrollytelling: protomapsKey sets it on <ml-scrollytelling> and the server-rendered story map", async () => {
    const on = await container.renderToString(Scrollytelling as any, { props: { config: STORY, protomapsKey: KEY } });
    expect(openTag(on, "ml-scrollytelling")["protomaps-key"]).toBe(KEY);
    expect(openTag(on, "ml-map")["protomaps-key"]).toBe(KEY);
    const src = await container.renderToString(Scrollytelling as any, { props: { src: "/stories/x.yaml", protomapsKey: KEY } });
    expect(openTag(src, "ml-scrollytelling")["protomaps-key"]).toBe(KEY);
  });
});

describe("id and camera reach the element (live documents, U10)", () => {
  it("Map: id replaces the generated id and camera renders as the attribute", async () => {
    const html = await container.renderToString(Map as any, {
      props: { config: MAP_CONFIG, id: "x", camera: "host" },
    });
    const tag = openTag(html, "ml-map");
    expect(tag.id).toBe("x");
    expect(tag.camera).toBe("host");
    // The container's data-map-id follows the element's id.
    expect(html).toContain('data-map-id="x"');
  });

  it("Map: without them, a generated id and no camera attribute (document ownership)", async () => {
    const html = await container.renderToString(Map as any, { props: { config: MAP_CONFIG } });
    const tag = openTag(html, "ml-map");
    expect(tag.id).toMatch(/^map-[a-z0-9]+$/);
    expect(tag).not.toHaveProperty("camera");
  });

  it("FullPageMap: renders id and camera", async () => {
    const html = await container.renderToString(FullPageMap as any, {
      props: { src: "/configs/x.yaml", id: "dashboard", camera: "host" },
    });
    const tag = openTag(html, "ml-map");
    expect(tag.id).toBe("dashboard");
    expect(tag.camera).toBe("host");
    const off = openTag(await container.renderToString(FullPageMap as any, { props: { src: "/configs/x.yaml" } }), "ml-map");
    expect(off.id).toMatch(/^fullmap-[a-z0-9]+$/);
    expect(off).not.toHaveProperty("camera");
  });

  it("camera=\"document\" is passed through as written", async () => {
    const html = await container.renderToString(Map as any, {
      props: { config: MAP_CONFIG, camera: "document" },
    });
    expect(openTag(html, "ml-map").camera).toBe("document");
  });
});

describe("trust and allowedOrigins reach the element (ml-1lz, ml-wzd)", () => {
  it("Map: trust sets <ml-map trust>; without it, no attribute (untrusted)", async () => {
    const on = await container.renderToString(Map as any, { props: { config: MAP_CONFIG, trust: true } });
    expect(openTag(on, "ml-map")).toHaveProperty("trust");
    const off = await container.renderToString(Map as any, { props: { config: MAP_CONFIG } });
    expect(openTag(off, "ml-map")).not.toHaveProperty("trust");
    expect(openTag(off, "ml-map")).not.toHaveProperty("allowed-origins");
  });

  it("Map: allowedOrigins renders space-separated as allowed-origins; the rest stays untrusted", async () => {
    const html = await container.renderToString(Map as any, {
      props: { config: MAP_CONFIG, allowedOrigins: ["https://a.org", "https://b.org"] },
    });
    const tag = openTag(html, "ml-map");
    expect(tag["allowed-origins"]).toBe("https://a.org https://b.org");
    expect(tag).not.toHaveProperty("trust");
  });

  it("Map: an empty allowedOrigins is still a limit (the page's own origin only)", async () => {
    const html = await container.renderToString(Map as any, { props: { config: MAP_CONFIG, allowedOrigins: [] } });
    expect(openTag(html, "ml-map")).toHaveProperty("allowed-origins");
  });

  it("FullPageMap: renders trust and allowed-origins", async () => {
    const html = await container.renderToString(FullPageMap as any, {
      props: { src: "/configs/x.yaml", trust: true, allowedOrigins: ["https://tiles.example.com"] },
    });
    const tag = openTag(html, "ml-map");
    expect(tag).toHaveProperty("trust");
    expect(tag["allowed-origins"]).toBe("https://tiles.example.com");
  });
});

describe("security review: the policy props render only what they say (P3)", () => {
  const INJECTION = `https://a.com/?&"><img src=x onerror=alert(1)>`;

  it("SECURITY: an allowedOrigins entry can't break out of the attribute (astro skips escaping URL-looking strings with &)", async () => {
    for (const allowedOrigins of [[INJECTION], INJECTION, [`https://b.org`, `x" onclick="alert(1)`]]) {
      const html = await container.renderToString(Map as any, { props: { config: MAP_CONFIG, allowedOrigins } });
      expect(html).not.toContain("<img");
      expect(html).not.toContain("onerror=alert");
      const tag = openTag(html, "ml-map");
      expect(Object.keys(tag).filter((k) => /^on/i.test(k) || k === "src")).toEqual([]);
      expect(tag["allowed-origins"]).not.toMatch(/["<>&]/);
    }
    const html = await container.renderToString(Map as any, { props: { config: MAP_CONFIG, allowedOrigins: [INJECTION, "https://b.org/tiles/"] } });
    expect(openTag(html, "ml-map")["allowed-origins"]).toBe("https://a.com https://b.org");
  });

  it("each entry is its origin; a string is split on whitespace; a schemeless entry is kept for the element to warn about", async () => {
    const html = await container.renderToString(Map as any, {
      props: { config: MAP_CONFIG, allowedOrigins: "https://a.org/x  tiles.example.com" },
    });
    expect(openTag(html, "ml-map")["allowed-origins"]).toBe("https://a.org tiles.example.com");
  });

  it("SECURITY: trust and allowHtml render only for `true` — the string \"false\" trusts nothing", async () => {
    const html = await container.renderToString(Map as any, { props: { config: MAP_CONFIG, trust: "false", allowHtml: "false" } });
    expect(openTag(html, "ml-map")).not.toHaveProperty("trust");
    expect(openTag(html, "ml-map")).not.toHaveProperty("allow-html");
    const full = await container.renderToString(FullPageMap as any, { props: { src: "/configs/x.yaml", trust: "yes", allowHtml: 1 } });
    expect(openTag(full, "ml-map")).not.toHaveProperty("trust");
    expect(openTag(full, "ml-map")).not.toHaveProperty("allow-html");
  });

  it("allowHtml renders <ml-map allow-html> on Map and FullPageMap, independently of trust", async () => {
    const html = await container.renderToString(Map as any, { props: { config: MAP_CONFIG, allowHtml: true } });
    expect(openTag(html, "ml-map")).toHaveProperty("allow-html");
    expect(openTag(html, "ml-map")).not.toHaveProperty("trust");
    const full = await container.renderToString(FullPageMap as any, { props: { src: "/configs/x.yaml", allowHtml: true, trust: true } });
    expect(openTag(full, "ml-map")).toHaveProperty("allow-html");
    expect(openTag(full, "ml-map")).toHaveProperty("trust");
  });
});
