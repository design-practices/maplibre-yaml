/**
 * @file The flow layer's frame-time policy (flow and field layers U4, KTD6)
 *
 * @description
 * The fork's frame-time spiral is fixed here (KTD6, R6): dt is clamped, the
 * clock resets on `visibilitychange`, on add and after a paused period,
 * sub-steps are capped, and particles are drawn into the trail once per
 * frame however many sub-steps ran. The trail's fade is exponential:
 * `flow-trail` is the fraction gone after a second, multiplied in per frame,
 * stochastically when a frame's fade is too small to survive 8-bit rounding.
 */

import { describe, it, expect } from "vitest";
import {
  FrameClock,
  MAX_DT,
  MAX_SUB_STEPS,
  NOMINAL_DT,
  PAUSE_GAP,
  FADE_BIAS,
  FADE_BIAS_CHANCE,
  MIN_FADE_LOSS,
  trailFade,
  planFrame,
  runFrame,
} from "../../src/formats/lib/flow/step-policy";

/** Screen speed of the fastest particle, px/s: fast enough that a long frame wants many sub-steps. */
const FAST = 200;

describe("FrameClock", () => {
  it("answers one nominal step on its first tick (on add)", () => {
    expect(new FrameClock().tick(1000)).toBeCloseTo(NOMINAL_DT);
  });

  it("answers the elapsed time between ticks", () => {
    const clock = new FrameClock();
    clock.tick(1000);
    expect(clock.tick(1016)).toBeCloseTo(0.016);
  });

  it("clamps a slow frame's elapsed time", () => {
    const clock = new FrameClock();
    clock.tick(1000);
    expect(clock.tick(1300)).toBe(MAX_DT);
  });

  it("a 2 s gap is a paused period: one nominal step, and the next frame steps normally", () => {
    const clock = new FrameClock();
    clock.tick(0);
    const gap = clock.tick(2000);
    expect(2).toBeGreaterThan(PAUSE_GAP);
    expect(gap).toBeCloseTo(NOMINAL_DT);
    expect(planFrame(gap, FAST).subSteps).toBeLessThanOrEqual(MAX_SUB_STEPS);
    expect(clock.tick(2016)).toBeCloseTo(0.016);
  });

  it("reset (a visibilitychange) makes the first frame back one nominal step", () => {
    const clock = new FrameClock();
    clock.tick(0);
    clock.tick(16);
    clock.reset();
    expect(clock.tick(900)).toBeCloseTo(NOMINAL_DT);
    expect(clock.tick(916)).toBeCloseTo(0.016);
  });

  it("a clock that runs backwards (a new time origin) answers a nominal step, never a negative one", () => {
    const clock = new FrameClock();
    clock.tick(5000);
    expect(clock.tick(10)).toBeCloseTo(NOMINAL_DT);
  });
});

describe("planFrame", () => {
  it("a slow frame yields at most the capped number of sub-steps, and the next frame returns to normal", () => {
    const clock = new FrameClock();
    clock.tick(0);
    const slow = planFrame(clock.tick(400), FAST);
    expect(slow.dt).toBe(MAX_DT);
    expect(slow.subSteps).toBe(MAX_SUB_STEPS);
    expect(slow.stepDt * slow.subSteps).toBeCloseTo(slow.dt);
    const next = planFrame(clock.tick(416), FAST);
    expect(next.subSteps).toBeLessThan(MAX_SUB_STEPS);
    expect(next.dt).toBeCloseTo(0.016);
  });

  it("a normal frame at a gentle speed is one step", () => {
    expect(planFrame(NOMINAL_DT, 60)).toEqual({ dt: NOMINAL_DT, subSteps: 1, stepDt: NOMINAL_DT });
  });

  it("still particles (speed 0) and a zero dt are one step", () => {
    expect(planFrame(MAX_DT, 0).subSteps).toBe(1);
    expect(planFrame(0, FAST).subSteps).toBe(1);
  });

  it("never exceeds the cap, however fast", () => {
    expect(planFrame(MAX_DT, 1e9).subSteps).toBe(MAX_SUB_STEPS);
  });
});

describe("runFrame", () => {
  it("propagates once per sub-step and draws into the trail once per frame", () => {
    const log: string[] = [];
    runFrame(
      planFrame(MAX_DT, FAST),
      (dt) => log.push(`step ${dt.toFixed(4)}`),
      () => log.push("draw")
    );
    expect(log.filter((s) => s.startsWith("step"))).toHaveLength(MAX_SUB_STEPS);
    expect(log.filter((s) => s === "draw")).toHaveLength(1);
    expect(log[log.length - 1]).toBe("draw");
  });
});

/** A seeded random (mulberry32), so the stochastic fade is repeatable. */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * A full-alpha RGBA8 trail pixel after `seconds` of frames at `fps`, faded
 * as the fade pass does: `round(255 × (alpha × keep − bias))`, clamped.
 */
function fadeTrail(trail: number, fps: number, seconds: number, seed = 7): number {
  const random = seeded(seed);
  let k = 255;
  for (let i = 0; i < Math.round(fps * seconds); i++) {
    const { keep, bias } = trailFade(trail, 1 / fps, random);
    if (keep < 1) k = Math.max(0, Math.round(255 * ((k / 255) * keep - bias)));
  }
  return k / 255;
}

/** {@link fadeTrail} averaged over 50 seeds. */
function meanFade(trail: number, fps: number, seconds: number): number {
  let sum = 0;
  for (let seed = 0; seed < 50; seed++) sum += fadeTrail(trail, fps, seconds, seed);
  return sum / 50;
}

describe("the trail's fade", () => {
  it("flow-trail 0 never fades and 1 clears every frame", () => {
    expect(trailFade(0, NOMINAL_DT).keep).toBe(1);
    expect(trailFade(1, NOMINAL_DT).keep).toBe(0);
    expect(fadeTrail(0, 60, 5)).toBe(1);
    expect(fadeTrail(1, 60, NOMINAL_DT)).toBe(0);
  });

  it("multiplies the trail's alpha by (1 − flow-trail)^dt per frame", () => {
    expect(trailFade(0.9, NOMINAL_DT).keep).toBeCloseTo(Math.pow(0.1, NOMINAL_DT), 10);
    expect(trailFade(0.9, MAX_DT).keep).toBeCloseTo(Math.pow(0.1, MAX_DT), 10);
    let alpha = 1;
    for (let i = 0; i < 60; i++) alpha *= trailFade(0.9, 1 / 60).keep;
    expect(alpha).toBeCloseTo(0.1, 10);
  });

  it("flow-trail is the fraction faded each second: 0.9 keeps about 10% after one second, at any frame rate", () => {
    for (const fps of [30, 60, 144]) {
      expect(meanFade(0.9, fps, 1)).toBeCloseTo(0.1, 1);
      expect(meanFade(0.5, fps, 1)).toBeCloseTo(0.5, 1);
      expect(meanFade(0.1, fps, 1)).toBeCloseTo(0.9, 1);
    }
  });

  it("below the least loss a pass can carry, fades by exactly that loss with the matching probability", () => {
    const p = (Math.log(1 - 0.1) * NOMINAL_DT) / Math.log(1 - MIN_FADE_LOSS);
    expect(trailFade(0.1, NOMINAL_DT, () => p * 0.99).keep).toBe(1 - MIN_FADE_LOSS);
    expect(trailFade(0.1, NOMINAL_DT, () => p * 1.01).keep).toBe(1);
  });

  it("subtracts half a step on one pass in four, so a fading trail reaches zero instead of leaving a ghost", () => {
    expect(trailFade(0.9, NOMINAL_DT, () => FADE_BIAS_CHANCE * 0.99).bias).toBe(FADE_BIAS);
    expect(trailFade(0.9, NOMINAL_DT, () => FADE_BIAS_CHANCE * 1.01).bias).toBe(0);
    expect(fadeTrail(0.9, 144, 10)).toBe(0);
    expect(fadeTrail(0.1, 144, 200)).toBe(0);
  });
});
