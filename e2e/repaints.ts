/**
 * The effects demo page's frame counters (examples/verification/effects/
 * index.html, `__fx.counters`), shared by the specs that check the
 * animation policy (R19) and the idle clause (KTD7). Not a spec.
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

export interface Repaints {
  /** Every `map.triggerRepaint` call, MapLibre's included. */
  triggerRepaint: number;
  /** The calls whose stack passes through `/packages/effects/`. */
  effects: number;
  /** `requestAnimationFrame` calls: frames anyone scheduled. */
  raf: number;
  /** The first few calls' stacks. */
  stacks: string[];
}

/** Reset the counters, wait `ms`, read them. */
export function countRepaints(page: Page, ms: number): Promise<Repaints> {
  return page.evaluate(async (d) => {
    const s = (window as any).__fx;
    s.counters.reset();
    await new Promise((r) => setTimeout(r, d));
    return s.counters.read();
  }, ms);
}

/**
 * Before a quiet window: the effects' in-flight work lands and the map goes
 * idle, so what the window counts is what the page schedules from rest.
 */
export function settle(page: Page): Promise<void> {
  return page.evaluate(async () => {
    const s = (window as any).__fx;
    await s.whenEffectsReady();
    await s.idle();
  });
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
