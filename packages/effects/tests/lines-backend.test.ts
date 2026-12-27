/**
 * `backends.lines` (ml-3mwb U9, KTD14): a synchronous stub over the lazy
 * entry `backends/lines.js`. The implementation takes the static line's
 * slot and hides it with `line-opacity: 0` (restored on detach), and
 * declares absence — one warning, the static line visible — for what it
 * does not draw exactly: a dash, a pattern, a gradient, a casing gap, an
 * offset or a translation.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { lines } from "../src/backends/lines";
import { backends } from "../src/backends";
import type { EffectDefinition } from "../src/contract";
import { fakeMap, stubBrowser } from "./fake-map";
import { buildLineFragmentShader, lineVertexShader } from "../src/backends/lines/shader";
import { assembleFragment, fragmentPrelude, buildFragmentShader } from "../src/glsl";
import { attributeLayout } from "../src/backends/shared/feature-table";

const def = {
  type: "stream",
  backend: lines,
  params: z.object({}),
  fragment: "vec4 effect_color(EffectInput i) { return vec4(fract(i.along / 50.0), i.across, i.width, 1.0); }",
  fallback: (_p: unknown, layer: unknown) => layer,
} as unknown as EffectDefinition<unknown>;

const settle = async (handle: { stats?: unknown; reason?: string }) => {
  await vi.waitFor(() => expect(handle.stats ?? handle.reason).toBeDefined(), { timeout: 5000 });
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
};

describe("the backends.lines stub", () => {
  beforeEach(() => stubBrowser());
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("is backends.lines, enhances line layers, and is synchronous to attach", () => {
    expect(backends.lines).toBe(lines);
    expect(lines.name).toBe("lines");
    expect(lines.layerTypes).toEqual(["line"]);
    const map = fakeMap("roads", "line");
    const handle = lines.attach({ map: map as never, layerId: "roads", definition: def, params: {}, options: {} });
    expect(handle.active).toBe(true);
    expect(handle.stats).toBeUndefined();
    expect(handle.debug!["drawnTiles"]!()).toEqual([]);
    expect(handle.debug!["seams"]!()).toBeNull();
    handle.detach();
  });

  it("takes the static line's slot, hides it with line-opacity, and restores the authored value on detach", async () => {
    const map = fakeMap("roads", "line");
    map.layers[0]!.paint["line-opacity"] = 0.8;
    const handle = lines.attach({ map: map as never, layerId: "roads", definition: def, params: {}, options: {} });
    await settle(handle);
    expect(handle.active).toBe(true);
    expect(handle.customLayerId).toBe("roads::fx-stream");
    expect(map.getLayersOrder()).toEqual(["roads", "roads::fx-stream", "labels"]);
    expect(map.getPaintProperty("roads", "line-opacity")).toBe(0);
    handle.detach();
    expect(map.getLayersOrder()).toEqual(["roads", "labels"]);
    expect(map.getPaintProperty("roads", "line-opacity")).toBe(0.8);
  });

  it("declares absence on a layer that is not a line", async () => {
    const map = fakeMap("buildings", "fill");
    const handle = lines.attach({ map: map as never, layerId: "buildings", definition: def, params: {}, options: {} });
    await settle(handle);
    expect(handle.active).toBe(false);
    expect(handle.reason).toMatch(/the line backend enhances line layers; "buildings" is fill/);
  });

  for (const [prop, value, shows] of [
    ["line-dasharray", [2, 1], "the static dash shows"],
    ["line-pattern", "dots", "the static pattern shows"],
    ["line-gap-width", 3, "the static casing shows"],
    ["line-offset", 2, "the static offset line shows"],
  ] as const) {
    it(`declares absence for ${prop}: ${shows}`, async () => {
      const map = fakeMap("roads", "line");
      map.layers[0]!.paint[prop] = value;
      const warn = vi.spyOn(console, "warn");
      const handle = lines.attach({ map: map as never, layerId: "roads", definition: def, params: {}, options: {} });
      await settle(handle);
      expect(handle.active).toBe(false);
      expect(handle.reason).toBe(`${prop} is not drawn by the line backend; ${shows}`);
      expect(map.getLayersOrder()).toEqual(["roads", "labels"]);
      expect(map.getPaintProperty("roads", "line-opacity")).toBeUndefined();
      expect(warn.mock.calls.some(([m]) => String(m).includes(`${prop} is not drawn by the line backend`))).toBe(true);
    });
  }

  it("declares absence when the page later sets a dash on the static line", async () => {
    const map = fakeMap("roads", "line");
    const handle = lines.attach({ map: map as never, layerId: "roads", definition: def, params: {}, options: {} });
    await settle(handle);
    expect(handle.active).toBe(true);
    map.setPaintProperty("roads", "line-dasharray", [1, 1]);
    map.fire("styledata");
    expect(handle.active).toBe(false);
    expect(handle.reason).toMatch(/line-dasharray is not drawn/);
    expect(map.getLayersOrder()).toEqual(["roads", "labels"]);
  });
});

describe("the line effect's static-layer lifecycle", () => {
  beforeEach(() => stubBrowser());
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("re-installs after a WebGL context restore, re-hides the rebuilt line without taking its 0 as authored, and detach gives back 0.8", async () => {
    const map = fakeMap("roads", "line");
    map.layers[0]!.paint["line-opacity"] = 0.8;
    const handle = lines.attach({ map: map as never, layerId: "roads", definition: def, params: {}, options: {} });
    await settle(handle);
    const restore = map.loseContext();
    restore();
    expect(handle.active).toBe(true);
    expect(map.getLayersOrder()).toEqual(["roads", "roads::fx-stream", "labels"]);
    expect(map.getPaintProperty("roads", "line-opacity")).toBe(0);
    handle.detach();
    expect(map.getPaintProperty("roads", "line-opacity")).toBe(0.8);
  });

  it("follows the page's edits: an opacity set while drawing is what detach restores", async () => {
    const map = fakeMap("roads", "line");
    const handle = lines.attach({ map: map as never, layerId: "roads", definition: def, params: {}, options: {} });
    await settle(handle);
    map.setPaintProperty("roads", "line-opacity", 0.5);
    map.fire("styledata");
    expect(map.getPaintProperty("roads", "line-opacity")).toBe(0);
    handle.detach();
    expect(map.getPaintProperty("roads", "line-opacity")).toBe(0.5);
  });
});

describe("line shaders", () => {
  it("every effect's EffectInput carries along, across and width (0 off the line backend)", () => {
    expect(fragmentPrelude(null)).toMatch(/float along;\s+float across;\s+float width;/);
    const fs = buildFragmentShader(def.fragment, [], []);
    expect(fs).toContain("i.along = 0.0;");
    expect(fs).toContain("i.across = 0.0;");
  });

  it("the line fragment fills them from the stroke, scales by coverage, and clips to the tile square", () => {
    const fs = buildLineFragmentShader(def.fragment, [], [], null, 1, assembleFragment);
    expect(fs).toContain("i.along = (fx_v_line.w + clamp(t, 0.0, len)) * u_fx_mpu;");
    expect(fs).toContain("i.across = hw > 0.0 ? clamp(-sign(s) * dist / hw, -1.0, 1.0) : 0.0;");
    expect(fs).toContain("fx_fragColor = effect_color(i);\n  fx_fragColor *= alpha;\n  if (!keep) discard;\n}");
    expect(fs).toContain("Q.x < u_fx_extent");
    // the author's code last, under #line 1
    expect(fs.trimEnd().endsWith(def.fragment)).toBe(true);
    const vs = lineVertexShader(2);
    expect(vs).toContain("layout(location = 7) in vec4 a_t1;");
    expect(vs).toContain("gl_VertexID");
  });

  it("the line vertex stage writes every varying the shared assembly's line fragment reads (ml-3mwb.7 U4)", () => {
    const declared = (src: string, q: "in" | "out") =>
      [...src.matchAll(new RegExp(`^(flat )?${q} (\\w+) (fx_v_\\w+);`, "gm"))].map((m) => `${m[1] ?? ""}${m[2]} ${m[3]}`).sort();
    const layout = attributeLayout({ floors: { type: "number" }, tint: { type: "color" } });
    for (const texels of [1, layout.texels]) {
      const fs = buildLineFragmentShader(def.fragment, [], [], texels > 1 ? layout : null, texels, assembleFragment);
      const vs = lineVertexShader(texels);
      const reads = declared(fs, "in");
      expect(reads.length, `${texels} texels`).toBe(6 + texels);
      expect(declared(vs, "out")).toEqual(expect.arrayContaining(reads));
      const main = vs.slice(vs.indexOf("void main()"));
      for (const r of reads) expect(main, r).toMatch(new RegExp(`^\\s*${r.split(" ").pop()} = `, "m"));
    }
  });
});
