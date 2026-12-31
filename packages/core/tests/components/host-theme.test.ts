/**
 * The host resolves the chrome theme (ml-djax.7): `data-theme` always,
 * `color-scheme` only on a host that opted into the token stylesheet.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { HostTheme, resolveChromeTheme, type ChromeTheme } from "../../src/components/base-element";

/** A controllable `prefers-color-scheme: dark` media query. */
function stubColorScheme(dark: boolean) {
  const listeners = new Set<() => void>();
  const query = {
    matches: dark,
    media: "(prefers-color-scheme: dark)",
    addEventListener: (_: string, fn: () => void) => listeners.add(fn),
    removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
  };
  vi.stubGlobal("matchMedia", vi.fn(() => query));
  return {
    set(next: boolean) {
      query.matches = next;
      for (const fn of [...listeners]) fn();
    },
    listeners,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

describe("resolveChromeTheme", () => {
  it("auto follows the preference; light and dark are themselves", () => {
    expect(resolveChromeTheme("auto", false)).toBe("light");
    expect(resolveChromeTheme("auto", true)).toBe("dark");
    for (const prefersDark of [false, true]) {
      expect(resolveChromeTheme("light", prefersDark)).toBe("light");
      expect(resolveChromeTheme("dark", prefersDark)).toBe("dark");
    }
  });
});

describe("HostTheme", () => {
  const host = (attrs = "") => {
    document.body.innerHTML = `<div id="h" ${attrs}></div>`;
    return document.getElementById("h") as HTMLElement;
  };

  it("sets data-theme from prefers-color-scheme and follows its changes until disconnected", () => {
    const scheme = stubColorScheme(false);
    const el = host();
    const theme = new HostTheme(el, () => "auto");
    theme.connect();
    expect(el.dataset.theme).toBe("light");
    scheme.set(true);
    expect(el.dataset.theme).toBe("dark");
    theme.disconnect();
    expect(scheme.listeners.size).toBe(0);
    scheme.set(false);
    expect(el.dataset.theme).toBe("dark");
  });

  it("an explicit theme wins over the preference", () => {
    stubColorScheme(true);
    const el = host();
    let choice: ChromeTheme = "light";
    const theme = new HostTheme(el, () => choice);
    theme.connect();
    expect(el.dataset.theme).toBe("light");
    choice = "dark";
    expect(theme.apply()).toBe("dark");
    expect(el.dataset.theme).toBe("dark");
  });

  it("leaves color-scheme alone on a host that did not opt into the tokens (behaviour-neutral)", () => {
    stubColorScheme(true);
    const el = host();
    new HostTheme(el, () => "auto").connect();
    expect(el.style.colorScheme).toBe("");
  });

  it("sets color-scheme on a token host (data-nolli or .nolli) and removes it if the host opts out", () => {
    const scheme = stubColorScheme(true);
    for (const attrs of ["data-nolli", 'class="nolli"']) {
      scheme.set(true);
      const el = host(attrs);
      const theme = new HostTheme(el, () => "auto");
      theme.connect();
      expect(el.style.colorScheme, attrs).toBe("dark");
      scheme.set(false);
      expect(el.style.colorScheme, attrs).toBe("light");
      el.removeAttribute("data-nolli");
      el.classList.remove("nolli");
      theme.apply();
      expect(el.style.colorScheme, attrs).toBe("");
      theme.disconnect();
    }
  });

  it("never overwrites an inline color-scheme the author set", () => {
    stubColorScheme(true);
    const el = host('data-nolli style="color-scheme: light"');
    new HostTheme(el, () => "auto").connect();
    expect(el.style.colorScheme).toBe("light");
    expect(el.dataset.theme).toBe("dark");
  });

  it("without matchMedia (a server-ish window) resolves auto to light", () => {
    vi.stubGlobal("matchMedia", undefined);
    const el = host();
    new HostTheme(el, () => "auto").connect();
    expect(el.dataset.theme).toBe("light");
  });
});

describe("the elements carry it", () => {
  it("<ml-map> and <ml-scrollytelling> set data-theme on connect, and chromeTheme re-applies", async () => {
    stubColorScheme(false);
    await import("../../src/components/ml-map");
    await import("../../src/components/ml-scrollytelling");
    const { MLMap } = await import("../../src/components/ml-map");
    if (!customElements.get("ml-map")) customElements.define("ml-map", MLMap);
    document.body.innerHTML = "<ml-map></ml-map><ml-scrollytelling></ml-scrollytelling>";
    const map = document.querySelector("ml-map") as HTMLElement & { chromeTheme: ChromeTheme };
    expect(map.dataset.theme).toBe("light");
    map.chromeTheme = "dark";
    expect(map.dataset.theme).toBe("dark");
    expect(map.style.colorScheme).toBe("");
    const story = document.querySelector("ml-scrollytelling") as HTMLElement & { chromeTheme: ChromeTheme };
    if (customElements.get("ml-scrollytelling")) {
      expect(story.dataset.theme).toBe("light");
      story.chromeTheme = "dark";
      expect(story.dataset.theme).toBe("dark");
    }
  });
});
