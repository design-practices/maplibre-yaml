/**
 * @file `controls.playback` (ml-nb1.4 U8, R16, R7)
 *
 * The control against a fake renderer: `setState` writes the key and fires
 * `state:change`, `timeSettled()` resolves when the test says (or at once).
 * Fake timers drive the interval.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PlaybackControl, type PlaybackConfig } from "../../src/renderer/playback-control";
import { createStrings } from "../../src/i18n/strings";
import { ParamsBuilder } from "../../src/renderer/params-builder";

type Listener = (data: { values: Record<string, unknown>; changed: string[] }) => void;

const VALUES = ["a", "b", "c"];

function fakeHost(options: { labels?: string[]; current?: string; manual?: boolean; parameters?: Record<string, unknown> } = {}) {
  const state: Record<string, unknown> = { t: options.current ?? VALUES[0] };
  const listeners = new Set<Listener>();
  /** Resolvers of the timeSettled() promises not yet settled, oldest first (manual mode). */
  const pending: Array<(ids: string[]) => void> = [];
  const host = {
    setState: vi.fn((values: Record<string, unknown>) => {
      Object.assign(state, values);
      for (const l of listeners) l({ values: { ...state }, changed: Object.keys(values) });
    }),
    getState: () => ({ ...state }),
    timeSettled: vi.fn(() =>
      options.manual ? new Promise<string[]>((resolve) => pending.push(resolve)) : Promise.resolve([] as string[])
    ),
    /** The renderer's `parameters:` (a PlaybackOptions read, kept beside the fake host's state). */
    parameters: () =>
      options.parameters ?? {
        t: { type: "time", values: VALUES, ...(options.labels ? { labels: options.labels } : {}) },
      },
    on: (_event: "state:change", cb: Listener) => void listeners.add(cb),
    off: (_event: "state:change", cb: Listener) => void listeners.delete(cb),
  };
  /** Settle every pending timeSettled() with `ids`. */
  const settle = (ids: string[] = []) => {
    for (const resolve of pending.splice(0)) resolve(ids);
  };
  return { host, state, listeners, pending, settle };
}

let mounted: HTMLElement[] = [];
function create(host: ReturnType<typeof fakeHost>["host"], config: Partial<PlaybackConfig> = {}, strings = createStrings()) {
  const control = new PlaybackControl(host, { parameter: "t", ...config }, {
    strings,
    parameters: host.parameters,
    mount: (_corner, el) => {
      document.body.appendChild(el);
      mounted.push(el);
    },
  });
  return control;
}

const button = (el: HTMLElement, which: "toggle" | "back" | "forward") =>
  el.querySelector<HTMLButtonElement>(`[data-playback="${which}"]`)!;
/** Disabled as assistive tech and the click handler see it (aria-disabled: the button keeps focus, ui-review A3). */
const disabled = (b: HTMLButtonElement) => b.getAttribute("aria-disabled") === "true";
const speedSelect = (el: HTMLElement) => el.querySelector<HTMLSelectElement>("select")!;
const valueText = (el: HTMLElement) => el.querySelector<HTMLElement>("[data-playback=value]")!.textContent;
const flush = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers();
  mounted = [];
});
afterEach(() => {
  for (const el of mounted) el.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("PlaybackControl", () => {
  it("play is disabled until the first frame has settled", async () => {
    const fake = fakeHost({ manual: true });
    const control = create(fake.host);
    const toggle = button(control.element, "toggle");
    expect(disabled(toggle)).toBe(true);
    fake.settle();
    await flush();
    expect(disabled(toggle)).toBe(false);
  });

  it("play advances one value per interval, waiting for each frame to settle before the next", async () => {
    const fake = fakeHost({ manual: true });
    const control = create(fake.host, { interval: 1000 });
    fake.settle();
    await flush();
    button(control.element, "toggle").click();
    await vi.advanceTimersByTimeAsync(999);
    expect(fake.host.setState).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(fake.host.setState).toHaveBeenLastCalledWith({ t: "b" });
    // The frame has not settled: however long that takes, no next step.
    await vi.advanceTimersByTimeAsync(5000);
    expect(fake.host.setState).toHaveBeenCalledTimes(1);
    fake.settle();
    await flush();
    await vi.advanceTimersByTimeAsync(999);
    expect(fake.host.setState).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(fake.host.setState).toHaveBeenLastCalledWith({ t: "c" });
  });

  it("wraps to the first value at the end with loop", async () => {
    const fake = fakeHost({ current: "c" });
    const control = create(fake.host, { loop: true, interval: 100 });
    await flush();
    button(control.element, "toggle").click();
    await vi.advanceTimersByTimeAsync(100);
    expect(fake.host.setState).toHaveBeenLastCalledWith({ t: "a" });
    await vi.advanceTimersByTimeAsync(100);
    expect(fake.host.setState).toHaveBeenLastCalledWith({ t: "b" });
  });

  it("stops at the last value without loop, and the toggle returns to Play", async () => {
    const fake = fakeHost({ current: "b" });
    const control = create(fake.host, { interval: 100 });
    await flush();
    const toggle = button(control.element, "toggle");
    toggle.click();
    expect(toggle.getAttribute("aria-label")).toBe("Pause");
    await vi.advanceTimersByTimeAsync(100);
    expect(fake.host.setState).toHaveBeenLastCalledWith({ t: "c" });
    expect(toggle.getAttribute("aria-label")).toBe("Play");
    await vi.advanceTimersByTimeAsync(1000);
    expect(fake.host.setState).toHaveBeenCalledTimes(1);
  });

  it("Play at the last value without loop starts over from the first", async () => {
    const fake = fakeHost({ current: "c" });
    const control = create(fake.host, { interval: 100 });
    await flush();
    button(control.element, "toggle").click();
    expect(fake.host.setState).toHaveBeenLastCalledWith({ t: "a" });
    await vi.advanceTimersByTimeAsync(100);
    expect(fake.host.setState).toHaveBeenLastCalledWith({ t: "b" });
  });

  it("the toggle's accessible name and drawn icon swap from Play to Pause (no ▶/❚❚ glyph a font may lack)", async () => {
    const fake = fakeHost();
    const control = create(fake.host);
    await flush();
    const toggle = button(control.element, "toggle");
    const drawn = () => {
      expect(toggle.textContent).toBe("");
      const svg = toggle.querySelector("svg")!;
      expect(svg).not.toBeNull();
      expect(svg.getAttribute("aria-hidden")).toBe("true");
      expect(svg.getAttribute("fill")).toBe("currentColor");
      return svg.innerHTML;
    };
    const play = drawn();
    expect(toggle.getAttribute("aria-label")).toBe("Play");
    toggle.click();
    expect(toggle.getAttribute("aria-label")).toBe("Pause");
    expect(drawn()).not.toBe(play);
    toggle.click();
    expect(toggle.getAttribute("aria-label")).toBe("Play");
    expect(drawn()).toBe(play);
  });

  it("the step buttons draw their icons (no ⏮/⏭ glyph a system font may lack) and are named for assistive tech", async () => {
    const fake = fakeHost();
    const control = create(fake.host);
    await flush();
    for (const [which, name] of [["back", "Step back"], ["forward", "Step forward"]] as const) {
      const b = button(control.element, which);
      expect(b.getAttribute("aria-label")).toBe(name);
      expect(b.textContent).toBe("");
      const svg = b.querySelector("svg")!;
      expect(svg.getAttribute("aria-hidden")).toBe("true");
      expect(svg.getAttribute("fill")).toBe("currentColor");
    }
  });

  it("step back at the first value stays there (disabled), or wraps with loop", async () => {
    const fake = fakeHost({ current: "a" });
    const control = create(fake.host);
    await flush();
    expect(disabled(button(control.element, "back"))).toBe(true);
    button(control.element, "back").click();
    expect(fake.host.setState).not.toHaveBeenCalled();

    const looped = fakeHost({ current: "a" });
    const other = create(looped.host, { loop: true });
    await flush();
    expect(disabled(button(other.element, "back"))).toBe(false);
    button(other.element, "back").click();
    expect(looped.host.setState).toHaveBeenLastCalledWith({ t: "c" });
  });

  it("step forward is disabled at the last value without loop, and steps otherwise", async () => {
    const fake = fakeHost({ current: "b" });
    const control = create(fake.host);
    await flush();
    const forward = button(control.element, "forward");
    expect(disabled(forward)).toBe(false);
    forward.click();
    expect(fake.host.setState).toHaveBeenLastCalledWith({ t: "c" });
    await flush();
    expect(disabled(forward)).toBe(true);
    // It stays a focusable button (focus is not dropped to <body>), and a
    // click on it does nothing.
    expect(forward.disabled).toBe(false);
    forward.click();
    expect(fake.host.setState).toHaveBeenCalledTimes(1);
  });

  it("choosing 2× halves the step interval", async () => {
    const fake = fakeHost();
    const control = create(fake.host, { interval: 1000 });
    await flush();
    const select = speedSelect(control.element);
    const two = Array.from(select.options).findIndex((o) => o.textContent?.startsWith("2"));
    select.selectedIndex = two;
    select.dispatchEvent(new Event("change"));
    button(control.element, "toggle").click();
    await vi.advanceTimersByTimeAsync(499);
    expect(fake.host.setState).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(fake.host.setState).toHaveBeenLastCalledWith({ t: "b" });
  });

  it("speeds default to 0.5×, 1×, 2× and 4×, starting at 1×", async () => {
    const control = create(fakeHost().host);
    await flush();
    const select = speedSelect(control.element);
    expect(Array.from(select.options).map((o) => o.textContent)).toEqual(["0.5×", "1×", "2×", "4×"]);
    expect(select.options[select.selectedIndex]!.textContent).toBe("1×");
  });

  it("a refused frame (timeSettled naming a source) doesn't stall playback", async () => {
    const fake = fakeHost({ manual: true });
    const control = create(fake.host, { interval: 100 });
    fake.settle();
    await flush();
    button(control.element, "toggle").click();
    await vi.advanceTimersByTimeAsync(100);
    expect(fake.host.setState).toHaveBeenLastCalledWith({ t: "b" });
    fake.settle(["wind"]);
    await vi.advanceTimersByTimeAsync(100);
    expect(fake.host.setState).toHaveBeenLastCalledWith({ t: "c" });
  });

  it("under reduced motion autoplay does not start, and one warning says why; play still works", async () => {
    vi.stubGlobal("matchMedia", vi.fn((query: string) => ({ matches: query.includes("reduce"), media: query })));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const fake = fakeHost();
    const control = create(fake.host, { autoplay: true, interval: 100 });
    await vi.advanceTimersByTimeAsync(500);
    expect(fake.host.setState).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]![0])).toMatch(/reduced motion|prefers-reduced-motion/);
    button(control.element, "toggle").click();
    await vi.advanceTimersByTimeAsync(100);
    expect(fake.host.setState).toHaveBeenCalledWith({ t: "b" });
  });

  it("autoplay starts once the first frame is ready", async () => {
    const fake = fakeHost({ manual: true });
    const control = create(fake.host, { autoplay: true, interval: 100 });
    await vi.advanceTimersByTimeAsync(500);
    expect(fake.host.setState).not.toHaveBeenCalled();
    fake.settle();
    await flush();
    expect(button(control.element, "toggle").getAttribute("aria-label")).toBe("Pause");
    await vi.advanceTimersByTimeAsync(100);
    expect(fake.host.setState).toHaveBeenCalledWith({ t: "b" });
  });

  it("buttons have accessible names in the document's locale", async () => {
    const strings = createStrings({
      "maplibre-yaml.Playback.Play": "Lecture",
      "maplibre-yaml.Playback.Pause": "Pause FR",
      "maplibre-yaml.Playback.StepBack": "Image précédente",
      "maplibre-yaml.Playback.StepForward": "Image suivante",
      "maplibre-yaml.Playback.Speed": "Vitesse",
    });
    const control = create(fakeHost().host, {}, strings);
    await flush();
    const el = control.element;
    expect(button(el, "toggle").getAttribute("aria-label")).toBe("Lecture");
    expect(button(el, "back").getAttribute("aria-label")).toBe("Image précédente");
    expect(button(el, "forward").getAttribute("aria-label")).toBe("Image suivante");
    expect(speedSelect(el).getAttribute("aria-label")).toBe("Vitesse");
    button(el, "toggle").click();
    expect(button(el, "toggle").getAttribute("aria-label")).toBe("Pause FR");
  });

  it("destroy clears its timers and listeners and removes the element", async () => {
    const fake = fakeHost();
    const control = create(fake.host, { interval: 100 });
    await flush();
    button(control.element, "toggle").click();
    control.destroy();
    expect(control.element.isConnected).toBe(false);
    expect(fake.listeners.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(1000);
    expect(fake.host.setState).not.toHaveBeenCalled();
  });

  it("pauses when its element leaves the page", async () => {
    const fake = fakeHost();
    const control = create(fake.host, { interval: 100 });
    await flush();
    button(control.element, "toggle").click();
    control.element.remove();
    await vi.advanceTimersByTimeAsync(500);
    expect(fake.host.setState).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("shows the current value's label, or the raw value without labels, and follows a change from elsewhere", async () => {
    const labelled = fakeHost({ labels: ["1 Jan", "2 Jan", "3 Jan"] });
    const control = create(labelled.host);
    await flush();
    expect(valueText(control.element)).toBe("1 Jan");
    // The panel (or a host's setState) moved the key.
    labelled.host.setState({ t: "c" });
    expect(valueText(control.element)).toBe("3 Jan");
    expect(disabled(button(control.element, "forward"))).toBe(true);

    const raw = create(fakeHost({ current: "b" }).host);
    await flush();
    expect(valueText(raw.element)).toBe("b");
  });

  it("the current value is a polite live region, so a step is announced", async () => {
    const control = create(fakeHost().host);
    await flush();
    const value = control.element.querySelector<HTMLElement>("[data-playback=value]")!;
    expect(value.getAttribute("role")).toBe("status");
    expect(value.getAttribute("aria-live")).toBe("polite");
  });

  describe("the jump menu (the current value, as a control)", () => {
    const jump = (el: HTMLElement) => el.querySelector<HTMLSelectElement>('select[data-playback="jump"]')!;

    it("lists every value by its label, shows the current one, and is named for assistive tech", async () => {
      const control = create(fakeHost({ labels: ["1 Jan", "2 Jan", "3 Jan"], current: "b" }).host);
      await flush();
      const select = jump(control.element);
      expect(select).not.toBeNull();
      expect(Array.from(select.options).map((o) => o.textContent)).toEqual(["1 Jan", "2 Jan", "3 Jan"]);
      expect(select.options[select.selectedIndex]!.textContent).toBe("2 Jan");
      expect(select.getAttribute("aria-label")).toBe("Jump to");
      // The speed menu stays the first select (and keeps its own name).
      expect(speedSelect(control.element).getAttribute("aria-label")).toBe("Speed");
    });

    it("its name follows the document's locale", async () => {
      const control = create(fakeHost().host, {}, createStrings({ "maplibre-yaml.Playback.Value": "Aller à" }));
      await flush();
      expect(jump(control.element).getAttribute("aria-label")).toBe("Aller à");
    });

    it("choosing a value pauses playback and writes it through setState, then waits for its frame", async () => {
      const fake = fakeHost({ manual: true });
      const control = create(fake.host, { interval: 100 });
      fake.settle();
      await flush();
      const toggle = button(control.element, "toggle");
      toggle.click();
      expect(toggle.getAttribute("aria-label")).toBe("Pause");
      const select = jump(control.element);
      select.value = "2";
      select.dispatchEvent(new Event("change"));
      expect(fake.host.setState).toHaveBeenLastCalledWith({ t: "c" });
      expect(toggle.getAttribute("aria-label")).toBe("Play");
      // Paused: no step follows, and Play waits for the jump's frame.
      expect(disabled(toggle)).toBe(true);
      await vi.advanceTimersByTimeAsync(1000);
      expect(fake.host.setState).toHaveBeenCalledTimes(1);
      fake.settle();
      await flush();
      expect(disabled(toggle)).toBe(false);
    });

    it("follows a value written elsewhere (a step, the panel, a host's setState)", async () => {
      const fake = fakeHost();
      const control = create(fake.host);
      await flush();
      button(control.element, "forward").click();
      expect(jump(control.element).value).toBe("1");
      fake.host.setState({ t: "c" });
      expect(jump(control.element).value).toBe("2");
    });

    it("a step is announced by the live region; a jump is not announced twice (the menu already says it)", async () => {
      const fake = fakeHost({ labels: ["1 Jan", "2 Jan", "3 Jan"] });
      const control = create(fake.host);
      await flush();
      const status = control.element.querySelector<HTMLElement>("[data-playback=value]")!;
      expect(status).not.toBe(jump(control.element));
      expect(status.getAttribute("role")).toBe("status");
      button(control.element, "forward").click();
      expect(status.textContent).toBe("2 Jan");
      const select = jump(control.element);
      select.value = "0";
      select.dispatchEvent(new Event("change"));
      expect(status.textContent).toBe("");
      // The next change from elsewhere is announced again, even back to a label it showed.
      button(control.element, "forward").click();
      await flush();
      expect(status.textContent).toBe("2 Jan");
    });

    it("a value outside the list shows itself, disabled, until the list has it", async () => {
      const control = create(fakeHost({ current: "zz" }).host);
      await flush();
      const select = jump(control.element);
      expect(select.options[select.selectedIndex]!.textContent).toBe("zz");
      expect(select.options[select.selectedIndex]!.disabled).toBe(true);
    });
  });

  it("a parameter that is not a time parameter mounts nothing and warns", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const fake = fakeHost({ parameters: { t: { type: "select", values: VALUES } } });
    const control = create(fake.host);
    expect(control.element.isConnected).toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("PlaybackControl anatomy and the chrome sheet (ml-djax.10)", () => {
  // jsdom has no replaceSync: the sheet is a <style> in <head>.
  const css = () => [...document.head.querySelectorAll("style")].map((s) => s.textContent).join("");

  it("names its parts, and carries no inline style but the live region's", async () => {
    const control = create(fakeHost().host);
    await flush();
    const el = control.element;
    expect(el.dataset["part"]).toBe("root");
    expect(el.classList.contains("ml-map-params")).toBe(true);
    const part = (name: string) => el.querySelector(`[data-part="${name}"]`);
    expect(part("label")!.classList.contains("ml-map-playback-label")).toBe(true);
    expect(part("step-back")).toBe(button(el, "back"));
    expect(part("play")).toBe(button(el, "toggle"));
    expect(part("step-forward")).toBe(button(el, "forward"));
    expect(part("speed")).toBe(speedSelect(el));
    expect(part("menu")).toBe(el.querySelector("[data-playback=jump]"));
    // The menu is its row's last child: the sheet's menu rule keys on that.
    expect(el.querySelector(".ml-map-playback-row")!.lastElementChild).toBe(part("menu"));
    // The geometry is the sheet's now; the visually-hidden live region must hold without it.
    expect([...el.querySelectorAll("[style]")]).toEqual([el.querySelector("[data-playback=value]")]);
    expect(el.getAttribute("style")).toBeNull();
    // The toggle's icon is drawn once, by render().
    expect(button(el, "toggle").querySelectorAll("svg")).toHaveLength(1);
    expect(button(el, "toggle").dataset["icon"]).toBe("play");
  });

  it("adds its rules to the chrome sheet: layered, then unlayered as revert-layer", () => {
    create(fakeHost().host);
    const text = css();
    // The box it shares with the params panel.
    expect(text).toContain(".ml-map-params{background:rgba(255,255,255,0.95);");
    expect(text).toContain(":where(.nolli,[data-nolli]) .ml-map-params{font:12px/var(--nolli-type-leading-s,18px)");
    expect(text).toMatch(/@layer nolli\.base\{[^@]*\.ml-map-playback-group>\*\{margin:0;padding:0;width:29px;/);
    expect(text).toContain(".ml-map-playback-group>*:where([aria-disabled=true]){opacity:.45;cursor:default}");
    expect(text).toContain(".ml-map-playback-group>*:where([aria-disabled=true]){opacity:revert-layer;cursor:revert-layer}");
    expect(text).toContain(".ml-map-playback-row{display:revert-layer;flex-wrap:revert-layer;");
    // Every selector is one class in specificity: qualifiers sit in :where().
    expect(text).not.toMatch(/\.ml-map-playback[\w-]*(>\*)?(\+\*)?:(?!where)/);
  });

  it("the box it shares with the params panel is in the sheet once, whichever draws first", () => {
    create(fakeHost().host);
    new ParamsBuilder().build(document.createElement("div"), {
      stateSupported: true,
      toggleableLayers: [{ id: "a", label: "A", visible: true }],
    });
    create(fakeHost().host);
    const count = (needle: string) => css().split(needle).length - 1;
    expect(count(".ml-map-params-row{display:block;margin:4px 0}")).toBe(1); // the panel drew
    expect(count(".ml-map-params{background:rgba(255,255,255,0.95);")).toBe(1);
    expect(count(".ml-map-params{background:revert-layer;")).toBe(1);
    expect(count(":where(.nolli,[data-nolli]) .ml-map-params{font:12px")).toBe(1);
  });

  it("dims a disabled button through its aria-disabled, not an inline style", async () => {
    const fake = fakeHost({ manual: true });
    const control = create(fake.host);
    // Before the first frame: every button is disabled.
    expect(disabled(button(control.element, "toggle"))).toBe(true);
    expect(button(control.element, "toggle").style.opacity).toBe("");
    fake.settle();
    await flush();
    expect(disabled(button(control.element, "toggle"))).toBe(false);
    expect(disabled(button(control.element, "back"))).toBe(true); // at the first value
  });
});
