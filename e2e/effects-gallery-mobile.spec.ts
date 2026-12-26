/**
 * The effects gallery on a phone (ml-06fe) — browser verification under
 * mobile emulation: a 390×844 viewport at DPR 3, mobile, touch.
 *
 * @remarks
 * The maintainer's report: on an iPhone, the gallery's Watercolour look
 * loaded slowly and the tab crashed and reloaded while panning — iOS
 * killing it past its shared JS+GPU memory budget. Measured here before the
 * fix (e2e/gl-ledger.ts): all six looks mounted at load, twelve live WebGL
 * contexts, an estimated 296 MB of GPU memory (361 MB after a few pans of
 * Watercolour), drawing buffers 170 MB of it, the screen passes' frame
 * targets 41 MB, the building meshes 29–54 MB. After: no map at load, one
 * look's map at a time (3–24 MB each at rest, maps at DPR 2), Watercolour
 * with its exported pane after six pans 78–104 MB in two live contexts.
 * Since the gallery's exported pane was retired (each look is one live map;
 * the classics keep theirs), the phone never holds more than ONE live
 * context: every look 1 at rest, and Watercolour after six pans 1 (53–70
 * MB), where it was 2 (78–103 MB) with the exported pane tapped open.
 *
 * What only a real page proves:
 *
 *  1. scrolled top to bottom and back twice, with each look's badge reached
 *     and Watercolour panned by touch: never more than one live WebGL
 *     context (the look's live map: the gallery has no exported pane), no
 *     context left live on a canvas the page dropped, the GL objects and
 *     the JS heap of the second round no larger than the first (nothing
 *     leaks across mount/unmount), no crash, no error;
 *  2. a lost WebGL context comes back: the live map redraws with its
 *     effects, its screen passes and its shadows;
 *  3. the library's budgets on the hermetic Watercolour at DPR 3: the
 *     screen passes' targets and the shadow mask at DPR 2, and detaching the
 *     effects — twice, re-attached between — deletes every GL object the
 *     effects created and ends the mesh workers;
 *  4. the tile-mesh caches' byte budget (ml-9jwu) on the hermetic
 *     Watercolour (fills, extrusions) and Night (lines, extrusions), panned:
 *     every effect's cache within it, and a fill or line cache's count
 *     exactly the GPU buffers its meshes hold.
 *
 * Numbers are logged (`[ml-06fe]`, `[ml-9jwu]` lines) for the record. The memory figures
 * are the ledger's estimates (a floor; see e2e/gl-ledger.ts), on
 * SwiftShader, not an iPhone: the maintainer confirms on the device.
 */
import { test, expect, type CDPSession, type Page, type Route } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { installGlLedger, readGlLedger, jsHeap, mb, type GlLedgerReading } from "./gl-ledger";

const ROOT = process.cwd();
const DIST = join(ROOT, "docs", "dist");
const PORT = Number(process.env.VERIFY_PORT ?? 4174);
const ORIGIN = `http://localhost:${PORT}`;
const VENDOR_MAJOR = Number(JSON.parse(readFileSync(join(ROOT, "node_modules/maplibre-gl/package.json"), "utf8")).version.split(".")[0]);
const LOOKS = ["gridrunner", "night", "night-kodachrome", "watercolour", "ink", "isometric"];

const TILEJSON = {
  tilejson: "3.0.0",
  tiles: [`${ORIGIN}/examples/gallery/fixtures/omt/{z}/{x}/{y}.pbf`],
  minzoom: 13,
  maxzoom: 14,
  bounds: [-74.035, 40.695, -73.985, 40.735],
};

test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
test.describe.configure({ mode: "serial" });

/** Route every request (the docs page's OpenFreeMap tiles and glyphs answered locally); collect errors and crashes. */
async function guard(page: Page): Promise<{ errors: string[] }> {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("crash", () => errors.push("the page crashed"));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(`console: ${m.text()}`);
  });
  await page.route("**/*", async (route: Route) => {
    const url = new URL(route.request().url());
    const cors = { "access-control-allow-origin": "*" };
    if (/^(localhost|127\.0\.0\.1)$/.test(url.hostname) || /^(data|blob):/.test(url.protocol)) return route.continue();
    if (url.href === "https://tiles.openfreemap.org/planet") {
      return route.fulfill({ status: 200, headers: cors, contentType: "application/json", body: JSON.stringify(TILEJSON) });
    }
    if (url.origin === "https://tiles.openfreemap.org" && url.pathname.startsWith("/fonts/")) {
      return route.fulfill({ status: 200, headers: { ...cors, "content-type": "application/x-protobuf" }, body: Buffer.alloc(0) });
    }
    errors.push(`external request (suite must stay hermetic): ${url.href}`);
    return route.abort();
  });
  await page.addInitScript(installGlLedger);
  return { errors };
}

const section = (name: string) => `section.classic[data-classic="${name}"]`;

/** One finger dragged across an element (CDP touch events, as a phone sends them). */
async function touchPan(page: Page, cdp: CDPSession, selector: string, dx: number, dy: number): Promise<void> {
  const box = (await page.locator(selector).boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
  for (let i = 1; i <= 8; i++) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x + (dx * i) / 8, y: y + (dy * i) / 8 }] });
    await page.waitForTimeout(16);
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}

/** Watch the ledger while the page scrolls: the most live contexts seen, and any orphaned. */
function tracker() {
  const seen = { maxLive: 0, orphaned: 0, readings: 0 };
  return {
    seen,
    note(r: GlLedgerReading) {
      seen.maxLive = Math.max(seen.maxLive, r.contextsLive);
      seen.orphaned = Math.max(seen.orphaned, r.contextsOrphaned);
      seen.readings++;
    },
  };
}

/** The live map of a look, idle: one repaint, then its next idle (or 30 s). */
const settle = (page: Page, sel: string) =>
  page.evaluate(
    (s) =>
      new Promise<void>((resolve) => {
        const map = (document.querySelector(s) as any).__maps.live;
        map.once("idle", () => resolve());
        map.triggerRepaint();
        setTimeout(resolve, 30_000);
      }),
    sel
  );

const sum = (o: Record<string, number>) => Object.values(o).reduce((a, b) => a + b, 0);

test.describe("the built effects gallery page on a phone", () => {
  test.skip(VENDOR_MAJOR < 5, "the looks' effects need maplibre-gl 5+");
  test.setTimeout(480_000);

  test("1. scrolled top to bottom and back twice, Watercolour panned: at most one live context, nothing leaks, no crash", async ({ page }) => {
    expect(
      existsSync(join(DIST, "examples", "effects-gallery", "index.html")),
      "docs/dist/examples/effects-gallery/index.html is missing — build the docs first (pnpm --filter @maplibre-yaml/docs build)"
    ).toBe(true);
    const { errors } = await guard(page);
    const cdp = await page.context().newCDPSession(page);
    await page.goto("/examples/effects-gallery/", { waitUntil: "domcontentloaded" });
    // Nothing mounts all at once: at load, at most one look's map.
    await page.waitForTimeout(2000);
    const t = tracker();
    const atLoad = await readGlLedger(page);
    t.note(atLoad);
    expect(atLoad.contextsCreated, "maps mounted at load").toBeLessThanOrEqual(1);

    const rounds: Array<{ objects: number; bytes: number; heap: number; workers: number; watercolourOnMs: number }> = [];
    for (let round = 0; round < 2; round++) {
      // Down: every look, centred in turn, mounts and runs its effect.
      for (const name of LOOKS) {
        const started = Date.now();
        await page.locator(section(name)).evaluate((el) => el.scrollIntoView({ block: "center" }));
        await page.waitForFunction((sel) => document.querySelector(sel)?.getAttribute("data-ready") === "true", section(name), { timeout: 120_000 });
        await expect(page.locator(`${section(name)} [data-fx-status]`)).toHaveAttribute("data-state", "on", { timeout: 120_000 });
        const onMs = Date.now() - started;
        const r = await readGlLedger(page);
        t.note(r);
        console.log(`[ml-06fe] round ${round + 1}, ${name}: effect on ${onMs} ms after scrolling to it; ${r.contextsLive} live context(s), GPU est. ${mb(r.bytes.total)}`);
        expect(r.contextsLive, `${name}: one look's live map`).toBeLessThanOrEqual(1);
        // The other looks are destroyed: badges paused, no maps.
        const others = await page.evaluate(
          (n) => [...document.querySelectorAll<HTMLElement>("section.classic")].filter((s) => s.dataset.classic !== n && (s.dataset.ready || (s as any).__maps)).map((s) => s.dataset.classic),
          name
        );
        expect(others, `${name}: no other look has maps`).toEqual([]);
        if (name !== "watercolour") continue;

        // Watercolour: one live map and nothing to tap open (no exported pane); pan it by touch.
        await expect(page.locator(`${section(name)} [data-show-exported]`)).toHaveCount(0);
        const before = await page.evaluate((sel) => (document.querySelector(sel) as any).__maps.live.getCenter().toArray(), section(name));
        for (let i = 0; i < 6; i++) {
          await touchPan(page, cdp, `${section(name)} [data-pane="live"]`, i % 2 ? 110 : -110, 70);
          t.note(await readGlLedger(page));
        }
        await settle(page, section(name));
        const after = await page.evaluate((sel) => {
          const { live, exported } = (document.querySelector(sel) as any).__maps;
          return { live: live.getCenter().toArray(), exported };
        }, section(name));
        expect(after.live, "the touch pans moved the map").not.toEqual(before);
        expect(after.exported, "no exported map").toBeNull();
        const panned = await readGlLedger(page);
        t.note(panned);
        expect(panned.contextsLive, "Watercolour: the live map only").toBe(1);
        const heap = await jsHeap(cdp);
        rounds.push({
          objects: sum(panned.objects),
          bytes: panned.bytes.total,
          heap: heap.used,
          workers: page.workers().length,
          watercolourOnMs: onMs,
        });
        console.log(
          `[ml-06fe] round ${round + 1}: Watercolour effect on ${onMs} ms after scrolling to it; ` +
            `${panned.contextsLive} live contexts (${panned.perContext.filter((c) => !c.lost).map((c) => `${c.width}x${c.height}`).join(", ")}), ` +
            `GPU est. ${mb(panned.bytes.total)} (drawing buffers ${mb(panned.bytes.drawingBuffers)}, textures ${mb(panned.bytes.textures)}, buffers ${mb(panned.bytes.buffers)}), ` +
            `${sum(panned.objects)} GL objects, JS heap ${mb(heap.used)}, ${page.workers().length} workers; by allocator: ` +
            Object.entries(panned.bySite)
              .sort((x, y) => y[1] - x[1])
              .slice(0, 5)
              .map(([k, v]) => `${k} ${mb(v)}`)
              .join(", ")
        );
      }
      // Up again, past every look to the top.
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      const H = await page.evaluate(() => document.documentElement.scrollHeight);
      for (let y = H; y >= 0; y -= 500) {
        await page.evaluate((yy) => window.scrollTo(0, yy), y);
        await page.waitForTimeout(250);
        t.note(await readGlLedger(page));
      }
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.waitForTimeout(1000);
    }

    expect(t.seen.maxLive, "never more than one live WebGL context").toBeLessThanOrEqual(1);
    expect(t.seen.orphaned, "no context left live on a dropped canvas").toBe(0);
    // Every destroyed map's context was released (lost), not left for the GC.
    const end = await readGlLedger(page);
    expect(end.contextsCreated - end.contextsLive, "released contexts").toBe(end.perContext.filter((c) => c.lost).length);
    // Nothing grows from one round to the next.
    const [a, b] = rounds as [(typeof rounds)[0], (typeof rounds)[0]];
    expect(b.objects, "GL objects, round 2 vs round 1").toBeLessThanOrEqual(a.objects * 1.25 + 50);
    expect(b.bytes, "GPU bytes, round 2 vs round 1").toBeLessThanOrEqual(a.bytes * 1.25);
    expect(b.heap, "JS heap, round 2 vs round 1").toBeLessThanOrEqual(a.heap + 12 * 2 ** 20);
    expect(b.heap, "JS heap bounded").toBeLessThan(80 * 2 ** 20);
    expect(b.workers, "workers").toBeLessThanOrEqual(a.workers);
    console.log(
      `[ml-06fe] whole run: ${end.contextsCreated} contexts created, at most ${t.seen.maxLive} live at once over ${t.seen.readings} readings; ` +
        `${end.contextsLive} live at the top of the page`
    );
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("2. a lost WebGL context comes back: the live map redraws with its effects, screen passes and shadows", async ({ page }) => {
    const { errors } = await guard(page);
    await page.goto("/examples/effects-gallery/", { waitUntil: "domcontentloaded" });
    await page.locator(section("watercolour")).evaluate((el) => el.scrollIntoView({ block: "center" }));
    await expect(page.locator(`${section("watercolour")} [data-fx-status]`)).toHaveAttribute("data-state", "on", { timeout: 120_000 });
    // Every custom layer the effects own: the layer effects' (`buildings::fx-…`)
    // and the scene's (`::fx-screen-…`, `::fx-shadows`).
    const custom = () =>
      page.evaluate((sel) => {
        const map = (document.querySelector(sel) as any).__maps.live;
        // custom layers are not serialized by getStyle(): the layer order has them
        return (map.getLayersOrder() as string[]).filter((id: string) => id.includes("::fx-"));
      }, section("watercolour"));
    // the screen passes and the shadows are lazy chunks: they may land after the badge
    await expect
      .poll(async () => {
        const ids = await custom();
        return ids.some((id: string) => id.startsWith("::fx-screen")) && ids.some((id: string) => id.startsWith("::fx-shadows"));
      }, { timeout: 60_000 })
      .toBe(true);
    const layers = await custom();
    // While the context is lost the map has no style: maplibre-gl destroys it
    // on the loss (5's getLayersOrder throws on the null style until the
    // restore) and rebuilds it from its serialization on the restore, without
    // the custom layers. So the layers are read once MapLibre's
    // `webglcontextrestored` has fired — not mid-loss, which would either
    // throw (5) or read the pre-loss order — and the rebuilt style must be
    // missing them: what the poll then sees, the effects put back.
    const atRestore = await page.evaluate(
      (sel) =>
        new Promise<string[]>((resolve) => {
          const map = (document.querySelector(sel) as any).__maps.live;
          const ext = map.painter.context.gl.getExtension("WEBGL_lose_context");
          map.once("webglcontextrestored", () => resolve((map.getLayersOrder() as string[]).filter((id: string) => id.includes("::fx-"))));
          ext.loseContext();
          setTimeout(() => ext.restoreContext(), 500);
        }),
      section("watercolour")
    );
    expect(atRestore, "the style MapLibre rebuilt on the restore has none of the effects' custom layers").toEqual([]);
    await expect.poll(async () => (await custom()).sort(), { timeout: 60_000 }).toEqual([...layers].sort());
    await settle(page, section("watercolour"));
    const r = await readGlLedger(page);
    expect(r.contextsLive).toBe(1);
    const active = await page.evaluate((sel) => ((document.querySelector(sel) as any).__effects?.() ?? []).map((e: any) => e.active), section("watercolour"));
    expect(active.length).toBeGreaterThan(0);
    expect(active.every(Boolean)).toBe(true);
    expect(errors, errors.join("\n")).toEqual([]);
  });
});

test.describe("the library's budgets on the hermetic Watercolour at DPR 3", () => {
  test.skip(VENDOR_MAJOR < 5, "the looks' effects need maplibre-gl 5+");
  test.setTimeout(240_000);

  test("3. screen targets and the shadow mask at DPR 2; detach deletes every GL object the effects made and ends the mesh workers, twice", async ({ page }) => {
    const { errors } = await guard(page);
    const cdp = await page.context().newCDPSession(page);
    const started = Date.now();
    await page.goto("/examples/verification/looks/index.html?look=watercolour", { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => (window as any).__look?.ready === true, undefined, { timeout: 120_000 });
    await page.evaluate(() => (window as any).__look.whenEffectsReady());
    const readyMs = Date.now() - started;
    await page.evaluate(() => (window as any).__look.idle());

    const budgets = await page.evaluate(() => {
      const L = (window as any).__look;
      const sc = L.scene();
      const facade = L.effects().find((e: any) => e.type === "watercolour-facade");
      return {
        pixelRatio: L.map.getPixelRatio(),
        canvas: [L.map.getCanvas().width, L.map.getCanvas().height],
        screen: sc.screen.map((s: any) => [s.stats.width, s.stats.height, s.stats.targetWidth, s.stats.targetHeight]),
        mask: [sc.shadows.stats.maskW, sc.shadows.stats.maskH],
        mesh: { builds: facade.handle.stats.builds, buildMs: Math.round(facade.handle.stats.buildMs), meshBytes: facade.handle.stats.meshBytes, triangles: facade.handle.stats.triangles },
      };
    });
    expect(budgets.pixelRatio).toBe(3);
    const [w, h] = budgets.canvas as [number, number];
    const want = [Math.round((w * 2) / 3), Math.round((h * 2) / 3)];
    expect(budgets.screen).toEqual([[w, h, ...want]]);
    expect(budgets.mask).toEqual(want);
    const attached = await readGlLedger(page);
    const fxObjects = () => readGlLedger(page).then((r) => r.objectsByOwner["effects"] ?? {});
    const first = sum(attached.objectsByOwner["effects"] ?? {});
    expect(first).toBeGreaterThan(0);
    const fxBytes = attached.byOwner["effects"] ?? 0;
    console.log(
      `[ml-06fe] hermetic Watercolour ${w}x${h}: effects ready ${readyMs} ms; screen targets ${want.join("x")}, shadow mask ${budgets.mask.join("x")}; ` +
        `buildings ${budgets.mesh.builds} tiles meshed in ${budgets.mesh.buildMs} ms of worker time, ${budgets.mesh.triangles} triangles, ${mb(budgets.mesh.meshBytes)}; ` +
        `GPU est. ${mb(attached.bytes.total)} (effects ${mb(fxBytes)}, drawing buffer ${mb(attached.bytes.drawingBuffers)}); ` +
        `JS heap ${mb((await jsHeap(cdp)).used)}; ${page.workers().length} workers`
    );
    for (let cycle = 0; cycle < 2; cycle++) {
      await page.evaluate(() => {
        const L = (window as any).__look;
        for (const e of L.effects()) e.detach();
        L.scene()?.detach();
        L.map.triggerRepaint();
      });
      await page.evaluate(() => (window as any).__look.idle());
      expect(await fxObjects(), `cycle ${cycle + 1}: the effects' GL objects after detach`).toEqual({});
      await expect.poll(() => page.workers().length, { message: "the mesh workers end with the last detach" }).toBe(1);
      if (cycle === 1) break;
      // Attach again through the public API, the way a host would.
      await page.evaluate(async () => {
        const L = (window as any).__look;
        const fx = await import("/packages/effects/dist/register.browser.js" as string);
        const refs = L.doc.layers.filter((l: any) => l.effect).map((l: any) => ({ layerId: l.id, effect: l.effect }));
        fx.attachEffects(L.map, refs);
        fx.attachScene(L.map, { lighting: L.doc.lighting, screen: L.doc.screen });
        await Promise.all(fx.getAttachedEffects(L.map).map((e: any) => e.handle?.ready()));
        await fx.getAttachedScene(L.map)?.ready();
        await L.idle();
      });
      const again = sum(await fxObjects());
      expect(again, "re-attached: about what the first attach made").toBeGreaterThan(first * 0.5);
      expect(again).toBeLessThanOrEqual(first * 1.5);
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });
});

// ml-9jwu: the fills and lines backends' caches carry the extrusions one's
// byte budget. Panned over the fixture, every effect's cache stays within
// MESH_CACHE_BYTES, and what a fill or line mesh counts is exactly the GPU
// buffers it holds (the ledger's bytes at its upload) — the budget weighs
// what a phone pays for. The eviction itself is pinned in
// packages/effects/tests/memory-budget.test.ts.
test.describe("the tile-mesh caches' byte budget on the hermetic looks at DPR 3", () => {
  test.skip(VENDOR_MAJOR < 5, "the looks' effects need maplibre-gl 5+");
  test.setTimeout(240_000);

  for (const look of ["watercolour", "night"]) {
    test(`4. ${look}: panned, every effect's tile-mesh cache (fills, lines, extrusions) is within its byte budget and counts the GPU buffers it holds`, async ({ page }) => {
      const MESH_CACHE_BYTES = 48 * 1024 * 1024;
      const { errors } = await guard(page);
      await page.goto(`/examples/verification/looks/index.html?look=${look}`, { waitUntil: "domcontentloaded" });
      await page.waitForFunction(() => (window as any).__look?.ready === true, undefined, { timeout: 120_000 });
      await page.evaluate(() => (window as any).__look.whenEffectsReady());
      // A pan around the fixture (lower Manhattan) and back: tiles come and go
      for (const [dx, dy] of [[0, 0], [-0.006, 0.004], [0.004, 0.008], [0.01, -0.002], [0.002, -0.006], [0, 0]]) {
        await page.evaluate(
          async ([x, y]) => {
            const L = (window as any).__look;
            const c = L.doc.config.center;
            L.map.jumpTo({ center: [c[0] + x, c[1] + y] });
            await L.whenEffectsReady();
            await L.idle();
          },
          [dx, dy]
        );
      }
      const caches = await page.evaluate(() => {
        const L = (window as any).__look;
        const BACKEND: Record<string, string> = { fill: "fills", line: "lines", "fill-extrusion": "extrusions" };
        return L.effects().map((e: any) => ({
          layerId: e.layerId,
          backend: BACKEND[L.map.getLayer(e.layerId)?.type] ?? "?",
          meshes: e.handle.stats.meshes,
          meshBytes: e.handle.stats.meshBytes,
          tilesDrawn: e.handle.stats.tilesDrawn,
          builds: e.handle.stats.builds,
        }));
      });
      const ledger = await readGlLedger(page);
      // what the backend's mesh upload holds live (a method named upload in its lazy entry, the class name minified)
      const uploaded = (backend: string) =>
        Object.entries(ledger.bySite).reduce(
          (n, [site, bytes]) => (new RegExp(`^effects:[\\w$]+\\.upload@${backend}(\\.browser)?\\.js$`).test(site) ? n + bytes : n),
          0
        );
      console.log(
        `[ml-9jwu] ${look} at DPR 3 after six pans: ` +
          caches.map((c: any) => `${c.layerId} (${c.backend}) ${c.meshes} meshes ${mb(c.meshBytes)} of ${c.builds} built`).join("; ") +
          `; GPU est. ${mb(ledger.bytes.total)}, effects ${mb(ledger.byOwner["effects"] ?? 0)}`
      );
      const want = look === "watercolour" ? ["extrusions", "fills"] : ["extrusions", "lines"];
      expect([...new Set(caches.map((c: any) => c.backend))].sort()).toEqual(want);
      for (const c of caches) {
        expect(c.tilesDrawn, `${c.layerId}: draws`).toBeGreaterThan(0);
        expect(c.meshBytes, `${c.layerId}: counts its meshes`).toBeGreaterThan(0);
        expect(c.meshBytes, `${c.layerId}: within the byte budget`).toBeLessThanOrEqual(MESH_CACHE_BYTES);
      }
      for (const backend of want.filter((b) => b !== "extrusions")) {
        const counted = caches.filter((c: any) => c.backend === backend).reduce((n: number, c: any) => n + c.meshBytes, 0);
        expect(counted, `${backend}: meshBytes is the GPU buffers its uploads hold`).toBe(uploaded(backend));
      }
      expect(errors, errors.join("\n")).toEqual([]);
    });
  }
});
