import { describe, it, expect, beforeEach, vi } from "vitest";
import { LegendBuilder } from "../../src/renderer/legend-builder";
import { createStrings } from "../../src/i18n";

describe("LegendBuilder", () => {
  let builder: LegendBuilder;
  let container: HTMLElement;

  beforeEach(() => {
    builder = new LegendBuilder();
    container = document.createElement("div");
    container.id = "legend-container";
    document.body.appendChild(container);
  });

  afterEach(() => {
    document.body.innerHTML = "";
  });

  describe("build", () => {
    it("builds legend with explicit items", () => {
      const layers: any[] = [];
      const config = {
        items: [
          { shape: "circle" as const, color: "#ff0000", label: "Red Points" },
          { shape: "square" as const, color: "#00ff00", label: "Green Areas" },
        ],
      };

      builder.build(container, layers, config);

      expect(container.innerHTML).toContain("Red Points");
      expect(container.innerHTML).toContain("Green Areas");
      expect(container.innerHTML).toContain("#ff0000");
      expect(container.innerHTML).toContain("#00ff00");
    });

    it("extracts legend items from layers", () => {
      const layers = [
        {
          id: "layer1",
          type: "circle" as const,
          source: {
            type: "geojson" as const,
            data: { type: "FeatureCollection" as const, features: [] },
          },
          legend: {
            shape: "circle" as const,
            color: "#ff0000",
            label: "Layer 1",
          },
        },
        {
          id: "layer2",
          type: "fill" as const,
          source: {
            type: "geojson" as const,
            data: { type: "FeatureCollection" as const, features: [] },
          },
          legend: {
            shape: "square" as const,
            color: "#00ff00",
            label: "Layer 2",
          },
        },
      ];

      builder.build(container, layers as any);

      expect(container.innerHTML).toContain("Layer 1");
      expect(container.innerHTML).toContain("Layer 2");
    });

    it("adds title when provided", () => {
      const layers: any[] = [];
      const config = {
        title: "Map Legend",
        items: [{ shape: "circle" as const, color: "#ff0000", label: "Test" }],
      };

      builder.build(container, layers, config);

      expect(container.innerHTML).toContain("Map Legend");
      expect(container.innerHTML).toContain("legend-title");
    });

    it("starts open by default, as a toggleable <details>", () => {
      builder.build(container, [], {
        title: "Map Legend",
        items: [{ shape: "circle" as const, color: "#ff0000", label: "T" }],
      });

      const details = container.querySelector("details.maplibre-legend");
      expect(details).not.toBeNull();
      expect(details!.hasAttribute("open")).toBe(true);
    });

    // 0.9: plain maps match story legends — the toggle says "Legend", the
    // author's title is a heading inside the panel (0.8 put the title in
    // the toggle).
    it("the toggle always reads Legend; a custom title heads the panel", () => {
      builder.build(container, [], {
        title: "Map Legend",
        items: [{ shape: "circle" as const, color: "#ff0000", label: "T" }],
      });

      expect(container.querySelector("summary.legend-title")!.textContent).toBe("Legend");
      const heading = container.querySelector("details.maplibre-legend > .legend-heading");
      expect(heading?.textContent).toBe("Map Legend");
      // The heading sits inside the collapsible panel, before the entries.
      expect(heading!.nextElementSibling?.classList.contains("legend-items")).toBe(true);
    });

    it.each([undefined, "Legend", "legend", "  LEGEND "])(
      "no heading for title %j (it would repeat the toggle)",
      (title) => {
        builder.build(container, [], {
          ...(title !== undefined ? { title } : {}),
          items: [{ shape: "circle" as const, color: "#ff0000", label: "T" }],
        });
        expect(container.querySelector("summary.legend-title")!.textContent).toBe("Legend");
        expect(container.querySelector(".legend-heading")).toBeNull();
      }
    );

    it("the toggle is translated by locale (maplibre-yaml.Legend.Title)", () => {
      const translated = new LegendBuilder({
        strings: createStrings({ "maplibre-yaml.Legend.Title": "Leyenda" }),
      });
      translated.build(container, [], {
        title: "Leyenda",
        items: [{ shape: "circle" as const, color: "#ff0000", label: "T" }],
      });
      expect(container.querySelector("summary.legend-title")!.textContent).toBe("Leyenda");
      // A title equal to the translated toggle is not repeated as a heading.
      expect(container.querySelector(".legend-heading")).toBeNull();
    });

    it("escapes the title heading", () => {
      builder.build(container, [], {
        title: "<img src=x onerror=alert(1)>",
        items: [{ shape: "circle" as const, color: "#ff0000", label: "T" }],
      });
      expect(container.querySelector(".legend-heading img")).toBeNull();
      expect(container.querySelector(".legend-heading")!.textContent).toBe("<img src=x onerror=alert(1)>");
    });

    it("collapsed: true starts closed (the field previously did nothing — ml-tfd.8)", () => {
      builder.build(container, [], {
        collapsed: true,
        items: [{ shape: "circle" as const, color: "#ff0000", label: "T" }],
      });

      const details = container.querySelector("details.maplibre-legend");
      expect(details).not.toBeNull();
      expect(details!.hasAttribute("open")).toBe(false);
    });

    it("no entries → no box, one warning naming what's missing", () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      builder.build(container, [{ id: "plain", type: "fill" } as any], { title: "Key" });

      expect(container.querySelector("details.maplibre-legend")).toBeNull();
      expect(container.hidden).toBe(true);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0]![0])).toContain("legend:");
      warn.mockRestore();
    });

    it("a rebuild with entries shows the box again", () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      builder.build(container, [], {});
      builder.build(container, [], { items: [{ shape: "square" as const, color: "#00f", label: "A" }] });
      expect(container.hidden).toBe(false);
      expect(container.querySelector("details.maplibre-legend")).not.toBeNull();
      warn.mockRestore();
    });

    it("an untitled legend still gets a clickable summary", () => {
      builder.build(container, [], {
        items: [{ shape: "circle" as const, color: "#ff0000", label: "T" }],
      });

      expect(container.querySelector("summary.legend-title")!.textContent).toBe(
        "Legend"
      );
    });

    it("renders circle symbols", () => {
      const layers: any[] = [];
      const config = {
        items: [
          { shape: "circle" as const, color: "#ff0000", label: "Circles" },
        ],
      };

      builder.build(container, layers, config);

      expect(container.innerHTML).toContain("legend-symbol circle");
      // The colour stays on the swatch, as a custom property the chrome sheet reads (ml-djax.5).
      expect(container.innerHTML).toContain("--nolli-swatch-color:#ff0000");
    });

    it("gives every swatch a size and the legend a box through the chrome sheet (ml-djax.5)", () => {
      builder.build(container, [], {
        items: [
          { shape: "circle" as const, color: "#f00", label: "C" },
          { shape: "square" as const, color: "#0f0", label: "S" },
          { shape: "line" as const, color: "#00f", label: "L" },
        ],
      });
      // No box or geometry inline any more; the swatch keeps only its colour.
      for (const span of container.querySelectorAll<HTMLElement>(".legend-symbol")) {
        expect(span.getAttribute("style")).toMatch(/^--nolli-swatch-color:#[0-9a-f]{3}$/);
      }
      expect(container.querySelector("details.maplibre-legend")!.hasAttribute("style")).toBe(false);
      // jsdom has no constructable sheets, so the chrome sheet is a <style> in the head.
      const css = [...document.head.querySelectorAll("style")].map((s) => s.textContent).join("");
      // In nolli.base, not bare nolli: a layer's own rules beat its sub-layers, and themes go in nolli.theme.
      expect(css).toContain(
        "@layer nolli.base{.maplibre-legend{display:block;background:rgba(255,255,255,0.95);border-radius:4px;box-shadow:0 0 0 2px rgba(0,0,0,0.1);padding:8px 12px;font:12px/1.5 system-ui,sans-serif;color:#333;box-sizing:border-box;min-width:min(140px, 100%)}"
      );
      expect(css).toContain(".legend-symbol{display:inline-block;flex:none;width:var(--nolli-swatch-size,12px);height:var(--nolli-swatch-size,12px);border-radius:2px;background:var(--nolli-swatch-color)}");
      // The unlayered half reverts exactly those properties, no others.
      expect(css).toContain(
        "}.maplibre-legend{display:revert-layer;background:revert-layer;border-radius:revert-layer;box-shadow:revert-layer;padding:revert-layer;font:revert-layer;color:revert-layer;box-sizing:revert-layer;min-width:revert-layer}"
      );
      expect(css).not.toContain("all:revert-layer");
    });

    it("a graduated circle keeps its size on the element; the story panel's items get the sheet too", () => {
      const html = builder.itemsHTML([{ shape: "circle", color: "#123456", label: "Big", size: 20 } as any]);
      expect(html).toContain('style="--nolli-swatch-color:#123456;--nolli-swatch-size:20px"');
      const css = [...document.head.querySelectorAll("style")].map((s) => s.textContent).join("");
      expect(css).toContain(".legend-symbol.circle{border-radius:50%}");
    });

    it("the sheet is added once however many legends draw, names no host element, and comes back if the head is emptied", () => {
      builder.build(container, [], { items: [{ shape: "square" as const, color: "#0f0", label: "A" }] });
      builder.itemsHTML([{ shape: "line", color: "#00f", label: "B" } as any]);
      new LegendBuilder().build(document.body.appendChild(document.createElement("div")), [], {
        items: [{ shape: "circle" as const, color: "#f00", label: "C" }],
      });
      const css = () => [...document.head.querySelectorAll("style")].map((s) => s.textContent).join("");
      expect(css().split("@layer nolli.base{").length - 1).toBe(1);
      // Rules key off the legend's own classes: the same markup draws in a story's
      // pinned legend and in MapRenderer's plain container, neither under <ml-map>.
      expect(css()).not.toMatch(/ml-map|ml-scrollytelling/);
      // A page that empties <head> after the first draw gets the sheet back with the next legend.
      document.head.innerHTML = "";
      expect(css()).toBe("");
      builder.build(container, [], { items: [{ shape: "square" as const, color: "#0f0", label: "A" }] });
      expect(css()).toContain("@layer nolli.base{");
    });

    it("an icon swatch is the browser's own inline span: no size, no swatch colour", () => {
      builder.build(container, [], { items: [{ shape: "icon" as const, icon: "★", label: "Star" } as any] });
      const icon = container.querySelector<HTMLElement>(".legend-symbol.icon")!;
      expect(icon.textContent).toBe("★");
      expect(icon.hasAttribute("style")).toBe(false);
      const css = [...document.head.querySelectorAll("style")].map((s) => s.textContent).join("");
      expect(css).toContain(".legend-symbol.icon{display:inline;flex:0 1 auto;width:auto;height:auto;border-radius:0}");
    });

    it("renders line symbols", () => {
      const layers: any[] = [];
      const config = {
        items: [{ shape: "line" as const, color: "#ff0000", label: "Lines" }],
      };

      builder.build(container, layers, config);

      expect(container.innerHTML).toContain("legend-symbol line");
    });

    it("renders square symbols (default)", () => {
      const layers: any[] = [];
      const config = {
        items: [
          { shape: "square" as const, color: "#ff0000", label: "Squares" },
        ],
      };

      builder.build(container, layers, config);

      expect(container.innerHTML).toContain("legend-symbol square");
    });

    it("renders icon symbols", () => {
      const layers: any[] = [];
      const config = {
        items: [
          {
            shape: "icon" as const,
            color: "#ff0000",
            label: "Icons",
            icon: "🗺️",
          },
        ],
      };

      builder.build(container, layers, config);

      expect(container.innerHTML).toContain("legend-symbol icon");
      expect(container.innerHTML).toContain("🗺️");
    });

    it("escapes HTML in labels", () => {
      const layers: any[] = [];
      const config = {
        items: [
          {
            shape: "circle" as const,
            color: "#ff0000",
            label: '<script>alert("xss")</script>',
          },
        ],
      };

      builder.build(container, layers, config);

      expect(container.innerHTML).not.toContain("<script>");
      expect(container.innerHTML).toContain("&lt;script&gt;");
    });

    it("escapes HTML in title", () => {
      const layers: any[] = [];
      const config = {
        title: '<script>alert("xss")</script>',
        items: [{ shape: "circle" as const, color: "#ff0000", label: "Test" }],
      };

      builder.build(container, layers, config);

      expect(container.innerHTML).not.toContain("<script>");
      expect(container.innerHTML).toContain("&lt;script&gt;");
    });

    it("handles string container ID", () => {
      builder.build("legend-container", [], {
        items: [{ shape: "circle" as const, color: "#ff0000", label: "Test" }],
      });

      expect(container.innerHTML).toContain("Test");
    });

    it("does nothing for non-existent container ID", () => {
      expect(() => {
        builder.build("non-existent", [], {
          items: [
            { shape: "circle" as const, color: "#ff0000", label: "Test" },
          ],
        });
      }).not.toThrow();
    });

    it("filters out layers without legend", () => {
      const layers = [
        {
          id: "layer1",
          type: "circle" as const,
          source: {
            type: "geojson" as const,
            data: { type: "FeatureCollection" as const, features: [] },
          },
          legend: {
            shape: "circle" as const,
            color: "#ff0000",
            label: "With Legend",
          },
        },
        {
          id: "layer2",
          type: "line" as const,
          source: {
            type: "geojson" as const,
            data: { type: "FeatureCollection" as const, features: [] },
          },
          // No legend property
        },
      ];

      builder.build(container, layers as any);

      expect(container.innerHTML).toContain("With Legend");
      expect(container.querySelectorAll(".legend-item")).toHaveLength(1);
    });

    it("handles empty layers array", () => {
      expect(() => {
        builder.build(container, []);
      }).not.toThrow();
    });
  });
});
