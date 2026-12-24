/**
 * The CDN page snippets' preload links (ml-7qa.7) — browser verification,
 * which is also the demo of what they do.
 *
 * @remarks
 * A plain CDN page loads its code as a chain: the page names `register.js`,
 * which names `dist/register.browser.js`, which names `maplibre-gl`, and only
 * once that code runs does `<ml-map>` ask for its `src` file. Each link
 * waits for the one before it to arrive. The getting-started snippet and the
 * CLI's `basic` and `story` templates carry two optional lines, under the
 * import map, that start maplibre-gl's entry module and the YAML file with
 * the page instead:
 *
 *   <link rel="modulepreload" href="https://unpkg.com/maplibre-gl@6/dist/maplibre-gl.mjs">
 *   <link rel="preload" href="map.yaml" as="fetch" crossorigin>
 *
 * A preload is used only when the later request asks for the very same URL
 * (and the same CORS mode): otherwise the browser downloads the file twice,
 * which on a slow network is worse than no preload. On unpkg that rules out
 * every file the page does not name itself: a range URL (`@0.11`, `@6`)
 * redirects to the exact version, and a module's own imports resolve against
 * that exact URL, so `@6/dist/maplibre-gl-shared.mjs` or
 * `@0.11/dist/chunks/story.js` never matches what the code asks for.
 *
 * The pages here are the snippets themselves (the quick-start fence read out
 * of the `.mdx`, and the pages `mlym init` writes), with `https://unpkg.com/`
 * pointed at e2e/server.mjs's unpkg stand-in on another origin (127.0.0.1),
 * which redirects ranges to the exact version and gzips like the CDN. Under
 * Fast-3G-like throttling, each page is loaded with and without its preload
 * lines, and asserted:
 *
 *  - with the lines, maplibre-gl's entry and the YAML are requested before
 *    `register.browser.js` has finished downloading (without them, only
 *    after: the waterfall the lines remove);
 *  - the lines add no request: every URL is requested exactly as many times
 *    with them as without (no double download, and no preload of a file the
 *    page never uses);
 *  - preloading a file the page does not name (maplibre-gl's shared module,
 *    or the bundle under its range URL) does download it twice: why the
 *    snippets leave those out (the shared-module half only where the
 *    installed entry imports one).
 *
 * Each CI matrix leg serves its own maplibre-gl, so the pages name that
 * install's major; 4.x and 5.x ship no ES-module build, so the spec skips
 * there (the snippets pin @6 anyway).
 *
 * Load times (`mapReady()` from navigation start) are logged for reading,
 * not asserted: they move with the machine. Measured when this landed: about
 * 7.8 s without the lines, 5.6 s with them (story page 7.9 s, 6.2 s). The
 * snippets keep `register.js` (the root shim) as the script: pointing it at
 * `dist/register.browser.js` saves the shim's round trip without preloads
 * (7.3 s) but only ~0.05 s with them, since the downloads then share the
 * bandwidth anyway, so the documented URL stays. Requires `pnpm build`.
 */
import { test, expect, type Browser, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const REPO = join(__dirname, "..");
const PORT = Number(process.env.VERIFY_PORT ?? 4174);
/** The unpkg stand-in, on another origin than the page, as unpkg is. */
const CDN = `http://127.0.0.1:${PORT}/unpkg/`;
const CORE_VERSION = JSON.parse(readFileSync(join(REPO, "packages/core/package.json"), "utf8")).version;
const CORE_MINOR = CORE_VERSION.split(".").slice(0, 2).join(".");
// VERIFY_MAPLIBRE_DIR serves another install locally (see e2e/server.mjs); the CI matrix overrides node_modules.
const MAPLIBRE_DIR =
  process.env.VERIFY_MAPLIBRE_DIR ?? join(require.resolve("maplibre-gl/package.json", { paths: [REPO] }), "..");
const MAPLIBRE_VERSION: string = JSON.parse(readFileSync(join(MAPLIBRE_DIR, "package.json"), "utf8")).version;
const VENDOR_MAJOR = Number(MAPLIBRE_VERSION.split(".")[0]);
/**
 * The snippets pin `maplibre-gl@6`; each matrix leg serves its own install,
 * so the pages name that install's major (on a 6.x leg, the snippet as is).
 */
const atVendorMajor = (html: string) =>
  html.replaceAll("https://unpkg.com/maplibre-gl@6/", `https://unpkg.com/maplibre-gl@${VENDOR_MAJOR}/`);
/**
 * Whether the installed entry module imports a separate shared module. 6.12
 * does (`./maplibre-gl-shared.mjs`); in later 6.x builds (6.23, for one) the
 * entry is self-contained and the shared file ships empty, imported by nothing.
 */
const ENTRY_IMPORTS_SHARED =
  VENDOR_MAJOR >= 6 &&
  readFileSync(join(MAPLIBRE_DIR, "dist/maplibre-gl.mjs"), "utf8").includes("./maplibre-gl-shared.mjs");
/** Where the generated pages live: under the repo's gitignored tmp/, served by e2e/server.mjs. */
const SITE = join(REPO, "tmp", `modulepreload-e2e-${PORT}`);
const LOCAL_STYLE = "/examples/verification/configs/local-style.json";

/**
 * DevTools' "Fast 3G" preset: 562.5 ms round trip, 1.44 Mbit/s down,
 * 675 kbit/s up (bytes per second here).
 */
const FAST_3G = {
  offline: false,
  latency: 562.5,
  downloadThroughput: 180_000,
  uploadThroughput: 84_375,
};

/** The first ```html fence of a docs page. */
function firstHtmlFence(file: string): string {
  const text = readFileSync(join(REPO, "docs/src/content/docs", file), "utf8");
  const m = /^```html\n([\s\S]*?)^```$/m.exec(text);
  expect(m, `${file} has an html fence`).not.toBeNull();
  return m![1];
}

/** A page as `mlym init --template <template>` writes it, and its document. */
function scaffold(template: "basic" | "story"): {
  html: string;
  doc: string;
  docName: string;
} {
  const dir = join(SITE, `init-${template}`);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  execFileSync(process.execPath, [join(REPO, "packages/cli/dist/cli.js"), "init", "p", "--template", template], {
    cwd: dir,
    stdio: "pipe",
  });
  const docName = template === "story" ? "story.yaml" : "map.yaml";
  return {
    html: readFileSync(join(dir, "p", "index.html"), "utf8"),
    doc: readFileSync(join(dir, "p", docName), "utf8"),
    docName,
  };
}

/** The snippet without its optional preload lines: what a page that skips them looks like. */
function withoutPreloads(html: string): string {
  const out = html
    .replace(/^[ \t]*<!-- Optional: starts the downloads in parallel[^\n]*-->\n/m, "")
    .replace(/^[ \t]*<link rel="(?:module)?preload"[^>]*>\n/gm, "");
  expect(out, "the preload lines were found and removed").not.toBe(html);
  expect(out).not.toMatch(/preload/);
  return out;
}

/** The `href`s of a page's preload links, absolute against `pageUrl`. */
function preloadHrefs(html: string, pageUrl: string): string[] {
  return [...html.matchAll(/<link rel="(?:module)?preload" href="([^"]+)"/g)].map((m) => new URL(m[1], pageUrl).href);
}

/** Write `html` (CDN pointed at the stand-in) and its document under SITE/<name>/; the page's URL. */
function writePage(name: string, html: string, docName: string, doc: string): string {
  const dir = join(SITE, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "index.html"), atVendorMajor(html).replaceAll("https://unpkg.com/", CDN));
  writeFileSync(join(dir, docName), doc);
  return `http://localhost:${PORT}/tmp/modulepreload-e2e-${PORT}/${name}/index.html`;
}

/** The snippets' basemap (openfreemap) swapped for the local, source-less style. */
function hermetic(doc: string): string {
  return doc.replace(/mapStyle: "https:\/\/tiles\.openfreemap\.org\/styles\/liberty"/, `mapStyle: "${LOCAL_STYLE}"`);
}

/** The quick start's map, hermetic: one point on the local style. */
const QUICK_MAP = `type: map
id: quick-start
config:
  center: [-74.006, 40.7128]
  zoom: 10
  mapStyle: "${LOCAL_STYLE}"
layers:
  - id: marker
    type: circle
    source:
      type: geojson
      data:
        type: FeatureCollection
        features:
          - { type: Feature, properties: {}, geometry: { type: Point, coordinates: [-74.006, 40.7128] } }
    paint: { circle-radius: 8, circle-color: "#d62828" }
`;

interface Load {
  /** Every request, in order: URL and wall-clock start/end (ms since navigation). */
  requests: { url: string; start: number; end: number }[];
  /** `mapReady()` resolved, ms after navigation start. */
  ready: number;
}

/** Load `url` throttled, until its map (or story map) is ready; what was requested, when. */
async function load(page: Page, url: string): Promise<Load> {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(`console: ${m.text()}`);
  });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
  await cdp.send("Network.emulateNetworkConditions", FAST_3G);
  await page.addInitScript(() => {
    addEventListener("DOMContentLoaded", () => {
      const el = document.querySelector("ml-map, ml-scrollytelling");
      if (!el) return;
      customElements
        .whenDefined(el.localName)
        .then(() => (el as any).mapReady())
        .then(() => ((globalThis as any).__ready = performance.now()));
    });
  });

  const t0 = Date.now();
  const requests: Load["requests"] = [];
  const open = new Map<object, Load["requests"][number]>();
  page.on("request", (r) => {
    const entry = { url: r.url(), start: Date.now() - t0, end: Infinity };
    requests.push(entry);
    open.set(r, entry);
  });
  const done = (r: object) => {
    const entry = open.get(r);
    if (entry) entry.end = Date.now() - t0;
  };
  page.on("requestfinished", done);
  page.on("requestfailed", done);
  // A redirect hop ends when its 3xx arrives (the next hop is a request of its own).
  page.on("response", (res) => {
    if (res.status() >= 300 && res.status() < 400) done(res.request());
    if (res.status() >= 400) errors.push(`HTTP ${res.status()}: ${res.url()}`);
  });

  await page.goto(url, { waitUntil: "domcontentloaded" });
  try {
    await page.waitForFunction(() => (globalThis as any).__ready !== undefined, null, { timeout: 60_000 });
  } catch (e) {
    throw new Error(`${(e as Error).message}\npage errors:\n${errors.join("\n") || "(none)"}`);
  }
  const ready = await page.evaluate(() => (globalThis as any).__ready as number);
  await cdp.detach();
  const offline = requests.filter((r) => !/^(https?:\/\/(localhost|127\.0\.0\.1)[:/]|data:|blob:)/.test(r.url));
  expect(
    offline.map((r) => r.url),
    "every request stays on the local server"
  ).toEqual([]);
  expect(errors, errors.join("\n")).toEqual([]);
  return { requests, ready };
}

/** {@link load} in a fresh context: nothing carried over from another load. */
async function loadFresh(browser: Browser, url: string): Promise<Load> {
  const context = await browser.newContext();
  try {
    return await load(await context.newPage(), url);
  } finally {
    await context.close();
  }
}

/** How many times each URL was requested (a `blob:` URL is new on every load: left out). */
function counts(l: Load): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of l.requests) if (!r.url.startsWith("blob:")) out[r.url] = (out[r.url] ?? 0) + 1;
  return out;
}

/** The one request for `url` (it must be requested exactly once). */
function only(l: Load, url: string) {
  const hits = l.requests.filter((r) => r.url === url);
  expect(hits.length, `${url} requested once`).toBe(1);
  return hits[0];
}

const BUNDLE = `${CDN}@maplibre-yaml/core@${CORE_VERSION}/dist/register.browser.js`;
const MAPLIBRE_ENTRY = `${CDN}maplibre-gl@${VENDOR_MAJOR}/dist/maplibre-gl.mjs`;
const MAPLIBRE_SHARED = `${CDN}maplibre-gl@${MAPLIBRE_VERSION}/dist/maplibre-gl-shared.mjs`;

test.beforeAll(() => mkdirSync(SITE, { recursive: true }));
test.afterAll(() => rmSync(SITE, { recursive: true, force: true }));

const PAGES: {
  name: string;
  page: () => { html: string; docName: string; doc: string };
}[] = [
  {
    name: "quick start (getting-started/quick-start.mdx)",
    page: () => ({
      html: firstHtmlFence("getting-started/quick-start.mdx"),
      docName: "map.yaml",
      doc: QUICK_MAP,
    }),
  },
  {
    name: "mlym init --template basic",
    page: () => {
      const s = scaffold("basic");
      return { html: s.html, docName: s.docName, doc: hermetic(s.doc) };
    },
  },
  {
    name: "mlym init --template story",
    page: () => {
      const s = scaffold("story");
      return { html: s.html, docName: s.docName, doc: hermetic(s.doc) };
    },
  },
];

test.describe("CDN page snippets: preload links (ml-7qa.7)", () => {
  // The snippets' import map names maplibre-gl's ES-module build, which
  // maplibre-gl ships from 6.0 (4.x and 5.x are UMD only, so `@4` or `@5`
  // has no dist/maplibre-gl.mjs on unpkg either). The snippets pin @6, so
  // the earlier legs have nothing of theirs to load.
  test.skip(VENDOR_MAJOR < 6, `the CDN snippets need maplibre-gl's ESM build (6.0+); vendor is ${MAPLIBRE_VERSION}`);

  for (const { name, page: make } of PAGES) {
    test(`${name}: maplibre-gl and the document start with the page, and nothing downloads twice`, async ({
      browser,
    }) => {
      test.setTimeout(150_000);
      const { html, docName, doc } = make();
      const slug = name.replace(/[^a-z]+/gi, "-").toLowerCase();
      expect(html, "the snippet names the core minor it is pinned to").toContain(
        `https://unpkg.com/@maplibre-yaml/core@${CORE_MINOR}/register.js`
      );
      const withUrl = writePage(`${slug}with`, html, docName, doc);
      const withoutUrl = writePage(`${slug}without`, withoutPreloads(html), docName, doc);
      const docUrl = (pageUrl: string) => new URL(docName, pageUrl).href;

      // The preloads name exactly maplibre-gl's import-mapped entry and the document.
      expect(preloadHrefs(atVendorMajor(html).replaceAll("https://unpkg.com/", CDN), withUrl)).toEqual([
        MAPLIBRE_ENTRY,
        docUrl(withUrl),
      ]);

      const without = await loadFresh(browser, withoutUrl);
      const withLinks = await loadFresh(browser, withUrl);

      // Without the lines: the waterfall. maplibre-gl and the document are
      // only asked for once the bundle that names them has arrived.
      const bundleWithout = only(without, BUNDLE);
      expect(only(without, MAPLIBRE_ENTRY).start).toBeGreaterThanOrEqual(bundleWithout.end);
      expect(only(without, docUrl(withoutUrl)).start).toBeGreaterThanOrEqual(bundleWithout.end);

      // With them: both are on their way while the bundle still downloads.
      const bundleWith = only(withLinks, BUNDLE);
      expect(only(withLinks, MAPLIBRE_ENTRY).start).toBeLessThan(bundleWith.end);
      expect(only(withLinks, docUrl(withUrl)).start).toBeLessThan(bundleWith.end);

      // And they add no request: the same URLs, the same number of times
      // (the page URL differs, so compare paths below the page folder).
      const norm = (l: Load, pageUrl: string) =>
        Object.fromEntries(
          Object.entries(counts(l)).map(([u, n]) => [u.replace(new URL(".", pageUrl).href, "<page>/"), n])
        );
      expect(norm(withLinks, withUrl)).toEqual(norm(without, withoutUrl));

      console.log(
        `[ml-7qa.7] ${name}: mapReady ${(without.ready / 1000).toFixed(2)} s without the preload lines, ` +
          `${(withLinks.ready / 1000).toFixed(2)} s with them (Fast 3G, informational)`
      );
    });
  }

  /**
   * The snippet with `extra` preload lines under its own: what a page that
   * adds the tempting extras looks like; how often each URL is requested
   * by the snippet and by that page.
   */
  async function snippetAndNaive(browser: Browser, name: string, extra: string) {
    const html = firstHtmlFence("getting-started/quick-start.mdx");
    const naive = html.replace(/(<link rel="modulepreload"[^>]*>\n)/, `$1${extra}`);
    expect(naive).not.toBe(html);
    const snippet = counts(await loadFresh(browser, writePage(`${name}-snippet`, html, "map.yaml", QUICK_MAP)));
    const c = counts(await loadFresh(browser, writePage(`${name}-naive`, naive, "map.yaml", QUICK_MAP)));
    return { snippet, c };
  }

  test("a preload of the bundle under its range URL downloads it twice (why the snippets leave it out)", async ({
    browser,
  }) => {
    test.setTimeout(150_000);
    const { snippet, c } = await snippetAndNaive(
      browser,
      "bundle",
      `    <link rel="modulepreload" href="https://unpkg.com/@maplibre-yaml/core@${CORE_MINOR}/dist/register.browser.js" />\n`
    );
    // The range URL is requested once (and redirects to the exact version)…
    expect(c[`${CDN}@maplibre-yaml/core@${CORE_MINOR}/dist/register.browser.js`]).toBe(1);
    // …and the exact file is then downloaded once more than the snippet
    // downloads it, by the import that resolves against the redirected URL:
    // the preload went unused.
    expect(snippet[BUNDLE]).toBe(1);
    expect(c[BUNDLE]).toBe(2);
  });

  test("a preload of maplibre-gl's shared module under its range URL downloads it twice (why the snippets leave it out)", async ({
    browser,
  }) => {
    test.skip(
      !ENTRY_IMPORTS_SHARED,
      `maplibre-gl ${MAPLIBRE_VERSION}'s entry module imports no separate shared module (dist/maplibre-gl.mjs is self-contained), so there is no second file to preload`
    );
    test.setTimeout(150_000);
    const { snippet, c } = await snippetAndNaive(
      browser,
      "shared",
      `    <link rel="modulepreload" href="https://unpkg.com/maplibre-gl@6/dist/maplibre-gl-shared.mjs" />\n`
    );
    // The range URL is requested once (and redirects to the exact version)…
    expect(c[`${CDN}maplibre-gl@${VENDOR_MAJOR}/dist/maplibre-gl-shared.mjs`]).toBe(1);
    // …and the exact file once more than the snippet downloads it (the
    // entry's import resolves against the redirected URL): the preload went
    // unused.
    expect(snippet[MAPLIBRE_SHARED]).toBeGreaterThanOrEqual(1);
    expect(c[MAPLIBRE_SHARED]).toBe(snippet[MAPLIBRE_SHARED] + 1);
  });
});
