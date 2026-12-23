/*! @license Copyright 2025 Deltares. SPDX-License-Identifier: MIT. Adapted from @deltares/webgl-streamline-visualizer 5.2.0 (https://github.com/Deltares/webgl-streamline-visualizer). Full notice: THIRD_PARTY_NOTICES.md */
/**
 * @file The flow layer's frame-time policy: dt, sub-steps and the trail's fade (flow and field layers U4)
 * @module @maplibre-yaml/core/formats/lib/flow/step-policy
 *
 * @description
 * The forked visualiser takes the whole time since its last frame as dt and
 * splits it into up to 32 sub-steps, drawing the particles into the trail
 * on each: one slow frame (a busy main thread, a background tab coming
 * back) multiplies the next frame's work, which makes it slow too. KTD6
 * fixes that here (R6):
 *
 * - **dt** is the time since the last frame, clamped to {@link MAX_DT}. A
 *   gap longer than {@link PAUSE_GAP} is a pause, not a slow frame: the
 *   frame steps {@link NOMINAL_DT}, as the first frame after
 *   {@link FrameClock.reset} does (on add, on `visibilitychange`, and when
 *   the layer's loop was idle — off screen, reduced motion).
 * - **Sub-steps** keep the fastest particle's step under
 *   {@link MAX_STEP_PIXELS} on screen, capped at {@link MAX_SUB_STEPS}.
 * - **Particles are drawn into the trail once per frame**
 *   ({@link runFrame}), after the last sub-step, not once per sub-step.
 *
 * The trail fades linearly in alpha ({@link fadeRate}): `flow-trail` is the
 * fraction gone after a second, as an exponential would have it — 0 never
 * fades, 1 clears every frame, 0.9 subtracts ln 10 ≈ 2.3 a second. A fade
 * below one 8-bit step a frame is applied as a whole step with the matching
 * probability ({@link fadeAmount}), so a slow fade on a fast display still
 * finishes (the fork's stochastic fade).
 *
 * Pure: the layer feeds it `performance.now()`.
 */

/** The step a frame takes when there is no previous frame to measure from, s. */
export const NOMINAL_DT = 1 / 60;
/** The longest step one frame takes, s. */
export const MAX_DT = 1 / 20;
/** A gap longer than this is a pause: the next frame steps {@link NOMINAL_DT}, s. */
export const PAUSE_GAP = 1;
/** The most propagation sub-steps one frame runs. */
export const MAX_SUB_STEPS = 4;
/** How far, in CSS pixels, the fastest particle moves in one sub-step at most (until the cap). */
export const MAX_STEP_PIXELS = 2;

/** The animation clock (see the module notes). */
export class FrameClock {
  private last: number | null = null;

  /** Forget the last frame: the next tick answers {@link NOMINAL_DT}. */
  reset(): void {
    this.last = null;
  }

  /** The dt for a frame at `nowMs` (milliseconds, `performance.now()`). */
  tick(nowMs: number): number {
    const last = this.last;
    this.last = nowMs;
    if (last === null) return NOMINAL_DT;
    const elapsed = (nowMs - last) / 1000;
    if (!(elapsed >= 0) || elapsed > PAUSE_GAP) return NOMINAL_DT;
    return Math.min(elapsed, MAX_DT);
  }
}

/** One frame's work: `subSteps` propagations of `stepDt` each, `dt` in all. */
export interface FramePlan {
  dt: number;
  subSteps: number;
  stepDt: number;
}

/** Split a frame's `dt` into sub-steps for particles moving at most `maxPixelsPerSecond` on screen. */
export function planFrame(dt: number, maxPixelsPerSecond: number): FramePlan {
  const wanted = maxPixelsPerSecond > 0 ? Math.ceil((dt * maxPixelsPerSecond) / MAX_STEP_PIXELS) : 1;
  const subSteps = Math.min(Math.max(wanted, 1), MAX_SUB_STEPS);
  return { dt, subSteps, stepDt: dt / subSteps };
}

/** Run a frame: propagate once per sub-step, then draw the particles into the trail once. */
export function runFrame(plan: FramePlan, propagate: (dt: number) => void, draw: () => void): void {
  for (let i = 0; i < plan.subSteps; i++) propagate(plan.stepDt);
  draw();
}

/** The alpha the trail loses per second for a `flow-trail` value (see the module notes). */
export function fadeRate(trail: number): number {
  if (!(trail > 0)) return 0;
  if (trail >= 1) return Infinity;
  return -Math.log(1 - trail);
}

/** One 8-bit step. */
const STEP = 1 / 255;

/** The alpha to subtract from the trail this frame (stochastic below one 8-bit step). */
export function fadeAmount(rate: number, dt: number, random: () => number = Math.random): number {
  if (rate === Infinity) return 1;
  const amount = rate * dt;
  if (!(amount > 0)) return 0;
  if (amount >= STEP) return amount;
  return random() < amount / STEP ? STEP : 0;
}
