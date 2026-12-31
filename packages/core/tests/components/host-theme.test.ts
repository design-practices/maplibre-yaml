/**
 * The host resolves the chrome theme (ml-djax.7): `data-theme="light|dark"`
 * from `prefers-color-scheme` (or the internal `chromeTheme` hook), kept
 * current by one shared listener. `color-scheme` is the token stylesheet's
 * job (packages/tokens), never set inline, so pages that did not opt in see
 * no change.
 *
 * Each test re-imports the module: the media query is module state, queried
 * once for every host.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** A controllable `prefers-color-scheme: dark` media query on the window. */
function stubColorScheme(dark: boolean) {
  const listeners = new Set<() => void>();
  const query = {
    matches: dark,
    media: "(prefers-color-scheme: dark)",
    addEventListener: (_: string, fn: () => void) => listeners.add(fn),
    removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
  };
  const matchMedia = vi.fn(() => query);
  vi.stubGlobal("matchMedia", matchMedia);
  return {
    matchMedia,
    listeners,
    set(next: boolean) {
      query.matches = next;
      for (const fn of [...listeners]) fn();
    },
  };
}

const theme = () => import("../../src/components/base-element");

beforeEach(() => {
  vi.resetModules();
});
afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

describe("applyTheme / watchTheme", () => {
  it("data-theme follows prefers-color-scheme through one shared listener, for every map and story", async () => {
    const scheme = stubColorScheme(false);
    const { watchTheme } = await theme();
    document.body.innerHTML = "<ml-map></ml-map><ml-map></ml-map><ml-scrollytelling></ml-scrollytelling><div data-theme='page'></div>";
    const hosts = [...document.querySelectorAll<HTMLElement>("ml-map, ml-scrollytelling")];
    for (const host of hosts) watchTheme(host);
    expect(hosts.map((h) => h.dataset.theme)).toEqual(["light", "light", "light"]);
    expect(scheme.matchMedia).toHaveBeenCalledTimes(1);
    expect(scheme.listeners.size).toBe(1);
    scheme.set(true);
    expect(hosts.map((h) => h.dataset.theme)).toEqual(["dark", "dark", "dark"]);
    // A page element with its own data-theme is not ours to touch.
    expect(document.querySelector<HTMLElement>("div")!.dataset.theme).toBe("page");
  });

  it("an element removed from the page is simply not found by the listener (nothing to unregister)", async () => {
    const scheme = stubColorScheme(false);
    const { watchTheme } = await theme();
    document.body.innerHTML = "<ml-map></ml-map>";
    const host = document.querySelector<HTMLElement>("ml-map")!;
    watchTheme(host);
    host.remove();
    scheme.set(true);
    expect(host.dataset.theme).toBe("light");
  });

  it("the internal chromeTheme hook wins over the preference; applyTheme re-applies after it is set", async () => {
    const scheme = stubColorScheme(true);
    const { watchTheme, applyTheme } = await theme();
    document.body.innerHTML = "<ml-map></ml-map>";
    const host = document.querySelector<HTMLElement & { chromeTheme?: "light" | "dark" }>("ml-map")!;
    host.chromeTheme = "light";
    watchTheme(host);
    expect(host.dataset.theme).toBe("light");
    scheme.set(false);
    host.chromeTheme = "dark";
    applyTheme(host);
    expect(host.dataset.theme).toBe("dark");
    host.chromeTheme = undefined;
    applyTheme(host);
    expect(host.dataset.theme).toBe("light");
  });

  it("never sets color-scheme inline, on a token host or not (the token stylesheet keys off data-theme)", async () => {
    stubColorScheme(true);
    const { watchTheme } = await theme();
    document.body.innerHTML = "<ml-map></ml-map><ml-map data-nolli></ml-map>";
    for (const host of document.querySelectorAll<HTMLElement>("ml-map")) {
      watchTheme(host);
      expect(host.dataset.theme).toBe("dark");
      expect(host.style.colorScheme).toBe("");
    }
  });

  it("without matchMedia (jsdom, a server-ish window) resolves to light and installs nothing", async () => {
    const { watchTheme } = await theme();
    expect(typeof (self as { matchMedia?: unknown }).matchMedia).not.toBe("function");
    document.body.innerHTML = "<ml-map></ml-map>";
    const host = document.querySelector<HTMLElement>("ml-map")!;
    watchTheme(host);
    expect(host.dataset.theme).toBe("light");
  });
});

describe("the elements call it on connect", () => {
  it("<ml-map> and <ml-scrollytelling> carry data-theme once connected", async () => {
    stubColorScheme(true);
    const { MLMap } = await import("../../src/components/ml-map");
    const { MLScrollytelling } = await import("../../src/components/ml-scrollytelling");
    if (!customElements.get("ml-map")) customElements.define("ml-map", MLMap);
    if (!customElements.get("ml-scrollytelling")) customElements.define("ml-scrollytelling", MLScrollytelling);
    document.body.innerHTML = "<ml-map></ml-map><ml-scrollytelling></ml-scrollytelling>";
    // customElements keeps the first definition across resetModules, so the
    // elements may be bound to an earlier module instance: assert the attribute, not the mode.
    for (const host of document.querySelectorAll<HTMLElement>("ml-map, ml-scrollytelling")) {
      expect(host.dataset.theme, host.localName).toMatch(/^(light|dark)$/);
    }
  });
});
