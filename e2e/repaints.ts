/**
 * The demo pages' frame counters, shared by the specs that check the
 * animation policy (R19) and the idle clause (KTD7): the effects page
 * (examples/verification/effects/index.html, `__fx.counters`) and the
 * effects gallery's looks page (examples/verification/looks/index.html,
 * `__look.counters`, e2e/effects-gallery.spec.ts). Not a spec.
 *
 * @remarks
 * The page wraps `map.triggerRepaint` for every caller, so MapLibre's own
 * calls count too: a frame that ends dirty (`Map._render`), a source or
 * tile event (`Map._update`), a resize. Those are not the effects
 * scheduling frames. On maplibre-gl 5.x `_render` keeps asking for frames
 * for 50–250 ms after an animated effect stops; on a slow CI runner the
 * last of them can land after a quiet window opens (main, CI run
 * 51798641583: `{"triggerRepaint":1,"raf":1}` in the fills R19 hidden
 * window, intermittently). The page also counts `effects`: the calls whose
 * stack passes through the effects package's modules. The policy is
 * asserted on that, the frames on `raf`; the total and the callers' stacks
 * are logged. A visible window asserts `effects` too, so a page whose
 * modules moved (and would count 0 everywhere) fails there.
 */
import type { Page } from "@playwright/test";

/** The page's global: `__fx` on the effects page, `__look` on the looks page. */
export type DemoGlobal = "__fx" | "__look";

export interface Repaints {
  /** Every `map.triggerRepaint` call, MapLibre's included. */
  triggerRepaint: number;
  /**
   * The calls whose stack passes through `/packages/effects/` (on the looks
   * page, or through a look's `/looks/<look>/effect.js`).
   */
  effects: number;
  /** `requestAnimationFrame` calls: frames anyone scheduled. */
  raf: number;
  /** The first few calls' stacks. */
  stacks: string[];
}

/** Reset the counters, wait `ms`, read them. */
export function countRepaints(page: Page, ms: number, global: DemoGlobal = "__fx"): Promise<Repaints> {
  return page.evaluate(
    async ([d, g]) => {
      const s = (window as any)[g];
      s.counters.reset();
      await new Promise((r) => setTimeout(r, d));
      return s.counters.read();
    },
    [ms, global] as const
  );
}

/**
 * Before a quiet window: the effects' in-flight work lands and the map goes
 * idle, so what the window counts is what the page schedules from rest.
 */
export function settle(page: Page, global: DemoGlobal = "__fx"): Promise<void> {
  return page.evaluate(async (g) => {
    const s = (window as any)[g];
    await s.whenEffectsReady();
    await s.idle();
  }, global);
}

/** The counts for a log line; when anything asked for a frame, who did. */
export function counts(r: Repaints): string {
  const line = JSON.stringify({ triggerRepaint: r.triggerRepaint, effects: r.effects, raf: r.raf });
  return r.triggerRepaint ? `${line}\n${callers(r)}` : line;
}

/** Who asked for a frame, for a failure message and the log. */
export function callers(r: Repaints): string {
  return r.stacks.length ? `triggerRepaint callers:\n${r.stacks.join("\n--\n")}` : "no triggerRepaint calls";
}
