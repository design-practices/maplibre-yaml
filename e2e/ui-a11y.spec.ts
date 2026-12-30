/**
 * Pre-0.12 UI review, accessibility findings — browser verification, which
 * is also the demo (examples/verification/ui-a11y/).
 *
 * @remarks
 * Each test is a finding's regression test, driven the way a reader meets
 * it: a real pointer, real keys, and `document.activeElement` read back.
 *
 * - A1 (WCAG 3.2.1/2.4.3): a hover popup with a link never takes focus from
 *   a page input the reader is typing in.
 * - A2 (1.4.13): a hover popup can be moved onto (its link clicked) and
 *   Escape dismisses it.
 * - A14: Escape closes a pinned popup, and focus goes to the map canvas
 *   rather than `<body>`.
 * - A3 (2.4.3): a playback step button that disables itself at the end
 *   keeps focus.
 * - A4 (2.4.3): dismissing the map notice (either notice) moves focus to
 *   the map canvas; Escape inside it dismisses it.
 * - A5 (1.4.3): the error card's text is at least 4.5:1 (computed here;
 *   axe-core too when it is installed).
 *
 * Runs on whichever maplibre-gl the e2e server vendors (the CI matrix covers
 * 4, 5 and 6).
 */
import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

const POPUPS = "/examples/verification/ui-a11y/popups.html";

/** Hermetic: only this server. Page errors fail the test. */
async function guard(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^https?:\/\/(localhost|127\.0\.0\.1)[:/]/.test(url) || /^(data|blob):/.test(url)) {
      return route.continue();
    }
    errors.push(`external request (suite must stay hermetic): ${url}`);
    return route.abort();
  });
  return errors;
}

/** Open the popups page; the page coordinates of each dot once it renders. */
async function openPopups(page: Page): Promise<{ hover: { x: number; y: number }; click: { x: number; y: number } }> {
  await page.goto(POPUPS, { waitUntil: "domcontentloaded" });
  const handle = await page.waitForFunction(
    () => {
      const map = (document.querySelector("ml-map") as any)?.getMap?.();
      if (!map || !map.isStyleLoaded?.() || !map.getLayer?.("hover-dot") || !map.getLayer?.("click-dot")) return null;
      const r = map.getCanvas().getBoundingClientRect();
      const at = (lngLat: [number, number], layer: string) => {
        const p = map.project(lngLat);
        return map.queryRenderedFeatures(p, { layers: [layer] }).length ? { x: r.left + p.x, y: r.top + p.y } : null;
      };
      const hover = at([-87.9, 41.88], "hover-dot");
      const click = at([-87.5, 41.88], "click-dot");
      return hover && click ? { hover, click } : null;
    },
    undefined,
    { timeout: 60_000 }
  );
  return (await handle.jsonValue())!;
}

const activeId = (page: Page) =>
  page.evaluate(() => {
    const el = document.activeElement;
    return el === document.body ? "body" : el?.id || el?.className || el?.tagName || null;
  });

test.describe("popups and the keyboard (ui-review A1, A2, A14)", () => {
  test("A1: hovering a point whose popup has a link leaves focus in the page input being typed in", async ({ page }) => {
    const errors = await guard(page);
    const { hover } = await openPopups(page);
    console.log(`[ui-a11y] maplibre-gl ${await page.evaluate(() => (document.querySelector("ml-map") as any).getMap().version)}`);
    const notes = page.locator("#notes");
    await notes.click();
    await page.keyboard.type("abc");

    await page.mouse.move(hover.x, hover.y);
    const popup = page.locator(".maplibregl-popup");
    await expect(popup).toBeVisible();
    await expect(popup.getByRole("link", { name: "Read more" })).toBeVisible();
    // MapLibre's focusAfterOpen moved focus to the link: keystrokes after the
    // hover went into the popup and were lost.
    await page.keyboard.type("def");
    expect(await activeId(page)).toBe("notes");
    await expect(notes).toHaveValue("abcdef");
    expect(errors).toEqual([]);
  });

  test("A2: the hover popup can be moved onto and its link reached; it goes when the pointer leaves; Escape dismisses it", async ({
    page,
  }) => {
    const errors = await guard(page);
    const { hover } = await openPopups(page);
    const popup = page.locator(".maplibregl-popup");
    const link = popup.getByRole("link", { name: "Read more" });

    await page.mouse.move(hover.x, hover.y);
    await expect(link).toBeVisible();
    // Off the dot and onto the link, in small steps as a hand moves.
    const box = (await link.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 12 });
    await page.waitForTimeout(600); // well past the hide grace
    await expect(link, "the hover popup vanished as the pointer moved onto it").toBeVisible();
    const hit = await link.evaluate((a) => {
      const r = a.getBoundingClientRect();
      return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === a;
    });
    expect(hit, "something covers the hover popup's link").toBe(true);

    // Leaving the popup (to empty map) dismisses it.
    const canvas = (await page.locator(".maplibregl-canvas").boundingBox())!;
    await page.mouse.move(canvas.x + canvas.width / 2, canvas.y + canvas.height - 20, { steps: 5 });
    await expect(popup).toHaveCount(0);

    // Escape dismisses it without moving the pointer (from the page input).
    await page.locator("#notes").focus();
    await page.mouse.move(hover.x, hover.y);
    await expect(popup).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(popup).toHaveCount(0);
    expect(await activeId(page)).toBe("notes");
    expect(errors).toEqual([]);
  });

  test("A14: Escape closes a pinned popup and focus returns to the map, not <body>", async ({ page }) => {
    const errors = await guard(page);
    const { click } = await openPopups(page);
    const popup = page.locator(".maplibregl-popup");

    await page.mouse.click(click.x, click.y);
    await expect(popup).toBeVisible();
    // A pinned popup takes focus (MapLibre's default): its close button.
    await expect(popup.locator(".maplibregl-popup-close-button")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(popup).toHaveCount(0);
    await expect(page.locator(".maplibregl-canvas")).toBeFocused();

    // The close button, pressed from the keyboard, also hands focus back.
    await page.mouse.click(click.x, click.y);
    await expect(popup.locator(".maplibregl-popup-close-button")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(popup).toHaveCount(0);
    await expect(page.locator(".maplibregl-canvas")).toBeFocused();
    expect(errors).toEqual([]);
  });
});

test.describe("dismissing the map notice keeps focus on the map (ui-review A4)", () => {
  /** student-errors/data-kinds.html: a map that draws and lists two problems in its notice. */
  async function openNotice(page: Page, bare: boolean) {
    const errors = await guard(page);
    // Without the catalogue chunk, <ml-map> shows the entry's BareNotice.
    if (bare) await page.route("**/chunks/messages.js*", (route) => route.abort("internetdisconnected"));
    await page.goto("/examples/verification/student-errors/data-kinds.html", { waitUntil: "domcontentloaded" });
    await page.evaluate(() => (document.getElementById("map") as any).mapReady());
    const notice = page.locator("#map .ml-map-notice");
    await expect(notice).toContainText(/csv/i);
    // The catalogue's notice has a <details>; the bare one doesn't.
    await expect(notice.locator("details")).toHaveCount(bare ? 0 : 1);
    return { errors: bare ? errors.filter((e) => !e.includes("messages.js")) : errors, notice };
  }

  for (const bare of [false, true]) {
    const which = bare ? "BareNotice (no catalogue chunk)" : "MapNotice";
    test(`A4: ${which} — the close button, from the keyboard, hands focus to the map canvas`, async ({ page }) => {
      const { errors, notice } = await openNotice(page, bare);
      const close = notice.locator("button");
      await close.focus();
      await page.keyboard.press("Enter");
      await expect(notice).toHaveCount(0);
      await expect(page.locator("#map .maplibregl-canvas"), "focus fell to <body>").toBeFocused();
      expect(errors).toEqual([]);
    });

    test(`A4: ${which} — Escape inside the notice dismisses it, focus to the map canvas`, async ({ page }) => {
      const { errors, notice } = await openNotice(page, bare);
      await notice.locator("button").focus();
      await page.keyboard.press("Escape");
      await expect(notice).toHaveCount(0);
      await expect(page.locator("#map .maplibregl-canvas")).toBeFocused();
      expect(errors).toEqual([]);
    });
  }
});

/**
 * Every text run in `selector` with its WCAG contrast ratio against the
 * nearest opaque background (the error card's backgrounds are all opaque).
 */
async function textContrast(page: Page, selector: string): Promise<Array<{ text: string; color: string; background: string; ratio: number }>> {
  return page.locator(selector).first().evaluate((root) => {
    const rgb = (css: string) => (css.match(/[\d.]+/g) ?? []).map(Number);
    const luminance = ([r, g, b]: number[]) => {
      const lin = (c: number) => ((c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
      return 0.2126 * lin(r!) + 0.7152 * lin(g!) + 0.0722 * lin(b!);
    };
    const backgroundOf = (el: Element | null): string => {
      for (; el; el = el.parentElement) {
        const bg = getComputedStyle(el).backgroundColor;
        const alpha = rgb(bg)[3];
        if (bg && bg !== "transparent" && (alpha === undefined || alpha === 1)) return bg;
      }
      return "rgb(255, 255, 255)";
    };
    const out: Array<{ text: string; color: string; background: string; ratio: number }> = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.textContent?.trim();
      const el = node.parentElement;
      if (!text || !el || el.closest("svg")) continue;
      const color = getComputedStyle(el).color;
      const background = backgroundOf(el);
      const [a, b] = [luminance(rgb(color)), luminance(rgb(background))].sort((x, y) => y - x);
      out.push({ text: text.slice(0, 40), color, background, ratio: Math.round(((a! + 0.05) / (b! + 0.05)) * 100) / 100 });
    }
    return out;
  });
}

/** axe-core's browser build, when installed (it is not a dependency of this repo). */
function axeSource(): string | undefined {
  try {
    const require = createRequire(join(process.cwd(), "package.json"));
    return readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");
  } catch {
    return undefined;
  }
}

test.describe("the error card's text meets AA contrast (ui-review A5)", () => {
  // (03-mapstyle-error.html, the other card page, imports maplibre-gl from esm.sh: not hermetic.)
  const CARDS = [
    ["a 404 style (student-errors/bad-style.html)", "/examples/verification/student-errors/bad-style.html"],
    // A schema error: the card's per-problem rows (on their own background).
    ["schema errors (student-errors/validation.html)", "/examples/verification/student-errors/validation.html"],
  ] as const;

  for (const [name, url] of CARDS) {
    test(`A5: ${name} — every text run is at least 4.5:1`, async ({ page }) => {
      const errors = await guard(page);
      await page.goto(url, { waitUntil: "domcontentloaded" });
      const card = page.locator(".ml-map-error").first();
      await expect(card).toBeVisible({ timeout: 30_000 });
      const runs = await textContrast(page, ".ml-map-error");
      expect(runs.length).toBeGreaterThan(1);
      const failing = runs.filter((r) => r.ratio < 4.5);
      expect(failing, JSON.stringify(failing, null, 1)).toEqual([]);
      expect(errors).toEqual([]);
    });
  }

  test("A5: axe color-contrast finds nothing on the error cards", async ({ page }) => {
    const axe = axeSource();
    test.skip(!axe, "axe-core is not installed in node_modules (not a dependency of this repo); the computed-contrast tests above cover the card");
    for (const [, url] of CARDS) {
      await page.goto(url, { waitUntil: "domcontentloaded" });
      await expect(page.locator(".ml-map-error").first()).toBeVisible({ timeout: 30_000 });
      await page.addScriptTag({ content: axe! });
      const violations = await page.evaluate(async () => {
        const result = await (window as any).axe.run(".ml-map-error", { runOnly: ["color-contrast"] });
        return result.violations.flatMap((v: any) => v.nodes.map((n: any) => n.failureSummary));
      });
      expect(violations, url).toEqual([]);
    }
  });
});

/** The hours of examples/verification/configs/light-sun-time.yaml, in order. */
const HOURS = ["06:00", "07:00", "08:00", "09:00", "10:00", "11:00", "12:00", "13:00", "14:00", "15:00", "16:00", "17:00", "18:00", "19:00", "20:00"];

test.describe("controls.playback keeps focus at the ends (ui-review A3)", () => {
  test("A3: stepping to the last and first value from the keyboard leaves focus on the step button, now inert", async ({
    page,
  }) => {
    const errors = await guard(page);
    await page.goto("/examples/verification/light-sun-time.html", { waitUntil: "domcontentloaded" });
    const control = page.locator(".ml-map-playback");
    const forward = control.getByRole("button", { name: "Step forward" });
    const back = control.getByRole("button", { name: "Step back" });
    const hour = () => page.evaluate(() => (document.getElementById("map") as any).getState().hour);
    await expect(forward).toBeEnabled({ timeout: 60_000 });
    expect(await hour()).toBe("09:00");

    // 09:00 → 20:00 (the last value; no loop), from the keyboard.
    await forward.focus();
    for (const h of HOURS.slice(4)) {
      await page.keyboard.press("Enter");
      await expect.poll(hour).toBe(h);
    }
    // Disabled for assistive tech and inert, but focus stays on it: a
    // `disabled` button would have dropped it to <body>.
    await expect(forward).toBeDisabled();
    await expect(forward, "focus fell off the disabled step button").toBeFocused();
    await expect(forward).toHaveAttribute("aria-disabled", "true");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(200);
    expect(await hour()).toBe("20:00");

    // Step back to 06:00, the first value.
    await back.focus();
    for (const h of HOURS.slice(0, -1).reverse()) {
      await page.keyboard.press("Enter");
      await expect.poll(hour).toBe(h);
    }
    await expect(back).toBeDisabled();
    await expect(back).toBeFocused();
    expect(errors).toEqual([]);
  });
});
