/**
 * The host resolves the chrome theme (ml-djax.7): `<ml-map>` and
 * `<ml-scrollytelling>` carry `data-theme="light|dark"` from the page's
 * `prefers-color-scheme` and follow it when it changes; `color-scheme`
 * follows only on a host that opted into the token stylesheet (`data-nolli`
 * plus nolli.css), so a page that did not opt in sees no change. Pages: chrome-look.html (a map)
 * and light-sun-story.html (a story).
 */
import { test, expect, type Page } from "@playwright/test";

async function open(page: Page, path: string, selector: string): Promise<void> {
  await page.route("**/*", (route) =>
    /^https?:\/\/(localhost|127\.0\.0\.1)[:/]/.test(route.request().url()) ? route.continue() : route.abort()
  );
  await page.goto(path, { waitUntil: "domcontentloaded" });
  await expect(page.locator(selector).first()).toHaveAttribute("data-theme", /^(light|dark)$/, { timeout: 60_000 });
}

const host = (page: Page, selector: string) =>
  page.locator(selector).first().evaluate((el: HTMLElement) => ({ theme: el.dataset.theme, scheme: el.style.colorScheme }));

for (const [name, path, selector] of [
  ["<ml-map>", "/examples/verification/chrome-look.html", "ml-map"],
  ["<ml-scrollytelling>", "/examples/verification/light-sun-story.html", "ml-scrollytelling"],
] as const) {
  test(`${name}: data-theme follows the emulated colour scheme; color-scheme untouched without the tokens`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: "light" });
    await open(page, path, selector);
    expect(await host(page, selector)).toEqual({ theme: "light", scheme: "" });

    await page.emulateMedia({ colorScheme: "dark" });
    await expect(page.locator(selector).first()).toHaveAttribute("data-theme", "dark");
    expect((await host(page, selector)).scheme).toBe("");

    await page.emulateMedia({ colorScheme: "light" });
    await expect(page.locator(selector).first()).toHaveAttribute("data-theme", "light");
  });
}

test("a data-nolli host with the token stylesheet: computed color-scheme follows data-theme; the internal chromeTheme wins", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await open(page, "/examples/verification/chrome-look.html", "ml-map");
  await page.addStyleTag({ url: "/packages/tokens/dist/nolli.css" });
  const computed = () => page.locator("ml-map").evaluate((el: HTMLElement) => ({ theme: el.dataset.theme, scheme: getComputedStyle(el).colorScheme }));

  // Without the opt-in the stylesheet does nothing to the map.
  expect((await computed()).scheme).toBe("normal");
  await page.locator("ml-map").evaluate((el) => el.setAttribute("data-nolli", ""));
  expect(await computed()).toEqual({ theme: "dark", scheme: "dark" });
  await page.emulateMedia({ colorScheme: "light" });
  await expect(page.locator("ml-map")).toHaveAttribute("data-theme", "light");
  expect(await computed()).toEqual({ theme: "light", scheme: "light" });

  // The hook a future runtime.chrome.theme sets: read whenever the theme is applied (here, the next scheme change).
  await page.locator("ml-map").evaluate((el: HTMLElement & { chromeTheme?: string }) => {
    el.chromeTheme = "dark";
  });
  // The change event is async: arm a listener on the same query (awaited, so
  // it is in place before the scheme flips), flip, then await the event. The
  // element's listener was registered first (on connect), so it has run by then.
  const flip = async (colorScheme: "light" | "dark") => {
    await page.evaluate(() => {
      (window as unknown as { __changed: Promise<void> }).__changed = new Promise<void>((resolve) =>
        matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => resolve(), { once: true })
      );
    });
    await page.emulateMedia({ colorScheme });
    await page.evaluate(() => (window as unknown as { __changed: Promise<void> }).__changed);
  };
  await flip("dark");
  expect(await computed(), "the hook holds dark whatever the preference").toEqual({ theme: "dark", scheme: "dark" });
  await flip("light");
  expect(await computed(), "still dark after the page turns light").toEqual({ theme: "dark", scheme: "dark" });
  // Never inline: the stylesheet is the only writer of color-scheme.
  expect((await host(page, "ml-map")).scheme).toBe("");
});
