/**
 * Chrome design system spike (ml-djax.2): the legend in the light DOM on
 * @layer nolli + @scope with data-part/data-state attributes and the
 * --nolli-* tokens, under a hostile page stylesheet, in both themes over
 * three basemaps; MapLibre's controls skinned on the grid.
 * examples/verification/chrome-spike/index.html is the demo.
 *
 * @remarks
 * Opt-in: `CHROME_SPIKE=1 pnpm verify:browser e2e/chrome-spike.spec.ts`.
 * The spike is a measurement, not a shipped behaviour, so it stays out of
 * the default run (and the hour-long maplibre-gl matrix). It reads the
 * tokens from packages/tokens/dist/tokens.resolved.json and asserts:
 *
 * - the legend's computed background and text are the tokens' surface and
 *   text in both modes (over every basemap);
 * - the hostile `summary`/`button`/`*`/`details` rules change nothing about
 *   the toggle's computed size (the unlayered scoped revert-layer reset),
 *   and, for the record, DO deform it when that reset is off;
 * - MapLibre's zoom-in button is 32 × 32 and 8 px from the map's corner;
 * - every interactive target in the map is at least 24 × 24;
 * - the focus-visible ring is at least 2 px and at 3:1 against the surface,
 *   on our toggle and on MapLibre's button;
 * - reduced motion zeroes every transition the chrome names;
 * - the author slot (the @scope lower bound) keeps the page's styling.
 *
 * Screenshots land in examples/verification/chrome-spike/screenshots/ so
 * the PR carries what the measurements describe.
 */
import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

test.skip(!process.env.CHROME_SPIKE, "spike: set CHROME_SPIKE=1 to run");

const PAGE = "/examples/verification/chrome-spike/index.html";
const SHOTS = join(process.cwd(), "examples/verification/chrome-spike/screenshots");
const VIEWPORT = { width: 800, height: 680 };

type Resolved = Record<string, { type: string; value: unknown; css: string }>;
const tokens = JSON.parse(readFileSync(join(process.cwd(), "packages/tokens/dist/tokens.resolved.json"), "utf8")) as Resolved;
const hex = (path: string): string => (tokens[path]!.value as { hex: string }).hex;
const px = (path: string): number => (tokens[path]!.value as { value: number }).value;

/** `#rrggbb` → the `rgb(r, g, b)` getComputedStyle serialises. */
const rgb = (h: string): string => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  return `rgb(${r}, ${g}, ${b})`;
};
const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const luminance = (color: string): number => {
  const m = /rgba?\((\d+), (\d+), (\d+)/.exec(color) ?? /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color);
  if (!m) throw new Error(`unparsed colour ${color}`);
  const [r, g, b] = [m[1]!, m[2]!, m[3]!].map((v) => (v.length === 2 && color.startsWith("#") ? parseInt(v, 16) : Number(v)) / 255);
  return 0.2126 * lin(r!) + 0.7152 * lin(g!) + 0.0722 * lin(b!);
};
const contrast = (a: string, b: string): number => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (hi! + 0.05) / (lo! + 0.05);
};

type Box = { left: number; top: number; right: number; bottom: number; width: number; height: number };

interface Options {
  theme?: "light" | "dark";
  basemap?: "light" | "dark" | "imagery";
  hostile?: boolean;
  reset?: boolean;
  /** The page defines maplibre-theme's variables (--ml-c-bg-1 …). */
  mltheme?: boolean;
}

async function open(page: Page, o: Options = {}): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("**/*", (route) =>
    /^https?:\/\/(localhost|127\.0\.0\.1)[:/]/.test(route.request().url()) ? route.continue() : route.abort()
  );
  const q = new URLSearchParams();
  if (o.theme) q.set("theme", o.theme);
  if (o.basemap) q.set("basemap", o.basemap);
  if (o.hostile) q.set("hostile", "1");
  if (o.reset === false) q.set("reset", "off");
  if (o.mltheme) q.set("mltheme", "1");
  await page.setViewportSize(VIEWPORT);
  await page.goto(`${PAGE}?${q}`, { waitUntil: "domcontentloaded" });
  await expect(page.locator('[data-part="root"]:not([slot])')).toBeVisible({ timeout: 60_000 });
  // The classify breaks arrive after the first draw; wait for the steps group.
  await expect(page.locator('[data-part="group-heading"][data-kind="steps"]')).toBeVisible();
  await expect(page.locator(".maplibregl-ctrl-zoom-in")).toBeVisible();
  await page.waitForTimeout(400);
  return errors;
}

/** Everything the assertions read, from the page. */
function measure(page: Page) {
  return page.evaluate(() => {
    const box = (el: Element | null): Box | null => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
    };
    const map = document.querySelector("ml-map")!;
    const root = map.querySelector<HTMLElement>('[data-part="root"]:not([slot])')!;
    const toggle = root.querySelector<HTMLElement>('[data-part="toggle"]')!;
    const zoomIn = map.querySelector<HTMLElement>(".maplibregl-ctrl-zoom-in")!;
    const group = zoomIn.closest<HTMLElement>(".maplibregl-ctrl-group")!;
    const slot = map.querySelector<HTMLElement>("[slot]")!;
    const cs = (el: Element) => getComputedStyle(el);
    const t = cs(toggle);
    const r = cs(root);
    // An input's target is its <label> row when it has one (the params panel's
    // 13 px native checkboxes sit in full-width clickable labels).
    const targets = [...map.querySelectorAll<HTMLElement>("button, summary, [role=button], input, select")]
      .filter((el) => el.offsetParent !== null || el.getClientRects().length > 0)
      .map((el) => el.closest<HTMLElement>("label") ?? el)
      .map((el) => ({
        name: el.getAttribute("aria-label") || el.className || el.tagName,
        // The spike governs the legend and MapLibre's controls; the params
        // panel has no parts yet, so its targets are measured, not enforced.
        inSpike: Boolean(el.closest('[data-part="root"], .maplibregl-ctrl')),
        ...box(el)!,
      }));
    return {
      map: box(map)!,
      root: {
        background: r.backgroundColor,
        color: r.color,
        radius: r.borderTopLeftRadius,
        shadow: r.boxShadow,
        padding: `${r.paddingTop} ${r.paddingLeft}`,
        fontSize: r.fontSize,
        lineHeight: r.lineHeight,
        fontFamily: r.fontFamily,
        state: root.dataset.state,
        box: box(root)!,
      },
      toggle: {
        box: box(toggle)!,
        padding: t.padding,
        fontSize: t.fontSize,
        background: t.backgroundColor,
        listStyle: t.listStyleType,
        minHeight: t.minHeight,
        boxSizing: t.boxSizing,
        textTransform: t.textTransform,
        chevronTransition: cs(toggle.querySelector("span[aria-hidden]")!).transitionDuration,
      },
      kinds: [...root.querySelectorAll<HTMLElement>("[data-kind]")].map((el) => el.dataset.kind!),
      parts: [...root.querySelectorAll<HTMLElement>("[data-part]")].map((el) => el.dataset.part!),
      zoomIn: { box: box(zoomIn)!, transition: cs(zoomIn).transitionDuration, background: cs(zoomIn).backgroundColor },
      group: { box: box(group)!, background: cs(group).backgroundColor, radius: cs(group).borderTopLeftRadius, shadow: cs(group).boxShadow },
      scale: { box: box(map.querySelector(".maplibregl-ctrl-scale")), background: cs(map.querySelector(".maplibregl-ctrl-scale")!).backgroundColor },
      slot: { font: cs(slot).fontFamily, background: cs(slot).backgroundColor, padding: cs(slot).paddingTop, box: box(slot)! },
      outside: (() => {
        const el = document.getElementById("outside")!;
        const s = cs(el);
        return { cursor: s.cursor, fontWeight: s.fontWeight, minHeight: s.minHeight, outline: s.outlineStyle, font: s.fontFamily };
      })(),
      targets,
      swatches: [...root.querySelectorAll<HTMLElement>('[data-part="swatch"]')].map((el) => ({
        kind: el.closest<HTMLElement>("[data-kind]")?.dataset.kind,
        background: cs(el).backgroundColor,
        width: el.getBoundingClientRect().width,
      })),
    };
  });
}

const THEMES = ["light", "dark"] as const;
const BASEMAPS = ["light", "dark", "imagery"] as const;

for (const theme of THEMES) {
  for (const basemap of BASEMAPS) {
    test(`${theme} theme over the ${basemap} basemap: the legend draws from the tokens, MapLibre's controls sit on the grid`, async ({ page }) => {
      const errors = await open(page, { theme, basemap });
      const m = await measure(page);
      await page.screenshot({ path: join(SHOTS, `${theme}-${basemap}.png`) });

      // Legend: background and text are the semantic tokens for this mode.
      expect(m.root.background).toBe(rgb(hex(`semantic.color.surface.${theme}`)));
      expect(m.root.color).toBe(rgb(hex(`semantic.color.text.${theme}`)));
      expect(m.root.radius).toBe(`${px("component.panel-radius")}px`);
      expect(m.root.shadow).toBe("rgba(0, 0, 0, 0.1) 0px 0px 0px 2px");
      expect(m.root.padding).toBe(`${px("component.panel-padding.block")}px ${px("component.panel-padding.inline")}px`);
      expect(m.root.fontSize).toBe(`${px("primitive.type.size.s")}px`);
      expect(m.root.lineHeight).toBe(`${px("primitive.type.leading.s")}px`);
      expect(m.root.state).toBe("open");

      // The anatomy is there: the four kinds, the parts the brainstorm names.
      expect(new Set(m.kinds)).toEqual(new Set(["authored", "steps", "graduated", "categories"]));
      for (const part of ["toggle", "title", "group", "group-heading", "item", "swatch", "label", "range"]) {
        expect(m.parts, `part ${part}`).toContain(part);
      }
      // Swatches keep their class colours (now via --nolli-swatch-color), graduated ones their sizes.
      for (const s of m.swatches) expect(s.background).not.toBe("rgba(0, 0, 0, 0)");
      const graduated = m.swatches.filter((s) => s.kind === "graduated").map((s) => s.width);
      expect(graduated.length).toBeGreaterThanOrEqual(3);
      expect(new Set(graduated).size).toBeGreaterThan(1);

      // MapLibre's zoom-in: 32 × 32, 8 px from the corner, on our surface.
      expect(m.zoomIn.box.width).toBeCloseTo(px("component.control-size"), 0);
      expect(m.zoomIn.box.height).toBeCloseTo(px("component.control-size"), 0);
      expect(m.map.right - m.group.box.right).toBeCloseTo(px("component.corner-gap"), 0);
      expect(m.group.box.top - m.map.top).toBeCloseTo(px("component.corner-gap"), 0);
      expect(m.group.background).toBe(rgb(hex(`semantic.color.surface.${theme}`)));
      expect(m.group.radius).toBe(`${px("component.panel-radius")}px`);
      expect(m.scale.background).toBe(rgb(hex(`semantic.color.surface.${theme}`)));

      // WCAG 2.5.8: every interactive target at least 24 × 24.
      const min = px("component.control-hit-area");
      expect(m.targets.filter((t) => t.inSpike).length).toBeGreaterThanOrEqual(4); // toggle, zoom ×2, compass, …
      for (const t of m.targets) {
        if (!t.inSpike) continue;
        expect(t.width, `${t.name} width`).toBeGreaterThanOrEqual(min - 0.5);
        expect(t.height, `${t.name} height`).toBeGreaterThanOrEqual(min - 0.5);
      }
      const outside = m.targets.filter((t) => !t.inSpike && (t.width < min || t.height < min));
      if (outside.length && theme === "light" && basemap === "light") {
        console.log(
          `[chrome-spike] targets under ${min}px outside the spike's surfaces (today's chrome, for the findings): ` +
            outside.map((t) => `${t.name} ${t.width.toFixed(0)}x${t.height.toFixed(0)}`).join(", ")
        );
      }

      // The author slot keeps the page's styling: the scope's lower bound held.
      expect(m.slot.font).toMatch(/Georgia/);
      expect(m.slot.background).toBe("rgb(255, 248, 220)");
      // Nothing leaked out: a page span with data-part="toggle" outside the map is a plain span.
      expect(m.outside).toEqual({ cursor: "auto", fontWeight: "400", minHeight: "auto", outline: "none", font: m.outside.font });

      expect(errors).toEqual([]);
    });
  }
}

test("focus-visible rings: at least 2 px, at 3:1 against the surface, on the toggle and on MapLibre's button, in both modes", async ({ page }) => {
  for (const theme of THEMES) {
    await open(page, { theme });
    const surface = hex(`semantic.color.surface.${theme}`);
    // Keyboard focus → focus-visible.
    await page.locator('ml-map [data-part="toggle"]').focus();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    const toggle = await page.locator('ml-map [data-part="toggle"]').evaluate((el) => {
      const s = getComputedStyle(el);
      return { focused: document.activeElement === el, visible: el.matches(":focus-visible"), width: s.outlineWidth, color: s.outlineColor, style: s.outlineStyle };
    });
    expect(toggle.focused, `${theme}: toggle focused`).toBe(true);
    expect(toggle.visible, `${theme}: focus-visible`).toBe(true);
    expect(parseFloat(toggle.width), `${theme}: ring width`).toBeGreaterThanOrEqual(px("semantic.focus-ring-width"));
    expect(toggle.style).toBe("solid");
    expect(toggle.color).toBe(rgb(hex(`semantic.color.focus.${theme}`)));
    expect(contrast(toggle.color, surface), `${theme}: ring vs surface`).toBeGreaterThanOrEqual(3);

    await page.locator(".maplibregl-ctrl-zoom-in").focus();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    const button = await page.locator(".maplibregl-ctrl-zoom-in").evaluate((el) => ({
      focused: document.activeElement === el,
      visible: el.matches(":focus-visible"),
      shadow: getComputedStyle(el).boxShadow,
    }));
    expect(button.focused && button.visible, `${theme}: button focus-visible`).toBe(true);
    // inset ring: "rgb(r, g, b) 0px 0px 0px 2px inset"
    const ring = /^(rgba?\([^)]+\)) 0px 0px 0px (\d+)px inset$/.exec(button.shadow);
    expect(ring, `${theme}: inset ring ${button.shadow}`).not.toBeNull();
    expect(Number(ring![2])).toBeGreaterThanOrEqual(px("semantic.focus-ring-width"));
    expect(contrast(ring![1]!, surface)).toBeGreaterThanOrEqual(3);
  }
});

test("a hostile page stylesheet (global button, summary, *, details, div, span rules) changes nothing the user sees; without the revert-layer reset it would", async ({ page }) => {
  await open(page, { theme: "light" });
  const clean = await measure(page);
  await page.screenshot({ path: join(SHOTS, "light-light-clean.png") });

  await open(page, { theme: "light", hostile: true });
  const hostile = await measure(page);
  await page.screenshot({ path: join(SHOTS, "light-light-hostile.png") });

  // The toggle: same size, padding, type, background, no marker, no uppercase.
  expect(hostile.toggle.box.width).toBeCloseTo(clean.toggle.box.width, 0);
  expect(hostile.toggle.box.height).toBeCloseTo(clean.toggle.box.height, 0);
  expect(hostile.toggle.padding).toBe(clean.toggle.padding);
  expect(hostile.toggle.fontSize).toBe(clean.toggle.fontSize);
  expect(hostile.toggle.background).toBe(clean.toggle.background);
  expect(hostile.toggle.listStyle).toBe("none");
  expect(hostile.toggle.textTransform).toBe("none");
  expect(hostile.toggle.boxSizing).toBe("border-box");
  // The panel: same box, same look, system font (the hostile `*` font did not reach it).
  expect(hostile.root.box.width).toBeCloseTo(clean.root.box.width, 0);
  expect(hostile.root.box.height).toBeCloseTo(clean.root.box.height, 0);
  expect(hostile.root.padding).toBe(clean.root.padding);
  expect(hostile.root.background).toBe(clean.root.background);
  expect(hostile.root.fontFamily).toBe(clean.root.fontFamily);
  expect(hostile.root.fontFamily).not.toMatch(/Comic Sans/);
  // MapLibre's button under the hostile `button` rule: still 32 × 32, still ours.
  expect(hostile.zoomIn.box.width).toBeCloseTo(32, 0);
  expect(hostile.zoomIn.box.height).toBeCloseTo(32, 0);
  expect(hostile.zoomIn.background).toBe(clean.zoomIn.background);
  expect(hostile.group.box.width).toBeCloseTo(clean.group.box.width, 0);
  // Swatches: the hostile `span { display: block; margin }` did not move them.
  expect(hostile.swatches.map((s) => s.width)).toEqual(clean.swatches.map((s) => s.width));
  // The author slot keeps the page's own styling (its class rule outranks the
  // hostile `*`): our scoped reset never reached it, data-part="root" and all.
  expect(hostile.slot.font).toMatch(/Georgia/);
  expect(hostile.slot.padding).toBe(clean.slot.padding);
  expect(hostile.slot.background).toBe(clean.slot.background);

  // For the record: with the unlayered reset off, the hostile sheet wins (layered rules lose to any unlayered one).
  await open(page, { theme: "light", hostile: true, reset: false });
  const leaked = await measure(page);
  await page.screenshot({ path: join(SHOTS, "light-light-hostile-no-reset.png") });
  expect(leaked.toggle.box.height).toBeGreaterThan(clean.toggle.box.height + 20);
  expect(leaked.toggle.fontSize).toBe("24px");
  // Since ml-djax.5 core's own chrome sheet reverts the legend box's properties (font among them)
  // whatever the page does, so the hostile `*` font no longer reaches the panel even with this page's reset off.
  expect(leaked.root.fontFamily).toBe(clean.root.fontFamily);
  console.log(
    `[chrome-spike] hostile leak without the reset: toggle ${clean.toggle.box.width.toFixed(0)}x${clean.toggle.box.height.toFixed(0)} → ` +
      `${leaked.toggle.box.width.toFixed(0)}x${leaked.toggle.box.height.toFixed(0)}; panel ${clean.root.box.width.toFixed(0)}x${clean.root.box.height.toFixed(0)} → ` +
      `${leaked.root.box.width.toFixed(0)}x${leaked.root.box.height.toFixed(0)}`
  );
});

test("reduced motion zeroes every transition the chrome and the skin name", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page, { theme: "light" });
  const m = await measure(page);
  expect(m.toggle.chevronTransition).toBe("0s");
  expect(m.zoomIn.transition).toBe("0s");
  const durations = await page.locator("ml-map").evaluate((el) => {
    const s = getComputedStyle(el);
    return [s.getPropertyValue("--nolli-duration-quick").trim(), s.getPropertyValue("--nolli-duration-move").trim()];
  });
  expect(durations).toEqual(["0ms", "0ms"]);

  await page.emulateMedia({ reducedMotion: "no-preference" });
  await open(page, { theme: "light" });
  const motion = await measure(page);
  expect(motion.toggle.chevronTransition).toBe(`${px("primitive.duration.quick") / 1000}s`);
});

test("a page that defines maplibre-theme's variables keeps its theme: the skin defers (stock 29 px buttons), the legend's surface reads --ml-c-bg-1", async ({ page }) => {
  await open(page, { theme: "light", mltheme: true });
  const m = await measure(page);
  await page.screenshot({ path: join(SHOTS, "light-light-maplibre-theme.png") });
  // MapLibre's stock control CSS is back: 29 px buttons, 10 px from the corner.
  expect(m.zoomIn.box.height).toBeCloseTo(29, 0);
  expect(m.map.right - m.group.box.right).toBeCloseTo(10, 0);
  // The legend bridges to the page's theme variable (--nolli-surface: var(--ml-c-bg-1, …)).
  expect(m.root.background).toBe("rgb(253, 246, 227)");
  // MapLibre's stock control group (white) is what "defers" means: the page's
  // real maplibre-theme stylesheet, not ours, would restyle it.
  expect(m.group.background).toBe("rgb(255, 255, 255)");
  expect(m.group.radius).toBe("4px");
});

test("data-state follows the disclosure: open → collapsed → open", async ({ page }) => {
  await open(page, { theme: "light" });
  const root = page.locator('[data-part="root"]:not([slot])');
  await expect(root).toHaveAttribute("data-state", "open");
  await root.locator('[data-part="toggle"]').click();
  await expect(root).toHaveAttribute("data-state", "collapsed");
  await expect(root).not.toHaveAttribute("open");
  await root.locator('[data-part="toggle"]').click();
  await expect(root).toHaveAttribute("data-state", "open");
});
