/**
 * The host resolves the chrome theme (ml-djax.7): `<ml-map>` and
 * `<ml-scrollytelling>` carry `data-theme="light|dark"` from the page's
 * `prefers-color-scheme`, follow it when it changes, and set `color-scheme`
 * only on a host that opted into the token stylesheet (`data-nolli`), so a
 * page that did not opt in sees no change. Pages: chrome-look.html (a map)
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

test("<ml-map> with data-nolli: color-scheme follows the resolved theme too; an explicit chromeTheme wins", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await open(page, "/examples/verification/chrome-look.html", "ml-map");
  await page.locator("ml-map").evaluate((el: HTMLElement & { chromeTheme: string }) => {
    el.setAttribute("data-nolli", "");
    el.chromeTheme = "auto"; // re-apply now that the host opted in
  });
  expect(await host(page, "ml-map")).toEqual({ theme: "dark", scheme: "dark" });
  await page.emulateMedia({ colorScheme: "light" });
  await expect(page.locator("ml-map")).toHaveAttribute("data-theme", "light");
  expect((await host(page, "ml-map")).scheme).toBe("light");
  await page.locator("ml-map").evaluate((el: HTMLElement & { chromeTheme: string }) => {
    el.chromeTheme = "dark";
  });
  expect(await host(page, "ml-map")).toEqual({ theme: "dark", scheme: "dark" });
});
