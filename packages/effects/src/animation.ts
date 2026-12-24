/**
 * @file The animation policy for animated effects (ml-3mwb U4, R19)
 * @module @maplibre-yaml/effects/animation
 *
 * @description
 * One policy for every animated backend, the flow layer's rules
 * (`packages/core/src/formats/lib/flow/flow-layer.ts`, `step-policy.ts`):
 *
 * - frames are requested only while the map is visible: **not in a hidden
 *   tab** (`document.hidden`; the clock resets on `visibilitychange`) and
 *   **not while the map's container is off screen** (an
 *   IntersectionObserver on it);
 * - under **`prefers-reduced-motion: reduce`** `i.time` freezes and nothing
 *   is scheduled; the frame MapLibre draws anyway (a pan, a data change) is
 *   a still frame;
 * - a change to any of the three wakes the map for one frame
 *   (`triggerRepaint`), so the change takes effect on the next frame — the
 *   still frame, or the animation resuming;
 * - `i.time` is seconds of animation since attach. After a pause it resumes
 *   where it stopped, and a gap longer than {@link PAUSE_GAP} between two
 *   frames (a stalled main thread) steps {@link NOMINAL_DT}, so the
 *   animation never jumps. Shorter gaps count in full: an effect's clock is
 *   wall time, not a simulation step, so it isn't clamped the way the flow
 *   layer clamps its particles' dt.
 *
 * Static effects (no `animated`) never create a gate: an idle map stays
 * idle (KTD7).
 */

/** The step a frame takes after a gap longer than {@link PAUSE_GAP}, s (the flow layer's). */
export const NOMINAL_DT = 1 / 60;
/** A gap between frames longer than this is a pause, not elapsed animation, s (the flow layer's). */
export const PAUSE_GAP = 1;

type Listener = () => void;

interface EventTargetish {
  addEventListener?: (type: string, fn: Listener) => void;
  removeEventListener?: (type: string, fn: Listener) => void;
}

/** The browser surface the gate reads; injectable for tests. */
export interface AnimationEnv {
  now?: () => number;
  document?: EventTargetish & { readonly hidden: boolean };
  matchMedia?: (query: string) => EventTargetish & { readonly matches: boolean };
  IntersectionObserver?: new (
    callback: (entries: ReadonlyArray<{ isIntersecting: boolean }>) => void
  ) => { observe(target: never): void; disconnect(): void };
}

function browserEnv(): AnimationEnv {
  const g = globalThis as unknown as {
    document?: AnimationEnv["document"];
    matchMedia?: AnimationEnv["matchMedia"];
    IntersectionObserver?: AnimationEnv["IntersectionObserver"];
  };
  return {
    now: () => performance.now(),
    document: g.document,
    matchMedia: typeof g.matchMedia === "function" ? g.matchMedia.bind(globalThis) : undefined,
    IntersectionObserver: typeof g.IntersectionObserver === "function" ? g.IntersectionObserver : undefined,
  };
}

/**
 * Whether an animated effect may schedule its next frame, and its clock.
 * The backend asks {@link running} before `triggerRepaint` and reads
 * {@link time} once per drawn frame.
 */
export class AnimationGate {
  private readonly env: AnimationEnv;
  private readonly now: () => number;
  private readonly wake: () => void;
  private readonly motion: ReturnType<NonNullable<AnimationEnv["matchMedia"]>> | null;
  private observer: { disconnect(): void } | null = null;
  private onscreen = true;
  private disposed = false;
  private last: number | null = null;
  private elapsed = 0;

  /**
   * @param target the map's container (observed for visibility); null observes nothing.
   * @param wake asks the map for a frame (`map.triggerRepaint`).
   */
  constructor(target: unknown, wake: () => void, env: AnimationEnv = browserEnv()) {
    this.env = env;
    this.now = env.now ?? (() => performance.now());
    this.wake = wake;
    this.motion = env.matchMedia?.("(prefers-reduced-motion: reduce)") ?? null;
    this.motion?.addEventListener?.("change", this.onChange);
    env.document?.addEventListener?.("visibilitychange", this.onChange);
    if (target && env.IntersectionObserver) {
      const observer = new env.IntersectionObserver((entries) => {
        const entry = entries[entries.length - 1];
        if (!entry || entry.isIntersecting === this.onscreen) return;
        this.onscreen = entry.isIntersecting;
        this.onChange();
      });
      observer.observe(target as never);
      this.observer = observer;
    }
  }

  /** The tab is hidden. */
  get hidden(): boolean {
    return this.env.document?.hidden === true;
  }

  /** The map's container is off screen. */
  get offscreen(): boolean {
    return !this.onscreen;
  }

  /** The reader asked for reduced motion. */
  get reducedMotion(): boolean {
    return this.motion?.matches === true;
  }

  /** The effect may schedule its next frame. */
  get running(): boolean {
    return !this.disposed && !this.hidden && this.onscreen && !this.reducedMotion;
  }

  /** `i.time` for the frame being drawn, s: advances only while {@link running}. */
  time(): number {
    if (!this.running) {
      this.last = null;
      return this.elapsed;
    }
    const now = this.now();
    const last = this.last;
    this.last = now;
    if (last !== null) {
      const dt = (now - last) / 1000;
      if (dt >= 0) this.elapsed += dt > PAUSE_GAP ? NOMINAL_DT : dt;
    }
    return this.elapsed;
  }

  /** State for tests and the demo HUD. */
  snapshot(): { running: boolean; hidden: boolean; offscreen: boolean; reducedMotion: boolean; time: number } {
    return {
      running: this.running,
      hidden: this.hidden,
      offscreen: this.offscreen,
      reducedMotion: this.reducedMotion,
      time: this.elapsed,
    };
  }

  /** Stop listening. Idempotent. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.motion?.removeEventListener?.("change", this.onChange);
    this.env.document?.removeEventListener?.("visibilitychange", this.onChange);
    this.observer?.disconnect();
    this.observer = null;
  }

  /** Visibility, on-screen-ness or the motion preference changed: reset the clock, draw the next frame. */
  private readonly onChange = (): void => {
    if (this.disposed) return;
    this.last = null;
    // Visible: the next frame is the still frame (reduced motion) or the animation resuming.
    if (!this.hidden && this.onscreen) this.wake();
  };
}
