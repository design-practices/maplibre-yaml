/**
 * The flow layer's frame-rate cost on SwiftShader — a regression tripwire
 * (ml-nb1.3 U9), modelled on e2e/effects-perf.spec.ts.
 *
 * @remarks
 * The measure is a RATIO: the null.earth page's frame rate with its `flow`
 * layer drawing over the same page with the layer hidden (`visible: false`
 * in the served document, so it neither draws nor asks for frames), both
 * with the camera panning every frame so MapLibre renders continuously.
 * Samples are interleaved, each in a fresh browser context, and the
 * reported ratio is the MEDIAN of per-round paired ratios, so load drift
 * cancels. The document is served as written (its `flow-count`, which
 * scales with the map's area), on a 640 × 400 map.
 *
 * Software GL says nothing about a GPU budget; the ratio only means
 * something relative to itself. The spec fails when the ratio drops more
 * than `tolerance` below e2e/perf-baselines/flow-swiftshader.json — on CI
 * (CI=true) or with FLOW_PERF_ENFORCE=1, and only against a baseline that
 * is not `provisional` (one recorded on a developer box, until CI's own
 * numbers replace it). While the baseline is provisional, a CI run says so
 * loudly — a `::warning::` annotation and a test annotation — rather than
 * passing quietly. GPU and phone measurements are recorded in bead
 * ml-nb1.3, not here. A sample that hits a page error, a console error or
 * an off-origin request fails the spec (guard()).
 *
 *   FLOW_PERF_RECORD=1        re-record the baseline (no assertion)
 *   FLOW_PERF_ROUNDS=n        paired samples (default 5)
 *   FLOW_PERF_SAMPLE_MS=ms    sample length (default 5000)
 *   FLOW_PERF_ENFORCE=1       assert the tripwire outside CI too
 */
import { test, expect, type Browser } from "@playwright/test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ORIGIN, PAGE, VENDOR_MAJOR, VENDOR_VERSION, editDocument, guard, waitReady } from "./null-earth-page";

const RECORD = !!process.env.FLOW_PERF_RECORD;
const ROUNDS = Number(process.env.FLOW_PERF_ROUNDS ?? 5);
const SAMPLE_MS = Number(process.env.FLOW_PERF_SAMPLE_MS ?? 5000);
const ENFORCE = !!process.env.CI || !!process.env.FLOW_PERF_ENFORCE;
const VIEWPORT = { width: 640, height: 400 };
const BASELINE = join(process.cwd(), "e2e/perf-baselines/flow-swiftshader.json");

/** One panning-camera sample of the page, the flow layer drawn or hidden, in a fresh context. */
async function sample(browser: Browser, flow: boolean, errors: string[]): Promise<{ fps: number; renderer: string }> {
  const ctx = await browser.newContext({ viewport: VIEWPORT });
  const page = await ctx.newPage();
  const sampleErrors = await guard(page);
  try {
    if (!flow) await editDocument(page, [[/(    source: wind\n)/, "$1    visible: false\n"]]);
    await page.goto(`${ORIGIN}${PAGE}`);
    await waitReady(page);
    return await page.evaluate(
      async ([ms, withFlow]) => {
        const { el, map } = (window as any).__nullEarth;
        await Promise.all([el.gridReady("wind"), el.gridReady("temp")]);
        await new Promise<void>((resolve) => {
          const check = () => (map.getLayer("wind-flow") || !withFlow ? resolve() : setTimeout(check, 50));
          check();
        });
        // Let the first frames (the flow chunk's programs, the trail textures) pass.
        await new Promise((r) => setTimeout(r, 1500));
        let renders = 0;
        const onRender = () => renders++;
        map.on("render", onRender);
        // Pan every frame: MapLibre renders continuously with or without the layer.
        let lng = -30;
        let panning = true;
        const pan = () => {
          if (!panning) return;
          lng += 0.2;
          map.jumpTo({ center: [lng, 25] });
          requestAnimationFrame(pan);
        };
        requestAnimationFrame(pan);
        const start = performance.now();
        await new Promise((r) => setTimeout(r, ms));
        panning = false;
        map.off("render", onRender);
        const fps = (renders * 1000) / (performance.now() - start);
        const gl = map.getCanvas().getContext("webgl2");
        const ext = gl?.getExtension("WEBGL_debug_renderer_info");
        return { fps, renderer: ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : "unknown" };
      },
      [SAMPLE_MS, flow] as const
    );
  } finally {
    await ctx.close();
    errors.push(...sampleErrors.map((e) => `${flow ? "flow" : "hidden"} sample: ${e}`));
  }
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

test("the flow layer's frame rate relative to the same page without it (SwiftShader tripwire)", async ({ browser }) => {
  test.skip(VENDOR_MAJOR < 5, "flow layers need maplibre-gl >= 5");
  test.setTimeout(15 * 60_000);

  let renderer = "unknown";
  const errors: string[] = [];
  const staticFps: number[] = [];
  const flowFps: number[] = [];
  for (let i = 0; i < ROUNDS; i++) {
    const s = await sample(browser, false, errors);
    const f = await sample(browser, true, errors);
    renderer = f.renderer;
    staticFps.push(+s.fps.toFixed(2));
    flowFps.push(+f.fps.toFixed(2));
  }
  expect(errors, "page errors, console errors or off-origin requests while sampling").toEqual([]);
  const ratios = flowFps.map((f, i) => +(f / staticFps[i]!).toFixed(3));
  const ratio = +median(ratios).toFixed(3);
  const result = { renderer, maplibre: VENDOR_VERSION, viewport: VIEWPORT, rounds: ROUNDS, sampleMs: SAMPLE_MS, recorded: new Date().toISOString().slice(0, 10), ratio, ratios, staticFps, flowFps };
  console.log(`[flow-perf] ${JSON.stringify(result)}`);
  mkdirSync(join(process.cwd(), "e2e/generated"), { recursive: true });
  writeFileSync(join(process.cwd(), "e2e/generated/flow-perf.json"), JSON.stringify(result, null, 2));
  if (process.env.CI) {
    // CI's measurement must be readable from a passing run: the list reporter's
    // log scrolls away and e2e/report / e2e/results upload only on failure. The
    // per-leg file is uploaded by ci.yml as the `flow-perf-<matrix leg>`
    // artifact (if: always()), and the notice lands in the run summary.
    const ci = { ...result, timestamp: new Date().toISOString() };
    writeFileSync(join(process.cwd(), `e2e/generated/flow-perf-${VENDOR_VERSION}.json`), JSON.stringify(ci, null, 2) + "\n");
    process.stdout.write(`::notice title=flow-perf::${JSON.stringify(ci)}\n`);
  }

  if (RECORD) {
    const baseline = {
      $comment:
        "SwiftShader regression tripwire for the flow layer (e2e/flow-perf.spec.ts). The spec fails on CI when the " +
        "flow/static frame-rate ratio of the null.earth page drops more than `tolerance` below `ratio`. One ratio is " +
        "compared across the CI matrix's maplibre-gl legs (5.24, 6.12, 6.19); the flow layer needs >= 5, so 4.x skips. " +
        "Re-record with FLOW_PERF_RECORD=1 VERIFY_PORT=<port> pnpm exec playwright test e2e/flow-perf.spec.ts after an " +
        "intended performance change, and say why in the PR. A `provisional` baseline (recorded on a developer box) is " +
        "reported, not enforced: CI emits a ::warning:: and a test annotation while it stands. The first baseline is " +
        "recorded from CI before the 0.12 release: every CI leg uploads its measurement as the `flow-perf-<matrix leg>` " +
        "artifact (e2e/generated/flow-perf-<maplibre version>.json; also a ::notice in the run summary) — fetch the " +
        "^6.12.0 leg's with gh run download <run-id> -n 'flow-perf-^6.12.0' and copy its fields into this file with " +
        "source 'CI: run <run-id>' and provisional: false.",
      tolerance: 0.15,
      provisional: !process.env.CI,
      source: process.env.CI ? "CI" : "local",
      method: `median of ${ROUNDS} paired ${SAMPLE_MS / 1000} s samples (flow fps / hidden-flow fps, camera panning every frame, fresh browser context per sample)`,
      ...result,
    };
    mkdirSync(join(process.cwd(), "e2e/perf-baselines"), { recursive: true });
    writeFileSync(BASELINE, JSON.stringify(baseline, null, 2) + "\n");
    return;
  }

  const baseline = JSON.parse(readFileSync(BASELINE, "utf8")) as { tolerance: number; ratio: number; provisional?: boolean };
  test.skip(!/swiftshader/i.test(renderer), `the tripwire baseline is SwiftShader's; this run rendered on ${renderer}`);
  const floor = baseline.ratio * (1 - baseline.tolerance);
  if (baseline.provisional) {
    const note =
      `flow-perf baseline is provisional (recorded locally): ratio ${ratio} vs ${baseline.ratio}, floor ${floor.toFixed(3)} ` +
      "— not enforced; record it from the CI artifact (flow-perf-<leg>, provisional: false) before release";
    test.info().annotations.push({ type: "warning", description: note });
    if (process.env.CI) console.log(`::warning title=flow-perf baseline provisional::${note}`);
  }
  if (!ENFORCE || baseline.provisional) {
    if (ratio < floor) {
      console.warn(
        `[flow-perf] ratio ${ratio} is below the tripwire floor ${floor.toFixed(3)} ` +
          (baseline.provisional ? "(the baseline is provisional: re-record it from CI)" : "(not enforced outside CI; FLOW_PERF_ENFORCE=1 to gate)")
      );
    }
    return;
  }
  expect(ratio, `flow/static ratio ${ratio} fell more than ${baseline.tolerance * 100}% below its baseline ${baseline.ratio}`).toBeGreaterThanOrEqual(floor);
});
