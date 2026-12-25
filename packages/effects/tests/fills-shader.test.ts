/**
 * The fills vertex stage writes every varying the shared fragment stage
 * reads (a link error otherwise, which only a real GL reports): U5 added
 * `fx_v_edge` to the fragment stage after U10's fill stage was written.
 */
import { describe, expect, it } from "vitest";
import { FILL_VERTEX_SHADER } from "../src/backends/fills/impl";
import { buildFragmentShader } from "../src/glsl";

const varyings = (src: string, q: "in" | "out") =>
  [...src.matchAll(new RegExp(`^(?:flat )?${q} (\\w+) (fx_v_\\w+);`, "gm"))].map((m) => `${m[1]} ${m[2]}`).sort();

describe("the fills vertex stage", () => {
  it("declares every varying an effect's fragment stage reads", () => {
    const fs = buildFragmentShader("vec4 effect_color(EffectInput i) { return vec4(i.edge, i.world.xy, 1.0); }", [], []);
    const reads = varyings(fs, "in");
    expect(reads.length).toBeGreaterThan(0);
    expect(varyings(FILL_VERTEX_SHADER, "out")).toEqual(expect.arrayContaining(reads));
  });
});
