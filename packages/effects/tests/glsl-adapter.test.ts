/**
 * Shader assembly (uniform inference, reserved names) and the MapLibre
 * internals adapter's feature checks.
 */
import { describe, it, expect } from "vitest";
import { resolveUniform, buildFragmentShader, parseHexColor, FRAGMENT_PRELUDE, tonalHatch, blueprint } from "../src/index";
import { probeTiles, probeMainMatrix, layerOrder } from "../src/backends/shared/adapter";
import { isMercator, hasTerrain } from "../src/backends/shared/guard";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { assembleFragment, SURFACE_FRAGMENT, type FragmentKind } from "../src/glsl";
import { buildLineFragmentShader, LINE_FRAGMENT } from "../src/backends/lines/shader";
import { buildScreenShader, FRAME_FRAGMENT } from "../src/backends/screen/shader";
import { CONTRACT_INPUTS, neutralFor, type ScalarInputName } from "../src/contract-inputs";
import { attributeLayout } from "../src/backends/shared/feature-table";

describe("uniform inference", () => {
  it("maps values to GLSL types", () => {
    expect(resolveUniform("fx", "u_a", 0.5)).toEqual({ name: "u_a", type: "float", value: [0.5] });
    expect(resolveUniform("fx", "u_b", true)).toEqual({ name: "u_b", type: "bool", value: [1] });
    expect(resolveUniform("fx", "u_c", "#ff8000").type).toBe("vec3");
    expect(resolveUniform("fx", "u_c", "#ff8000").value[1]).toBeCloseTo(128 / 255, 6);
    expect(resolveUniform("fx", "u_d", [1, 2]).type).toBe("vec2");
    expect(resolveUniform("fx", "u_e", [1, 2, 3, 4]).type).toBe("vec4");
    expect(parseHexColor("#abc")).toEqual(parseHexColor("#aabbcc"));
  });

  it("refuses reserved prefixes, bad identifiers, and unconvertible values", () => {
    expect(() => resolveUniform("fx", "u_fx_time", 1)).toThrow(/reserved prefix/);
    expect(() => resolveUniform("fx", "gl_X", 1)).toThrow(/reserved prefix/);
    expect(() => resolveUniform("fx", "2bad", 1)).toThrow(/valid GLSL identifier/);
    expect(() => resolveUniform("fx", "u_s", "red")).toThrow(/only hex colors/);
    expect(() => resolveUniform("fx", "u_s", [1])).toThrow(/unsupported value/);
  });

  it("assembles a fragment shader: declarations, prelude, main, and the author's code under #line 1", () => {
    const fs = buildFragmentShader(
      "vec4 effect_color(EffectInput i) { return vec4(u_ink, 1.0); }",
      [resolveUniform("fx", "u_ink", "#000000")],
      ["u_atlas"]
    );
    expect(fs.startsWith("#version 300 es")).toBe(true);
    expect(fs).toContain("uniform vec3 u_ink;");
    expect(fs).toContain("uniform sampler2D u_atlas;");
    expect(fs).toContain(FRAGMENT_PRELUDE);
    expect(fs).toMatch(/fx_fragColor = effect_color\(i\);[\s\S]*#line 1\nvec4 effect_color/);
  });

  it("supplies i.sun (u_fx_sun) and i.lit = max(dot(normal, sun), 0) beside the unchanged i.diffuse (R3)", () => {
    const fs = buildFragmentShader("vec4 effect_color(EffectInput i) { return vec4(vec3(i.lit), 1.0); }", [], []);
    expect(FRAGMENT_PRELUDE).toMatch(/struct EffectInput \{[^}]*\bvec3 sun;[^}]*\bfloat lit;[^}]*\}/);
    expect(fs).toContain("uniform vec3 u_fx_sun;");
    expect(fs).toContain("i.sun = u_fx_sun;");
    expect(fs).toContain("i.lit = max(dot(fx_v_normal, u_fx_sun), 0.0);");
    // the existing inputs are assembled exactly as before
    expect(fs).toContain("i.diffuse = fx_v_diffuse;");
    expect(fs).toContain("i.time = u_fx_time;");
    expect(() => resolveUniform("fx", "u_fx_sun", [0, 0, 1])).toThrow(/reserved prefix/);
  });

  it("the built-ins only use what the contract supplies", () => {
    for (const fx of [tonalHatch, blueprint]) {
      const used = [...fx.fragment.matchAll(/\b(u_[a-z_]+)\b/g)].map((m) => m[1]!);
      const supplied = new Set([
        ...Object.keys(fx.uniforms?.(fx.params.parse({}) as never) ?? {}),
        ...Object.keys(fx.textures?.(fx.params.parse({}) as never) ?? {}),
      ]);
      for (const name of used) expect(supplied.has(name), `${fx.type} reads ${name}`).toBe(true);
    }
  });
});

describe("MapLibre internals adapter (feature check)", () => {
  const coord = { key: "k", wrap: 0, overscaledZ: 14, canonical: { z: 14, x: 1, y: 2 } };
  const manager = {
    getVisibleCoordinates: () => [coord],
    getTileByID: () => ({ latestRawTileData: new ArrayBuffer(8), state: "loaded" }),
  };

  it("reads style.tileManagers (maplibre-gl 5)", () => {
    const probe = probeTiles({ style: { tileManagers: { omt: manager } } } as never, "omt");
    expect(probe.ok).toBe(true);
    if (!probe.ok) return;
    expect(probe.value.coords()).toEqual([coord]);
    expect(probe.value.raw(coord)?.byteLength).toBe(8);
    expect(probe.value.loaded(coord)).toBe(true);
  });

  it("falls back to the pre-rename style.sourceCaches", () => {
    expect(probeTiles({ style: { sourceCaches: { omt: manager } } } as never, "omt").ok).toBe(true);
  });

  it("declares absence when the internals are missing", () => {
    const none = probeTiles({ style: {} } as never, "omt");
    expect(none.ok).toBe(false);
    if (!none.ok) expect(none.reason).toMatch(/tile managers/);
    const noSource = probeTiles({ style: { tileManagers: {} } } as never, "omt");
    expect(noSource.ok).toBe(false);
    const broken = probeTiles({ style: { tileManagers: { omt: {} } } } as never, "omt");
    expect(broken.ok).toBe(false);
    expect(probeTiles({} as never, "omt").ok).toBe(false);
  });

  it("flags maplibre-gl 6's re-encoded overzoom slices (canonical z past the source maxzoom)", () => {
    let maxzoom: number | undefined = undefined; // a TileJSON source learns it late
    const map = { style: { tileManagers: { omt: manager } }, getSource: () => ({ maxzoom }) };
    const probe = probeTiles(map as never, "omt");
    if (!probe.ok) throw new Error("probe failed");
    const slice = { ...coord, overscaledZ: 17, canonical: { z: 17, x: 8, y: 16 } };
    const overscaled = { ...coord, overscaledZ: 17 }; // v5: canonical stays at maxzoom
    expect(probe.value.reencoded(slice)).toBe(false);
    maxzoom = 14;
    expect(probe.value.reencoded(slice)).toBe(true);
    expect(probe.value.reencoded(overscaled)).toBe(false);
    expect(probe.value.reencoded(coord)).toBe(false);
  });

  it("raw bytes may be absent while a tile loads", () => {
    const probe = probeTiles(
      { style: { tileManagers: { omt: { ...manager, getTileByID: () => ({ state: "loading" }) } } } } as never,
      "omt"
    );
    expect(probe.ok && probe.value.raw(coord)).toBe(null);
  });

  it("coords() leaves out an empty GeoJSON tile (loaded: no bytes, no feature index), not a tile with data but no bytes (ml-6cc.1)", () => {
    const listed = (tile: object) => {
      const probe = probeTiles({ style: { tileManagers: { omt: { ...manager, getTileByID: () => tile } } } } as never, "omt");
      if (!probe.ok) throw new Error("probe failed");
      return probe.value.coords().length === 1;
    };
    expect(listed({ state: "loaded" })).toBe(false);
    expect(listed({ state: "loaded", latestFeatureIndex: null, buckets: {} })).toBe(false);
    expect(listed({ state: "loading" })).toBe(true);
    expect(listed({ state: "loaded", latestRawTileData: new ArrayBuffer(8), latestFeatureIndex: {} })).toBe(true);
    expect(listed({ state: "loaded", latestFeatureIndex: {} })).toBe(true);
  });

  it("checks the v5 custom-layer render arguments", () => {
    expect(probeMainMatrix({ defaultProjectionData: { mainMatrix: new Float64Array(16) } })).not.toBeNull();
    expect(probeMainMatrix(new Float32Array(16))).toBeNull(); // v4 passed the matrix itself
    expect(probeMainMatrix(undefined)).toBeNull();
  });

  it("mercator only; no terrain", () => {
    expect(isMercator({ getProjection: () => ({ type: "mercator" }) } as never)).toBe(true);
    expect(isMercator({ getProjection: () => undefined } as never)).toBe(true);
    expect(isMercator({ getProjection: () => ({ type: "globe" }) } as never)).toBe(false);
    expect(isMercator({} as never)).toBe(true);
    expect(hasTerrain({ getTerrain: () => ({ source: "dem" }) } as never)).toBe(true);
    expect(hasTerrain({ getTerrain: () => null } as never)).toBe(false);
  });

  it("reads the layer order (with a getStyle fallback)", () => {
    expect(layerOrder({ getLayersOrder: () => ["a", "b"] } as never)).toEqual(["a", "b"]);
    expect(layerOrder({ getStyle: () => ({ layers: [{ id: "x" }] }) } as never)).toEqual(["x"]);
  });
});

/**
 * One `i.*` assembly for every kind (ml-3mwb.7 U4, KTD2): extrusions and
 * fills (the surface assembly) and lines each hand a descriptor to
 * `assembleFragment`, which assigns every input exactly once — the frame's
 * inputs, the kind's expressions, and the kind's neutral value
 * (contract-inputs.ts) for every input the kind omits.
 */
describe("one i.* assembly for every kind (ml-3mwb.7 U4)", () => {
  const LAYOUT = attributeLayout({ floors: { type: "number" }, tint: { type: "color" } });
  const PLAIN = "vec4 effect_color(EffectInput i) { return vec4(i.uv, i.edge, 1.0); }";
  const SCREEN = "vec4 effect_color(EffectInput i) { return vec4(i.screen, i.feature, 1.0); }";
  const ATTRS = "vec4 effect_color(EffectInput i) { return i.has.tint ? i.attr.tint : vec4(i.attr.floors); }";

  interface Variant {
    label: string;
    kind: FragmentKind;
    fs: string;
    /** The source reads `.screen`; the shader has a feature table; the layout declares attributes. */
    screen: boolean;
    table: boolean;
    layout: boolean;
  }
  const line = (src: string, layout: typeof LAYOUT | null) =>
    buildLineFragmentShader(src, [], [], layout, layout?.texels ?? 1, assembleFragment);
  const variants: Variant[] = [
    { label: "surface", kind: SURFACE_FRAGMENT, fs: buildFragmentShader(PLAIN, [], []), screen: false, table: false, layout: false },
    { label: "surface, screen and feature", kind: SURFACE_FRAGMENT, fs: buildFragmentShader(SCREEN, [], []), screen: true, table: true, layout: false },
    { label: "surface, attributes", kind: SURFACE_FRAGMENT, fs: buildFragmentShader(ATTRS, [], [], LAYOUT), screen: false, table: true, layout: true },
    { label: "line", kind: LINE_FRAGMENT, fs: line(PLAIN, null), screen: false, table: true, layout: false },
    { label: "line, screen", kind: LINE_FRAGMENT, fs: line(SCREEN, null), screen: true, table: true, layout: false },
    { label: "line, attributes", kind: LINE_FRAGMENT, fs: line(ATTRS, LAYOUT), screen: false, table: true, layout: true },
    // the whole frame (ml-3mwb.7.10): its own screen, no table, no attributes
    { label: "frame", kind: FRAME_FRAGMENT, fs: buildScreenShader(PLAIN, [], false), screen: false, table: false, layout: false },
    { label: "frame, screen and feature", kind: FRAME_FRAGMENT, fs: buildScreenShader(SCREEN, [], true), screen: true, table: false, layout: false },
  ];

  /** `[input, expression]` of every `i.<input> = <expression>;` in main(), in order. */
  const assignments = (fs: string) => {
    const main = fs.slice(fs.indexOf("void main() {"), fs.indexOf("#line 1"));
    return [...main.matchAll(/^ {2}i\.([\w.]+) = (.+);$/gm)].map((m) => [m[1]!, m[2]!] as const);
  };

  /** What the frame supplies on every kind (glsl.ts assembleFragment). */
  const frame = (v: Variant): Record<string, string> => ({
    ...(v.screen ? { screen: "gl_FragCoord.xy" } : {}),
    time: "u_fx_time",
    sun: "u_fx_sun",
    ...(v.table ? { feature: "fx_v_t0.x" } : {}),
    camera: "u_fx_camera",
    block: "max(u_fx_block, 1.0)",
  });

  it("every i.* field is assigned exactly once per kind, in struct order, and nothing else is", () => {
    for (const v of variants) {
      const names = assignments(v.fs).map(([n]) => n);
      const members = v.layout ? LAYOUT.slots.flatMap((a) => [`attr.${a.name}`, `has.${a.name}`]) : [];
      expect(names, v.label).toEqual([...CONTRACT_INPUTS.map(([, n]) => n), ...members]);
    }
  });

  it("each input reads the frame's value, the kind's expression, or the kind's neutral value", () => {
    for (const v of variants) {
      const supplied: Record<string, string | undefined> = { ...frame(v), ...v.kind.inputs };
      for (const [name, expr] of assignments(v.fs)) {
        if (name.includes(".")) continue; // attr / has members: the feature table's channels
        const want = supplied[name] ?? neutralFor(name as ScalarInputName, v.kind.kinds[0]!);
        expect(expr, `${v.label}: i.${name}`).toBe(want);
      }
    }
  });

  it("the kinds an assembly draws agree on the neutral value of every input it omits", () => {
    expect(SURFACE_FRAGMENT.kinds).toEqual(["wall", "roof", "fill"]);
    expect(LINE_FRAGMENT.kinds).toEqual(["line"]);
    expect(FRAME_FRAGMENT.kinds).toEqual(["frame"]);
    for (const kind of [SURFACE_FRAGMENT, LINE_FRAGMENT, FRAME_FRAGMENT]) {
      for (const [, name] of CONTRACT_INPUTS) {
        if (kind.inputs[name] !== undefined) continue;
        const values = kind.kinds.map((k) => neutralFor(name, k));
        expect(new Set(values).size, `${kind.kinds.join("/")}: ${name} reads ${values.join(" / ")}`).toBe(1);
      }
    }
  });

  it("every kind, the frame included, reads the same neutral value for every layer input it omits, but the per-kind ones (KTD5)", () => {
    // isRoof and edge are the only inputs whose neutral differs by kind (walls: false and 0)
    const perKind = new Set(["isRoof", "edge"]);
    for (const [, name] of CONTRACT_INPUTS) {
      if (perKind.has(name)) continue;
      const omitted = [SURFACE_FRAGMENT, LINE_FRAGMENT, FRAME_FRAGMENT].filter((k) => k.inputs[name] === undefined);
      const values = new Set(omitted.flatMap((k) => k.kinds.map((kind) => neutralFor(name, kind))));
      expect(values.size, `${name}: ${[...values].join(" / ")}`).toBeLessThanOrEqual(1);
    }
    // the frame reads its flat-kind (fill) value for both
    for (const name of perKind) expect(neutralFor(name as ScalarInputName, "frame")).toBe(neutralFor(name as ScalarInputName, "fill"));
  });

  it("the frame supplies its own inputs, screen on its grid, and no light or camera (their neutral values)", () => {
    expect(Object.keys(FRAME_FRAGMENT.inputs).sort()).toEqual(["camera", "color", "frameSize", "frameUv", "screen", "sun"]);
    expect(FRAME_FRAGMENT.inputs.sun).toBe(neutralFor("sun", "frame"));
    expect(FRAME_FRAGMENT.inputs.camera).toBe(neutralFor("camera", "frame"));
    // a layer kind reads the frame's inputs as neutral
    for (const kind of [SURFACE_FRAGMENT, LINE_FRAGMENT]) {
      for (const name of ["color", "frameUv", "frameSize"] as const) expect(kind.inputs[name], name).toBeUndefined();
    }
  });

  it("a line supplies only its stroke; normal, diffuse, height, isRoof and edge read its neutral values", () => {
    expect(Object.keys(LINE_FRAGMENT.inputs).sort()).toEqual(["across", "along", "faceSize", "lit", "uv", "width", "world"]);
    const fs = line(PLAIN, null);
    for (const name of ["normal", "diffuse", "height", "isRoof", "edge"] as const) {
      expect(fs, name).toContain(`  i.${name} = ${neutralFor(name, "line")};\n`);
    }
  });

  it("no backend writes i.* outside the shared assembly", () => {
    const root = join(dirname(fileURLToPath(import.meta.url)), "../src");
    const files = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)]));
    const writers = files(root)
      .filter((f) => f.endsWith(".ts"))
      .filter((f) => {
        const src = readFileSync(f, "utf8");
        return /^\s*i\.\w+(?:\.\w+)? = /m.test(src) || /\bEffectInput i;/.test(src);
      })
      .map((f) => f.slice(root.length + 1));
    expect(writers).toEqual(["glsl.ts"]);
  });
});
