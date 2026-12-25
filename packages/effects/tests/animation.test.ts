/**
 * The animation policy (ml-3mwb U4, R19), the flow layer's rules: frames
 * only while the map is visible — not in a hidden tab, not off screen —
 * and under `prefers-reduced-motion: reduce` a frozen `i.time` and one
 * still frame; preference changes apply from the next frame; a gap longer
 * than a second resumes without a jump.
 */
import { describe, it, expect } from "vitest";
import { AnimationGate, NOMINAL_DT, PAUSE_GAP, type AnimationEnv } from "../src/animation";

type Listener = () => void;

function fakeEnv(opts: { hidden?: boolean; reduced?: boolean; io?: boolean } = {}) {
  const docListeners = new Set<Listener>();
  const mqlListeners = new Set<Listener>();
  let ioCallback: ((entries: Array<{ isIntersecting: boolean }>) => void) | null = null;
  const observed: unknown[] = [];
  let disconnected = 0;
  const state = { now: 1000, hidden: opts.hidden ?? false, reduced: opts.reduced ?? false };
  const env: AnimationEnv = {
    now: () => state.now,
    document: {
      get hidden() {
        return state.hidden;
      },
      addEventListener: (_t: string, fn: Listener) => void docListeners.add(fn),
      removeEventListener: (_t: string, fn: Listener) => void docListeners.delete(fn),
    },
    matchMedia: () => ({
      get matches() {
        return state.reduced;
      },
      addEventListener: (_t: string, fn: Listener) => void mqlListeners.add(fn),
      removeEventListener: (_t: string, fn: Listener) => void mqlListeners.delete(fn),
    }),
    IntersectionObserver:
      opts.io === false
        ? undefined
        : (class {
            constructor(cb: (entries: Array<{ isIntersecting: boolean }>) => void) {
              ioCallback = cb;
            }
            observe(t: unknown) {
              observed.push(t);
            }
            disconnect() {
              disconnected++;
            }
          } as unknown as AnimationEnv["IntersectionObserver"]),
  };
  return {
    env,
    state,
    observed,
    get disconnected() {
      return disconnected;
    },
    listeners: () => docListeners.size + mqlListeners.size,
    setHidden(h: boolean) {
      state.hidden = h;
      for (const fn of docListeners) fn();
    },
    setReduced(r: boolean) {
      state.reduced = r;
      for (const fn of mqlListeners) fn();
    },
    setOnscreen(on: boolean) {
      ioCallback?.([{ isIntersecting: on }]);
    },
  };
}

/** Frames at `ms` intervals: the time each frame reads. */
function frames(gate: AnimationGate, f: ReturnType<typeof fakeEnv>, n: number, ms: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    f.state.now += ms;
    out.push(gate.time());
  }
  return out;
}

describe("AnimationGate", () => {
  it("visible: runs, and i.time advances with the wall clock from 0", () => {
    const f = fakeEnv();
    const gate = new AnimationGate({}, () => {}, f.env);
    expect(gate.running).toBe(true);
    expect(gate.time()).toBe(0); // the first frame: nothing to measure from
    const t = frames(gate, f, 3, 100);
    expect(t[0]).toBeCloseTo(0.1, 9);
    expect(t[2]).toBeCloseTo(0.3, 9);
    // a slow frame is real time, not clamped (an effect's clock isn't a simulation step)
    f.state.now += 400;
    expect(gate.time()).toBeCloseTo(0.7, 9);
  });

  it("observes the map container", () => {
    const f = fakeEnv();
    const target = { id: "container" };
    new AnimationGate(target, () => {}, f.env);
    expect(f.observed).toEqual([target]);
  });

  it("hidden tab: schedules nothing and i.time holds; showing the tab wakes it and resets the clock (no jump)", () => {
    const f = fakeEnv();
    let wakes = 0;
    const gate = new AnimationGate({}, () => wakes++, f.env);
    gate.time();
    frames(gate, f, 2, 100);
    const before = gate.time();
    f.setHidden(true);
    expect(gate.running).toBe(false);
    expect(wakes).toBe(0);
    f.state.now += 5000;
    expect(gate.time()).toBe(before);
    f.setHidden(false);
    expect(gate.running).toBe(true);
    expect(wakes).toBe(1);
    f.state.now += 16;
    expect(gate.time()).toBe(before); // the clock was reset: this frame measures from nothing
    f.state.now += 16;
    expect(gate.time()).toBeCloseTo(before + 0.016, 9);
  });

  it("starts hidden when the tab is hidden", () => {
    const f = fakeEnv({ hidden: true });
    const gate = new AnimationGate({}, () => {}, f.env);
    expect(gate.running).toBe(false);
  });

  it("off screen (IntersectionObserver): schedules nothing; back on screen wakes it", () => {
    const f = fakeEnv();
    let wakes = 0;
    const gate = new AnimationGate({}, () => wakes++, f.env);
    f.setOnscreen(true); // the observer's first report: no change, no wake
    expect(wakes).toBe(0);
    gate.time();
    f.setOnscreen(false);
    expect(gate.running).toBe(false);
    expect(gate.offscreen).toBe(true);
    const held = gate.time();
    f.state.now += 3000;
    expect(gate.time()).toBe(held);
    f.setOnscreen(true);
    expect(gate.running).toBe(true);
    expect(wakes).toBe(1);
  });

  it("without IntersectionObserver the map counts as on screen", () => {
    const f = fakeEnv({ io: false });
    const gate = new AnimationGate({}, () => {}, f.env);
    expect(gate.running).toBe(true);
  });

  it("reduced motion: i.time freezes, nothing is scheduled; the preference change asks for one (still) frame", () => {
    const f = fakeEnv();
    let wakes = 0;
    const gate = new AnimationGate({}, () => wakes++, f.env);
    gate.time();
    frames(gate, f, 5, 100);
    const frozen = gate.time();
    f.setReduced(true);
    expect(gate.running).toBe(false);
    expect(gate.reducedMotion).toBe(true);
    expect(wakes).toBe(1); // the still frame
    expect(frames(gate, f, 4, 250)).toEqual([frozen, frozen, frozen, frozen]);
    f.setReduced(false);
    expect(wakes).toBe(2); // resumes from the next frame
    expect(gate.running).toBe(true);
    f.state.now += 16;
    expect(gate.time()).toBe(frozen); // resumes where it froze, without a jump
    f.state.now += 16;
    expect(gate.time()).toBeCloseTo(frozen + 0.016, 9);
  });

  it("reduced motion from the start: i.time is 0 and stays 0", () => {
    const f = fakeEnv({ reduced: true });
    const gate = new AnimationGate({}, () => {}, f.env);
    expect(gate.running).toBe(false);
    expect([gate.time(), ...frames(gate, f, 3, 500)]).toEqual([0, 0, 0, 0]);
  });

  it(`a gap longer than ${PAUSE_GAP} s (a stalled main thread) steps one nominal frame, not the gap`, () => {
    const f = fakeEnv();
    const gate = new AnimationGate({}, () => {}, f.env);
    gate.time();
    f.state.now += 100;
    const t = gate.time();
    f.state.now += 4000;
    expect(gate.time()).toBeCloseTo(t + NOMINAL_DT, 9);
    f.state.now += PAUSE_GAP * 1000; // exactly the gap is still a frame
    expect(gate.time()).toBeCloseTo(t + NOMINAL_DT + PAUSE_GAP, 9);
  });

  it("dispose removes every listener and disconnects the observer; wakes stop", () => {
    const f = fakeEnv();
    let wakes = 0;
    const gate = new AnimationGate({}, () => wakes++, f.env);
    expect(f.listeners()).toBe(2);
    gate.dispose();
    expect(f.listeners()).toBe(0);
    expect(f.disconnected).toBe(1);
    f.setOnscreen(false);
    f.setOnscreen(true);
    expect(wakes).toBe(0);
    gate.dispose(); // idempotent
    expect(f.disconnected).toBe(1);
  });

  it("works with no DOM at all (a worker, node): always running", () => {
    const gate = new AnimationGate(null, () => {}, { now: () => 0 });
    expect(gate.running).toBe(true);
    expect(gate.time()).toBe(0);
    gate.dispose();
  });
});
