/**
 * The message catalogue, the error card's markup and the notice are a chunk
 * (`chunks/messages.js`, ml-7qa.5 U4) that a page loads on its first
 * problem. What this pins, with the `messages` slot empty (as on a CDN page
 * before its first problem):
 *
 * - the events fire as before — a document that fails to parse dispatches
 *   `ml-map:error` in the same turn; only the card waits for the chunk;
 * - a `src` that answered with an error waits for the chunk, then fires
 *   `ml-map:error` with the catalogue's words (nothing fires earlier);
 *   one the network refused is worded by the entry, no chunk asked for;
 * - notice lines are kept (replaced, withdrawn) at once and shown once the
 *   chunk is in;
 * - with the chunk unavailable (offline, no `chunks/`), the first-line bare
 *   card and notice show what reads without it.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

vi.mock("maplibre-gl", () => ({ default: {}, Map: vi.fn() }));

/** Whether `getDecoder("messages")` fails (the chunk can't be downloaded), or never settles (a stalled request). */
let messagesFail = false;
let messagesStall = false;
const asked: string[] = [];
vi.mock("../../src/formats/decoders", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/formats/decoders")>();
  return {
    ...actual,
    getDecoder: (name: string) => {
      asked.push(name);
      if (name === "messages" && messagesStall) return new Promise(() => undefined);
      if (name === "messages" && messagesFail) {
        return Promise.reject(actual.chunkFailure("messages" as never, new Error("Failed to fetch dynamically imported module")));
      }
      return actual.getDecoder(name as never);
    },
  };
});

interface FakeRenderer {
  emit(name: string, payload?: any): void;
  options: any;
}
const renderers: FakeRenderer[] = [];
vi.mock("../../src/renderer/map-renderer", () => ({
  MapRenderer: vi.fn().mockImplementation((_c, _cfg, _layers, options) => {
    const handlers = new Map<string, Array<(payload: any) => void>>();
    const fake = {
      options,
      emit(name: string, payload?: any) {
        for (const fn of handlers.get(name) ?? []) fn(payload);
      },
      getMap: vi.fn(() => ({ on: vi.fn(), off: vi.fn() })),
      destroy: vi.fn(),
      isMapLoaded: vi.fn(() => false),
      on: vi.fn((name: string, fn: (payload: any) => void) => {
        handlers.set(name, [...(handlers.get(name) ?? []), fn]);
      }),
    };
    renderers.push(fake);
    return fake;
  }),
}));

import { MLMap } from "../../src/components/ml-map";
import { emptyExtensionSlotsForTests, extensionSlot } from "../../src/extension-slots";
import { _resetMessagesForTesting } from "../../src/components/messages-slot";

if (!customElements.get("ml-map")) customElements.define("ml-map", MLMap);

const VALID = { type: "map", id: "m", config: { center: [0, 0], zoom: 2, mapStyle: "https://example.com/style.json" }, layers: [] };
const tick = (ms = 10) => new Promise((r) => setTimeout(r, ms));
const latest = () => renderers[renderers.length - 1]!;
const text = (el: Element | null) => el?.textContent?.replace(/\s+/g, " ").trim();

let slots: { restore(): void };
let quiet: Array<{ mockRestore(): void }> = [];
const realFetch = globalThis.fetch;
beforeEach(() => {
  slots = emptyExtensionSlotsForTests(["messages"]);
  messagesFail = false;
  messagesStall = false;
  _resetMessagesForTesting();
  asked.length = 0;
  quiet = [vi.spyOn(console, "error").mockImplementation(() => undefined), vi.spyOn(console, "warn").mockImplementation(() => undefined)];
});
afterEach(() => {
  slots.restore();
  document.body.innerHTML = "";
  globalThis.fetch = realFetch;
  for (const spy of quiet) spy.mockRestore();
});

function element(attrs: Record<string, string>): MLMap {
  const el = document.createElement("ml-map") as MLMap;
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
}

describe("a card waits for the catalogue; its event doesn't (ml-7qa.5 U4)", () => {
  it("a document that fails to parse: ml-map:error in the same turn, the catalogue's card once it is in", async () => {
    const el = element({ config: "type: map\nid: m\nconfig: [\n" });
    let cardAtEvent: Element | null | undefined;
    el.addEventListener("ml-map:error", () => (cardAtEvent = el.querySelector(".ml-map-error")));
    document.body.appendChild(el);
    await tick(0);
    expect(cardAtEvent).toBeNull();
    await vi.waitFor(() => expect(el.querySelector(".ml-map-error")).not.toBeNull());
    // The catalogue's card (its icon), and the chunk is now registered for the page.
    expect(el.querySelector(".ml-map-error svg")).not.toBeNull();
    expect(extensionSlot("messages")).toBeDefined();
    expect(asked).toContain("messages");
  });

  it("with the catalogue unavailable, the first-line card says the same", async () => {
    messagesFail = true;
    const el = element({ config: "type: map\nid: m\nconfig: [\n" });
    const events: string[] = [];
    el.addEventListener("ml-map:error", () => events.push("error"));
    document.body.appendChild(el);
    await vi.waitFor(() => expect(el.querySelector(".ml-map-error")).not.toBeNull());
    const card = el.querySelector(".ml-map-error")!;
    expect(card.getAttribute("role")).toBe("alert");
    expect(card.querySelector("svg")).toBeNull();
    expect(text(card)).toMatch(/YAML syntax error/);
    expect(events).toEqual(["error"]);
  });

  it("a newer document drops a card still waiting for the catalogue", async () => {
    const el = element({ config: "type: map\nid: m\nconfig: [\n" });
    document.body.appendChild(el);
    await tick(0);
    el.config = VALID as never;
    await tick(30);
    expect(el.querySelector(".ml-map-error")).toBeNull();
  });
});

describe("a src that didn't load (ml-7qa.5 U4)", () => {
  it("an HTTP error waits for the catalogue, then fires ml-map:error in its words", async () => {
    globalThis.fetch = vi.fn(async () => new Response("nope", { status: 404, statusText: "Not Found" })) as never;
    const el = element({ src: "maps/x.yaml" });
    const events: Array<[string, string | undefined]> = [];
    el.addEventListener("ml-map:loading", () => events.push(["loading", undefined]));
    el.addEventListener("ml-map:error", (e) => events.push(["error", (e as CustomEvent).detail.errors?.[0]?.message]));
    document.body.appendChild(el);
    await vi.waitFor(() => expect(el.querySelector(".ml-map-error")).not.toBeNull());
    expect(events).toEqual([["loading", undefined], ["error", 'Couldn\'t load src="maps/x.yaml": 404 Not Found.']]);
    expect(text(el.querySelector(".ml-map-error"))).toContain("Map file not found");
  });

  it("with the catalogue unavailable, the bare card names the file and the status", async () => {
    messagesFail = true;
    globalThis.fetch = vi.fn(async () => new Response("nope", { status: 404, statusText: "Not Found" })) as never;
    const el = element({ src: "maps/x.yaml" });
    const errors: string[] = [];
    el.addEventListener("ml-map:error", (e) => errors.push((e as CustomEvent).detail.errors[0].message));
    document.body.appendChild(el);
    await vi.waitFor(() => expect(el.querySelector(".ml-map-error")).not.toBeNull());
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/^Couldn't load src="maps\/x\.yaml" \(.*maps\/x\.yaml\): 404 Not Found\.$/);
    expect(text(el.querySelector(".ml-map-error"))).toContain("Couldn't load the map file");
  });

  it("one the network refused is the entry's own card: no chunk asked for", async () => {
    globalThis.fetch = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    }) as never;
    const el = element({ src: "maps/x.yaml" });
    const errors: string[] = [];
    el.addEventListener("ml-map:error", (e) => errors.push((e as CustomEvent).detail.errors[0].message));
    document.body.appendChild(el);
    await vi.waitFor(() => expect(errors).toHaveLength(1));
    expect(errors[0]).toMatch(/: Failed to fetch\.$/);
    // The card is the catalogue's markup, which this problem then asks for; the words were the entry's.
    expect(asked.filter((n) => n === "messages").length).toBeLessThanOrEqual(1);
  });
});

describe("notice lines are kept at once, shown once the catalogue is in (ml-7qa.5 U4)", () => {
  async function mounted(): Promise<MLMap> {
    const el = element({ config: JSON.stringify(VALID) });
    document.body.appendChild(el);
    await tick();
    return el;
  }
  const dataError = () =>
    latest().emit("layer:data-error", {
      layerId: "quakes",
      error: Object.assign(new Error("HTTP 404: Not Found for data/q.geojson"), { url: "data/q.geojson" }),
    });

  it("a data file that 404'd shows in the catalogue's words once it is in", async () => {
    const el = await mounted();
    dataError();
    expect(el.querySelector(".ml-map-notice")).toBeNull();
    await vi.waitFor(() => expect(text(el.querySelector(".ml-map-notice"))).toContain("Data file data/q.geojson didn't load (404 Not Found)"));
  });

  it("a line withdrawn before the catalogue arrives never shows", async () => {
    const el = await mounted();
    dataError();
    latest().emit("layer:data-loaded", { layerId: "quakes", featureCount: 3 });
    await tick(30);
    expect(extensionSlot("messages")).toBeDefined();
    expect(el.querySelector(".ml-map-notice")).toBeNull();
  });

  it("the same problem reported twice is one line", async () => {
    const el = await mounted();
    dataError();
    dataError();
    await vi.waitFor(() => expect(el.querySelector(".ml-map-notice")).not.toBeNull());
    expect(el.querySelectorAll(".ml-map-notice li")).toHaveLength(1);
  });

  it("with the catalogue unavailable, the bare notice shows the error's own words; hints that need the catalogue are left out", async () => {
    messagesFail = true;
    const el = await mounted();
    dataError();
    latest().options.onError(new Error("fitTo"), false, { kind: "fit", sourceId: "quakez", suggestion: "quakes" });
    await vi.waitFor(() => expect(el.querySelector(".ml-map-notice")).not.toBeNull());
    expect(el.querySelector(".ml-map-notice")!.getAttribute("role")).toBe("status");
    expect(text(el.querySelector(".ml-map-notice"))).toContain("HTTP 404: Not Found for data/q.geojson");
    expect(el.querySelectorAll(".ml-map-notice li")).toHaveLength(1);
    // The catalogue arrives later (a retry): the whole notice in its words.
    messagesFail = false;
    latest().emit("image:error", { name: "pin", url: "img/pin.png" });
    await vi.waitFor(() => expect(text(el.querySelector(".ml-map-notice"))).toContain("Data file data/q.geojson didn't load"));
    expect(text(el.querySelector(".ml-map-notice"))).toContain("Image pin (img/pin.png) didn't load");
    expect(el.querySelectorAll(".ml-map-notice")).toHaveLength(1);
  });
});

describe("review fixes (ml-7qa.5 U4)", () => {
  const dataError = () =>
    latest().emit("layer:data-error", {
      layerId: "quakes",
      error: Object.assign(new Error("HTTP 404: Not Found for data/q.geojson"), { url: "data/q.geojson" }),
    });
  async function mounted(attrs: Record<string, string> = {}): Promise<MLMap> {
    const el = element({ config: JSON.stringify(VALID), ...attrs });
    document.body.appendChild(el);
    await tick();
    return el;
  }
  const messageAsks = () => asked.filter((n) => n === "messages").length;

  it("P3-6: an element removed while its card waits for the catalogue gets no card", async () => {
    messagesStall = true;
    vi.useFakeTimers();
    try {
      const el = element({ config: "type: map\nid: m\nconfig: [\n" });
      document.body.appendChild(el);
      await vi.advanceTimersByTimeAsync(50);
      expect(el.querySelector(".ml-map-error")).toBeNull();
      el.remove();
      await vi.advanceTimersByTimeAsync(5_000);
      expect(el.querySelector(".ml-map-error")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  describe("P3-2: a chunk that never answers", () => {
    afterEach(() => vi.useRealTimers());

    it("a parse error's card shows bare after a few seconds", async () => {
      messagesStall = true;
      vi.useFakeTimers();
      const el = element({ config: "type: map\nid: m\nconfig: [\n" });
      document.body.appendChild(el);
      await vi.advanceTimersByTimeAsync(100);
      expect(el.querySelector(".ml-map-error")).toBeNull();
      await vi.advanceTimersByTimeAsync(5_000);
      expect(text(el.querySelector(".ml-map-error"))).toMatch(/YAML syntax error/);
    });

    it("a src that answered 404 still fires ml-map:error, and mapReady() rejects", async () => {
      messagesStall = true;
      vi.useFakeTimers();
      globalThis.fetch = vi.fn(async () => new Response("nope", { status: 404, statusText: "Not Found" })) as never;
      const el = element({ src: "maps/x.yaml" });
      const errors: string[] = [];
      el.addEventListener("ml-map:error", (e) => errors.push((e as CustomEvent).detail.errors[0].message));
      document.body.appendChild(el);
      const ready = el.mapReady().then(
        () => "resolved",
        () => "rejected"
      );
      await vi.advanceTimersByTimeAsync(5_000);
      expect(errors).toHaveLength(1);
      expect(errors[0]).toMatch(/404 Not Found/);
      expect(await ready).toBe("rejected");
    });

    it("a notice line shows bare after a few seconds", async () => {
      messagesStall = true;
      vi.useFakeTimers();
      const el = element({ config: JSON.stringify(VALID) });
      document.body.appendChild(el);
      await vi.advanceTimersByTimeAsync(20);
      dataError();
      await vi.advanceTimersByTimeAsync(5_000);
      expect(text(el.querySelector(".ml-map-notice"))).toContain("HTTP 404: Not Found for data/q.geojson");
    });
  });

  it("P3-4: offline, an image's and a marker icon's failures are on the bare notice", async () => {
    messagesFail = true;
    const el = await mounted();
    latest().emit("image:error", { name: "pin", url: "img/pin.png" });
    latest().emit("marker:icon-error", { index: 0, icon: "img/m.png" });
    await vi.waitFor(() => expect(el.querySelectorAll(".ml-map-notice li")).toHaveLength(2));
    expect(text(el.querySelector(".ml-map-notice"))).toContain("Image pin (img/pin.png) didn't load");
    expect(text(el.querySelector(".ml-map-notice"))).toContain("Marker 1's icon (img/m.png) didn't load");
  });

  it("P3-5: while the catalogue can't load, rebuilding the notice asks for nothing and keeps it up", async () => {
    messagesFail = true;
    const el = await mounted();
    dataError();
    await vi.waitFor(() => expect(el.querySelector(".ml-map-notice")).not.toBeNull());
    const asks = messageAsks();
    const notice = el.querySelector(".ml-map-notice");
    el.setAttribute("debug", "");
    el.removeAttribute("debug");
    await tick(20);
    expect(messageAsks()).toBe(asks);
    expect(text(el.querySelector(".ml-map-notice"))).toContain("HTTP 404: Not Found for data/q.geojson");
    expect(el.querySelectorAll(".ml-map-notice")).toHaveLength(1);
    expect(notice).toBeTruthy();
    // A new problem asks again (once).
    latest().emit("image:error", { name: "pin", url: "img/pin.png" });
    await tick(20);
    expect(messageAsks()).toBe(asks + 1);
  });

  it("P3-5: a quiet map's console-only line asks for no chunk", async () => {
    const el = await mounted({ quiet: "" });
    dataError();
    await tick(20);
    expect(messageAsks()).toBe(0);
    expect(el.querySelector(".ml-map-notice")).toBeNull();
  });
});
