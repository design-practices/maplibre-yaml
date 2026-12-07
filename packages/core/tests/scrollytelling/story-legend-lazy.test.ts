/**
 * A story's pinned legend on the lazy path (ml-7qa.5 U3): its builder is the
 * map's extras, read through the `extras` slot. With the slot empty the
 * legend shows its title, asks for `chunks/extras.js` once, and draws its
 * entries — with the classes the map reported meanwhile — when the file is
 * in; a file that can't be downloaded is said once.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const decoder = vi.hoisted(() => ({ fail: false, asked: 0, hold: null as Promise<void> | null }));
vi.mock("../../src/formats/decoders", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/formats/decoders")>();
  const { FormatError } = await import("../../src/formats/errors");
  return {
    ...actual,
    getDecoder: async (name: string) => {
      if (name === "extras") {
        decoder.asked++;
        await decoder.hold;
        if (decoder.fail) throw new FormatError({ code: "chunk", format: name as never, url: "chunks/extras.js", detail: "offline" });
      }
      return actual.getDecoder(name as never);
    },
  };
});

import { StoryLegend } from "../../src/scrollytelling/story-legend";
import { emptyExtensionSlotsForTests, extensionSlot, registerExtension } from "../../src/extension-slots";
import * as classifyModule from "../../src/classify/extension";

const flush = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
};

const STORY = {
  type: "scrollytelling",
  id: "s",
  config: { center: [0, 0], zoom: 2, mapStyle: "https://example.com/style.json" },
  legend: { title: "Key", items: [{ label: "Alpha", color: "#f00" }] },
  layers: [],
  chapters: [],
} as any;

let slots: { restore(): void };
beforeEach(() => {
  slots = emptyExtensionSlotsForTests();
  registerExtension("classify", classifyModule);
  decoder.fail = false;
  decoder.asked = 0;
  decoder.hold = null;
});
afterEach(() => {
  slots.restore();
  vi.restoreAllMocks();
});

describe("a story legend with the extras slot empty", () => {
  it("shows its title, asks for the file once, then draws its entries", async () => {
    let release!: () => void;
    decoder.hold = new Promise<void>((resolve) => (release = resolve));
    const host = document.createElement("div");
    document.body.appendChild(host);
    const legend = new StoryLegend(host, STORY, null);
    const panel = legend.element.querySelector(".scrolly-legend-panel")!;
    expect(panel.textContent).toContain("Key");
    expect(panel.textContent).not.toContain("Alpha");
    // A class reported meanwhile asks for nothing more.
    legend.updateClassify("x", { method: "breaks" } as never);
    expect(decoder.asked).toBe(1);
    release();
    await flush();
    expect(extensionSlot("extras")).toBeDefined();
    expect(panel.textContent).toContain("Alpha");
    legend.destroy();
  });

  it("a file that can't be downloaded: one problem, in the notice's words; the title stays", async () => {
    decoder.fail = true;
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const onProblem = vi.fn();
    const host = document.createElement("div");
    const legend = new StoryLegend(host, STORY, null, onProblem);
    legend.updateClassify("x", { method: "breaks" } as never);
    await flush();
    expect(onProblem).toHaveBeenCalledTimes(1);
    expect(onProblem.mock.calls[0][0]).toContain("This map has a legend, and maplibre-yaml's code for that (chunks/extras.js) couldn't be downloaded");
    expect(legend.element.querySelector(".scrolly-legend-panel")!.textContent).toContain("Key");
    legend.destroy();
  });
});
