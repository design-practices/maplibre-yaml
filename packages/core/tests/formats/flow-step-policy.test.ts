/**
 * @file The flow layer's frame-time policy (flow and field layers U4, KTD6)
 *
 * @description
 * The fork's frame-time spiral is fixed here (KTD6, R6): dt is clamped, the
 * clock resets on `visibilitychange`, on add and after a paused period,
 * sub-steps are capped, and particles are drawn into the trail once per
 * frame however many sub-steps ran. The trail's fade per frame follows
 * `flow-trail`, stochastically below one 8-bit step.
 */

import { describe, it, expect } from "vitest";
import {
  FrameClock,
  MAX_DT,
  MAX_SUB_STEPS,
  NOMINAL_DT,
  PAUSE_GAP,
  fadeAmount,
  fadeRate,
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

describe("the trail's fade", () => {
  it("flow-trail 0 never fades, 1 clears every frame, and the default fades about 2.3 per second", () => {
    expect(fadeRate(0)).toBe(0);
    expect(fadeRate(1)).toBe(Infinity);
    expect(fadeRate(0.9)).toBeCloseTo(Math.log(10));
    expect(fadeAmount(fadeRate(1), NOMINAL_DT)).toBeGreaterThanOrEqual(1);
    expect(fadeAmount(0, NOMINAL_DT)).toBe(0);
  });

  it("fades rate × dt per frame when that is at least one 8-bit step", () => {
    expect(fadeAmount(3, 0.05)).toBeCloseTo(0.15);
  });

  it("below one 8-bit step, fades a whole step with the matching probability, so slow fades still finish", () => {
    const tiny = (0.25 / 255) / NOMINAL_DT; // a quarter step per frame
    expect(fadeAmount(tiny, NOMINAL_DT, () => 0.1)).toBeCloseTo(1 / 255);
    expect(fadeAmount(tiny, NOMINAL_DT, () => 0.9)).toBe(0);
  });
});
