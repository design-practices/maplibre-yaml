/**
 * MapLibre-examples gallery — browser verification, which is also the demo.
 *
 * @remarks
 * Each shipped gallery page (docs site, `/examples/gallery/`) has a hermetic
 * twin in `examples/gallery/configs/` — same document shape, local basemap,
 * inline data — driven through `examples/gallery/viewer.html`. The unit suites
 * prove the parser and renderer contracts; what only a browser proves is the
 * gallery's actual claim: *this YAML document renders the map the upstream
 * example renders*. If a config regresses (schema drift, renderer change, a
 * curated-key removal), the twin stops drawing and this suite catches it.
 *
 * The page a human opens to see an example is the page this test drives.
 */
import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  meetsVersion,
  STATE_RUNTIME_FLOOR,
  GLOBE_RUNTIME_FLOOR,
} from "../packages/core/src/capabilities";

/**
 * The maplibre-gl version the e2e vendor serves (root devDependency — the
 * same resolution `e2e/server.mjs` uses, VERIFY_MAPLIBRE_DIR for another
 * install locally). The CI matrix overrides it per leg, so version-gated
 * twins read it here rather than assuming 5.x.
 */
const MAPLIBRE_DIR = process.env.VERIFY_MAPLIBRE_DIR ?? join(process.cwd(), "node_modules/maplibre-gl");
const VENDOR_MAPLIBRE_VERSION: string = JSON.parse(
  readFileSync(join(MAPLIBRE_DIR, "package.json"), "utf8")
).version;

/**
 * From 6.18.0, `queryRenderedFeatures` hit-tests a fill-extrusion on the
 * globe through the projection, walls and roof included (maplibre-gl-js
 * #8926, for #8864); before, only its footprint, through a tile-to-screen
 * matrix. At the globe twin's zoom 0 the new path misses the ground point of
 * its 240°-wide band — the pixel is drawn red, the point query answers
 * nothing — while a whole-viewport query, empty under globe before (the
 * corners are off the planet), now returns the feature. Checked against
 * plain maplibre-gl 6.12.0, 6.17.0, 6.18.0 and 6.19.0, no maplibre-yaml in
 * the loop. So from this floor an extrusion is proven by the whole-viewport
 * query, and the test annotates the upstream gap instead of hiding it.
 */
const GLOBE_EXTRUSION_QUERY_FLOOR = "6.18.0";

/**
 * True when the vendor supports `global-state` expressions. Delegates to
 * core's own floor + comparator so the gate can never drift from the
 * runtime capability the library itself enforces.
 */
function vendorHasGlobalState(): boolean {
  return meetsVersion(VENDOR_MAPLIBRE_VERSION, STATE_RUNTIME_FLOOR);
}

/** Fail the test on any page error or off-origin request (hermeticity). */
async function guard(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(`console: ${m.text()}`);
  });
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^https?:\/\/(localhost|127\.0\.0\.1)[:/]/.test(url) || url.startsWith("data:")) {
      return route.continue();
    }
    errors.push(`external request (suite must stay hermetic): ${url}`);
    return route.abort();
  });
  return errors;
}

/**
 * Viewport for the pitched 3D-terrain twins.
 *
 * @remarks
 * They open at pitch 70-77 over zoom-12 relief, and under SwiftShader each
 * frame of draped terrain costs ~1 s at the default 1280 px width on
 * maplibre-gl 4.x. maplibre paces tile requests per frame, so the map took
 * 15-20 s to settle on an idle 12-core box and overran the 60 s
 * {@link openExample} budget on a contended CI runner (the 4.x leg). Half the
 * width halves the pixels and drops a third of the horizon tiles: the same
 * twin settles in ~4 s. Nothing the row asserts — layers present, a painted
 * canvas, no errors — depends on the width.
 */
const TERRAIN_VIEWPORT = { width: 640, height: 720 };

/** One row per gallery twin: expected layers, plus one layer to prove painted features on. */
const CASES: Array<{
  slug: string;
  layers: string[];
  rendered?: string;
  viewport?: { width: number; height: number };
}> = [
  { slug: "display-a-map", layers: [] },
  { slug: "add-a-geojson-line", layers: ["route"], rendered: "route" },
  { slug: "add-a-geojson-polygon", layers: ["maine"], rendered: "maine" },
  { slug: "draw-geojson-points", layers: ["cities"], rendered: "cities" },
  { slug: "display-a-popup-on-click", layers: ["places"], rendered: "places" },
  {
    slug: "create-and-style-clusters",
    layers: ["clusters", "unclustered-point"],
    rendered: "clusters",
  },
  // Heatmap layers are painted as a density surface; layer presence + a
  // painted canvas is the meaningful assertion here.
  { slug: "create-a-heatmap-layer", layers: ["earthquakes-heat", "earthquakes-point"] },
  {
    slug: "extrude-polygons-for-3d-indoor-mapping",
    layers: ["room-extrusion"],
    rendered: "room-extrusion",
  },
  // Wave 1b. Raster layers are not feature-queryable, so tile-backed twins
  // assert layer presence + painted canvas. `add-a-vector-tile-source` and
  // `add-a-video` have no hermetic twins: no local vector tileset or video
  // asset exists, and faking either would test nothing real.
  { slug: "display-a-satellite-map", layers: ["satellite"] },
  { slug: "add-a-wms-source", layers: ["wms-imagery"] },
  { slug: "display-a-non-interactive-map", layers: [] },
  { slug: "change-the-default-position-for-attribution", layers: [] },
  { slug: "display-map-navigation-controls", layers: [] },
  { slug: "view-a-fullscreen-map", layers: [] },
  { slug: "fit-a-map-to-a-bounding-box", layers: [] },
  { slug: "restrict-map-panning-to-an-area", layers: [] },
  {
    slug: "add-multiple-geometries-from-one-geojson-source",
    layers: ["park-boundary", "park-points"],
    rendered: "park-boundary",
  },
  { slug: "show-polygon-information-on-click", layers: ["state"], rendered: "state" },
  { slug: "add-live-realtime-data", layers: ["drone"], rendered: "drone" },
  // 0.9 (ml-cnv.3): a FlatGeobuf file as a GeoJSON source, YAML only.
  { slug: "flatgeobuf-source", layers: ["districts", "points"], rendered: "districts" },
  { slug: "geoparquet-source", layers: ["districts", "points"], rendered: "districts" },
  { slug: "add-a-cog-raster-source", layers: ["imagery", "hills"] },
  // In-browser reprojection (ml-cnv.8, ml-37r.12): projected vectors and
  // EPSG:4326 COGs. Where they land is asserted in the bespoke block below.
  {
    slug: "draw-projected-vector-data",
    layers: ["districts", "stations"],
    rendered: "stations",
  },
  { slug: "data-across-the-antimeridian", layers: ["boxes", "meridian"], rendered: "boxes" },
  { slug: "add-a-lon-lat-cog", layers: ["imagery", "hills"] },
  { slug: "add-a-global-grid-cog", layers: ["grid"] },
  // Part 2 (ml-cnv.8 U7): projected COGs warped per tile; where they land
  // is asserted in the reprojection block below.
  { slug: "add-a-projected-cog", layers: ["imagery", "hills"] },
  // 0.11 (ml-37r.10): sources named by a STAC catalog, YAML only. The
  // bespoke test below asserts what each `stac:` resolved to.
  {
    slug: "load-data-from-a-stac-catalog",
    layers: ["imagery", "districts", "district-outlines", "stations"],
    rendered: "districts",
  },
  // Wave 2. Config-flag pages assert behavior in the bespoke tests below;
  // label twins assert presence + error-freeness (the local style serves
  // empty glyphs, so no visible text renders hermetically). Docs-only, no
  // twin: display-buildings-in-3d and change-building-color-based-on-zoom-level
  // (both draw from the remote openfreemap basemap's own source — no local
  // vector tileset can stand in honestly).
  { slug: "set-pitch-and-bearing", layers: [] },
  { slug: "hash-routing", layers: [] },
  { slug: "render-world-copies", layers: [] },
  { slug: "locate-the-user", layers: [] },
  { slug: "cooperative-gestures", layers: [] },
  { slug: "disable-map-rotation", layers: [] },
  { slug: "disable-scroll-zoom", layers: [] },
  { slug: "add-a-raster-tile-source", layers: ["osm-raster"] },
  {
    slug: "display-line-that-crosses-180th-meridian",
    layers: ["crossing"],
    rendered: "crossing",
  },
  { slug: "update-a-feature-in-realtime", layers: ["quakes-live"], rendered: "quakes-live" },
  { slug: "add-a-new-layer-below-labels", layers: ["wash-below-labels"] },
  { slug: "add-a-hillshade-layer", layers: ["hillshade"] },
  { slug: "display-and-style-rich-text-labels", layers: ["city-labels"] },
  { slug: "change-the-case-of-labels", layers: ["shouting-labels"] },
  { slug: "variable-label-placement", layers: ["poi-labels"] },
  { slug: "variable-label-placement-with-offset", layers: ["poi-labels"] },
  { slug: "use-locally-generated-ideographs", layers: ["city-labels-ja"] },
  {
    slug: "style-lines-with-a-data-driven-property",
    layers: ["colored-lines"],
    rendered: "colored-lines",
  },
  {
    slug: "create-a-gradient-line-using-an-expression",
    layers: ["gradient-line"],
    rendered: "gradient-line",
  },
  {
    slug: "create-a-gradient-dashed-line-using-an-expression",
    layers: ["gradient-dashed-line"],
    rendered: "gradient-dashed-line",
  },
  { slug: "visualize-population-density", layers: ["density"], rendered: "density" },
  { slug: "create-a-hover-effect", layers: ["states"], rendered: "states" },
  {
    slug: "center-the-map-on-a-clicked-symbol",
    layers: ["islands"],
    rendered: "islands",
  },
  // U6 `images:` — icon, coalesce fallback, and fill-pattern twins
  { slug: "add-an-icon-to-the-map", layers: ["logo"], rendered: "logo" },
  { slug: "use-a-fallback-image", layers: ["fallback"], rendered: "fallback" },
  { slug: "add-a-pattern-to-a-polygon", layers: ["patterned"], rendered: "patterned" },
  // U15 map-level 3D — terrain/sky/projection twins over the server's
  // synthetic /relief DEM and /landcover raster. The bespoke test below
  // proves each 3D key reached the live map (or declared its absence on 4.x).
  { slug: "3d-terrain", layers: ["osm", "hills"], viewport: TERRAIN_VIEWPORT },
  {
    slug: "display-a-hybrid-satellite-map-with-terrain-elevation",
    layers: ["satellite", "hills"],
    viewport: TERRAIN_VIEWPORT,
  },
  { slug: "sky-fog-terrain", layers: ["osm", "hills"], viewport: TERRAIN_VIEWPORT },
  { slug: "display-a-globe-with-a-vector-map", layers: ["land", "graticule"] },
  { slug: "display-a-globe-with-an-atmosphere", layers: ["Satellite"] },
  {
    slug: "display-a-globe-with-a-fill-extrusion-layer",
    layers: ["extrude-polygon-layer"],
  },
  {
    slug: "create-a-heatmap-layer-on-a-globe-with-terrain-elevation",
    layers: ["hills", "earthquakes-heat", "earthquakes-point"],
    viewport: TERRAIN_VIEWPORT,
  },
  // U10′ Mapzen classics — static presets over the vendored lower-Manhattan
  // tile fixture. Pixel-level hatch assertions live in the classics block.
  {
    slug: "crosshatch",
    layers: ["earth", "landcover", "water", "buildings"],
    rendered: "buildings",
  },
  { slug: "blueprint", layers: ["ground", "water", "buildings"], rendered: "buildings" },
];

/** True when the vendor has globe projection (maplibre-gl >= 5.0.0). */
function vendorHasGlobe(): boolean {
  return meetsVersion(VENDOR_MAPLIBRE_VERSION, GLOBE_RUNTIME_FLOOR);
}

/**
 * Resolve after the map has drawn a settled frame (ml-19r).
 *
 * @remarks
 * {@link openExample} returns once every source's tiles have loaded, but a
 * symbol becomes visible to `queryRenderedFeatures` only after the NEXT
 * render runs placement over those tiles. Polling `isStyleLoaded()` can land
 * between the two — under CI load it did, and a drawn icon queried as `[]`.
 * `idle` fires only after a frame with nothing pending (tiles loaded,
 * placement settled, no transition running), so a query after it sees
 * exactly what is on screen. `triggerRepaint` guarantees a frame — and so an
 * `idle` — even when the map had already gone quiet.
 */
async function settledFrame(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const map = (document.getElementById("map") as any).getMap();
        map.once("idle", () => resolve());
        map.triggerRepaint();
      })
  );
}

async function openExample(page: Page, slug: string, layers: string[]): Promise<void> {
  await page.goto(`/examples/gallery/viewer.html?example=${slug}`, {
    waitUntil: "domcontentloaded",
  });
  await page.waitForFunction(
    (ids) => {
      const map = (document.getElementById("map") as any)?.getMap?.();
      if (!map || !map.isStyleLoaded?.()) return false;
      return ids.every((id: string) => Boolean(map.getLayer?.(id)));
    },
    layers,
    { timeout: 60_000 }
  );
}

test.describe("gallery twins: each shipped example's YAML renders via <ml-map>", () => {
  for (const { slug, layers, rendered, viewport } of CASES) {
    test(slug, async ({ page }) => {
      const errors = await guard(page);
      if (viewport) await page.setViewportSize(viewport);
      await openExample(page, slug, layers);

      // The map actually painted — a real canvas with non-zero extent.
      const painted = await page.evaluate(() => {
        const c = document
          .getElementById("map")!
          .querySelector("canvas.maplibregl-canvas") as HTMLCanvasElement | null;
        return Boolean(c && c.width > 0 && c.height > 0);
      });
      expect(painted, "map canvas did not paint").toBe(true);

      // The data layer put real features on screen, not just an entry in the
      // style — queryRenderedFeatures only returns what was drawn.
      if (rendered) {
        await page.waitForFunction(
          (layerId) => {
            const map = (document.getElementById("map") as any)?.getMap?.();
            return (map?.queryRenderedFeatures?.(undefined, { layers: [layerId] }) ?? []).length > 0;
          },
          rendered,
          { timeout: 30_000 }
        );
      }

      expect(errors, `page errors for ${slug}:\n${errors.join("\n")}`).toEqual([]);
    });
  }

  test("display-a-popup-on-click: clicking a feature opens its allowlisted popup", async ({
    page,
  }) => {
    const errors = await guard(page);
    await openExample(page, "display-a-popup-on-click", ["places"]);

    // Click exactly where the first feature projects to on screen.
    const pt = await page.evaluate(() => {
      const map = (document.getElementById("map") as any).getMap();
      const p = map.project([-77.038659, 38.931567]);
      const rect = map.getCanvas().getBoundingClientRect();
      return { x: rect.left + p.x, y: rect.top + p.y };
    });
    // Wait until the feature is actually hit-testable at that pixel, then click.
    await page.waitForFunction(
      ({ x, y }) => {
        const map = (document.getElementById("map") as any).getMap();
        const rect = map.getCanvas().getBoundingClientRect();
        return (
          map.queryRenderedFeatures([x - rect.left, y - rect.top], { layers: ["places"] })
            .length > 0
        );
      },
      pt,
      { timeout: 30_000 }
    );
    await page.mouse.click(pt.x, pt.y);

    const popup = page.locator(".maplibregl-popup");
    await expect(popup).toBeVisible();
    await expect(popup.locator("h3")).toHaveText("Make it Mount Pleasant");

    expect(errors, `page errors:\n${errors.join("\n")}`).toEqual([]);
  });

  test("controls pages: each YAML controls entry produces its DOM control where declared", async ({
    page,
  }) => {
    await guard(page);

    await openExample(page, "display-map-navigation-controls", []);
    await expect(
      page.locator(".maplibregl-ctrl-top-left .maplibregl-ctrl-zoom-in")
    ).toBeVisible();

    await openExample(page, "view-a-fullscreen-map", []);
    await expect(page.locator(".maplibregl-ctrl-fullscreen")).toBeVisible();

    await openExample(page, "change-the-default-position-for-attribution", []);
    await expect(
      page.locator(".maplibregl-ctrl-top-left .maplibregl-ctrl-attrib")
    ).toBeVisible();
  });

  test("U15 3D trio: terrain raises the surface, sky lands, globe projects (or declares absence on 4.x)", async ({
    page,
  }) => {
    const errors = await guard(page);
    const warnings: string[] = [];
    page.on("console", (m) => {
      if (m.type() === "warning") warnings.push(m.text());
    });

    // The two pitched terrain twins at the narrow terrain viewport (see
    // TERRAIN_VIEWPORT: at full width they alone used most of this test's
    // budget on the 4.x leg); the globe twins get the default back below.
    const defaultViewport = page.viewportSize();
    await page.setViewportSize(TERRAIN_VIEWPORT);

    // terrain: — applied from the named DEM source, the control toggles it,
    // and the synthetic relief is actually under the camera (an elevation
    // query only answers once terrain is live and its tiles decoded).
    await openExample(page, "3d-terrain", ["osm", "hills"]);
    expect(
      await page.evaluate(() =>
        (document.getElementById("map") as any).getMap().getTerrain()
      )
    ).toEqual({ source: "terrainSource", exaggeration: 1 });
    await expect(page.locator(".maplibregl-ctrl-terrain-enabled")).toBeVisible();
    await page.waitForFunction(
      () => {
        // Relief, not an absolute height: 4.x reports elevation relative to
        // the camera target, 5.x above sea level — the spread is the same.
        const map = (document.getElementById("map") as any).getMap();
        const c = map.getCenter();
        const samples = [-0.06, -0.03, 0, 0.03, 0.06].map((d) =>
          map.queryTerrainElevation?.([c.lng + d, c.lat + d / 2])
        );
        if (!samples.every((e: unknown) => typeof e === "number")) return false;
        return Math.max(...samples) - Math.min(...samples) > 100;
      },
      undefined,
      { timeout: 30_000 }
    );

    // sky: — the authored block reached the style (setSky, maplibre-gl >= 4.5).
    await openExample(page, "sky-fog-terrain", ["osm", "hills"]);
    const sky = await page.evaluate(() =>
      (document.getElementById("map") as any).getMap().getSky?.()
    );
    expect(sky?.["sky-color"]).toBe("#0000ff");
    expect(sky?.["fog-ground-blend"]).toBe(0.1);
    if (defaultViewport) await page.setViewportSize(defaultViewport);

    // projection: — globe on 5.x; on the 4.x leg, exactly one declared
    // absence naming the floor, and the map still renders (mercator).
    // Waiting on a document layer means the load handler (which applies the
    // projection before adding layers) has run.
    // A whole-viewport queryRenderedFeatures() comes back empty under globe
    // (the viewport corners are off the planet), so features are proven at
    // a point: where a known feature projects on screen.
    for (const [slug, layer, at] of [
      ["display-a-globe-with-a-vector-map", "land", [-40, 0]],
      ["display-a-globe-with-an-atmosphere", "Satellite", null],
      ["display-a-globe-with-a-fill-extrusion-layer", "extrude-polygon-layer", [0, 0]],
    ] as const) {
      warnings.length = 0;
      await openExample(page, slug, [layer]);
      if (at) {
        const type = await page.evaluate(
          (id) => (document.getElementById("map") as any).getMap().getLayer(id)?.type,
          layer
        );
        const wholeViewport =
          type === "fill-extrusion" && meetsVersion(VENDOR_MAPLIBRE_VERSION, GLOBE_EXTRUSION_QUERY_FLOOR);
        if (wholeViewport) {
          test.info().annotations.push({
            type: "upstream",
            description:
              `maplibre-gl ${VENDOR_MAPLIBRE_VERSION}: a point query at the drawn ground point of ` +
              `${slug}'s fill-extrusion misses on the globe at zoom 0 (maplibre-gl-js #8864, #8926); ` +
              "the layer is proven by a whole-viewport query instead (GLOBE_EXTRUSION_QUERY_FLOOR)",
          });
        }
        await page.waitForFunction(
          ({ layerId, lngLat, whole }) => {
            const map = (document.getElementById("map") as any).getMap();
            const p = map.project(lngLat);
            const where = whole ? undefined : [p.x, p.y];
            return map.queryRenderedFeatures(where, { layers: [layerId] }).length > 0;
          },
          { layerId: layer, lngLat: at as unknown as [number, number], whole: wholeViewport },
          { timeout: 30_000 }
        );
      }
      const projection = await page.evaluate(
        () => (document.getElementById("map") as any).getMap().getProjection?.()?.type ?? null
      );
      const absences = warnings.filter((w) => w.includes("projection") && w.includes("maplibre-gl 5.0 or later"));
      if (vendorHasGlobe()) {
        expect(projection, `${slug} projection`).toBe("globe");
        expect(absences, `${slug} must not warn on 5.x`).toEqual([]);
      } else {
        expect(projection, `${slug} has no projection API on 4.x`).toBeNull();
        expect(absences, `${slug} declares globe's absence once`).toHaveLength(1);
      }
    }
    if (vendorHasGlobe()) {
      await expect(page.locator(".maplibregl-ctrl-globe-enabled")).toBeVisible();
    }

    expect(errors, `page errors:\n${errors.join("\n")}`).toEqual([]);
  });

  test("camera-config pages: bounds frames the box, maxBounds constrains, interactive:false disables handlers", async ({
    page,
  }) => {
    await guard(page);

    // config.bounds → the initial camera centers on the box, not on `center`.
    await openExample(page, "fit-a-map-to-a-bounding-box", []);
    const centerLng = await page.evaluate(
      () => (document.getElementById("map") as any).getMap().getCenter().lng
    );
    expect(centerLng).toBeGreaterThan(35);
    expect(centerLng).toBeLessThan(41);

    await openExample(page, "restrict-map-panning-to-an-area", []);
    const maxBounds = await page.evaluate(() =>
      Boolean((document.getElementById("map") as any).getMap().getMaxBounds())
    );
    expect(maxBounds, "maxBounds not applied").toBe(true);

    await openExample(page, "display-a-non-interactive-map", []);
    const handlers = await page.evaluate(() => {
      const map = (document.getElementById("map") as any).getMap();
      return {
        dragPan: map.dragPan.isEnabled(),
        scrollZoom: map.scrollZoom.isEnabled(),
      };
    });
    expect(handlers).toEqual({ dragPan: false, scrollZoom: false });
  });

  test("wave-2 config flags: each YAML flag reaches the live map", async ({ page }) => {
    await guard(page);

    await openExample(page, "set-pitch-and-bearing", []);
    const camera = await page.evaluate(() => {
      const map = (document.getElementById("map") as any).getMap();
      return { pitch: map.getPitch(), bearing: map.getBearing() };
    });
    expect(camera).toEqual({ pitch: 60, bearing: -60 });

    await openExample(page, "render-world-copies", []);
    expect(
      await page.evaluate(() =>
        (document.getElementById("map") as any).getMap().getRenderWorldCopies()
      )
    ).toBe(false);

    await openExample(page, "cooperative-gestures", []);
    expect(
      await page.evaluate(() => {
        const map = (document.getElementById("map") as any).getMap();
        return Boolean(map.cooperativeGestures?.isEnabled?.());
      })
    ).toBe(true);

    await openExample(page, "disable-map-rotation", []);
    expect(
      await page.evaluate(() => {
        const map = (document.getElementById("map") as any).getMap();
        return { drag: map.dragRotate.isEnabled(), touch: map.touchZoomRotate.isEnabled() };
      })
    ).toEqual({ drag: false, touch: false });

    await openExample(page, "disable-scroll-zoom", []);
    expect(
      await page.evaluate(() =>
        (document.getElementById("map") as any).getMap().scrollZoom.isEnabled()
      )
    ).toBe(false);

    await openExample(page, "locate-the-user", []);
    await expect(page.locator(".maplibregl-ctrl-geolocate")).toBeVisible();
  });

  test("hash-routing: the viewport writes itself into the URL", async ({ page }) => {
    await guard(page);
    await openExample(page, "hash-routing", []);
    await page.evaluate(
      () =>
        new Promise<void>((resolve) => {
          const map = (document.getElementById("map") as any).getMap();
          map.once("moveend", () => resolve());
          map.jumpTo({ center: [10, 45], zoom: 6 });
        })
    );
    expect(page.url()).toContain("#");
  });

  test("add-a-new-layer-below-labels: before places the layer under its target", async ({
    page,
  }) => {
    await guard(page);
    await openExample(page, "add-a-new-layer-below-labels", ["wash-below-labels"]);
    const order = await page.evaluate(() => {
      const map = (document.getElementById("map") as any).getMap();
      const ids = map.getStyle().layers.map((l: any) => l.id);
      return { wash: ids.indexOf("wash-below-labels"), target: ids.indexOf("background") };
    });
    expect(order.wash).toBeGreaterThanOrEqual(0);
    expect(order.wash).toBeLessThan(order.target);
  });

  test("update-a-feature-in-realtime: the merge poll loop keeps delivering", async ({
    page,
  }) => {
    const errors = await guard(page);
    await openExample(page, "update-a-feature-in-realtime", ["quakes-live"]);
    await page.evaluate(
      () =>
        new Promise<void>((resolve) => {
          let ticks = 0;
          document.getElementById("map")!.addEventListener("ml-map:layer-data-loaded", () => {
            if (++ticks >= 2) resolve();
          });
        })
    );
    expect(errors, `page errors:\n${errors.join("\n")}`).toEqual([]);
  });

  test("center-the-map-on-a-clicked-symbol: clicking a point centers the camera on it", async ({
    page,
  }) => {
    await guard(page);
    await openExample(page, "center-the-map-on-a-clicked-symbol", ["islands"]);

    const target = [-91.395, -0.9538] as const;
    const pt = await page.evaluate((lngLat) => {
      const map = (document.getElementById("map") as any).getMap();
      const p = map.project(lngLat as any);
      const rect = map.getCanvas().getBoundingClientRect();
      return { x: rect.left + p.x, y: rect.top + p.y };
    }, target);
    await page.waitForFunction(
      ({ x, y }) => {
        const map = (document.getElementById("map") as any).getMap();
        const rect = map.getCanvas().getBoundingClientRect();
        return (
          map.queryRenderedFeatures([x - rect.left, y - rect.top], { layers: ["islands"] })
            .length > 0
        );
      },
      pt,
      { timeout: 30_000 }
    );
    const settled = page.evaluate(
      () =>
        new Promise<{ lng: number; lat: number }>((resolve) => {
          const map = (document.getElementById("map") as any).getMap();
          map.once("moveend", () => resolve(map.getCenter()));
        })
    );
    await page.mouse.click(pt.x, pt.y);
    const center = await settled;
    expect(Math.abs(center.lng - target[0])).toBeLessThan(0.05);
    expect(Math.abs(center.lat - target[1])).toBeLessThan(0.05);
  });

  test("add-live-realtime-data: the poll loop keeps delivering data", async ({ page }) => {
    const errors = await guard(page);
    await openExample(page, "add-live-realtime-data", ["drone"]);

    // Two ticks past the initial load prove the interval loop, not just the
    // first fetch. Events arrive on the <ml-map> element itself.
    await page.evaluate(
      () =>
        new Promise<void>((resolve) => {
          let ticks = 0;
          document.getElementById("map")!.addEventListener("ml-map:layer-data-loaded", () => {
            if (++ticks >= 2) resolve();
          });
        })
    );

    expect(errors, `page errors:\n${errors.join("\n")}`).toEqual([]);
  });

  test("display-a-popup-on-hover: preview on hover, pin on click, suppress while pinned (U7)", async ({
    page,
  }) => {
    const errors = await guard(page);
    await openExample(page, "display-a-popup-on-hover", ["places"]);

    // Project a feature to screen coordinates and wait until hit-testable.
    const pointFor = async (lngLat: [number, number]) =>
      page.evaluate((coords) => {
        const map = (document.getElementById("map") as any).getMap();
        const p = map.project(coords);
        const rect = map.getCanvas().getBoundingClientRect();
        return { x: rect.left + p.x, y: rect.top + p.y };
      }, lngLat);
    const dc: [number, number] = [-77.032, 38.913];
    const chicago: [number, number] = [-87.65, 41.84];
    const pt = await pointFor(dc);
    await page.waitForFunction(
      ({ x, y }) => {
        const map = (document.getElementById("map") as any).getMap();
        const rect = map.getCanvas().getBoundingClientRect();
        return map.queryRenderedFeatures([x - rect.left, y - rect.top], { layers: ["places"] }).length > 0;
      },
      pt,
      { timeout: 30_000 }
    );

    // Hover: a chromeless preview appears.
    await page.mouse.move(pt.x, pt.y);
    const popup = page.locator(".maplibregl-popup");
    await expect(popup).toBeVisible();
    await expect(popup.locator("h3")).toHaveText("Washington DC");
    await expect(popup.locator(".maplibregl-popup-close-button")).toHaveCount(0);

    // Leave: the preview dismisses.
    await page.mouse.move(pt.x + 220, pt.y + 220);
    await expect(popup).toHaveCount(0);

    // Click pins: close button present, and hovering ANOTHER feature is
    // suppressed while the pin is open. Click 3px off the projected anchor —
    // still inside the 8px circle, but clear of the hover popup's tip DOM,
    // which sits exactly at the anchor pixel and would absorb the click.
    await page.mouse.move(pt.x + 3, pt.y + 3);
    await page.mouse.click(pt.x + 3, pt.y + 3);
    await expect(popup.locator(".maplibregl-popup-close-button")).toHaveCount(1);
    const chi = await pointFor(chicago);
    await page.mouse.move(chi.x, chi.y);
    await expect(popup).toHaveCount(1);
    await expect(popup.locator("h3")).toHaveText("Washington DC");

    // Dismiss the pin: hover previews resume.
    await popup.locator(".maplibregl-popup-close-button").click();
    await expect(popup).toHaveCount(0);
    await page.mouse.move(chi.x, chi.y);
    await expect(popup.locator("h3")).toHaveText("Chicago");

    expect(errors, `page errors:\n${errors.join("\n")}`).toEqual([]);
  });

  test("filter-features-with-global-state: a `state:` doc's global-state filter renders live (U1, seeds U8)", async ({
    page,
  }) => {
    test.skip(
      !vendorHasGlobalState(),
      `global-state expressions need maplibre-gl >= 5.6 (vendor is ${VENDOR_MAPLIBRE_VERSION}); U8 owns the sub-5.6 declared-absence posture`
    );

    const errors = await guard(page);
    await openExample(page, "filter-features-with-global-state", ["big-cities"]);

    // The filter's default (minPop: 5) let the big cities through…
    await page.waitForFunction(
      () => {
        const map = (document.getElementById("map") as any)?.getMap?.();
        return (
          (map?.queryRenderedFeatures?.(undefined, { layers: ["big-cities"] }) ?? []).length > 0
        );
      },
      undefined,
      { timeout: 30_000 }
    );

    // …and kept every below-threshold feature off the canvas — the filter
    // evaluated against real state, it didn't just fail open.
    const belowThreshold = await page.evaluate(() => {
      const map = (document.getElementById("map") as any).getMap();
      return map
        .queryRenderedFeatures(undefined, { layers: ["big-cities"] })
        .filter((f: any) => (f.properties?.pop ?? 0) < 5).length;
    });
    expect(belowThreshold, "sub-threshold features rendered — filter fell open").toBe(0);

    expect(errors, `page errors:\n${errors.join("\n")}`).toEqual([]);
  });
});

test.describe("load-data-from-a-stac-catalog: sources named by a STAC catalog (ml-37r.10)", () => {
  test("each stac: resolves to the asset its type reads; fitTo framed the catalog extent at load; the catalog's attribution shows; the popup reads the GeoParquet", async ({
    page,
  }) => {
    const errors = await guard(page);
    // The camera at ml-map:load, before any data: what framed it is the
    // catalog's extent (the fixture bbox is [10, 42, 10.4, 42.3]).
    await page.addInitScript(() => {
      document.addEventListener(
        "ml-map:load",
        (e) => {
          const map = (e.target as any).getMap();
          const c = map.getCenter();
          (window as any).__loadCamera = { center: [c.lng, c.lat], zoom: map.getZoom() };
        },
        true
      );
    });
    await openExample(page, "load-data-from-a-stac-catalog", ["imagery", "districts", "stations"]);
    const origin = new URL(page.url()).origin;
    const CLOUD = `${origin}/gallery-assets/cloud-native/`;

    // The renderer's document is the resolved one: url, format and
    // attribution in place of stac. One collection href, two source types,
    // two assets; the raster walked catalog → raster → raster/imagery → r1.
    const resolved = await page.evaluate(() => {
      const el = document.getElementById("map") as any;
      const sources = el.getRenderer().getDocument().sources;
      const pick = (s: any) => ({ url: s.url ?? null, format: s.format ?? null, attribution: s.attribution ?? null, stac: s.stac ?? null });
      return { districts: pick(sources.districts), stations: pick(sources.stations), imagery: pick(sources.imagery) };
    });
    expect(resolved.districts).toEqual({ url: `${CLOUD}districts.parquet`, format: "geoparquet", attribution: "maplibre-yaml fixtures · CC0-1.0", stac: null });
    expect(resolved.stations).toEqual({ url: `${CLOUD}districts.pmtiles`, format: "pmtiles", attribution: "maplibre-yaml fixtures · CC0-1.0", stac: null });
    expect(resolved.imagery).toEqual({ url: `${CLOUD}imagery.cog.tif`, format: "cog", attribution: "maplibre-yaml fixtures · CC-BY-4.0", stac: null });

    // What MapLibre holds: the protocol forms for the tiles and the COG,
    // decoded features (no url) for the GeoParquet.
    const style = await page.evaluate(() => {
      const map = (document.getElementById("map") as any).getMap();
      const s = map.getStyle().sources;
      return { districts: { type: s.districts.type, url: s.districts.url ?? null }, stations: { type: s.stations.type, url: s.stations.url }, imagery: { type: s.imagery.type, url: s.imagery.url } };
    });
    expect(style.districts).toEqual({ type: "geojson", url: null });
    expect(style.stations).toEqual({ type: "vector", url: `pmtiles://${CLOUD}districts.pmtiles` });
    expect(style.imagery).toEqual({ type: "raster", url: `cog://${CLOUD}imagery.cog.tif` });

    // fitTo framed the collection's extent at load, from the catalog.
    const camera = await page.evaluate(() => (window as any).__loadCamera);
    expect(camera, "no ml-map:load recorded").toBeTruthy();
    expect(Math.abs(camera.center[0] - 10.2), `centre ${camera.center}`).toBeLessThan(0.05);
    expect(Math.abs(camera.center[1] - 42.15), `centre ${camera.center}`).toBeLessThan(0.05);
    expect(camera.zoom, "zoom at load").toBeGreaterThan(8);

    // The attribution the reader sees is the catalog's providers and license.
    const attrib = page.locator("#map .maplibregl-ctrl-attrib");
    await expect(attrib).toContainText("maplibre-yaml fixtures · CC0-1.0");
    await expect(attrib).toContainText("maplibre-yaml fixtures · CC-BY-4.0");

    // The districts drew from the GeoParquet, the stations from the
    // archive's `points` layer.
    await page.waitForFunction(
      () => {
        const map = (document.getElementById("map") as any).getMap();
        return ["districts", "stations"].every((id) => map.queryRenderedFeatures(undefined, { layers: [id] }).length > 0);
      },
      undefined,
      { timeout: 30_000 }
    );

    // Clicking a district opens its popup with the name read from the GeoParquet
    // (inside one district: the bbox centre is on a shared corner).
    const hit = await page.evaluate(() => {
      const map = (document.getElementById("map") as any).getMap();
      const p = map.project([10.175, 42.125]);
      const rect = map.getCanvas().getBoundingClientRect();
      const f = map.queryRenderedFeatures([p.x, p.y], { layers: ["districts"] })[0];
      return { x: rect.left + p.x, y: rect.top + p.y, name: f?.properties?.name ?? null };
    });
    expect(hit.name, "no district at 10.175, 42.125").toBeTruthy();
    await page.mouse.click(hit.x, hit.y);
    const popup = page.locator(".maplibregl-popup");
    await expect(popup).toBeVisible();
    await expect(popup.locator("h3")).toHaveText(hit.name);

    await expect(page.locator("#map .ml-map-notice")).toHaveCount(0);
    expect(errors, `page errors:\n${errors.join("\n")}`).toEqual([]);
  });
});

test.describe("markers: DOM pins from the markers: block (U5)", () => {
  test("add-a-default-marker: one real DOM marker at the coordinate", async ({ page }) => {
    const errors = await guard(page);
    await openExample(page, "add-a-default-marker", []);
    await expect(page.locator(".maplibregl-marker")).toHaveCount(1);
    expect(errors, `page errors:\n${errors.join("\n")}`).toEqual([]);
  });

  test("add-custom-icons-with-markers: icon URLs render as img markers", async ({ page }) => {
    const errors = await guard(page);
    await openExample(page, "add-custom-icons-with-markers", []);
    const icons = page.locator("img.maplibregl-marker, .maplibregl-marker img, img[src*='icon-']");
    await expect(icons).toHaveCount(2);
    expect(errors, `page errors:\n${errors.join("\n")}`).toEqual([]);
  });

  test("attach-a-popup-to-a-marker-instance: clicking the pin toggles its trust-gated popup", async ({
    page,
  }) => {
    const errors = await guard(page);
    await openExample(page, "attach-a-popup-to-a-marker-instance", []);

    const marker = page.locator(".maplibregl-marker");
    await expect(marker).toHaveCount(1);
    await marker.click();

    const popup = page.locator(".maplibregl-popup");
    await expect(popup).toBeVisible();
    await expect(popup.locator("h3")).toHaveText("Hello Copenhagen!");

    await marker.click(); // toggle off — MapLibre's built-in behavior
    await expect(popup).toHaveCount(0);

    expect(errors, `page errors:\n${errors.join("\n")}`).toEqual([]);
  });
});

test.describe("params panel: parameters: + toggleable: drive the map (U8)", () => {
  const renderedCount = (page: Page, layer: string) =>
    page.evaluate(
      (l) =>
        (document.getElementById("map") as any)
          .getMap()
          .queryRenderedFeatures(undefined, { layers: [l] }).length,
      layer
    );

  test("create-a-time-slider: the range control drives the global-state filter", async ({
    page,
  }) => {
    test.skip(
      !vendorHasGlobalState(),
      `global-state needs maplibre-gl >= 5.6 (vendor is ${VENDOR_MAPLIBRE_VERSION})`
    );
    const errors = await guard(page);
    await openExample(page, "create-a-time-slider", ["cities"]);

    // Default year 1980: two of the five points pass the filter.
    await page.waitForFunction(
      () =>
        (document.getElementById("map") as any)
          .getMap()
          .queryRenderedFeatures(undefined, { layers: ["cities"] }).length === 2
    );

    const slider = page.locator(".ml-map-params input[type=range]");
    await expect(slider).toBeVisible();
    await slider.fill("2020");
    await page.waitForFunction(
      () =>
        (document.getElementById("map") as any)
          .getMap()
          .queryRenderedFeatures(undefined, { layers: ["cities"] }).length === 5
    );
    expect(errors, `page errors:\n${errors.join("\n")}`).toEqual([]);
  });

  test("filter-layer-symbols: toggles filter categories; the labeled layer gets a visibility checkbox", async ({
    page,
  }) => {
    test.skip(
      !vendorHasGlobalState(),
      `global-state needs maplibre-gl >= 5.6 (vendor is ${VENDOR_MAPLIBRE_VERSION})`
    );
    const errors = await guard(page);
    await openExample(page, "filter-layer-symbols-using-global-state", ["pois"]);
    await page.waitForFunction(
      () =>
        (document.getElementById("map") as any)
          .getMap()
          .queryRenderedFeatures(undefined, { layers: ["pois"] }).length === 4
    );

    // Uncheck "Parks": the two park features filter out.
    const parks = page.locator(".ml-map-params-row", { hasText: "Parks" }).locator("input");
    await parks.setChecked(false);
    await page.waitForFunction(
      () =>
        (document.getElementById("map") as any)
          .getMap()
          .queryRenderedFeatures(undefined, { layers: ["pois"] }).length === 2
    );

    // The layer's authored label put a whole-layer checkbox on the panel.
    const layerToggle = page
      .locator(".ml-map-params-layer", { hasText: "Points of interest" })
      .locator("input");
    await layerToggle.setChecked(false);
    await page.waitForFunction(() => {
      const map = (document.getElementById("map") as any).getMap();
      return map.getLayoutProperty("pois", "visibility") === "none";
    });
    expect(errors, `page errors:\n${errors.join("\n")}`).toEqual([]);
  });

  test("change-a-layers-color-with-buttons: the select writes global state", async ({
    page,
  }) => {
    test.skip(
      !vendorHasGlobalState(),
      `global-state needs maplibre-gl >= 5.6 (vendor is ${VENDOR_MAPLIBRE_VERSION})`
    );
    const errors = await guard(page);
    await openExample(page, "change-a-layers-color-with-buttons", ["district"]);

    await page.locator(".ml-map-params select").selectOption("1");
    const fill = await page.evaluate(
      () => (document.getElementById("map") as any).getMap().getGlobalState().fill
    );
    expect(fill).toBe("#e63946");
    expect(errors, `page errors:\n${errors.join("\n")}`).toEqual([]);
  });

  test("below the state floor, the panel degrades to a declared-absence notice", async ({
    page,
  }) => {
    test.skip(
      vendorHasGlobalState(),
      "this leg HAS global state; the notice posture belongs to the v4 leg"
    );
    const errors = await guard(page);
    await openExample(page, "params-declared-absence", ["dot"]);

    await expect(page.locator(".ml-map-params-notice")).toBeVisible();
    await expect(page.locator(".ml-map-params input")).toHaveCount(0);
    expect(errors, `page errors:\n${errors.join("\n")}`).toEqual([]);
  });

  // ui-review W1: the panel's line and the map's notice say what happens to
  // a layer that reads `global-state`, and no control is offered that does nothing.
  test("a layer reading global-state: drawn and driven at 5.6+; below it, not drawn, said truthfully, no checkbox", async ({
    page,
  }) => {
    const errors = await guard(page);
    if (vendorHasGlobalState()) {
      await openExample(page, "params-state-floor", ["pts", "plain"]);
      await expect(page.locator(".ml-map-params input[type=range]")).toHaveCount(1);
      await expect(page.locator(".ml-map-params input[type=checkbox]")).toHaveCount(2);
      await expect(page.locator(".ml-map-notice")).toHaveCount(0);
      expect(errors, `page errors:\n${errors.join("\n")}`).toEqual([]);
      return;
    }
    await openExample(page, "params-state-floor", ["plain"]);
    const line =
      `Layer pts isn't drawn: it reads global-state, which needs maplibre-gl 5.6 or later ` +
      `(this page runs ${VENDOR_MAPLIBRE_VERSION}).`;
    await expect(page.locator(".ml-map-notice")).toContainText(line);
    await expect(page.locator(".ml-map-params-notice")).toHaveText(
      `Parameter controls need maplibre-gl 5.6 or later (this page runs ${VENDOR_MAPLIBRE_VERSION}), so they aren't shown.`
    );
    // `plain` draws and keeps its checkbox; `pts` has none.
    await expect(page.locator(".ml-map-params input[type=checkbox]")).toHaveCount(1);
    await expect(page.locator(".ml-map-params label").filter({ hasText: "Plain" })).toHaveCount(1);
    await expect(page.locator(".ml-map-params label").filter({ hasText: "Points" })).toHaveCount(0);
    expect(await page.evaluate(() => !!(document.getElementById("map") as any).getMap().getLayer("pts"))).toBe(false);
    // The notice's line is logged as the map's (non-fatal) error too; nothing else.
    const others = errors.filter((e) => !/isn't drawn: it reads .global-state./.test(e));
    expect(others, `page errors:\n${others.join("\n")}`).toEqual([]);
  });
});

test.describe("images: declared images register before layers (U6)", () => {
  test("add-an-icon-to-the-map: the image is registered and the symbol renders it", async ({
    page,
  }) => {
    const errors = await guard(page);
    await openExample(page, "add-an-icon-to-the-map", ["logo"]);

    // Registered before layers (U6): the layer exists, so the image must too
    // — asserted now, not waited for, or a late registration would pass.
    const hasImage = await page.evaluate(() =>
      (document.getElementById("map") as any).getMap().hasImage("osgeo-logo")
    );
    expect(hasImage, "images: entry never reached map.addImage").toBe(true);

    await settledFrame(page);
    const rendered = await page.evaluate(
      () =>
        (document.getElementById("map") as any)
          .getMap()
          .queryRenderedFeatures(undefined, { layers: ["logo"] }).length
    );
    expect(rendered, "symbol layer rendered nothing").toBeGreaterThan(0);
    expect(errors, `page errors:\n${errors.join("\n")}`).toEqual([]);
  });

  test("use-a-fallback-image: coalesce falls back; a hard-missing ref warns exactly once", async ({
    page,
  }) => {
    const errors = await guard(page);
    const warnings: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "warning") warnings.push(message.text());
    });
    await openExample(page, "use-a-fallback-image", ["fallback"]);

    // Registered before layers (U6) — asserted as soon as the layer exists.
    const hasFallback = await page.evaluate(() =>
      (document.getElementById("map") as any).getMap().hasImage("fallback-marker")
    );
    expect(hasFallback).toBe(true);

    await settledFrame(page);
    const rendered = await page.evaluate(
      () =>
        (document.getElementById("map") as any)
          .getMap()
          .queryRenderedFeatures(undefined, { layers: ["fallback"] }).length
    );
    expect(rendered, "coalesce fell back to nothing: the symbol did not draw").toBeGreaterThan(0);
    // A coalesce miss is HANDLED — maplibre never fires styleimagemissing
    // for it, so the document produces no warning at all.
    expect(warnings.filter((w) => w.includes("primary-icon")).length).toBe(0);

    // A hard-missing reference (no coalesce) DOES fire it — and the renderer
    // warns once, not once per render. The name is one the document itself
    // uses: names only the basemap asks for are not the document's to warn
    // about (ml-aot.37).
    await page.evaluate(() => {
      const map = (document.getElementById("map") as any).getMap();
      map.setLayoutProperty("fallback", "icon-image", "primary-icon");
    });
    await page.waitForFunction(() =>
      (document.getElementById("map") as any).getMap().isStyleLoaded()
    );
    // Force additional renders — the warning must not repeat — and wait for
    // them to finish rather than for a fixed time.
    await page.evaluate(() => {
      const map = (document.getElementById("map") as any).getMap();
      map.panBy([30, 0], { duration: 0 });
      map.panBy([-30, 0], { duration: 0 });
    });
    await settledFrame(page);
    expect(
      warnings.filter((w) => w.includes('references image "primary-icon"')).length
    ).toBe(1);
    expect(errors, `page errors:\n${errors.join("\n")}`).toEqual([]);
  });

  test("a genuinely missing image the YAML names warns exactly once, however often it renders", async ({
    page,
  }) => {
    const errors = await guard(page);
    const warnings: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "warning") warnings.push(message.text());
    });
    // The same twin, with its layer naming an image nothing supplies: no
    // coalesce, no images: entry, not in the sprite.
    await page.route("**/configs/use-a-fallback-image.yaml", async (route) => {
      const original = await (await page.request.fetch(route.request())).text();
      const body = original.replace(
        /icon-image: \[.*\]/,
        'icon-image: "definitely-missing"'
      );
      expect(body).toContain('icon-image: "definitely-missing"');
      return route.fulfill({ body, contentType: "text/yaml" });
    });
    await openExample(page, "use-a-fallback-image", ["fallback"]);
    for (let i = 0; i < 3; i++) {
      await page.evaluate(() => {
        const map = (document.getElementById("map") as any).getMap();
        map.panBy([30, 0], { duration: 0 });
        map.panBy([-30, 0], { duration: 0 });
      });
      await settledFrame(page);
    }
    expect(
      warnings.filter((w) => w.includes('[maplibre-yaml] layer references image "definitely-missing"')).length
    ).toBe(1);
    expect(errors, `page errors:\n${errors.join("\n")}`).toEqual([]);
  });
});

test.describe("U16: YAML + JavaScript rows that 0.7 made YAML-only", () => {
  test("set-center-point-above-ground: elevation + centerClampedToGround ride config passthrough", async ({
    page,
  }) => {
    // `elevation` / `centerClampedToGround` and getCenterElevation() arrived
    // in maplibre-gl 5.0.0 (absent from the 4.7.1 bundle). On 4.x the
    // options are ignored, so there is nothing to assert.
    test.skip(
      !meetsVersion(VENDOR_MAPLIBRE_VERSION, "5.0.0"),
      `center elevation needs maplibre-gl >= 5.0.0 (vendor is ${VENDOR_MAPLIBRE_VERSION})`
    );
    const errors = await guard(page);
    await openExample(page, "set-center-point-above-ground", ["3d-buildings"]);
    const camera = await page.evaluate(() => {
      const map = (document.getElementById("map") as any).getMap();
      const src = map.getLayer("3d-buildings").source;
      return {
        elevation: map.getCenterElevation(),
        clamped: map.getCenterClampedToGround(),
        pitch: map.getPitch(),
        // qRF under a steep pitch with a raised centre is unreliable; the
        // fixture's building features reaching the source is the signal.
        buildings: map.querySourceFeatures(src, { sourceLayer: "building" }).length,
      };
    });
    expect(camera.elevation).toBe(541);
    expect(camera.clamped).toBe(false);
    expect(camera.pitch).toBe(70);
    expect(camera.buildings).toBeGreaterThan(0);
    expect(errors, `page errors:\n${errors.join("\n")}`).toEqual([]);
  });

  test("display-a-remote-svg-symbol: an images: entry rasterizes an SVG for a symbol", async ({
    page,
  }) => {
    const errors = await guard(page);
    await openExample(page, "display-a-remote-svg-symbol", ["svg-symbol"]);
    await page.waitForFunction(
      () =>
        (document.getElementById("map") as any)
          .getMap()
          .queryRenderedFeatures(undefined, { layers: ["svg-symbol"] }).length === 1
    );
    const size = await page.evaluate(() => {
      const map = (document.getElementById("map") as any).getMap();
      const img = map.style.getImage("maplibre-logo"); // internal: size check only
      return { has: map.hasImage("maplibre-logo"), w: img?.data?.width ?? 0 };
    });
    expect(size.has).toBe(true);
    expect(size.w).toBeGreaterThan(100); // the SVG's intrinsic size, not a 0×0 failure
    expect(errors, `page errors:\n${errors.join("\n")}`).toEqual([]);
  });

  test("filter-symbols-by-toggling-a-list: each labeled layer gets a panel checkbox that hides it", async ({
    page,
  }) => {
    const errors = await guard(page);
    const layers = ["poi-theatre", "poi-bar", "poi-bicycle", "poi-music"];
    await openExample(page, "filter-symbols-by-toggling-a-list", layers);
    const count = (layer: string) =>
      page.evaluate(
        (l) =>
          (document.getElementById("map") as any)
            .getMap()
            .queryRenderedFeatures(undefined, { layers: [l] }).length,
        layer
      );
    await expect.poll(() => count("poi-music"), { timeout: 15_000 }).toBe(3);

    await expect(page.locator(".ml-map-params-layer")).toHaveCount(4);
    await page.locator(".ml-map-params-layer", { hasText: "Music" }).locator("input").setChecked(false);
    await expect.poll(() => count("poi-music")).toBe(0);
    expect(await count("poi-theatre")).toBe(2); // the other layers are untouched
    expect(errors, `page errors:\n${errors.join("\n")}`).toEqual([]);
  });
});

test.describe("touch posture: hover popups don't exist on touch; tap uses click.popup (U7)", () => {
  test.use({ hasTouch: true });

  test("a tap opens the pinned click popup, never the chromeless hover one", async ({
    page,
  }) => {
    const errors = await guard(page);
    await openExample(page, "display-a-popup-on-hover", ["places"]);

    const pt = await page.evaluate(() => {
      const map = (document.getElementById("map") as any).getMap();
      const p = map.project([-77.032, 38.913]);
      const rect = map.getCanvas().getBoundingClientRect();
      return { x: rect.left + p.x, y: rect.top + p.y };
    });
    await page.waitForFunction(
      ({ x, y }) => {
        const map = (document.getElementById("map") as any).getMap();
        const rect = map.getCanvas().getBoundingClientRect();
        return map.queryRenderedFeatures([x - rect.left, y - rect.top], { layers: ["places"] }).length > 0;
      },
      pt,
      { timeout: 30_000 }
    );

    await page.touchscreen.tap(pt.x, pt.y);

    // The popup that opens is the PINNED one (close button present) — the
    // click.popup path, not the chromeless hover preview.
    const popup = page.locator(".maplibregl-popup");
    await expect(popup).toBeVisible();
    await expect(popup.locator(".maplibregl-popup-close-button")).toHaveCount(1);
    await expect(popup.locator("h3")).toHaveText("Washington DC");

    expect(errors, `page errors:\n${errors.join("\n")}`).toEqual([]);
  });
});

/**
 * Mapzen classics (U10′): the static presets ARE their own export (the CLI
 * suite pins `mlym emit --strict` → zero warnings). Here the browser proves
 * the look actually reaches the screen: buildings are drawn, the pattern
 * images are registered and bound, and the canvas is made of the preset's
 * ink and paper (or drafting blue) — not a blank or default-coloured map.
 */
test.describe("Mapzen classics: the static presets render their look (U10′)", () => {
  /** Count screenshot pixels within `tol` of each target colour. */
  async function colourCounts(
    page: Page,
    targets: Record<string, [number, number, number]>,
    tol = 24
  ) {
    const { PNG } = await import("pngjs");
    const shot = PNG.sync.read(await page.locator("#map").screenshot());
    const counts: Record<string, number> = Object.fromEntries(
      Object.keys(targets).map((k) => [k, 0])
    );
    for (let i = 0; i < shot.data.length; i += 4) {
      for (const [name, [r, g, b]] of Object.entries(targets)) {
        if (
          Math.abs(shot.data[i]! - r) <= tol &&
          Math.abs(shot.data[i + 1]! - g) <= tol &&
          Math.abs(shot.data[i + 2]! - b) <= tol
        )
          counts[name]! += 1;
      }
    }
    return { counts, total: shot.width * shot.height };
  }

  const settled = (page: Page) =>
    page.waitForFunction(
      () => {
        const map = (document.getElementById("map") as any)?.getMap?.();
        return Boolean(map && map.loaded() && map.areTilesLoaded());
      },
      undefined,
      { timeout: 60_000 }
    );

  test("crosshatch: hatched ground, plain lit buildings, pre-lit water, serif labels, the document's light", async ({
    page,
  }) => {
    const errors = await guard(page);
    await openExample(page, "crosshatch", ["buildings", "place-labels"]);
    await settled(page);

    const state = await page.evaluate(() => {
      const map = (document.getElementById("map") as any).getMap();
      const q = (id: string) => map.queryRenderedFeatures(undefined, { layers: [id] }).length;
      return {
        images: ["earth", "landuse", "water"].map((n) => map.hasImage(n)),
        // Walls carry no pattern: one sampled edge-on shimmers without mipmaps.
        pattern: map.getPaintProperty("buildings", "fill-extrusion-pattern") ?? null,
        wall: map.getPaintProperty("buildings", "fill-extrusion-color"),
        landcover: map.getPaintProperty("landcover", "fill-pattern"),
        light: map.getLight(),
        buildings: q("buildings"),
        water: q("water"),
        labels: q("place-labels"),
      };
    });
    expect(state.images, "a pattern image never reached map.addImage").toEqual([true, true, true]);
    expect(state.pattern).toBe(null);
    expect(state.wall).toBe("#ece6d4");
    // ml-gjf: a data-driven pattern survives validation and reaches MapLibre.
    expect(state.landcover).toEqual(["match", ["get", "class"], "sand", "earth", "landuse"]);
    expect(state.light).toMatchObject({ anchor: "map", position: [1.15, 239, 30] });
    expect(state.buildings, "no buildings drawn").toBeGreaterThan(100);
    expect(state.water).toBeGreaterThan(0);
    // Self-hosted Libre Baskerville Italic ranges load from the docs tree.
    expect(state.labels).toBeGreaterThan(0);

    // The hatch is on screen: Tangram's paper and the hatch strokes both
    // cover real area. The baked hatches are pre-filtered (softened strokes
    // at 85 % contrast), so a stroke is a mid-grey ink-on-paper tone rather
    // than full ink — and the buildings, plain lit walls of the same hue,
    // are hidden for the stroke count so only the ground speaks.
    const paperShare = await colourCounts(page, { paper: [249, 243, 227] });
    await page.evaluate(
      () =>
        new Promise<void>((r) => {
          const map = (document.getElementById("map") as any).getMap();
          map.setLayoutProperty("buildings", "visibility", "none");
          map.once("idle", () => r());
        })
    );
    const strokeShare = await colourCounts(page, { stroke: [137, 135, 130] });
    const paper = paperShare.counts.paper! / paperShare.total;
    const stroke = strokeShare.counts.stroke! / strokeShare.total;
    console.log(`[crosshatch] paper ${paper.toFixed(3)}, ground strokes ${stroke.toFixed(3)}`);
    expect(paper, "too little paper — hatch missing?").toBeGreaterThan(0.1);
    expect(stroke, "no hatch strokes on the ground — hatch missing?").toBeGreaterThan(0.03);
    expect(errors, `page errors:\n${errors.join("\n")}`).toEqual([]);
  });

  test("blueprint: drafting-grid ground under flat-shaded blue buildings", async ({ page }) => {
    const errors = await guard(page);
    await openExample(page, "blueprint", ["ground", "buildings"]);
    await settled(page);

    const state = await page.evaluate(() => {
      const map = (document.getElementById("map") as any).getMap();
      return {
        grid: map.hasImage("grid"),
        ground: map.getPaintProperty("ground", "background-pattern"),
        buildings: map.queryRenderedFeatures(undefined, { layers: ["buildings"] }).length,
      };
    });
    expect(state.grid).toBe(true);
    expect(state.ground).toBe("grid");
    expect(state.buildings).toBeGreaterThan(100);

    const { counts, total } = await colourCounts(
      page,
      { building: [0x1a, 0x56, 0xb0], sheet: [0x0b, 0x3d, 0x91] },
      40
    );
    expect(counts.building! / total, "no blue buildings on screen").toBeGreaterThan(0.1);
    expect(counts.sheet! / total, "no drafting sheet on screen").toBeGreaterThan(0.005);
    expect(errors, `page errors:\n${errors.join("\n")}`).toEqual([]);
  });
});

/**
 * In-browser reprojection pages (ml-cnv.8, ml-37r.12): the gallery's own
 * claims, on its hermetic twins. Each page's file is in a CRS other than
 * Web Mercator or plain longitude/latitude, so the assertions are about
 * *where* things land: the projected districts' corners on the lon/lat grid
 * the fixtures were made from, the UTM stations inside the same box, the
 * Alaska Albers box across 180° in one piece, the EPSG:4326 COG painted over
 * the island and nowhere else, the 0–360° grid's halves on the right sides
 * of 0°. Pixel alignment against each file's lon/lat twin lives in
 * e2e/reprojection.spec.ts; these prove the published documents.
 */
test.describe("reprojection pages: projected files land where they belong", () => {
  /** Console lines, for the one-note-per-file claim. */
  function consoleLines(page: Page): string[] {
    const lines: string[] = [];
    page.on("console", (m) => lines.push(m.text()));
    return lines;
  }

  /** Tiles loaded, nothing moving, and a settled frame after. */
  async function settledTiles(page: Page): Promise<void> {
    await page.waitForFunction(
      () => {
        const map = (document.getElementById("map") as any)?.getMap?.();
        return Boolean(map && map.loaded() && map.areTilesLoaded() && !map.isMoving());
      },
      undefined,
      { timeout: 60_000 }
    );
    await settledFrame(page);
  }

  /** The view fitTo framed, longitude normalised to ±180. */
  async function view(page: Page) {
    return page.evaluate(() => {
      const map = (document.getElementById("map") as any).getMap();
      const c = map.getCenter();
      return { lng: ((((c.lng + 180) % 360) + 360) % 360) - 180, lat: c.lat, zoom: map.getZoom() };
    });
  }

  /** A source's decoded features (getData from maplibre-gl 4.? on; _data before). */
  async function sourceFeatures(page: Page, source: string): Promise<any[]> {
    return page.evaluate(async (source) => {
      const src = (document.getElementById("map") as any).getMap().getSource(source);
      const data = typeof src.getData === "function" ? await src.getData() : src._data;
      return data?.features ?? [];
    }, source);
  }

  /** The canvas's RGB at the screen positions of the given [lng, lat]s. */
  async function pixelsAt(
    page: Page,
    lngLats: Array<[number, number]>
  ): Promise<Array<[number, number, number]>> {
    const { PNG } = await import("pngjs");
    const points: Array<[number, number]> = await page.evaluate((lngLats) => {
      const map = (document.getElementById("map") as any).getMap();
      return lngLats.map((ll) => {
        const p = map.project(ll);
        return [Math.round(p.x), Math.round(p.y)];
      });
    }, lngLats);
    const png = PNG.sync.read(await page.locator("#map canvas.maplibregl-canvas").screenshot());
    return points.map(([x, y]) => {
      expect(x >= 0 && x < png.width && y >= 0 && y < png.height, `(${x}, ${y}) on the canvas`).toBe(true);
      const i = (y * png.width + x) * 4;
      return [png.data[i]!, png.data[i + 1]!, png.data[i + 2]!];
    });
  }

  /** The local basemap's background (examples/verification/configs/local-style.json). */
  const BACKGROUND: [number, number, number] = [0xcf, 0xe8, 0xc9];
  const distance = (a: number[], b: number[]) => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);

  /** One "reprojecting it in the browser" console note for `file`, naming `crs`. */
  function expectOneNote(lines: string[], file: string, crs: string) {
    const notes = lines.filter((l) => l.includes(`/${file}"`) && l.includes("reprojecting it in the browser"));
    expect(notes, `${file}\n${lines.join("\n")}`).toHaveLength(1);
    expect(notes[0]).toContain(`is in ${crs}; reprojecting it in the browser.`);
  }

  test("draw-projected-vector-data: state-plane districts and UTM stations land on the lon/lat grid, framed by fitTo", async ({
    page,
  }) => {
    const errors = await guard(page);
    const lines = consoleLines(page);
    await openExample(page, "draw-projected-vector-data", ["districts", "stations"]);
    await page.waitForFunction(
      () => {
        const map = (document.getElementById("map") as any).getMap();
        return map.querySourceFeatures("districts").length > 0 && map.querySourceFeatures("stations").length > 0;
      },
      undefined,
      { timeout: 60_000 }
    );
    await settledTiles(page);

    // fitTo frames the districts' extent (10.0–10.4°E, 42.0–42.3°N), not [10.2, 42.15] z8 as written.
    const v = await view(page);
    expect(Math.abs(v.lng - 10.2), JSON.stringify(v)).toBeLessThan(0.05);
    expect(Math.abs(v.lat - 42.15), JSON.stringify(v)).toBeLessThan(0.05);
    expect(v.zoom).toBeGreaterThan(8.5);

    // The fixture's grid (scripts/fixtures/cloud-native.py): district (i, j)
    // has its south-west corner at (10.0 + 0.05 i, 42.0 + 0.05 j) and is
    // named "District <A+i><j+1>". E4's is exactly (10.2, 42.15); read back
    // from EPSG:2272 feet it lands within a metre of it.
    const districts = await sourceFeatures(page, "districts");
    expect(districts).toHaveLength(48);
    const e4 = districts.find((f) => f.properties.name === "District E4");
    const [x0, y0] = e4.geometry.coordinates[0][0];
    expect(Math.abs(x0 - 10.2), `E4 corner ${x0}, ${y0}`).toBeLessThan(1e-5);
    expect(Math.abs(y0 - 42.15), `E4 corner ${x0}, ${y0}`).toBeLessThan(1e-5);

    // And it is drawn there: the district under the middle of its cell is E4.
    const hit = await page.evaluate(() => {
      const map = (document.getElementById("map") as any).getMap();
      const p = map.project([10.225, 42.175]);
      return map.queryRenderedFeatures([p.x, p.y], { layers: ["districts"] }).map((f: any) => f.properties.name);
    });
    expect(hit).toEqual(["District E4"]);

    // The 400 stations, read from UTM 32N metres, all fall inside the box
    // the fixture drew them in, and are on screen.
    const stations = await sourceFeatures(page, "stations");
    expect(stations).toHaveLength(400);
    const outside = stations.filter((s) => {
      const [lng, lat] = s.geometry.coordinates;
      return !(lng >= 10.0 - 1e-6 && lng <= 10.4 + 1e-6 && lat >= 42.0 - 1e-6 && lat <= 42.3 + 1e-6);
    });
    expect(outside.map((s) => s.geometry.coordinates)).toEqual([]);
    const drawn = await page.evaluate(() => {
      const map = (document.getElementById("map") as any).getMap();
      const ids = map.queryRenderedFeatures(undefined, { layers: ["stations"] }).map((f: any) => f.properties.id);
      return new Set(ids).size;
    });
    expect(drawn).toBeGreaterThan(380);

    // One console note per file, naming its CRS; nothing on the map.
    expectOneNote(lines, "districts-2272.parquet", "EPSG:2272");
    expectOneNote(lines, "points-32632.fgb", "EPSG:32632");
    await expect(page.locator("#map .ml-map-notice")).toHaveCount(0);
    expect(errors, `page errors:\n${errors.join("\n")}`).toEqual([]);
  });

  test("data-across-the-antimeridian: the Alaska Albers box across 180° is one piece, framed on the Aleutians", async ({
    page,
  }) => {
    const errors = await guard(page);
    const lines = consoleLines(page);
    await openExample(page, "data-across-the-antimeridian", ["boxes", "meridian"]);
    await page.waitForFunction(
      () => (document.getElementById("map") as any).getMap().querySourceFeatures("boxes").length > 0,
      undefined,
      { timeout: 60_000 }
    );
    await settledTiles(page);

    // fitTo frames the boxes (176°E to 168°W), not the world the document opened on.
    const v = await view(page);
    expect(Math.abs(v.lng - -176), JSON.stringify(v)).toBeLessThan(2);
    expect(Math.abs(v.lat - 52.7), JSON.stringify(v)).toBeLessThan(1);
    expect(v.zoom).toBeGreaterThan(4);

    // The box across 180° keeps contiguous longitudes past -180°: a few
    // degrees wide, not a band 356° round the world.
    const boxes = await sourceFeatures(page, "boxes");
    expect(boxes.map((f) => f.properties.name).sort()).toEqual(["across 180°", "east of 180°", "west of 180°"]);
    const across = boxes.find((f) => f.properties.name === "across 180°");
    const lngs: number[] = across.geometry.coordinates[0].map((c: number[]) => c[0]);
    const [west, east] = [Math.min(...lngs), Math.max(...lngs)];
    expect(west, `${west} to ${east}`).toBeLessThan(-180);
    expect(east, `${west} to ${east}`).toBeGreaterThan(-180);
    expect(east - west).toBeLessThan(10);

    // Drawn either side of the dashed 180° line: the same box just west and just east of it.
    const hits = await page.evaluate(() => {
      const map = (document.getElementById("map") as any).getMap();
      return [-180.3, -179.7].map((lng) => {
        const p = map.project([lng, 52.7]);
        return map.queryRenderedFeatures([p.x, p.y], { layers: ["boxes"] }).map((f: any) => f.properties.name);
      });
    });
    expect(hits).toEqual([["across 180°"], ["across 180°"]]);

    expectOneNote(lines, "aleutians-3338.fgb", "EPSG:3338");
    await expect(page.locator("#map .ml-map-notice")).toHaveCount(0);
    expect(errors, `page errors:\n${errors.join("\n")}`).toEqual([]);
  });

  test("add-a-lon-lat-cog: the EPSG:4326 COGs paint the island and leave the basemap outside the file", async ({
    page,
  }) => {
    const errors = await guard(page);
    await openExample(page, "add-a-lon-lat-cog", ["imagery", "hills"]);
    await settledTiles(page);

    // fitTo frames the file's extent, read from its header.
    const v = await view(page);
    expect(Math.abs(v.lng - 10.2), JSON.stringify(v)).toBeLessThan(0.05);
    expect(Math.abs(v.lat - 42.15), JSON.stringify(v)).toBeLessThan(0.05);
    expect(v.zoom).toBeGreaterThan(8.5);

    // The island's centre is painted; at the canvas's west and east edges,
    // beyond the file's extent (the viewer is wider than the island), the
    // basemap shows.
    const { west, east } = await page.evaluate(() => {
      const map = (document.getElementById("map") as any).getMap();
      const { width, height } = map.getCanvas().getBoundingClientRect();
      return {
        west: map.unproject([10, height / 2]).toArray(),
        east: map.unproject([width - 10, height / 2]).toArray(),
      };
    });
    expect(west[0], "the view reaches west of the file").toBeLessThan(9.85);
    expect(east[0], "the view reaches east of the file").toBeGreaterThan(10.55);
    const [centre, outW, outE] = await pixelsAt(page, [[10.2, 42.15], west, east]);
    expect(distance(centre!, BACKGROUND), `island centre ${centre}`).toBeGreaterThan(40);
    expect(distance(outW!, BACKGROUND), `west of the file ${outW}`).toBeLessThan(6);
    expect(distance(outE!, BACKGROUND), `east of the file ${outE}`).toBeLessThan(6);

    await expect(page.locator("#map .ml-map-notice")).toHaveCount(0);
    expect(errors, `page errors:\n${errors.join("\n")}`).toEqual([]);
  });

  test("add-a-projected-cog: the UTM 32N COGs paint the island, framed from the header, and leave the basemap outside the file", async ({
    page,
  }) => {
    const errors = await guard(page);
    const lines = consoleLines(page);
    await openExample(page, "add-a-projected-cog", ["imagery", "hills"]);
    await settledTiles(page);

    // fitTo frames the file's extent, read from its UTM header and converted
    // to lon/lat, not [10.2, 42.15] z9 as written.
    const v = await view(page);
    expect(Math.abs(v.lng - 10.2), JSON.stringify(v)).toBeLessThan(0.05);
    expect(Math.abs(v.lat - 42.15), JSON.stringify(v)).toBeLessThan(0.05);
    expect(v.zoom).toBeGreaterThan(8);

    // The elevation file drives a hillshade layer, and its tiles loaded.
    const hills = await page.evaluate(() => {
      const map = (document.getElementById("map") as any).getMap();
      const layer = map.getLayer("hills");
      return { type: layer?.type, source: layer?.source, loaded: map.isSourceLoaded("elevation") };
    });
    expect(hills).toEqual({ type: "hillshade", source: "elevation", loaded: true });

    // The island's centre is painted; at the canvas's west and east edges,
    // beyond the file's footprint (the UTM rectangle reaches a little past
    // 10.0–10.4°E; the viewer is wider than the island), the basemap shows.
    const { west, east } = await page.evaluate(() => {
      const map = (document.getElementById("map") as any).getMap();
      const { width, height } = map.getCanvas().getBoundingClientRect();
      return {
        west: map.unproject([10, height / 2]).toArray(),
        east: map.unproject([width - 10, height / 2]).toArray(),
      };
    });
    expect(west[0], "the view reaches west of the file").toBeLessThan(9.8);
    expect(east[0], "the view reaches east of the file").toBeGreaterThan(10.6);
    const [centre, outW, outE] = await pixelsAt(page, [[10.2, 42.15], west, east]);
    expect(distance(centre!, BACKGROUND), `island centre ${centre}`).toBeGreaterThan(40);
    expect(distance(outW!, BACKGROUND), `west of the file ${outW}`).toBeLessThan(6);
    expect(distance(outE!, BACKGROUND), `east of the file ${outE}`).toBeLessThan(6);

    // Warped per tile, not reprojected on read: no console note, no notice.
    expect(lines.filter((l) => l.includes("reprojecting it in the browser") && l.includes(".tif"))).toEqual([]);
    await expect(page.locator("#map .ml-map-notice")).toHaveCount(0);
    expect(errors, `page errors:\n${errors.join("\n")}`).toEqual([]);
  });

  test("add-a-global-grid-cog: the 0–360° grid's eastern half draws west of 0°", async ({ page }) => {
    const errors = await guard(page);
    await openExample(page, "add-a-global-grid-cog", ["grid"]);
    await settledTiles(page);

    // Each 5° column holds its number, coloured by viridis from purple (0)
    // to yellow (71). At 90°E, column 18 (blue-purple); at 90°W, which is
    // 270° in the file, column 54 (green-yellow). Both painted, and the west
    // one is the greener: the file's 180–360° half is drawn west of 0°.
    const [east, west] = await pixelsAt(page, [
      [90, 0],
      [-90, 0],
    ]);
    expect(distance(east!, BACKGROUND), `90°E ${east}`).toBeGreaterThan(40);
    expect(distance(west!, BACKGROUND), `90°W ${west}`).toBeGreaterThan(30);
    expect(west![1] - east![1], `green at 90°W ${west}, at 90°E ${east}`).toBeGreaterThan(40);
    expect(east![2] - west![2], `blue at 90°E ${east}, at 90°W ${west}`).toBeGreaterThan(20);

    await expect(page.locator("#map .ml-map-notice")).toHaveCount(0);
    expect(errors, `page errors:\n${errors.join("\n")}`).toEqual([]);
  });
});
