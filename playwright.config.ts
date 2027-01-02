import { defineConfig, devices } from "@playwright/test";

/**
 * Browser verification for the Phase 1 (schema truthfulness) units.
 *
 * @remarks
 * These drive the fixtures in `examples/verification/` against a real MapLibre
 * instance. The unit suites can only prove we passed MapLibre a given object;
 * only a real map proves the feature is visible to a user — which is the whole
 * claim of a release about fields that validated but did nothing.
 *
 * WebGL comes from SwiftShader, so rendering is software and slower than a GPU
 * but deterministic. Every asset (maplibre-gl, basemap style, glyphs, DEM and
 * imagery tiles, gallery icons) is served by e2e/server.mjs or fulfilled by a
 * spec's page.route(), so the suite needs no network: a full run with every
 * non-loopback request refused passes (ml-19r). These are still excluded from
 * the default unit run because they need a browser and take minutes.
 */
/**
 * Same env var e2e/server.mjs listens on. `reuseExistingServer` means a
 * server another worktree left on the default port would otherwise be
 * silently reused — serving THAT tree's files — so parallel worktrees each
 * pick their own port: `VERIFY_PORT=4175 pnpm verify:browser`.
 */
const PORT = Number(process.env.VERIFY_PORT ?? 4174);

/**
 * MapLibre needs WebGL; headless Chromium supplies it via SwiftShader.
 * Exported for e2e/effects-perf.spec.ts, which launches its own browser
 * with these plus the frame cap off.
 */
export const SWIFTSHADER_ARGS = ["--use-gl=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"];

export default defineConfig({
  testDir: "./e2e",
  // Software rendering (SwiftShader) is CPU-bound; generous but bounded.
  timeout: 90_000,
  expect: { timeout: 20_000 },
  // CI splits the suite across runners with --shard=N/4 instead of adding
  // workers (.github/workflows/ci.yml, ml-7qa.15): the perf specs need a quiet
  // machine. fullyParallel off makes Playwright shard by file.
  fullyParallel: false,
  workers: 1,
  reporter: [["list"], ["html", { outputFolder: "e2e/report", open: "never" }]],
  outputDir: "e2e/results",
  use: {
    baseURL: `http://localhost:${PORT}`,
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        launchOptions: { args: SWIFTSHADER_ARGS },
      },
    },
  ],
  webServer: {
    command: "node e2e/server.mjs",
    url: `http://localhost:${PORT}/vendor/maplibre-gl.esm.js`,
    reuseExistingServer: true,
    timeout: 30_000,
  },
});
