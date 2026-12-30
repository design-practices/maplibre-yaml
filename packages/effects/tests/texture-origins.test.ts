/**
 * An effect's texture URLs honour the host's URL check (ml-vhbt): a URL
 * the page's `allowedOrigins` refuse is never fetched and the refusal keeps
 * core's wording; an allowed one is fetched as before.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { originRefusal, type CapabilityPolicy } from "@maplibre-yaml/core";
import { resolveTexture } from "../src/backends/shared/gl";
import { createEffectsHost } from "../src/host";
import { EffectRegistry, z, backends } from "../src/index";
import { attachFill } from "../src/backends/fills/impl";
import { fillDeps } from "../src/backends/fills/deps";
import type { EffectDefinition } from "../src/contract";
import { fakeMap, stubBrowser } from "./fake-map";

/** A map with no images in its style. */
const map = {
  hasImage: () => false,
  getImage: () => null,
  on: () => {},
  off: () => {},
} as never;

const policy: CapabilityPolicy = { trust: "untrusted", allowedOrigins: ["https://tiles.example.com"] };
const refuseUrl = (url: string) => originRefusal(policy, [url]);

describe("resolveTexture under the host's refuseUrl", () => {
  const fetchMock = vi.fn(async () => new Response(new Blob([new Uint8Array([1, 2, 3])])));
  beforeEach(() => {
    fetchMock.mockClear();
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("createImageBitmap", async () => ({ width: 1, height: 1 }));
  });
  afterEach(() => vi.unstubAllGlobals());

  it("never fetches a texture on a refused origin, and says why in core's words", async () => {
    await expect(resolveTexture(map, "u_atlas", "https://refused.example/atlas.png", refuseUrl)).rejects.toThrow(
      'texture "u_atlas": `https://refused.example/atlas.png` wasn\'t requested: ' +
        "its origin, https://refused.example, isn't in the page's allowed origins (`allowed-origins` on <ml-map>, `allowedOrigins` on the Astro components)."
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("fetches a texture on a listed origin", async () => {
    const bitmap = await resolveTexture(map, "u_atlas", "https://tiles.example.com/atlas.png", refuseUrl);
    expect(fetchMock).toHaveBeenCalledWith("https://tiles.example.com/atlas.png");
    expect(bitmap).toEqual({ width: 1, height: 1 });
  });

  it("fetches a relative texture (the host's own; no page to resolve against in Node)", async () => {
    await resolveTexture(map, "u_atlas", "./textures/atlas.png", refuseUrl);
    expect(fetchMock).toHaveBeenCalledWith("./textures/atlas.png");
  });

  it("refuses when the check itself throws (fail closed)", async () => {
    const throwing = () => {
      throw new Error("policy unavailable");
    };
    await expect(resolveTexture(map, "u_atlas", "https://tiles.example.com/a.png", throwing)).rejects.toThrow(
      'texture "u_atlas": policy unavailable'
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("without a check fetches as before", async () => {
    await resolveTexture(map, "u_atlas", "https://refused.example/atlas.png");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("the fills backend asks the host's refuseUrl before fetching a texture", () => {
  const fetchMock = vi.fn(async () => new Response(new Blob([new Uint8Array([1, 2, 3])])));
  beforeEach(() => {
    fetchMock.mockClear();
    stubBrowser();
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("a refused texture URL is never requested; the effect declares absence with the refusal and the static fill stays", async () => {
    const parks = fakeMap("parks", "fill");
    parks.setPaintProperty("parks", "fill-opacity", 0.7);
    const def = {
      type: "canopy",
      params: z.object({}),
      fragment: "vec4 effect_color(EffectInput i) { return vec4(1.0); }",
      textures: () => ({ u_atlas: "https://refused.example/atlas.png" }),
    } as unknown as EffectDefinition<unknown>;
    const handle = attachFill({ map: parks as never, layerId: "parks", definition: def, params: {}, options: { refuseUrl } }, fillDeps);
    await vi.waitFor(() => expect(handle.active).toBe(false));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(handle.reason).toBe(
      'texture "u_atlas": `https://refused.example/atlas.png` wasn\'t requested: ' +
        "its origin, https://refused.example, isn't in the page's allowed origins (`allowed-origins` on <ml-map>, `allowedOrigins` on the Astro components)."
    );
    expect(parks.getLayersOrder()).toEqual(["parks", "labels"]);
    expect(parks.getPaintProperty("parks", "fill-opacity")).toBe(0.7);
  });
});

describe("the effects host forwards core's refuseUrl to the backend", () => {
  it("attach(map, layers, { refuseUrl }) reaches the backend's options", () => {
    const seen: unknown[] = [];
    const registry = new EffectRegistry();
    registry.register({
      type: "probe",
      backend: {
        ...backends.extrusions,
        attach: (ctx) => {
          seen.push(ctx.options.refuseUrl);
          return { active: false, ready: async () => {}, detach: () => {} };
        },
      },
      params: z.object({}),
      fragment: "vec4 effect_color(EffectInput i) { return vec4(1.0); }",
      fallback: (_p, layer) => layer,
    });
    const host = createEffectsHost(registry);
    host.attach(map, [{ layerId: "a", effect: { type: "probe" } }], { refuseUrl });
    host.attach(map, [{ layerId: "b", effect: { type: "probe" } }]);
    expect(seen).toEqual([refuseUrl, undefined]);
  });
});
