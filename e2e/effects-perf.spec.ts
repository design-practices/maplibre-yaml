/**
 * KTD7 performance harness for @maplibre-yaml/effects, re-baselined per
 * Amendment A1 D-A2.
 *
 * @remarks
 * The budget is a RATIO: each effect's frame rate over the same document's
 * static fallback (the same map without the effect), measured in the same
 * run, over 6-second samples of a continuous camera rotation, interleaved
 * so drift on a loaded machine hits both, a fresh browser context per
 * sample. The ≥ 0.8× budget itself is judged on real GPUs (the maintainer's
 * M2 plus a reference machine; record with `EFFECTS_PERF_GPU=1`). CI renders
 * on SwiftShader, where the ratio only means something relative to itself,
 * so CI runs this as a REGRESSION TRIPWIRE: it fails when an effect's ratio
 * drops more than `tolerance` (10%) below its recorded value in
 * e2e/perf-baselines/effects-swiftshader.json.
 *
 *   EFFECTS_PERF_RECORD=1  re-record the SwiftShader baseline (no assertion)
 *   EFFECTS_PERF_GPU=1     real GPU via ANGLE/Vulkan; writes
 *                          e2e/generated/effects-perf-gpu.json (no assertion)
 *   EFFECTS_PERF_ROUNDS=n  paired samples per effect (default 5)
 *   EFFECTS_PERF_SAMPLE_MS=ms  sample length (default 6000)
 *   EFFECTS_PERF_VIEWPORT=WxH  (default 640x400; 1920x1200 with GPU)
 *   EFFECTS_PERF_ENFORCE=1 assert the tripwire outside CI too (CI=true
 *                          always asserts; a loaded developer box makes
 *                          software-GL ratios too noisy to gate on)
 *
 * The reported ratio is the MEDIAN of per-round paired ratios (effect fps /
 * static fps from back-to-back samples), so load drift between rounds
 * cancels instead of compounding.
 *
 * The `screen-bloom` case (ml-3mwb U8) times the screen backend's bloom
 * over the screen fixture two ways: the same fps ratio (bloom over the
 * same document without it), and the pass's own GL time between 1-px
 * `readPixels` fences (S2: `gl.finish()` does not wait in Chromium; a
 * readback does), which is far less load-sensitive on SwiftShader. Its
 * baseline entry (`screen.screen-bloom`) is a tripwire on the ratio like
 * the effects'; the fenced ms is recorded for context.
 */
import { test, expect, type Browser, type Page } from "@playwright/test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const PORT = Number(process.env.VERIFY_PORT ?? 4174);
const ORIGIN = `http://localhost:${PORT}`;
const PAGE = "/examples/verification/effects/index.html";
const VENDOR_MAJOR = Number(
  JSON.parse(readFileSync(join(process.cwd(), "node_modules/maplibre-gl/package.json"), "utf8")).version.split(".")[0]
);
const GPU = !!process.env.EFFECTS_PERF_GPU;
const RECORD = !!process.env.EFFECTS_PERF_RECORD;
const ROUNDS = Number(process.env.EFFECTS_PERF_ROUNDS ?? 5);
const SAMPLE_MS = Number(process.env.EFFECTS_PERF_SAMPLE_MS ?? 6000);
/** The tripwire is a CI gate (D-A2); locally it reports unless asked to enforce. */
const ENFORCE = !!process.env.CI || !!process.env.EFFECTS_PERF_ENFORCE;
// SwiftShader frame time scales with pixels: a small viewport gives many
// more frames per 5 s sample, which is what makes the ratio stable.
const [VW, VH] = (process.env.EFFECTS_PERF_VIEWPORT ?? (GPU ? "1920x1200" : "640x400")).split("x").map(Number);
const VIEWPORT = { width: VW!, height: VH! };
const BASELINE = join(process.cwd(), "e2e/perf-baselines/effects-swiftshader.json");

/** The documents, and the effect each one carries. */
const EFFECTS = [
  { type: "tonal-hatch", doc: "crosshatch" },
  { type: "blueprint", doc: "blueprint" },
] as const;

if (GPU) {
  test.use({
    launchOptions: {
      args: [
        "--use-angle=vulkan",
        "--enable-features=Vulkan",
        "--ignore-gpu-blocklist",
        "--enable-gpu",
        "--disable-gpu-vsync",
        "--disable-frame-rate-limit",
      ],
    },
  });
}

async function hermetic(page: Page): Promise<void> {
  await page.route("**/*", (route) =>
    /^https?:\/\/(localhost|127\.0\.0\.1)[:/]/.test(route.request().url()) || /^(data|blob):/.test(route.request().url())
      ? route.continue()
      : route.abort()
  );
}

/**
 * One rotating-camera sample in a fresh context. `fence`: the shadow pass
 * is timed with 1-px readPixels fences (gl.finish() does not fence in
 * Chromium — S1), which slows the frame, so a fenced sample reports only
 * the pass time, never an fps that enters a ratio.
 */
async function sample(
  browser: Browser,
  query: string,
  fence = false
): Promise<{ fps: number; lostDuring: number; renderer: string; fencedMs?: number }> {
  const ctx = await browser.newContext({ baseURL: ORIGIN, viewport: VIEWPORT });
  const page = await ctx.newPage();
  await hermetic(page);
  try {
    await page.goto(`${PAGE}?${query}`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => (window as any).__fx?.ready, undefined, { timeout: 90_000 });
    return await page.evaluate(async ([ms, fence]) => {
      const s = (window as any).__fx;
      await s.whenEffectsReady();
      await s.idle();
      const shadows = s.shadows?.();
      if (fence) shadows?.set({}, { fence: true });
      const fenced0 = shadows ? { ms: shadows.stats.fencedMs, n: shadows.stats.fencedFrames } : null;
      const before = s.contextLosses;
      const { fps } = await s.sampleFps(ms);
      const gl = s.map.getCanvas().getContext("webgl2");
      const ext = gl?.getExtension("WEBGL_debug_renderer_info");
      const frames = shadows && fenced0 ? shadows.stats.fencedFrames - fenced0.n : 0;
      return {
        fps,
        lostDuring: s.contextLosses - before,
        renderer: ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : "unknown",
        ...(fence && frames > 0 ? { fencedMs: (shadows.stats.fencedMs - fenced0!.ms) / frames } : {}),
      };
    }, [SAMPLE_MS, fence] as const);
  } finally {
    await ctx.close();
  }
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

test("KTD7: each effect's frame rate relative to its static fallback (D-A2 tripwire)", async ({ browser }) => {
  test.skip(VENDOR_MAJOR < 5, "the extrusions backend needs maplibre-gl 5");
  test.setTimeout(30 * 60_000);

  let renderer = "unknown";
  const report: Record<string, { staticFps: number[]; effectFps: number[]; ratios: number[]; ratio: number }> = {};
  for (const { type, doc } of EFFECTS) {
    const staticFps: number[] = [];
    const effectFps: number[] = [];
    for (let i = 0; i < ROUNDS; i++) {
      const s = await sample(browser, `doc=${doc}&fx=0`);
      const e = await sample(browser, `doc=${doc}`);
      renderer = e.renderer;
      // a sample across a WebGL context loss is not a measurement
      expect(s.lostDuring + e.lostDuring, "WebGL context lost during a sample").toBe(0);
      staticFps.push(+s.fps.toFixed(2));
      effectFps.push(+e.fps.toFixed(2));
    }
    const ratios = effectFps.map((e, i) => +(e / staticFps[i]!).toFixed(3));
    report[type] = { staticFps, effectFps, ratios, ratio: +median(ratios).toFixed(3) };
  }
  const result = {
    renderer,
    viewport: VIEWPORT,
    rounds: ROUNDS,
    recorded: new Date().toISOString().slice(0, 10),
    effects: report,
  };
  console.log(`[effects-perf] ${JSON.stringify(result)}`);
  mkdirSync(join(process.cwd(), "e2e/generated"), { recursive: true });
  writeFileSync(
    join(process.cwd(), `e2e/generated/effects-perf${GPU ? "-gpu" : ""}-${VW}x${VH}.json`),
    JSON.stringify(result, null, 2)
  );

  if (GPU) return; // real-GPU numbers are the human-judgment input (D-A2), not a CI assertion
  if (RECORD) {
    const previous = JSON.parse(readFileSync(BASELINE, "utf8")) as Record<string, unknown>;
    const baseline = {
      ...previous,
      $comment:
        "KTD7 per Amendment A1 D-A2: SwiftShader regression tripwire. An effect fails CI when its " +
        "effect/static frame-rate ratio drops more than `tolerance` below `ratio`. Re-record with " +
        "EFFECTS_PERF_RECORD=1 VERIFY_PORT=<port> pnpm exec playwright test e2e/effects-perf.spec.ts " +
        "after an intended performance change, and say why in the PR.",
      tolerance: 0.1,
      renderer,
      viewport: VIEWPORT,
      recorded: result.recorded,
      effects: Object.fromEntries(Object.entries(report).map(([k, v]) => [k, { ratio: v.ratio, ...v }])),
    };
    mkdirSync(join(process.cwd(), "e2e/perf-baselines"), { recursive: true });
    writeFileSync(BASELINE, JSON.stringify(baseline, null, 2) + "\n");
    return;
  }

  const baseline = JSON.parse(readFileSync(BASELINE, "utf8")) as {
    tolerance: number;
    effects: Record<string, { ratio: number }>;
  };
  test.skip(!/swiftshader/i.test(renderer), `the tripwire baseline is SwiftShader's; this run rendered on ${renderer}`);
  for (const { type } of EFFECTS) {
    const floor = baseline.effects[type]!.ratio * (1 - baseline.tolerance);
    if (!ENFORCE) {
      if (report[type]!.ratio < floor) {
        console.warn(
          `[effects-perf] ${type}: ratio ${report[type]!.ratio} is below the tripwire floor ${floor.toFixed(3)} ` +
            "(not enforced outside CI; set EFFECTS_PERF_ENFORCE=1 on a quiet machine to gate)"
        );
      }
      continue;
    }
    expect(
      report[type]!.ratio,
      `${type}: effect/static ratio ${report[type]!.ratio} fell more than ${baseline.tolerance * 100}% below its baseline ${baseline.effects[type]!.ratio}`
    ).toBeGreaterThanOrEqual(floor);
  }
});

/**
 * Ground shadows (ml-3mwb U7, S1): the frame rate with shadows over the
 * same effect without them — the crosshatch document with and without
 * `lighting.shadows` — plus the fenced time of the shadow pass itself (mask
 * + composite). The go/no-go budget is the maintainer's real-GPU run:
 * shadows / effect-only ≥ 0.85 at 1920×1200 (the M2), recorded with
 *
 *   EFFECTS_PERF_GPU=1 VERIFY_PORT=4174 pnpm exec playwright test e2e/effects-perf.spec.ts -g shadows
 *
 * which writes e2e/generated/effects-perf-gpu-shadows-1920x1200.json and
 * prints the ratio against 0.85. On SwiftShader the ratio is a tripwire
 * against `shadows` in the baseline, enforced as the effects' are.
 */
test("shadows: frame rate with ground shadows relative to the effect alone, and the shadow pass's fenced time", async ({ browser }) => {
  test.skip(VENDOR_MAJOR < 5, "the extrusions backend needs maplibre-gl 5");
  test.setTimeout(30 * 60_000);
  const effectFps: number[] = [];
  const shadowFps: number[] = [];
  let renderer = "unknown";
  for (let i = 0; i < ROUNDS; i++) {
    const e = await sample(browser, "doc=crosshatch");
    const s = await sample(browser, "doc=crosshatch&shadows=0.45");
    renderer = s.renderer;
    expect(e.lostDuring + s.lostDuring, "WebGL context lost during a sample").toBe(0);
    effectFps.push(+e.fps.toFixed(2));
    shadowFps.push(+s.fps.toFixed(2));
  }
  const fenced = await sample(browser, "doc=crosshatch&shadows=0.45", true);
  const ratios = shadowFps.map((s, i) => +(s / effectFps[i]!).toFixed(3));
  const result = {
    renderer,
    viewport: VIEWPORT,
    rounds: ROUNDS,
    recorded: new Date().toISOString().slice(0, 10),
    effectFps,
    shadowFps,
    ratios,
    ratio: +median(ratios).toFixed(3),
    fencedPassMs: fenced.fencedMs !== undefined ? +fenced.fencedMs.toFixed(2) : null,
  };
  console.log(`[effects-perf shadows] ${JSON.stringify(result)}`);
  mkdirSync(join(process.cwd(), "e2e/generated"), { recursive: true });
  writeFileSync(
    join(process.cwd(), `e2e/generated/effects-perf${GPU ? "-gpu" : ""}-shadows-${VW}x${VH}.json`),
    JSON.stringify(result, null, 2)
  );
  expect(result.fencedPassMs, "the fenced sample timed no shadow pass").not.toBeNull();

  if (GPU) {
    console.log(
      `[effects-perf shadows] real GPU: ratio ${result.ratio} against the 0.85 go/no-go (${result.ratio >= 0.85 ? "GO" : "NO-GO"})`
    );
    return;
  }
  const baseline = JSON.parse(readFileSync(BASELINE, "utf8")) as Record<string, any> & { tolerance: number };
  if (RECORD) {
    baseline["shadows"] = {
      $comment:
        "ml-3mwb U7: shadows / effect-only fps (crosshatch + tonal-hatch, lighting.shadows opacity 0.45), median of paired " +
        "samples, and the fenced shadow-pass time (mask + composite, 1-px readPixels fences). SwiftShader tripwire only; " +
        "the go/no-go is the maintainer's EFFECTS_PERF_GPU=1 run at 1920x1200 (>= 0.85).",
      ratio: result.ratio,
      ratios,
      effectFps,
      shadowFps,
      fencedPassMs: result.fencedPassMs,
      renderer,
      viewport: VIEWPORT,
      recorded: result.recorded,
    };
    writeFileSync(BASELINE, JSON.stringify(baseline, null, 2) + "\n");
    return;
  }
  test.skip(!/swiftshader/i.test(renderer), `the tripwire baseline is SwiftShader's; this run rendered on ${renderer}`);
  const floor = baseline["shadows"].ratio * (1 - baseline.tolerance);
  if (!ENFORCE) {
    if (result.ratio < floor) {
      console.warn(
        `[effects-perf] shadows: ratio ${result.ratio} is below the tripwire floor ${floor.toFixed(3)} (not enforced outside CI)`
      );
    }
    return;
  }
  expect(
    result.ratio,
    `shadows/effect ratio ${result.ratio} fell more than ${baseline.tolerance * 100}% below ${baseline["shadows"].ratio}`
  ).toBeGreaterThanOrEqual(floor);
});

/** One rotating-camera sample of the screen fixture; with `fence`, the pass's fenced GL time too. */
async function sampleScreen(browser: Browser, query: string, fence: boolean) {
  const ctx = await browser.newContext({ baseURL: ORIGIN, viewport: VIEWPORT });
  const page = await ctx.newPage();
  await hermetic(page);
  try {
    await page.goto(`${PAGE}?doc=screen${query}`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => (window as any).__fx?.ready, undefined, { timeout: 90_000 });
    return await page.evaluate(
      async ({ ms, fence }) => {
        const s = (window as any).__fx;
        await s.whenEffectsReady();
        await s.idle();
        const layer = s.screen()[0];
        if (fence) layer.debug.fence(true);
        const before = s.contextLosses;
        const { fps } = await s.sampleFps(ms);
        const stats = layer ? { ...layer.stats } : null;
        return {
          fps,
          lostDuring: s.contextLosses - before,
          fencedMs: stats && stats.fencedFrames > 0 ? stats.fencedMs / stats.fencedFrames : null,
          fencedFrames: stats?.fencedFrames ?? 0,
        };
      },
      { ms: SAMPLE_MS, fence }
    );
  } finally {
    await ctx.close();
  }
}

test("screen-bloom (U8): bloom's frame-rate ratio and its fenced pass time", async ({ browser }) => {
  test.skip(VENDOR_MAJOR < 5, "the screen backend needs maplibre-gl 5");
  test.setTimeout(30 * 60_000);
  const offFps: number[] = [];
  const bloomFps: number[] = [];
  const fenced: number[] = [];
  for (let i = 0; i < ROUNDS; i++) {
    const off = await sampleScreen(browser, "", false);
    const on = await sampleScreen(browser, "&screen=bloom", false);
    // the fenced run is its own sample: the fences stall the pipeline, so its fps is not the ratio's
    const timed = await sampleScreen(browser, "&screen=bloom", true);
    expect(off.lostDuring + on.lostDuring + timed.lostDuring, "WebGL context lost during a sample").toBe(0);
    expect(timed.fencedFrames, "the fenced sample timed frames").toBeGreaterThan(0);
    offFps.push(+off.fps.toFixed(2));
    bloomFps.push(+on.fps.toFixed(2));
    fenced.push(+timed.fencedMs!.toFixed(2));
  }
  const ratios = bloomFps.map((b, i) => +(b / offFps[i]!).toFixed(3));
  const result = {
    viewport: VIEWPORT,
    rounds: ROUNDS,
    recorded: new Date().toISOString().slice(0, 10),
    "screen-bloom": { offFps, bloomFps, ratios, ratio: +median(ratios).toFixed(3), fencedMs: fenced, fencedMsMedian: +median(fenced).toFixed(2) },
  };
  console.log(`[effects-perf] ${JSON.stringify(result)}`);
  mkdirSync(join(process.cwd(), "e2e/generated"), { recursive: true });
  writeFileSync(
    join(process.cwd(), `e2e/generated/effects-perf-screen${GPU ? "-gpu" : ""}-${VW}x${VH}.json`),
    JSON.stringify(result, null, 2)
  );
  if (GPU || RECORD) return;
  const baseline = JSON.parse(readFileSync(BASELINE, "utf8")) as {
    tolerance: number;
    screen?: Record<string, { ratio: number }>;
  };
  const entry = baseline.screen?.["screen-bloom"];
  test.skip(!entry, "no screen-bloom baseline recorded yet");
  const floor = entry!.ratio * (1 - baseline.tolerance);
  const ratio = result["screen-bloom"].ratio;
  if (!ENFORCE) {
    if (ratio < floor) console.warn(`[effects-perf] screen-bloom: ratio ${ratio} is below the tripwire floor ${floor.toFixed(3)} (not enforced outside CI)`);
    return;
  }
  expect(ratio, `screen-bloom: bloom/off ratio ${ratio} fell more than ${baseline.tolerance * 100}% below its baseline ${entry!.ratio}`).toBeGreaterThanOrEqual(floor);
});
