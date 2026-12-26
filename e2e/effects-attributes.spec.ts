/**
 * @maplibre-yaml/effects (ml-3mwb U5) — declared per-feature attributes, a
 * seam-stable `i.feature`, `i.camera`, `blend` and `i.edge`, on a real map.
 * Demo AND test: examples/verification/effects/index.html with
 * `doc=attributes` or `doc=overture` and a `probe=` swapped in.
 *
 * Hermetic: the lower-Manhattan OpenMapTiles fixture (OpenStreetMap, ODbL)
 * and an inline Overture-shaped GeoJSON; any off-origin request fails.
 *
 *  - AE5: straight down on the z14 tile edge, a debug effect draws
 *    `vec4(vec3(i.feature), 1)`. Every building the seam splits is one grey
 *    on both sides (±1/255). The fixture's tiles don't keep feature ids
 *    stable across tiles, so this is the geometric hash unified by the seam
 *    registry; `seams=0` (no union) is the negative control.
 *  - AE5, promoteId: Overture-shaped buildings keep their grey across the
 *    z13 → z14 tile switch, and it is the id's hash, not the geometry's
 *    (`promote=0`; since ml-3mwb.5 these buildings keep that one across
 *    the switch too, but a generalising source need not).
 *  - AE10: `vec4(vec3(step(i.edge, 1.0)), 1)` is 0 along the seam on roofs.
 *  - R5: OpenMapTiles' `colour` reaches `i.attr.facade`; a binding that
 *    doesn't compile warns once and reads as absent.
 *  - R6: `i.camera` sits where MapLibre's camera is, and nearer
 *    buildings are nearer to it.
 *  - R7: an additive effect's buildings add where they overlap; the same
 *    effect opaque never exceeds one layer.
 *  - Review fixes: the feature table sets its own unpack state (a raster,
 *    an icon and a foreign GL layer drawn first change no i.feature or
 *    i.attr pixel); i.feature at z14 doesn't depend on arriving from z13
 *    (the seam union stays within one tile zoom); i.camera's x/y match
 *    MapLibre's camera position at a non-zero bearing.
 */
import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PNG } from "pngjs";

const PAGE = "/examples/verification/effects/index.html";
const MAPLIBRE_DIR = process.env.VERIFY_MAPLIBRE_DIR ?? join(process.cwd(), "node_modules/maplibre-gl");
const VENDOR_MAJOR = Number(JSON.parse(readFileSync(join(MAPLIBRE_DIR, "package.json"), "utf8")).version.split(".")[0]);
/** The z14 tile edge the fixture's seam buildings straddle. */
const SEAM_LNG = -74.00390625;

test.use({ viewport: { width: 900, height: 700 } });
test.describe.configure({ mode: "serial" });

async function guard(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(`console: ${m.text()}`);
  });
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^https?:\/\/(localhost|127\.0\.0\.1)[:/]/.test(url) || /^(data|blob):/.test(url)) return route.continue();
    errors.push(`external request (suite must stay hermetic): ${url}`);
    return route.abort();
  });
  return errors;
}

async function open(page: Page, query: string): Promise<void> {
  await page.goto(`${PAGE}?${query}`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => (window as any).__fx?.ready, undefined, { timeout: 60_000 });
  // the probes read every canvas pixel: hide the demo's HUD and the map controls
  await page.addStyleTag({ content: "#hud, .maplibregl-control-container { display: none !important; }" });
  await settle(page);
}

/** Effects built, map idle, and one more frame so seam patches are drawn. */
async function settle(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const s = (window as any).__fx;
    await s.whenEffectsReady();
    await s.idle();
    s.map.triggerRepaint();
    await s.idle();
    await new Promise((r) => setTimeout(r, 200));
  });
}

async function shot(page: Page): Promise<PNG> {
  return PNG.sync.read(await page.locator("canvas.maplibregl-canvas").screenshot());
}

const px = (img: PNG, x: number, y: number) => {
  const i = (Math.round(y) * img.width + Math.round(x)) * 4;
  return [img.data[i]!, img.data[i + 1]!, img.data[i + 2]!] as const;
};
const isGround = (c: readonly number[]) => c[0]! > 200 && c[1]! < 60 && c[2]! > 200; // magenta
const grey = (c: readonly number[]) => c[0]!;
const isWall = (c: readonly number[]) => c[1]! > 200 && c[0]! < 60 && c[2]! < 60; // the edge probe's green

/** The seam's screen column (CSS px = device px at DPR 1). */
const seamX = (page: Page) =>
  page.evaluate((lng) => {
    const s = (window as any).__fx;
    return s.map.project([lng, s.map.getCenter().lat]).x as number;
  }, SEAM_LNG);

const effect = (page: Page) =>
  page.evaluate(() => {
    const e = (window as any).__fx.effects()[0];
    return { active: e?.active, reason: e?.reason, stats: { ...e?.handle?.stats } };
  });

/**
 * Pairs of pixels either side of the seam on ONE roof: in the height
 * probe's frame (same camera) the roof is the same height 3 and 6 px off
 * the seam on both sides, so a building edge doesn't fall between them.
 */
function seamPairs(img: PNG, heights: PNG, x: number): Array<{ y: number; left: number; right: number }> {
  const out = [];
  for (let y = 2; y < img.height - 2; y++) {
    const at = [-6, -3, 3, 6].map((d) => px(heights, x + d, y));
    if (at.some(isGround) || at.some((c) => grey(c) !== grey(at[0]!))) continue;
    const l3 = px(img, x - 3, y), r3 = px(img, x + 3, y);
    if (isGround(l3) || isGround(r3)) continue;
    out.push({ y, left: grey(l3), right: grey(r3) });
  }
  return out;
}

/**
 * Keep the rows where each side shows exactly one roof at the top: OSM
 * often maps a building outline and a building:part of the same height on
 * top of each other, and two coplanar roofs z-fight, so either feature's
 * i.feature may show. (The static layer answers queryRenderedFeatures.)
 */
async function oneRoof<T extends { y: number }>(page: Page, pairs: T[], x: number): Promise<T[]> {
  const keep = await page.evaluate(
    ({ ys, x }) => {
      const map = (window as any).__fx.map;
      const top = (px: number, py: number) => {
        const fs = map.queryRenderedFeatures([px, py], { layers: ["buildings"] });
        const h = Math.max(...fs.map((f: any) => Number(f.properties.render_height ?? 10)));
        return new Set(fs.filter((f: any) => Number(f.properties.render_height ?? 10) === h).map((f: any) => f.id)).size;
      };
      return ys.map((y: number) => top(x - 3, y) === 1 && top(x + 3, y) === 1);
    },
    { ys: pairs.map((p) => p.y), x }
  );
  return pairs.filter((_, i) => keep[i]);
}

test.describe("effects attributes (maplibre-gl 5+)", () => {
  test.skip(VENDOR_MAJOR < 5, `the extrusions backend needs maplibre-gl 5 (vendor is ${VENDOR_MAJOR})`);

  test("AE5: a building split by the z14 tile edge has one i.feature on both sides", async ({ page }) => {
    const errors = await guard(page);
    await open(page, "doc=attributes&probe=height");
    const heights = await shot(page);
    await open(page, "doc=attributes&probe=feature");
    const st = await effect(page);
    expect(st.active, st.reason).toBe(true);
    const img = await shot(page);
    const x = await seamX(page);
    const pairs = await oneRoof(page, seamPairs(img, heights, x), x);
    const bad = pairs.filter((p) => Math.abs(p.left - p.right) > 1);
    console.log(
      `[AE5] v${VENDOR_MAJOR}: ${pairs.length} seam rows inside buildings, ${bad.length} disagree; ` +
        `${st.stats.unifiedFeatures} feature rows unified across seams`
    );
    expect(pairs.length).toBeGreaterThan(60);
    expect(bad, JSON.stringify(bad.slice(0, 5))).toEqual([]);
    expect(st.stats.unifiedFeatures).toBeGreaterThan(0);
    // greys vary from building to building (it is a per-feature value)
    expect(new Set(pairs.map((p) => p.left)).size).toBeGreaterThan(3);

    // negative control: without the seam registry's union, pieces of a
    // building wider than the tile buffer keep different local hashes
    await open(page, "doc=attributes&probe=feature&seams=0");
    const off = await oneRoof(page, seamPairs(await shot(page), heights, x), x);
    const offBad = off.filter((p) => Math.abs(p.left - p.right) > 1);
    console.log(`[AE5] v${VENDOR_MAJOR} seams=0: ${offBad.length}/${off.length} seam rows disagree`);
    expect(offBad.length).toBeGreaterThan(0);
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("AE5 promoteId: Overture-shaped buildings keep i.feature across the z13 → z14 switch", async ({ page }) => {
    const errors = await guard(page);
    const probeAt = async (zoom: number) => {
      await page.evaluate((z) => (window as any).__fx.map.jumpTo({ zoom: z }), zoom);
      await settle(page);
      const img = await shot(page);
      const centres = await page.evaluate(() => {
        const s = (window as any).__fx;
        return s.doc.sources.overture.data.features.map((f: any) => {
          const ring = f.geometry.coordinates[0].slice(0, 4);
          const lng = ring.reduce((a: number, p: number[]) => a + p[0]!, 0) / 4;
          const lat = ring.reduce((a: number, p: number[]) => a + p[1]!, 0) / 4;
          return s.map.project([lng, lat]);
        });
      });
      const tiles = await page.evaluate(() =>
        (window as any).__fx.effects()[0].handle.debug.drawnTiles().map((t: any) => t.z)
      );
      return { greys: centres.map((c: { x: number; y: number }) => px(img, c.x, c.y)), tiles: [...new Set(tiles)] };
    };
    const z14s: Record<string, Array<readonly number[]>> = {};
    for (const promote of [true, false]) {
      await open(page, `doc=overture${promote ? "" : "&promote=0"}`);
      const z13 = await probeAt(13.6);
      const z14 = await probeAt(14.4);
      expect(z13.tiles).toEqual([13]);
      expect(z14.tiles).toEqual([14]);
      for (const c of [...z13.greys, ...z14.greys]) expect(isGround(c)).toBe(false);
      const moved = z13.greys.filter((c: readonly number[], i: number) => Math.abs(grey(c) - grey(z14.greys[i]!)) > 1).length;
      console.log(`[AE5 promoteId] v${VENDOR_MAJOR} promote=${promote}: ${moved}/${z13.greys.length} buildings change grey at z13→z14`);
      // Without promoteId the hash is the footprint's corner to 4 m, its
      // height and base (ml-3mwb.5): these buildings keep it across the
      // switch too, but a generalising source need not — promoteId always does.
      if (promote) expect(moved).toBe(0);
      z14s[String(promote)] = z14.greys;
    }
    // the promoted hash is the id's, not the geometry's
    const differ = z14s["true"]!.filter((c, i) => Math.abs(grey(c) - grey(z14s["false"]![i]!)) > 1).length;
    expect(differ).toBeGreaterThan(0);
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("AE10: no roof outline along the tile cut; outlines on true edges", async ({ page }) => {
    const errors = await guard(page);
    await open(page, "doc=attributes&probe=edge&z=17");
    const img = await shot(page);
    const x = Math.round(await seamX(page));
    // Per column: roof pixels, white (outline) pixels, and the longest
    // vertical run of white. Were the tile cut an edge, the seam column
    // would be white the whole way across every roof it crosses; true
    // edges cross it in short runs, as they cross any column.
    const column = (col: number) => {
      let roof = 0, white = 0, run = 0, longest = 0;
      for (let y = 0; y < img.height; y++) {
        const c = px(img, col, y);
        if (isGround(c) || isWall(c)) {
          run = 0;
          continue;
        }
        roof++;
        if (grey(c) > 128) {
          white++;
          longest = Math.max(longest, ++run);
        } else run = 0;
      }
      return { roof, white, longest, share: roof ? white / roof : 0 };
    };
    const seam = [column(x - 1), column(x), column(x + 1)];
    const control = [-90, -60, -30, 30, 60, 90].map((d) => column(x + d));
    const controlShare = Math.max(...control.map((c) => c.share));
    const controlRun = Math.max(...control.map((c) => c.longest));
    let total = 0, outline = 0;
    for (let i = 0; i < img.data.length; i += 4) {
      const c = [img.data[i]!, img.data[i + 1]!, img.data[i + 2]!];
      if (isGround(c) || isWall(c)) continue;
      total++;
      if (img.data[i]! > 128) outline++;
    }
    console.log(
      `[AE10] v${VENDOR_MAJOR}: seam columns ${seam.map((s) => `${s.white}/${s.roof} (run ${s.longest})`).join(" ")}, ` +
        `controls ${control.map((s) => `${s.white}/${s.roof} (run ${s.longest})`).join(" ")}, outline ${outline}/${total} building px`
    );
    for (const s of seam) {
      expect(s.roof).toBeGreaterThan(150); // the seam does cross roofs
      // white only where a true edge crosses it: no more than any other column
      expect(s.share).toBeLessThanOrEqual(controlShare + 0.05);
      expect(s.longest).toBeLessThanOrEqual(Math.max(controlRun, 12));
    }
    expect(outline / total).toBeGreaterThan(0.01); // true edges do outline
    expect(outline / total).toBeLessThan(0.5);
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("R5: OpenMapTiles' colour reaches i.attr.facade; a binding that doesn't compile reads as absent with one warning", async ({ page }) => {
    const errors = await guard(page);
    const count = (img: PNG) => {
      let blue = 0, tagged = 0;
      const colours = new Set<number>();
      for (let i = 0; i < img.data.length; i += 4) {
        const c = [img.data[i]!, img.data[i + 1]!, img.data[i + 2]!];
        if (isGround(c)) continue;
        if (c[0] === 0 && c[1] === 0 && c[2] === 255) blue++;
        else {
          tagged++;
          colours.add((c[0]! << 16) | (c[1]! << 8) | c[2]!);
        }
      }
      return { blue, tagged, colours: colours.size };
    };
    await open(page, "doc=attributes&probe=attr&z=15.5");
    const good = count(await shot(page));
    console.log(
      `[R5] v${VENDOR_MAJOR}: ${good.tagged} px in the buildings' own colour (${good.colours} colours), ${good.blue} untagged (blue)`
    );
    // 403 of the tile's 498 buildings carry `colour`: many colours, some blue
    expect(good.tagged).toBeGreaterThan(20_000);
    expect(good.colours).toBeGreaterThan(20);
    expect(good.blue).toBeGreaterThan(0);

    const warnings: string[] = [];
    page.on("console", (m) => {
      if (m.type() === "warning" && /does not compile/.test(m.text())) warnings.push(m.text());
    });
    await open(page, "doc=attributes&probe=attr&z=15.5&bind=bad");
    const bad = count(await shot(page));
    const st = await effect(page);
    expect(st.active, st.reason).toBe(true); // the effect still draws
    expect(bad.tagged).toBe(0);
    expect(bad.blue).toBeGreaterThan(1000);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/layers\.buildings\.effect\.facade: the binding does not compile/);
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("R6: i.camera is MapLibre's camera, in i.world's frame", async ({ page }) => {
    const errors = await guard(page);
    await open(page, "doc=attributes&probe=camera&p=60&z=16");
    const cam = await page.evaluate(() => {
      const s = (window as any).__fx;
      // MapLibre's own camera altitude, so this stays an independent check of the effects code: its transform's
      // getCameraAltitude() where the map has one; later 6.x (6.23) has none, so MercatorCameraMath.getCameraAltitude's
      // formula (src/camera/mercator_camera_math.ts) over the map's projected camera
      const tr = s.map._camera?.transform ?? s.map.transform;
      const pc = tr ? null : s.map._camera.projectedCamera;
      const altitude = tr ? tr.getCameraAltitude() : (Math.cos(pc.pitchInRadians) * pc.cameraToCenterDistance) / pc.pixelsPerMeter + pc.elevation;
      return { uploaded: s.effects()[0].handle.debug.camera(), altitude };
    });
    expect(cam.uploaded[2]).toBeGreaterThan(0);
    expect(Math.abs(cam.uploaded[2] - cam.altitude) / cam.altitude).toBeLessThan(0.02);
    // at pitch 60 the bottom of the screen is nearer the camera than the top
    const img = await shot(page);
    const band = (y0: number, y1: number) => {
      let sum = 0, n = 0;
      for (let y = y0; y < y1; y++) for (let x = 0; x < img.width; x += 2) {
        const c = px(img, x, y);
        if (isGround(c)) continue;
        sum += grey(c);
        n++;
      }
      return n ? sum / n : NaN;
    };
    const near = band(Math.round(img.height * 0.75), img.height), far = band(0, Math.round(img.height * 0.35));
    console.log(`[R6] v${VENDOR_MAJOR}: camera z ${cam.uploaded[2].toFixed(0)} m (MapLibre ${cam.altitude.toFixed(0)} m); mean grey near ${near.toFixed(1)}, far ${far.toFixed(1)}`);
    expect(near).toBeLessThan(far - 10);
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("R7: additive buildings add where they overlap (no depth prepass, no depth writes); opaque never does", async ({ page }) => {
    const errors = await guard(page);
    const levels = async (probe: string) => {
      await open(page, `doc=attributes&probe=${probe}&p=60&z=16.5`);
      const img = await shot(page);
      let one = 0, more = 0;
      for (let i = 0; i < img.data.length; i += 4) {
        const c = [img.data[i]!, img.data[i + 1]!, img.data[i + 2]!];
        // additive over magenta: green channel = 51 × layers
        if (c[1]! >= 45 && c[1]! <= 57) one++;
        else if (c[1]! >= 96) more++;
      }
      return { one, more };
    };
    const add = await levels("additive");
    const opaque = await levels("additive-opaque");
    console.log(`[R7] v${VENDOR_MAJOR}: additive ${add.one} px one layer, ${add.more} px two or more; opaque ${opaque.one}/${opaque.more}`);
    expect(add.more).toBeGreaterThan(2000);
    expect(opaque.more).toBeLessThan(add.more / 20);
    expect(opaque.one).toBeGreaterThan(add.one);
    expect(errors, errors.join("\n")).toEqual([]);
  });
  /** Building pixels (not ground, outside `mask`) where two shots differ by more than 2 in a channel. */
  const differing = (a: PNG, b: PNG, mask: (x: number, y: number) => boolean = () => false) => {
    let building = 0, diff = 0;
    for (let y = 0; y < a.height; y++) for (let x = 0; x < a.width; x++) {
      if (mask(x, y)) continue;
      const ca = px(a, x, y), cb = px(b, x, y);
      if (isGround(ca) && isGround(cb)) continue;
      building++;
      if (Math.max(...[0, 1, 2].map((k) => Math.abs(ca[k]! - cb[k]!))) > 2) diff++;
    }
    return { building, diff };
  };

  test("feature tables set their own unpack state: a raster, an icon and a foreign GL layer drawn first change no i.feature or i.attr pixel", async ({ page }) => {
    const errors = await guard(page);
    // the extras' corners (index.html): the raster top left, the icon top right
    const mask = (x: number, y: number) => (x < 84 && y < 84) || (x > 900 - 64 && y < 64);
    for (const probe of ["feature", "attr"]) {
      await open(page, `doc=attributes&probe=${probe}&z=15.5`);
      const base = await shot(page);
      for (const extras of [1, 2]) {
        await open(page, `doc=attributes&probe=${probe}&z=15.5&extras=${extras}`);
        const st = await effect(page);
        expect(st.active, st.reason).toBe(true);
        const { building, diff } = differing(base, await shot(page), mask);
        console.log(`[unpack] v${VENDOR_MAJOR} probe=${probe} extras=${extras}: ${diff}/${building} building px differ`);
        expect(building).toBeGreaterThan(20_000);
        expect(diff / building).toBeLessThan(0.001);
      }
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("AE5 zoom: i.feature at z14 is the same whether the map arrived from z13 or loaded z14 directly", async ({ page }) => {
    const errors = await guard(page);
    const drawnZ = () =>
      page.evaluate(() => [...new Set((window as any).__fx.effects()[0].handle.debug.drawnTiles().map((t: any) => t.z))]);
    await open(page, "doc=attributes&probe=feature&z=14.4");
    const direct = await shot(page);
    expect(await drawnZ()).toEqual([14]);
    await open(page, "doc=attributes&probe=feature&z=13.6");
    expect(await drawnZ()).toEqual([13]);
    await page.evaluate(() => (window as any).__fx.map.jumpTo({ zoom: 14.4 }));
    await settle(page);
    expect(await drawnZ()).toEqual([14]);
    const arrived = await shot(page);
    const { building, diff } = differing(direct, arrived);
    console.log(`[AE5 zoom] v${VENDOR_MAJOR}: ${diff}/${building} building px differ between z14 direct and z13 → z14`);
    expect(building).toBeGreaterThan(20_000);
    expect(diff / building).toBeLessThan(0.002);
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("R6: i.camera's x and y are MapLibre's camera position at a non-zero bearing", async ({ page }) => {
    const errors = await guard(page);
    for (const bearing of [40, -125]) {
      await open(page, `doc=attributes&probe=camera&p=60&z=16&b=${bearing}`);
      const r = await page.evaluate(() => {
        const s = (window as any).__fx;
        const debug = s.effects()[0].handle.debug;
        const tr = s.map._camera?.transform ?? s.map.transform;
        const { anchor, metresPerMerc } = debug.worldFrame();
        const merc = (ll: { lng: number; lat: number }) => {
          const lat = (ll.lat * Math.PI) / 180;
          return [(ll.lng + 180) / 360, (1 - Math.log(Math.tan(Math.PI / 4 + lat / 2)) / Math.PI) / 2] as const;
        };
        const fromMerc = ([mx, my]: readonly [number, number]) => [(mx - anchor[0]) * metresPerMerc, -(my - anchor[1]) * metresPerMerc];
        const world = (ll: { lng: number; lat: number }) => fromMerc(merc(ll));
        // MapLibre's own camera position, so this stays an independent check of the effects code: its transform's
        // getCameraLngLat()/getCameraAltitude() where the map has one; later 6.x (6.23) has none, so MercatorCameraMath's
        // getCameraLngLat (cameraMercatorCoordinateFromCenterAndRotation) and getCameraAltitude formulas
        // (src/camera/mercator_camera_math.ts) over the map's projected camera
        const camera = (): number[] => {
          if (tr) return [...world(tr.getCameraLngLat()), tr.getCameraAltitude()];
          const pc = s.map._camera.projectedCamera;
          const [cx, cy] = merc(pc.center);
          const d = pc.cameraToCenterDistance / pc.worldSize; // mercator units
          const pitch = (pc.pitch * Math.PI) / 180, bearing = (pc.bearing * Math.PI) / 180;
          const at = [cx - d * Math.sin(pitch) * Math.sin(bearing), cy + d * Math.sin(pitch) * Math.cos(bearing)] as const;
          return [...fromMerc(at), (Math.cos(pc.pitchInRadians) * pc.cameraToCenterDistance) / pc.pixelsPerMeter + pc.elevation];
        };
        return {
          uploaded: debug.camera() as number[],
          maplibre: camera(),
          centre: world(s.map.getCenter()),
          bearing: s.map.getBearing(),
        };
      });
      const back = Math.hypot(r.maplibre[0]! - r.centre[0]!, r.maplibre[1]! - r.centre[1]!);
      const miss = Math.hypot(r.uploaded[0]! - r.maplibre[0]!, r.uploaded[1]! - r.maplibre[1]!);
      console.log(
        `[R6] v${VENDOR_MAJOR} bearing ${r.bearing}: camera ${back.toFixed(0)} m behind the centre; i.camera misses MapLibre's by ${miss.toFixed(1)} m`
      );
      expect(r.bearing).toBeCloseTo(bearing, 5);
      expect(back).toBeGreaterThan(100);
      expect(miss).toBeLessThan(0.02 * back);
      expect(Math.abs(r.uploaded[2]! - r.maplibre[2]!) / r.maplibre[2]!).toBeLessThan(0.02);
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });
});
