/**
 * The pinned peers (DECISION 5): three.js and 3d-tiles-renderer ship
 * breaking changes in minor releases (three's monthly r-numbers), and the
 * effects route (src/effect.ts) edits three's own shader chunks through
 * `onBeforeCompile`. So each peer range admits one minor, the versions the
 * package is built, unit-tested and browser-tested with (devDependencies;
 * e2e/server.mjs vendors these same installs) sit inside it, the scene's
 * tested revision names it, and the chunk names the effect route needs exist
 * in it. Moving to a new three means changing all of these together.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { REVISION, ShaderChunk } from "three";

const ROOT = join(__dirname, "..");
const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as {
  peerDependencies: Record<string, string>;
  devDependencies: Record<string, string>;
};
const installed = (name: string) => JSON.parse(readFileSync(join(ROOT, "node_modules", name, "package.json"), "utf8")).version as string;

/** `~x.y.z`: at least x.y.z, below x.(y+1).0. */
function tilde(range: string, version: string): boolean {
  const m = /^~(\d+)\.(\d+)\.(\d+)$/.exec(range);
  if (!m) throw new Error(`not a ~x.y.z range: ${range}`);
  const [a, b, c] = version.split(".").map(Number) as [number, number, number];
  return a === Number(m[1]) && b === Number(m[2]) && c >= Number(m[3]);
}

describe("three.js", () => {
  it("the peer range admits one minor (r188), and the installed three is in it", () => {
    expect(pkg.peerDependencies["three"]).toBe("~0.188.0");
    expect(pkg.devDependencies["three"]).toBe("0.188.0");
    expect(tilde(pkg.peerDependencies["three"]!, installed("three"))).toBe(true);
    expect(REVISION).toBe("188");
  });

  it("the scene's tested revision is the pinned one (it warns on any other)", () => {
    const scene = readFileSync(join(ROOT, "src/scene.ts"), "utf8");
    expect(scene).toContain(`export const TESTED_THREE_REVISION = "${REVISION}";`);
  });

  it("has the shader chunks the effect route injects at and reads from (onBeforeCompile; tests/effect.test.ts has each material's program)", () => {
    for (const name of ["project_vertex", "dithering_fragment", "begin_vertex"]) {
      expect(typeof (ShaderChunk as Record<string, unknown>)[name], name).toBe("string");
    }
  });
});

describe("3d-tiles-renderer", () => {
  it("the peer range admits one minor (0.5), and the installed version is in it", () => {
    expect(pkg.peerDependencies["3d-tiles-renderer"]).toBe("~0.5.5");
    expect(tilde(pkg.peerDependencies["3d-tiles-renderer"]!, installed("3d-tiles-renderer"))).toBe(true);
    expect(installed("3d-tiles-renderer")).toBe(pkg.devDependencies["3d-tiles-renderer"]);
  });

  it("exports what the scene imports, from the two specifiers the import map names", () => {
    const r = JSON.parse(readFileSync(join(ROOT, "node_modules/3d-tiles-renderer/package.json"), "utf8")) as { exports: Record<string, unknown> };
    expect(Object.keys(r.exports)).toEqual(expect.arrayContaining([".", "./plugins"]));
    const scene = readFileSync(join(ROOT, "src/scene.ts"), "utf8");
    expect(scene).toContain('from "3d-tiles-renderer";');
    expect(scene).toContain('from "3d-tiles-renderer/plugins";');
  });
});

describe("maplibre-gl", () => {
  it("the peer range starts at the 3D Tiles floor (5.24)", () => {
    expect(pkg.peerDependencies["maplibre-gl"]).toBe("^5.24.0 || ^6.0.0");
  });
});
