/**
 * The chrome sheet (ml-djax.5; the params panel .9 and .11, playback .10, the notice .12, the loading label .16): the legend's box and swatch geometry moved
 * from inline styles into one stylesheet per document (the corners keep inline styles reading --nolli-corner-gap),
 * in `@layer nolli` plus an unlayered `revert-layer` of the same properties.
 *
 * Neutrality for pages without the token stylesheet is e2e/chrome-look.spec.ts
 * (unchanged, four window sizes). This checks what the move adds:
 *
 * - one adopted sheet, however many corners and legends draw;
 * - a hostile page stylesheet (the spike's: global details, summary, div,
 *   span, * rules) changes nothing the legend or the corners compute;
 * - the override path: a page rule on a property that was never inline
 *   still applies (as before), and a rule one compound stronger than the
 *   chrome's overrides the box (inline styles never allowed that);
 * - on a token host (`data-nolli` + nolli.css) the corners sit on the 8 px
 *   grid and the legend takes the token surface, text and type;
 * - a story's pinned legend (outside any <ml-map>) still sizes its swatches.
 */
import { test, expect, type Page } from "@playwright/test";

const PAGE = "/examples/verification/chrome-look.html";
const STORY = "/examples/verification/story-layout/index.html?doc=classify";

/** `routes` go in after the local-only catch-all, so they win (Playwright tries the latest route first). */
async function open(page: Page, path = PAGE, routes?: (page: Page) => Promise<void>): Promise<void> {
  await page.route("**/*", (route) =>
    /^https?:\/\/(localhost|127\.0\.0\.1)[:/]/.test(route.request().url()) ? route.continue() : route.abort()
  );
  await routes?.(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(path, { waitUntil: "domcontentloaded" });
}

async function openMap(page: Page, routes?: (page: Page) => Promise<void>): Promise<void> {
  await open(page, PAGE, routes);
  await expect(page.locator(".maplibre-legend")).toBeVisible({ timeout: 60_000 });
  await expect(page.locator(".ml-map-params:not(.ml-map-playback)")).toBeVisible();
  await page.waitForTimeout(300);
}

/** What the legend and the corners compute. */
const read = (page: Page) =>
  page.evaluate(() => {
    const legend = document.querySelector<HTMLElement>(".maplibre-legend")!;
    const map = document.querySelector("ml-map")!.getBoundingClientRect();
    const s = getComputedStyle(legend);
    const r = legend.getBoundingClientRect();
    const swatch = legend.querySelector(".legend-symbol")!;
    const sw = getComputedStyle(swatch);
    const corner = getComputedStyle(legend.closest(".ml-map-chrome")!);
    return {
      legend: {
        background: s.backgroundColor,
        color: s.color,
        padding: s.padding,
        radius: s.borderTopLeftRadius,
        shadow: s.boxShadow,
        font: `${s.fontSize}/${s.lineHeight} ${s.fontFamily}`,
        display: s.display,
        width: Math.round(r.width),
        height: Math.round(r.height),
        fromRight: Math.round(map.right - r.right),
      },
      swatch: { w: sw.width, h: sw.height, bg: sw.backgroundColor, radius: sw.borderTopLeftRadius, display: sw.display },
      corner: { position: corner.position, gap: corner.gap, pointerEvents: corner.pointerEvents, display: corner.display },
    };
  });

test("one chrome sheet per document, adopted, holding the legend's rules; the corners stay inline, reading the gap", async ({ page }) => {
  await openMap(page);
  const sheets = await page.evaluate(() =>
    document.adoptedStyleSheets
      .map((sheet) => [...sheet.cssRules].map((r) => r.cssText).join("\n"))
      .filter((text) => text.includes(".maplibre-legend"))
  );
  expect(sheets).toHaveLength(1);
  // The sub-layer, so a theme in nolli.theme can outrank these (a layer's own rules beat its sub-layers).
  expect(sheets[0]).toContain("@layer nolli.base");
  expect(sheets[0]).toContain(".legend-symbol");
  // Constructable sheets in a real browser: no <style> fallback. (Read the
  // DOM directly: Playwright's text matcher skips <style>, so a locator with
  // hasText would count 0 whether or not the fallback fired.)
  const fallbacks = await page.evaluate(
    () => [...document.querySelectorAll("style")].filter((s) => s.textContent?.includes(".maplibre-legend")).length
  );
  expect(fallbacks).toBe(0);
  // The corners keep inline styles (entry headroom), reading --nolli-corner-gap.
  const corner = await page.locator(".ml-map-chrome-top-right").getAttribute("style");
  expect(corner).toContain("gap: var(--nolli-corner-gap,10px)");
});

test("a hostile page stylesheet changes nothing the legend or the corners compute", async ({ page }) => {
  await openMap(page);
  const clean = await read(page);
  await page.addStyleTag({ url: "/examples/verification/chrome-spike/hostile.css" });
  await page.waitForTimeout(200);
  const hostile = await read(page);
  // Positive control: the hostile sheet did load and does reach the legend
  // on a property that was never inline (`details { margin: 30px }`).
  expect(await page.locator(".maplibre-legend").evaluate((el) => getComputedStyle(el).marginTop)).toBe("30px");
  // The formerly-inline properties are shielded, as inline styles shielded them.
  expect(hostile.legend.background).toBe(clean.legend.background);
  expect(hostile.legend.padding).toBe(clean.legend.padding);
  expect(hostile.legend.radius).toBe(clean.legend.radius);
  expect(hostile.legend.shadow).toBe(clean.legend.shadow);
  expect(hostile.legend.font).toBe(clean.legend.font);
  expect(hostile.legend.color).toBe(clean.legend.color);
  // (Margins were never inline, so the hostile `details { margin }` moves the legend as it always did.)
  expect(hostile.swatch).toEqual(clean.swatch);
  expect(hostile.corner).toEqual(clean.corner);
});

test("the override path: a never-inline property still takes page CSS; a stronger rule now overrides the box", async ({ page }) => {
  await openMap(page);
  await page.addStyleTag({
    content: ".maplibre-legend { border-left: 3px solid rgb(200, 0, 0); } body .maplibre-legend { background: rgb(1, 2, 3); }",
  });
  const s = await page.locator(".maplibre-legend").evaluate((el) => {
    const c = getComputedStyle(el);
    return { border: c.borderLeft, background: c.backgroundColor };
  });
  expect(s.border).toBe("3px solid rgb(200, 0, 0)");
  expect(s.background).toBe("rgb(1, 2, 3)");
});

test("a token host (data-nolli + nolli.css): corners on the 8 px grid, the legend on the token surface, text and type", async ({ page }) => {
  await openMap(page);
  const before = await read(page);
  expect(before.legend.fromRight).toBe(10);
  expect(before.corner.gap).toBe("10px");
  // The sheet's var()s are live, so opting in after the chrome drew is enough.
  await page.addStyleTag({ url: "/packages/tokens/dist/nolli.css" });
  await page.locator("ml-map").evaluate((el) => el.setAttribute("data-nolli", ""));
  await page.waitForTimeout(100);
  const after = await read(page);
  expect(await page.locator("ml-map").getAttribute("data-nolli")).toBe("");
  expect(after.corner.gap).toBe("8px");
  expect(after.legend.fromRight).toBe(8);
  expect(after.legend.background).toBe("rgb(255, 255, 255)"); // --nolli-surface (light), opaque
  expect(after.legend.color).toBe("rgb(30, 30, 30)"); // --nolli-text (light)
  expect(after.legend.font).toMatch(/^12px\/16px system-ui/); // --nolli-type-leading-s, --nolli-font
  // What equals its token is unchanged.
  expect(after.legend.padding).toBe(before.legend.padding);
  expect(after.legend.radius).toBe(before.legend.radius);
  expect(after.legend.shadow).toBe(before.legend.shadow);
});

test("a story's pinned legend, outside any <ml-map>, still draws sized swatches from the sheet", async ({ page }) => {
  await open(page, STORY);
  const panel = page.locator(".scrolly-legend-panel");
  await expect(panel).toContainText("5–12", { timeout: 60_000 });
  const swatches = await panel.locator(".legend-symbol").evaluateAll((els) =>
    els.map((el) => {
      const s = getComputedStyle(el);
      return { w: s.width, h: s.height, bg: s.backgroundColor, display: s.display };
    })
  );
  expect(swatches.length).toBeGreaterThanOrEqual(4);
  for (const s of swatches) {
    // A flex item: inline-block computes to block, as it did inline.
    expect(s).toMatchObject({ w: "12px", h: "12px", display: "block" });
    expect(s.bg).not.toBe("rgba(0, 0, 0, 0)");
  }
});

/**
 * What the params panel and playback compute (ml-djax.9): the properties that
 * were inline, which the sheet now carries and its revert-layer half shields.
 */
const readParams = (page: Page) =>
  page.evaluate(() => {
    const panel = document.querySelector<HTMLElement>(".ml-map-params:not(.ml-map-playback)")!;
    const box = (el: Element) => {
      const s = getComputedStyle(el);
      return {
        background: s.backgroundColor,
        color: s.color,
        padding: s.padding,
        radius: s.borderTopLeftRadius,
        shadow: s.boxShadow,
        font: `${s.fontSize}/${s.lineHeight} ${s.fontWeight} ${s.fontFamily}`,
        minWidth: s.minWidth,
        boxSizing: s.boxSizing,
      };
    };
    const row = (el: Element) => {
      const s = getComputedStyle(el);
      return { display: s.display, margin: s.margin, minHeight: s.minHeight, gap: s.gap, alignItems: s.alignItems };
    };
    // A layer's row: on every maplibre-gl leg (the page's time parameter is
    // playback's, and its boolean one needs 5.6). Range and select rows are
    // the unit tests' and the computed-style comparison in the PR.
    const layer = panel.querySelector('[data-part="field"][data-kind="layer"]')!;
    const caption = getComputedStyle(layer.querySelector('[data-part="label"]')!);
    return {
      panel: box(panel),
      layerRow: row(layer),
      layerLabel: { display: caption.display, weight: caption.fontWeight },
      playback: box(document.querySelector(".ml-map-playback")!),
    };
  });

test("the params panel: its anatomy and rules in the one sheet (ml-djax.9)", async ({ page }) => {
  await openMap(page);
  const panel = page.locator(".ml-map-params:not(.ml-map-playback)");
  await expect(panel).toHaveAttribute("data-part", "root");
  expect(await panel.getAttribute("style")).toBeNull();
  // A layer's visibility row is its own kind (ml-djax.11), and keeps its class.
  expect(await panel.locator('.ml-map-params-layer[data-part="field"][data-kind="layer"]').count()).toBeGreaterThan(0);
  expect(await panel.locator('.ml-map-params-layer:not([data-kind="layer"])').count()).toBe(0);
  const sheets = await page.evaluate(() =>
    document.adoptedStyleSheets
      .map((sheet) => [...sheet.cssRules].map((r) => r.cssText).join("\n"))
      .filter((text) => text.includes(".ml-map-params-row"))
  );
  expect(sheets).toHaveLength(1);
  expect(sheets[0]).toContain(".maplibre-legend"); // the legend's sheet, not a second one
  expect(sheets[0]).toContain(".ml-map-playback-row"); // and playback's (ml-djax.10)
});

test("a hostile page stylesheet changes none of the params panel's formerly-inline properties", async ({ page }) => {
  await openMap(page);
  const clean = await readParams(page);
  await page.addStyleTag({ url: "/examples/verification/chrome-spike/hostile.css" });
  // Bare element rules aimed at what was inline on the panel and its rows
  // (hostile.css has none for <label>, and none on these <div> properties).
  await page.addStyleTag({
    content:
      "label { display: inline; margin: 9px; min-height: 0; gap: 0; } div { padding: 0; background: red; min-width: 0; border-radius: 0; }",
  });
  await page.waitForTimeout(200);
  const hostile = await readParams(page);
  // Positive control: the hostile `span { margin }` reaches a layer row's caption, a property never inline.
  expect(
    await page
      .locator('[data-kind="layer"] [data-part="label"]')
      .first()
      .evaluate((el) => getComputedStyle(el).marginTop)
  ).toBe("10px");
  // A layer row is a checkbox row (ml-djax.11: its own kind, the same rule as a boolean parameter's).
  expect(clean.layerRow).toMatchObject({ display: "flex", minHeight: "24px", alignItems: "center", gap: "6px" });
  // A checkbox caption had no style of its own (it was plain text), and still has none.
  expect(clean.layerLabel.weight).toBe("400");
  expect(hostile.panel).toEqual(clean.panel);
  expect(hostile.layerRow).toEqual(clean.layerRow);
  expect(hostile.layerLabel).toEqual(clean.layerLabel);
  // Playback's box is shielded as the panel's is; its min-width was never its own, so `div { min-width }` reaches it, as on main.
  expect({ ...hostile.playback, minWidth: "" }).toEqual({ ...clean.playback, minWidth: "" });
});

/**
 * The declared-absence notice (ml-djax.11): what the panel shows in place of
 * controls the runtime cannot drive. It draws only below maplibre-gl 5.6, so
 * on every leg the page gets maplibre-gl without `setGlobalStateProperty`
 * (a wrapper module re-exporting the real one), and the panel takes that path.
 */
async function openWithoutState(page: Page): Promise<void> {
  await openMap(page, async (p) => {
    await p.route("**/vendor/maplibre-gl.esm.js", (route) =>
      route.fulfill({
        contentType: "text/javascript",
        body:
          'import m from "/vendor/maplibre-gl.esm.js?with-state"; delete m.Map.prototype.setGlobalStateProperty;' +
          ' export * from "/vendor/maplibre-gl.esm.js?with-state"; export default m;',
      })
    );
  });
  await expect(page.locator('.ml-map-params [data-part="notice"]')).toBeVisible();
}

/** What was inline on the notice before ml-djax.9 moved it to the sheet. */
const readNotice = (page: Page) =>
  page.locator('.ml-map-params [data-part="notice"]').evaluate((el) => {
    const s = getComputedStyle(el);
    return { maxWidth: s.maxWidth, color: s.color };
  });

test("the declared-absence notice: a part of its own, shielded from a hostile page (ml-djax.11)", async ({ page }) => {
  await openWithoutState(page);
  const notice = page.locator('.ml-map-params [data-part="notice"]');
  await expect(notice).toHaveCount(1);
  await expect(notice).toHaveClass("ml-map-params-notice");
  expect(await notice.getAttribute("style")).toBeNull();
  const clean = await readNotice(page);
  expect(clean).toEqual({ maxWidth: "200px", color: "rgb(102, 102, 102)" });
  await page.addStyleTag({ url: "/examples/verification/chrome-spike/hostile.css" });
  await page.addStyleTag({ content: "div { max-width: 10px; color: red; letter-spacing: 3px; }" });
  await page.waitForTimeout(200);
  // Positive control: a property that was never inline still reaches it.
  expect(await notice.evaluate((el) => getComputedStyle(el).letterSpacing)).toBe("3px");
  expect(await readNotice(page)).toEqual(clean);
  // The override path: a rule one compound stronger restyles it.
  await page.addStyleTag({ content: "body [data-part=notice] { color: rgb(1, 2, 3); }" });
  expect((await readNotice(page)).color).toBe("rgb(1, 2, 3)");
});

test("the override path reaches the params panel: a rule one compound stronger restyles its box and rows", async ({ page }) => {
  await openMap(page);
  await page.addStyleTag({
    content:
      "body .ml-map-params { background: rgb(1, 2, 3); } body .ml-map-params-row { margin: 7px 0; } body .ml-map-params-label { font-weight: 300; }",
  });
  const s = await readParams(page);
  expect(s.panel.background).toBe("rgb(1, 2, 3)");
  expect(s.layerRow.margin).toBe("7px 0px");
  expect(s.layerLabel.weight).toBe("300");
  // Playback wears the same class and shares the box (ml-djax.10), so the same rule reaches it.
  expect(s.playback.background).toBe("rgb(1, 2, 3)");
});

test("a token host: the params panel and playback take the token surface, text and type", async ({ page }) => {
  await openMap(page);
  const before = await readParams(page);
  await page.addStyleTag({ url: "/packages/tokens/dist/nolli.css" });
  await page.locator("ml-map").evaluate((el) => el.setAttribute("data-nolli", ""));
  await page.waitForTimeout(100);
  const after = await readParams(page);
  expect(after.panel.background).toBe("rgb(255, 255, 255)"); // --nolli-surface (light), opaque
  expect(after.panel.color).toBe("rgb(30, 30, 30)"); // --nolli-text (light)
  expect(after.panel.font).toMatch(/^12px\/16px 400 system-ui/); // --nolli-type-leading-s, --nolli-font
  expect(after.panel.padding).toBe(before.panel.padding);
  expect(after.panel.radius).toBe(before.panel.radius);
  expect(after.panel.shadow).toBe(before.panel.shadow);
  expect(after.layerRow).toEqual(before.layerRow); // no token rule touches the rows
  // Playback's box is the panel's (ml-djax.10): the same tokens, the rest unchanged.
  expect(after.playback).toEqual({ ...before.playback, background: after.panel.background, color: after.panel.color, font: after.panel.font });
});

/**
 * What playback's parts compute (ml-djax.10): the properties that were
 * inline on its caption, row, button group, buttons and menus, which the
 * sheet now carries and its revert-layer half shields. Playback draws on
 * every maplibre-gl leg (a time parameter drives source URLs, not state).
 */
const readPlayback = (page: Page) =>
  page.evaluate(() => {
    const root = document.querySelector<HTMLElement>(".ml-map-playback")!;
    const pick = (el: Element, props: string[]) => {
      const s = getComputedStyle(el);
      return Object.fromEntries(props.map((p) => [p, s.getPropertyValue(p)]));
    };
    const part = (name: string) => root.querySelector(`[data-part="${name}"]`)!;
    const button = ["margin", "padding", "width", "height", "display", "place-items", "border-left", "border-right",
      "border-radius", "background-color", "color", "cursor", "opacity"];
    return {
      label: pick(part("label"), ["font-weight", "margin"]),
      row: pick(root.querySelector(".ml-map-playback-row")!, ["display", "flex-wrap", "align-items", "gap", "margin"]),
      group: pick(root.querySelector(".ml-map-playback-group")!, ["display", "flex", "background-color", "border-radius", "box-shadow"]),
      buttons: ["step-back", "play", "step-forward"].map((name) => pick(part(name), button)),
      speed: pick(part("speed"), ["margin"]),
      menu: pick(part("menu"), ["margin", "flex", "min-width", "max-width", "font-variant-numeric"]),
    };
  });

test("playback: its anatomy, and no inline style but the live region's (ml-djax.10)", async ({ page }) => {
  await openMap(page);
  const root = page.locator(".ml-map-playback");
  await expect(root).toHaveAttribute("data-part", "root");
  // The corner's own inline styles (pointer-events, overflow) stay; the box is the sheet's.
  expect(await root.getAttribute("style")).not.toMatch(/padding|background|radius|shadow|font/);
  for (const name of ["label", "step-back", "play", "step-forward", "speed", "menu"]) {
    await expect(root.locator(`[data-part="${name}"]`)).toHaveCount(1);
  }
  expect(await root.locator("[style]").evaluateAll((els) => els.map((el) => el.getAttribute("data-playback")))).toEqual(["value"]);
  const s = await readPlayback(page);
  // What the inline styles drew (chrome-look.spec.ts checks the look at four sizes).
  expect(s.buttons.map((b) => b["height"])).toEqual(["29px", "29px", "29px"]);
  expect(s.buttons.map((b) => b["border-radius"])).toEqual(["4px 0px 0px 4px", "0px", "0px 4px 4px 0px"]);
  expect(s.buttons.map((b) => b["border-left"]!.startsWith("1px solid"))).toEqual([false, true, true]);
  expect(s.menu["flex"]).toBe("1 1 auto");
  // A disabled button is dimmed by the sheet now, not an inline style: jump to the first value, where step-back is off.
  await root.locator('[data-part="menu"]').selectOption({ index: 0 });
  await expect(root.locator('[data-part="step-back"]')).toHaveAttribute("aria-disabled", "true");
  await expect(root.locator('[data-part="play"]')).toHaveAttribute("aria-disabled", "false");
  const looks = await root
    .locator('[data-part="step-back"], [data-part="play"]')
    .evaluateAll((els) => els.map((el) => [getComputedStyle(el).opacity, getComputedStyle(el).cursor]));
  expect(looks).toEqual([
    ["0.45", "default"],
    ["1", "pointer"],
  ]);
});

test("bare page rules change none of playback's formerly-inline properties", async ({ page }) => {
  await openMap(page);
  const clean = await readPlayback(page);
  // Bare element rules on exactly what was inline on playback's parts.
  // hostile.css is left out here: its `button { min-width; min-height }`
  // were never inline and size the buttons on main too (the computed-style
  // comparison in the PR covers it). An enabled button's opacity was never
  // inline either (only a disabled one's 0.45), so it is not set here.
  await page.addStyleTag({
    content:
      "button { margin: 5px; padding: 9px; width: 50px; height: 50px; display: block; place-items: start;" +
      " border: 4px solid red; border-radius: 9px; background: red; color: red; cursor: wait; outline-offset: 7px; }" +
      " select { margin: 7px; flex: none; min-width: 90px; max-width: 30px; font-variant-numeric: normal; }" +
      " div { display: grid; flex-wrap: nowrap; align-items: end; gap: 20px; margin: 9px; font-weight: 100; }" +
      " span { display: block; flex: 1 1 0%; background: red; border-radius: 0; box-shadow: none; margin: 10px; }",
  });
  await page.waitForTimeout(200);
  const hostile = await readPlayback(page);
  // Positive controls: properties that were never inline still reach, as on main.
  expect(
    await page.locator('.ml-map-playback [data-part="play"]').evaluate((el) => getComputedStyle(el).outlineOffset)
  ).toBe("7px");
  expect(
    await page.locator(".ml-map-playback-group").evaluate((el) => getComputedStyle(el).marginTop)
  ).toBe("10px");
  // The middle button never had a radius of its own (only the ends did), so the page's reaches it, as on main.
  expect(hostile.buttons[1]!["border-radius"]).toBe("9px");
  const middleRadius = (s: typeof clean) => ({
    ...s,
    buttons: s.buttons.map((b, i) => (i === 1 ? { ...b, "border-radius": "" } : b)),
  });
  expect(middleRadius(hostile)).toEqual(middleRadius(clean));
});

test("the override path reaches playback: a rule one compound stronger restyles its parts", async ({ page }) => {
  await openMap(page);
  await page.addStyleTag({
    content:
      "body .ml-map-playback-group > * { width: 40px; } body .ml-map-playback-label { font-weight: 300; }" +
      " body .ml-map-playback-row { gap: 12px; }",
  });
  const s = await readPlayback(page);
  expect(s.buttons.map((b) => b["width"])).toEqual(["40px", "40px", "40px"]);
  expect(s.label["font-weight"]).toBe("300");
  expect(s.row["gap"]).toBe("12px");
});

/**
 * What the map notice's parts compute (ml-djax.12): the properties that were
 * inline on its root, title, disclosure, list, items and dismiss button,
 * which the sheet now carries and its revert-layer half shields.
 * chrome-look.html's notice is one missing data file: one item, open details.
 */
const NOTICE_PROPS = {
  root: ["position", "top", "left", "transform", "z-index", "box-sizing", "width", "max-width", "max-height", "overflow",
    "padding", "background-color", "color", "border", "border-radius", "box-shadow", "font", "text-align", "overflow-wrap"],
  title: ["display", "margin-bottom"],
  details: ["font-size", "line-height"],
  summary: ["cursor", "opacity"],
  list: ["margin", "padding-left"],
  item: ["margin"],
  dismiss: ["position", "top", "right", "width", "height", "border", "border-radius", "background-color", "color", "font", "cursor"],
};
const readNoticeParts = (page: Page) =>
  page.evaluate((props) => {
    const root = document.querySelector<HTMLElement>('.ml-map-notice[data-part="root"]')!;
    const pick = (el: Element, names: string[]) => {
      const s = getComputedStyle(el);
      return Object.fromEntries(names.map((p) => [p, s.getPropertyValue(p)]));
    };
    return Object.fromEntries(
      Object.entries(props).map(([part, names]) => [part, pick(part === "root" ? root : root.querySelector(`[data-part="${part}"]`)!, names)])
    );
  }, NOTICE_PROPS);

async function openNotice(page: Page): Promise<void> {
  await openMap(page);
  await expect(page.locator('.ml-map-notice [data-part="item"]')).toHaveCount(1);
  // Its placement follows ResizeObservers: let it settle.
  await page.waitForTimeout(300);
}

test("the notice: its anatomy, in the legend's sheet, with no inline style but its placement (ml-djax.12)", async ({ page }) => {
  await openNotice(page);
  const root = page.locator(".ml-map-notice");
  await expect(root).toHaveAttribute("data-part", "root");
  await expect(root).toHaveAttribute("data-kind", "failure");
  for (const name of ["title", "details", "summary", "list", "item", "dismiss"]) {
    await expect(root.locator(`[data-part="${name}"]`)).toHaveCount(1);
  }
  // Only the placement the notice computes (place()) is inline: custom properties, no geometry.
  expect(await root.getAttribute("style") ?? "").not.toMatch(/(^|;\s*)(?!--)[a-z-]+:/);
  // The code spans inside a line are the entry's (appendMessage, shared with the bare notice): they stay inline.
  expect(await root.locator("[style]").evaluateAll((els) => [...new Set(els.map((el) => el.tagName))])).toEqual(["CODE"]);
  // One sheet: the notice's rules (messages chunk) join the legend's (extras chunk); each chunk's copy of the sheet module shares it.
  const sheets = await page.evaluate(() =>
    document.adoptedStyleSheets
      .map((sheet) => [...sheet.cssRules].map((r) => r.cssText).join("\n"))
      .filter((text) => text.includes(".ml-map-notice-dismiss"))
  );
  expect(sheets).toHaveLength(1);
  expect(sheets[0]).toContain(".maplibre-legend");
  expect(sheets[0]).toContain(".ml-map-playback-row");
  const s = await readNoticeParts(page);
  // What the inline styles drew, for a mouse (chrome-look.spec.ts checks the look at four sizes).
  expect(s.root).toMatchObject({ padding: "8px 32px 8px 12px", "background-color": "rgb(255, 251, 235)", "border-radius": "4px", "z-index": "2" });
  expect(s.dismiss).toMatchObject({ width: "24px", height: "24px", top: "4px", right: "4px" });
});

test("the notice on a touch screen: the 44 px close target (ml-djax.12)", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  await openNotice(page);
  expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(true);
  const s = await readNoticeParts(page);
  expect(s.root["padding"]).toBe("8px 44px 8px 12px");
  expect(s.dismiss).toMatchObject({ width: "44px", height: "44px", top: "0px", right: "0px" });
  await context.close();
});

test("bare page rules change none of the notice's formerly-inline properties", async ({ page }) => {
  await openNotice(page);
  const clean = await readNoticeParts(page);
  // Bare element rules on exactly what was inline on the notice's parts. hostile.css is left out here: its
  // `button { min-width; min-height }` were never inline and size the dismiss button on main too (the
  // computed-style comparison in the PR, with hostile.css, covers it). The root is a div, as the map container
  // is, and the notice's placement reads the map's size, so the div rule leaves size and position alone.
  await page.addStyleTag({
    content:
      "div { padding: 0; background: red; color: red; border: 5px dotted blue; border-radius: 0; box-shadow: none;" +
      " font: 20px/3 serif; text-align: right; overflow-wrap: normal; box-sizing: content-box; max-height: none; z-index: 9; letter-spacing: 3px; }" +
      " strong { display: inline; margin-bottom: 9px; } details { font-size: 22px; line-height: 2; } summary { cursor: wait; opacity: 0.3; }" +
      " ul { margin: 9px; padding-left: 40px; } li { margin: 9px; }" +
      " button { position: static; top: 9px; right: 9px; width: 9px; height: 9px; border: 3px solid red; border-radius: 0;" +
      " background: red; color: blue; font: 30px serif; cursor: wait; }",
  });
  await page.waitForTimeout(200);
  // Positive control: a property that was never inline still reaches the notice, as on main.
  expect(await page.locator(".ml-map-notice").evaluate((el) => getComputedStyle(el).letterSpacing)).toBe("3px");
  expect(await readNoticeParts(page)).toEqual(clean);
});

test("the override path reaches the notice: a rule one compound stronger restyles its parts", async ({ page }) => {
  await openNotice(page);
  await page.addStyleTag({
    content:
      "body .ml-map-notice { background: rgb(1, 2, 3); } body .ml-map-notice-title { margin-bottom: 7px; }" +
      " body .ml-map-notice-dismiss { width: 30px; }",
  });
  const s = await readNoticeParts(page);
  expect(s.root["background-color"]).toBe("rgb(1, 2, 3)");
  expect(s.title["margin-bottom"]).toBe("7px");
  expect(s.dismiss["width"]).toBe("30px");
});

test("a token host: the notice takes the token type and keeps its amber", async ({ page }) => {
  await openNotice(page);
  const before = await readNoticeParts(page);
  await page.addStyleTag({ url: "/packages/tokens/dist/nolli.css" });
  await page.locator("ml-map").evaluate((el) => el.setAttribute("data-nolli", ""));
  await page.waitForTimeout(100);
  const after = await readNoticeParts(page);
  expect(after.root["font"]).toMatch(/^12px \/ 16px system-ui/); // --nolli-type-leading-s, --nolli-font
  expect({ ...after.root, font: "", top: "", left: "", "max-width": "" }).toEqual({ ...before.root, font: "", top: "", left: "", "max-width": "" });
  expect(after.dismiss).toEqual(before.dismiss);
});

/**
 * The loading label (ml-djax.16): "Loading map…" moved from inline styles
 * into the sheet. It is the one piece of chrome the entry draws, so the
 * entry's sheet must be the one the chunks' chrome adds to. The page holds the
 * basemap style until the test releases it, so the label stays up.
 */
const LOADING_PROPS = ["position", "top", "left", "transform", "z-index", "padding", "border-radius", "background-color",
  "color", "font", "pointer-events", "white-space"];
const readLoading = (page: Page) =>
  page.locator(".ml-map-loading").evaluate((el, props) => {
    const s = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    const map = el.parentElement!.getBoundingClientRect();
    return {
      ...Object.fromEntries(props.map((p) => [p, s.getPropertyValue(p)])),
      // Centred on the map, whatever the page's rules.
      // `|| 0`: Math.round gives -0 for a centre a hair left of the map's, and toEqual tells -0 from 0.
      centre: [Math.round(r.x + r.width / 2 - map.x - map.width / 2) || 0, Math.round(r.y + r.height / 2 - map.y - map.height / 2) || 0],
    };
  }, LOADING_PROPS);

/** Open chrome-look.html with its basemap style held; returns the release. */
async function openLoading(page: Page): Promise<() => void> {
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  await open(page, PAGE, (p) =>
    p.route("**/examples/verification/configs/local-style.json", async (route) => {
      await held;
      await route.continue();
    })
  );
  await expect(page.locator(".ml-map-loading")).toBeVisible({ timeout: 20_000 });
  return release;
}

test("the loading label: one part, no inline style, its rules in the one sheet the chunks share (ml-djax.16)", async ({ page }) => {
  const release = await openLoading(page);
  const label = page.locator(".ml-map-loading");
  await expect(label).toHaveAttribute("data-part", "root");
  await expect(label).toHaveAttribute("role", "status");
  expect(await label.getAttribute("style")).toBeNull();
  // What the inline style drew (chrome-look.spec.ts checks the rest of the chrome at four sizes).
  expect(await readLoading(page)).toMatchObject({
    position: "absolute", "z-index": "4", padding: "4px 10px", "border-radius": "999px",
    "background-color": "rgba(255, 255, 255, 0.85)", color: "rgb(75, 85, 99)", "pointer-events": "none", centre: [0, 0],
  });
  release();
  await expect(page.locator(".maplibre-legend")).toBeVisible({ timeout: 60_000 });
  await expect(label).toHaveCount(0);
  // The entry adopted the sheet first; the chunks (linked to the entry's sheet module) added to the same sheet.
  const sheets = await page.evaluate(() =>
    document.adoptedStyleSheets
      .map((sheet) => [...sheet.cssRules].map((r) => r.cssText).join("\n"))
      .filter((text) => text.includes(".ml-map-loading") || text.includes(".maplibre-legend"))
  );
  expect(sheets).toHaveLength(1);
  expect(sheets[0]).toContain(".ml-map-loading");
  expect(sheets[0]).toContain(".maplibre-legend");
});

test("a hostile page stylesheet and bare page rules change none of the loading label's formerly-inline properties", async ({ page }) => {
  await openLoading(page);
  const clean = await readLoading(page);
  await page.addStyleTag({ url: "/examples/verification/chrome-spike/hostile.css" });
  // Bare element rules on exactly what was inline. The label is a div, as the map container and its
  // ancestors are, and it is centred on the container: so the div rule's padding is 0 (the ancestors'
  // own), which leaves their box alone while still differing from the label's 4px 10px.
  await page.addStyleTag({
    content:
      "div { position: static; top: 3px; left: 3px; transform: rotate(3deg); z-index: 9; padding: 0; border-radius: 0;" +
      " background: red; color: red; font: 20px/3 serif; pointer-events: auto; white-space: normal; opacity: 0.5; }",
  });
  await page.waitForTimeout(200);
  // Positive control: a property that was never inline still reaches it, as on main (opacity: it moves nothing).
  expect(await page.locator(".ml-map-loading").evaluate((el) => getComputedStyle(el).opacity)).toBe("0.5");
  expect(await readLoading(page)).toEqual(clean);
});

test("the override path reaches the loading label: a stronger rule restyles it, and the documented hook hides it", async ({ page }) => {
  await openLoading(page);
  await page.addStyleTag({ content: "body .ml-map-loading { background: rgb(1, 2, 3); border-radius: 4px; }" });
  const s = await readLoading(page);
  expect(s["background-color"]).toBe("rgb(1, 2, 3)");
  expect(s["border-radius"]).toBe("4px");
  // elements.mdx: a page with its own loading UI hides it.
  await page.addStyleTag({ content: "ml-map .ml-map-loading { display: none; }" });
  await expect(page.locator(".ml-map-loading")).toBeHidden();
});

test("a token host: the loading label takes the muted text, the surface and the font, and keeps its size", async ({ page }) => {
  await openLoading(page);
  const before = await readLoading(page);
  await page.addStyleTag({ url: "/packages/tokens/dist/nolli.css" });
  await page.locator("ml-map").evaluate((el) => el.setAttribute("data-nolli", ""));
  await page.waitForTimeout(100);
  const after = await readLoading(page);
  expect(after.color).toBe("rgb(96, 96, 96)"); // --nolli-text-muted (light)
  expect(after["background-color"]).toBe("rgb(255, 255, 255)"); // --nolli-surface (light), opaque
  expect(after.font).toMatch(/^13px \/ 18\.2px system-ui, -apple-system, "Segoe UI"/); // --nolli-font; 13 px kept
  expect({ ...after, color: "", "background-color": "", font: "" }).toEqual({ ...before, color: "", "background-color": "", font: "" });
});
