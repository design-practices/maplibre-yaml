/**
 * The one shared guard (ml-3mwb.7 U6, KTD7): backends/shared/guard.ts
 * decides, from the contract matrix's runtime part, whether an effect of a
 * kind can run on a map, and says why not in one wording — the maplibre-gl
 * 5 floor and WebGL2 the same for every kind (AE4), a pending globe or
 * terrain cell by the capability it lacks, terrain below maplibre-gl 6.23 by
 * that floor, never by a bead. Also: the runtime part stays equal to
 * contract-matrix.json, a live terrain switch still suspends and restores,
 * a globe map is decided per frame by the projection variant (ml-chh.20:
 * tests/projection.test.ts has the backends' side), and the warnings keep
 * the phrases the browser specs match.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { effectsUnsupported, runtimeFloor, type GuardKind } from "../src/backends/shared/guard";
import { variantUnsupported } from "../src/backends/shared/projection";
import { CONTRACT_MATRIX_RUNTIME } from "../src/contract-matrix-runtime";
import { attachFill } from "../src/backends/fills/impl";
import { fillDeps } from "../src/backends/fills/deps";
import { extrusions } from "../src/backends/extrusions/impl";
import { attachScene } from "../src/scene";
import { EffectRegistry } from "../src/registry";
import { registerBuiltins } from "../src/builtins";
import { resetWarnings } from "../src/log";
import type { BackendHandle, EffectDefinition } from "../src/contract";
import { fakeMap, frameArgs, stubBrowser, FakeWebGL2 } from "./fake-map";

const SRC = join(dirname(fileURLToPath(import.meta.url)), "..", "src");
const MATRIX_FILE = join(SRC, "contract-matrix.json");
const RUNTIME_FILE = join(SRC, "contract-matrix-runtime.ts");

type MatrixCell = { kind: string; projection: string; status: string; floor: string; bead?: string; demo?: { page: string; query: string }; note?: string };
const matrix = JSON.parse(readFileSync(MATRIX_FILE, "utf8")) as { cells: MatrixCell[] };

const KINDS: GuardKind[] = ["extrusion", "fill", "line", "frame"];
const LABELS: Record<GuardKind, string> = { extrusion: "extrusions", fill: "fills", line: "lines", frame: "the whole frame" };
/** Every bead the matrix names: none may reach a reason, a warning or a bundle. */
const BEADS = [...new Set(matrix.cells.flatMap((c) => [c.bead, ...(c.note?.match(/ml-[\w.]+/g) ?? [])]).filter(Boolean))] as string[];

/** Just what the guard reads: version, canvas context, projection, terrain. */
function env(o: { version?: string; webgl2?: boolean; globe?: boolean; terrain?: boolean } = {}) {
  return {
    version: o.version,
    getCanvas: () => ({ getContext: (t: string) => (t === "webgl2" && o.webgl2 !== false ? new FakeWebGL2() : null) }),
    getProjection: () => ({ type: o.globe ? "globe" : "mercator" }),
    getTerrain: () => (o.terrain ? { source: "dem" } : null),
  } as never;
}

describe("the runtime part of the matrix (contract-matrix-runtime.ts)", () => {
  /** The module as generated from contract-matrix.json: status and floor of every kind with a built cell. */
  function generated(): string {
    const kinds = [...new Set(matrix.cells.filter((c) => c.status === "built").map((c) => c.kind))];
    const body = kinds
      .map((k) => {
        const rows = matrix.cells
          .filter((c) => c.kind === k)
          .map((c) => `    ${c.projection}: { status: ${JSON.stringify(c.status)}, floor: ${JSON.stringify(c.floor)} },`);
        return `  ${k}: {\n${rows.join("\n")}\n  },`;
      })
      .join("\n");
    const current = readFileSync(RUNTIME_FILE, "utf8");
    const head = current.slice(0, current.indexOf("export const CONTRACT_MATRIX_RUNTIME = {"));
    return `${head}export const CONTRACT_MATRIX_RUNTIME = {\n${body}\n} as const;\n`;
  }

  it("is generated from contract-matrix.json (CONTRACT_MATRIX_WRITE=1 rewrites it)", () => {
    const want = generated();
    if (process.env.CONTRACT_MATRIX_WRITE === "1") writeFileSync(RUNTIME_FILE, want);
    expect(readFileSync(RUNTIME_FILE, "utf8"), "contract-matrix.json changed: rerun with CONTRACT_MATRIX_WRITE=1").toBe(want);
  });

  it("carries only status and floor — no bead, demo or note", () => {
    const text = JSON.stringify(CONTRACT_MATRIX_RUNTIME);
    for (const cells of Object.values(CONTRACT_MATRIX_RUNTIME)) {
      for (const cell of Object.values(cells)) expect(Object.keys(cell).sort()).toEqual(["floor", "status"]);
    }
    expect(text).not.toMatch(/ml-|\.html|demo|bead/);
    expect(BEADS.length).toBeGreaterThan(5);
  });
});

describe("effectsUnsupported (backends/shared/guard.ts)", () => {
  afterEach(() => vi.unstubAllGlobals());
  beforeEach(() => vi.stubGlobal("WebGL2RenderingContext", FakeWebGL2));

  it("AE4: on maplibre-gl 4 every kind is unsupported, with the same reason", () => {
    const reasons = KINDS.map((k) => effectsUnsupported(env({ version: "4.7.1" }), k));
    expect(new Set(reasons)).toEqual(new Set(["maplibre-gl 5 or later is required (running 4.7.1)"]));
    // the floor comes first, whatever else the map does
    expect(effectsUnsupported(env({ version: "4.7.1", terrain: true }), "fill")).toBe(reasons[0]);
  });

  it("AE4: without WebGL2 every kind is unsupported, with the same reason", () => {
    for (const map of [env({ version: "5.24.0", webgl2: false }), env({ version: "6.12.0", webgl2: false, globe: true })]) {
      const reasons = KINDS.map((k) => effectsUnsupported(map, k));
      expect(new Set(reasons)).toEqual(new Set(["the map is not rendering with WebGL2"]));
    }
    vi.unstubAllGlobals(); // no WebGL2RenderingContext at all (a WebGL1-only browser)
    expect(effectsUnsupported(env({ version: "6.12.0" }), "line")).toBe("the map is not rendering with WebGL2");
  });

  it("on Mercator, maplibre-gl 5 and 6, every built kind is supported", () => {
    for (const version of ["5.0.0", "5.24.0", "6.12.0", "6.23.1", undefined]) {
      for (const k of KINDS) expect(effectsUnsupported(env({ version }), k), `${k} on ${version}`).toBeUndefined();
    }
  });

  it("on a globe map at attach every kind is supported: the projection variant decides per frame (ml-chh.20)", () => {
    for (const version of ["5.24.0", "6.12.0", undefined]) {
      for (const k of KINDS) expect(effectsUnsupported(env({ version, globe: true }), k), `${k} on ${version}`).toBeUndefined();
    }
  });

  it("on the sphere, a kind whose globe cell is pending names the capability it lacks — no bead id; the fill's, the line's and the frame's are built", () => {
    const sphere = { shaderData: { variantName: "globe" } };
    for (const k of ["extrusion"] as const) {
      const reason = variantUnsupported(sphere, k)!;
      // the guard's own wording for a pending cell (a Mercator map with the globe's status, as the guard read it before ml-chh.20)
      expect(reason).toBe(`effects on ${LABELS[k]} are not available on globe yet`);
      expect(reason).not.toMatch(/ml-/);
    }
    expect(variantUnsupported(sphere, "frame")).toBeUndefined();
    expect(variantUnsupported(sphere, "fill")).toBeUndefined();
    expect(variantUnsupported(sphere, "line")).toBeUndefined();
    expect(variantUnsupported({ shaderData: { variantName: "mercator" } }, "extrusion")).toBeUndefined();
    expect(effectsUnsupported(env({ version: "6.23.0", terrain: true }), "fill")).toBe("terrain is not available for fills yet");
  });

  it("globe below its 5.24 floor names the floor", () => {
    expect(effectsUnsupported(env({ version: "5.6.0", globe: true }), "fill")).toBe("globe needs maplibre-gl 5.24 or later (running 5.6.0)");
    for (const k of KINDS) {
      expect(effectsUnsupported(env({ version: "5.10.0", globe: true }), k)).toBe("globe needs maplibre-gl 5.24 or later (running 5.10.0)");
    }
    expect(effectsUnsupported(env({ version: "5.24.0", globe: true }), "fill")).toBeUndefined();
  });

  it("terrain on maplibre-gl 6.12 names the 6.23 floor; on 6.23 it says terrain is not available for that kind yet", () => {
    for (const k of KINDS) {
      const below = effectsUnsupported(env({ version: "6.12.0", terrain: true }), k)!;
      expect(below).toBe("terrain needs maplibre-gl 6.23 or later (running 6.12.0)");
      expect(below).toMatch(/maplibre-gl 6\.23/);
      for (const version of ["6.23.0", "6.23.1", "7.0.0"]) {
        expect(effectsUnsupported(env({ version, terrain: true }), k)).toBe(`terrain is not available for ${LABELS[k]} yet`);
      }
    }
    // a pre-release of the floor is the floor
    expect(effectsUnsupported(env({ version: "6.23.0-pre.1", terrain: true }), "line")).toBe("terrain is not available for lines yet");
  });

  it("no reason the guard can give contains a bead id", () => {
    const maps = [
      { version: "4.7.1" },
      { version: "6.12.0", webgl2: false },
      { version: "5.6.0", globe: true },
      { version: "6.12.0", terrain: true },
      { version: "6.23.1", terrain: true },
      { version: "6.23.1", globe: true, terrain: true },
    ];
    for (const m of maps) {
      for (const k of KINDS) {
        const reason = effectsUnsupported(env(m), k)!;
        expect(reason, JSON.stringify(m)).toBeTruthy();
        expect(reason).not.toMatch(/\bml-[a-z0-9]/);
        for (const bead of BEADS) expect(reason).not.toContain(bead);
      }
    }
    for (const k of KINDS) {
      for (const p of [{ shaderData: { variantName: "globe" } }]) {
        const reason = variantUnsupported(p, k) ?? "";
        expect(reason).not.toMatch(/\bml-[a-z0-9]/);
        for (const bead of BEADS) expect(reason).not.toContain(bead);
      }
    }
    expect(runtimeFloor()).toBe("maplibre-gl 5 or later is required");
  });
});

describe("the backends ask the guard", () => {
  const def = {
    type: "flat",
    params: z.object({}),
    fragment: "vec4 effect_color(EffectInput i) { return vec4(1.0); }",
  } as unknown as EffectDefinition<unknown>;
  const handles: BackendHandle[] = [];
  const settle = () => new Promise((r) => setTimeout(r, 0));
  const warnings = () => (console.warn as unknown as { mock: { calls: unknown[][] } }).mock.calls.map((c) => String(c[0]));

  beforeEach(() => {
    resetWarnings();
    stubBrowser();
  });
  afterEach(() => {
    for (const h of handles.splice(0)) h.detach();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function attach(map: ReturnType<typeof fakeMap>) {
    const handle = attachFill({ map: map as never, layerId: "parks", definition: def, params: {}, options: {} }, fillDeps);
    handles.push(handle);
    return handle;
  }

  it("a live switch to globe and back neither suspends nor warns: the variant decides; terrain still suspends and restores", async () => {
    const map = fakeMap("parks", "fill");
    const handle = attach(map);
    await settle();
    expect(handle.active).toBe(true);
    const fxId = handle.customLayerId!;
    expect(map.getLayersOrder()).toEqual(["parks", fxId, "labels"]);

    map.getProjection = () => ({ type: "globe" });
    map.fire("projectiontransition");
    expect(handle.active).toBe(true);
    expect(map.getLayersOrder()).toEqual(["parks", fxId, "labels"]);
    map.getProjection = () => ({ type: "mercator" });
    map.fire("projectiontransition");

    // terrain: suspended, not absent
    map.getTerrain = (() => ({ source: "dem" })) as never;
    map.fire("terrain");
    expect(handle.active).toBe(false);
    expect(handle.reason).toBeUndefined();
    expect(map.getLayersOrder()).toEqual(["parks", "labels"]);
    map.getTerrain = () => null;
    map.fire("terrain");
    expect(map.getLayersOrder()).toEqual(["parks", fxId, "labels"]);
    map.custom.get(fxId)!.render(map.gl, frameArgs);
    expect(warnings()).toEqual([]);
  });

  it("decided at attach, before the first frame: maplibre-gl 4 declares absence once, with the phrases the specs match", () => {
    const map = Object.assign(fakeMap("parks", "fill"), { version: "4.7.1" });
    const handle = attach(map);
    expect(handle.active).toBe(false);
    expect(handle.reason).toBe("maplibre-gl 5 or later is required (running 4.7.1)");
    expect(map.custom.size).toBe(0); // no custom layer, no frame
    expect(warnings()).toEqual([
      '[effects] flat on "parks" is not drawn (maplibre-gl 5 or later is required (running 4.7.1)); ' +
        "the static layer renders instead — its declared fallback.",
    ]);
  });

  it("on the sphere: the layer warning says which capability is missing, in the same phrasing (ml-chh.20)", async () => {
    // extrusions: their globe cell is still pending (fills and lines draw on the sphere: tests/fills-globe.test.ts, tests/lines-globe.test.ts)
    const map = fakeMap("roads", "fill-extrusion");
    map.getProjection = () => ({ type: "globe" });
    const handle = extrusions.attach({ map: map as never, layerId: "roads", definition: def, params: {}, options: {} });
    handles.push(handle);
    await settle();
    expect(handle.active).toBe(true); // nothing is decided before a frame says the variant
    map.custom.get(handle.customLayerId!)!.render(map.gl, { ...frameArgs, shaderData: { variantName: "globe" } });
    await settle();
    expect(handle.active).toBe(false);
    expect(handle.reason).toBe("effects on extrusions are not available on globe yet");
    const [line, ...rest] = warnings();
    expect(rest).toEqual([]);
    expect(line).toContain("is not drawn");
    expect(line).toContain("the static layer renders instead");
    expect(line).not.toMatch(/\bml-[a-z0-9]/);
  });

  it("screen passes: the frame's globe cell is built, so a globe map draws them; the scene's warning keeps its phrase and names the capability", () => {
    const registry = new EffectRegistry();
    registerBuiltins(registry);
    const globe = Object.assign(fakeMap("parks", "fill"), { version: "6.12.0" });
    globe.getProjection = () => ({ type: "globe" });
    expect(attachScene(globe as never, { screen: [{ type: "bloom" }] }, { registry }).active).toBe(true);
    const map = Object.assign(fakeMap("parks", "fill"), { version: "6.12.0" });
    map.getTerrain = (() => ({ source: "dem" })) as never;
    const handle = attachScene(map as never, { screen: [{ type: "bloom" }] }, { registry });
    expect(handle.active).toBe(false);
    expect(warnings()).toEqual([
      "[effects] screen pass not drawn (terrain needs maplibre-gl 6.23 or later (running 6.12.0)); the map draws without bloom.",
    ]);
  });
});
