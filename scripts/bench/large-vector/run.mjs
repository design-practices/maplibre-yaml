#!/usr/bin/env node
/**
 * Large-vector bench runner (ml-37r.18 U0). See README.md.
 *
 *   node scripts/bench/large-vector/run.mjs --data-dir <dir> --data parcels-1000000.geojson \
 *        --variants A,B,C,D [--leg <maplibre package dir>] [--runs 1] [--gpu docker|swiftshader] \
 *        [--out results.jsonl] [--gate 120] [--gate-each 30] [--no-pan] [--zoom <z>]
 *
 * One run = a fresh browser, one page, then:
 *   1. load until first render (bench.mjs marks.firstRender: the first map
 *      idle after the data reached the map, with the lots source loaded),
 *      sampling renderer/GPU RSS from /proc and the main-thread and worker JS
 *      heaps over CDP every 250 ms (a busy main thread answers late; samples
 *      that time out are dropped, so the main peak is a lower bound);
 *   2. long tasks until first render (PerformanceObserver `longtask`);
 *   3. forced GC (CDP HeapProfiler.collectGarbage) on the page and every
 *      dedicated worker, then Runtime.getHeapUsage on each, and RSS again;
 *   4. a scripted ~7 s pan (four drags, seven wheel steps, 60 Hz) with a rAF
 *      frame log: FPS, p95 frame interval, long tasks during the pan;
 *   5. jumpTo zoom 14 at the view centre: time to idle, and for variant D the
 *      protocol round-trip of each z14 tile.
 *
 * --gpu docker re-runs this script inside mcr.microsoft.com/playwright with
 * /dev/dri passed through and ANGLE on GL-EGL (the PLUTO bench's real-GPU
 * setup; the host user is not in the render group). --gpu swiftshader runs on
 * the host with software WebGL. The GL renderer string is recorded per run.
 *
 * Load hygiene: before the first run, wait until the 1-minute load average
 * is <= --max-load (3) for --gate seconds (120), polling every 30 s; before
 * each later run, for --gate-each seconds (30). Load is recorded at the start
 * and end of every run.
 */
import { createServer, request as httpRequest } from "node:http";
import { createReadStream, existsSync, statSync, readFileSync, readdirSync, appendFileSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { spawn, execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join, resolve, extname } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import { tmpdir } from "node:os";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "../../..");
const require = createRequire(import.meta.url);

// ---------------------------------------------------------------- args
const argv = process.argv.slice(2);
const opt = {};
for (let i = 0; i < argv.length; i++) {
  if (!argv[i].startsWith("--")) continue;
  const k = argv[i].slice(2);
  const v = argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : true;
  opt[k] = v;
}
const DATA_DIR = resolve(opt["data-dir"] ?? process.env.BENCH_DATA_DIR ?? "");
const DATA = String(opt.data ?? "parcels-100000.geojson").split(",");
const VARIANTS = String(opt.variants ?? "A,B,C,D").split(",");
const RUNS = Number(opt.runs ?? 1);
const GPU = opt.gpu ?? "docker";
const OUT = resolve(opt.out ?? join(DATA_DIR, "results.jsonl"));
const MAX_LOAD = Number(opt["max-load"] ?? 3);
const GATE = Number(opt.gate ?? 120);
const GATE_EACH = Number(opt["gate-each"] ?? 30);
const PORT = Number(opt.port ?? 4710 + Math.floor(Math.random() * 80));
const RUN_TIMEOUT = Number(opt.timeout ?? 240) * 1000;
const LEG = opt.leg ? resolve(opt.leg) : dirname(require.resolve("maplibre-gl/package.json", { paths: [join(ROOT, "packages/core")] }));
const LABEL = opt.label ?? "";

if (!opt["data-dir"] && !process.env.BENCH_DATA_DIR) {
  console.error("--data-dir is required");
  process.exit(2);
}

// ---------------------------------------------------------------- docker re-exec
if (GPU === "docker" && !process.env.LVB_IN_CONTAINER) {
  const gid = (name) => {
    try {
      return execFileSync("getent", ["group", name]).toString().split(":")[2];
    } catch {
      return null;
    }
  };
  const pw = join(process.env.HOME, ".cache/ms-playwright");
  const mounts = new Set([ROOT, DATA_DIR, dirname(OUT), LEG, realpathSync(ROOT)]);
  const args = [
    "run", "--rm", "--init", "--ipc=host",
    "--user", `${process.getuid()}:${process.getgid()}`,
    "--device", "/dev/dri",
    ...[gid("render"), gid("video")].filter(Boolean).flatMap((g) => ["--group-add", g]),
    "-e", "LVB_IN_CONTAINER=1", "-e", "HOME=/tmp", "-e", "PLAYWRIGHT_BROWSERS_PATH=/pw",
    "-v", `${pw}:/pw:ro`,
    ...[...mounts].flatMap((m) => ["-v", `${m}:${m}`]),
    "-w", ROOT,
    opt.image ?? "mcr.microsoft.com/playwright:v1.60.0-noble",
    "node", fileURLToPath(import.meta.url), ...argv,
  ];
  const child = spawn("docker", args, { stdio: "inherit" });
  child.on("exit", (code) => process.exit(code ?? 1));
  // Forward a stop to the container (docker run --init forwards to node).
  for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => child.kill(s));
  await new Promise(() => {});
}

// ---------------------------------------------------------------- load gate
const load1 = () => Number(readFileSync("/proc/loadavg", "utf8").split(" ")[0]);
const loadavg = () => readFileSync("/proc/loadavg", "utf8").trim().split(" ").slice(0, 3).map(Number);
async function gate(seconds) {
  if (seconds <= 0) return;
  const poll = Math.min(30, seconds);
  let since = null;
  for (;;) {
    const l = load1();
    if (Math.floor(l) <= MAX_LOAD) {
      since ??= Date.now();
      if (Date.now() - since >= seconds * 1000) return;
    } else {
      if (since !== null) console.log(`  [gate] load ${l} > ${MAX_LOAD}, waiting`);
      since = null;
    }
    await sleep(poll * 1000);
  }
}

// ---------------------------------------------------------------- builds
const BUILD = join(DATA_DIR, "bench-build");
async function buildProto() {
  mkdirSync(BUILD, { recursive: true });
  const tsup = dirname(require.resolve("tsup/package.json", { paths: [join(ROOT, "packages/core")] }));
  const esbuild = require(require.resolve("esbuild", { paths: [tsup] }));
  // MapLibre's own geojson-vt and vt-pbf (the versions its worker uses).
  const ml6 = realpathSync(dirname(require.resolve("maplibre-gl/package.json", { paths: [join(ROOT, "packages/core")] })));
  const fgb = realpathSync(dirname(require.resolve("flatgeobuf/package.json", { paths: [join(ROOT, "packages/core")] })));
  const common = { bundle: true, format: "esm", platform: "browser", target: "es2020", logLevel: "warning", minify: false };
  await esbuild.build({ ...common, entryPoints: [join(HERE, "proto/worker.mjs")], outfile: join(BUILD, "proto-worker.js"), nodePaths: [resolve(ml6, "..")] });
  await esbuild.build({ ...common, entryPoints: [join(HERE, "proto/fgb-worker.mjs")], outfile: join(BUILD, "fgb-worker.js"), nodePaths: [resolve(fgb, "..")] });
}

// ---------------------------------------------------------------- server
const MIME = { ".geojson": "application/geo+json", ".json": "application/json", ".fgb": "application/octet-stream", ".js": "text/javascript", ".mjs": "text/javascript" };
let child;
function startServers() {
  child = spawn(process.execPath, [join(ROOT, "e2e/server.mjs")], {
    env: { ...process.env, VERIFY_PORT: String(PORT + 1), VERIFY_MAPLIBRE_DIR: LEG },
    stdio: ["ignore", "ignore", "inherit"],
  });
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    const serveFrom = (dir, rel) => {
      const file = join(dir, decodeURIComponent(rel));
      if (!file.startsWith(dir) || !existsSync(file)) {
        res.writeHead(404).end("not found");
        return;
      }
      const type = MIME[extname(file)] ?? "application/octet-stream";
      const gz = `${file}.gz`;
      const size = statSync(file).size;
      const headers = { "content-type": type, "cache-control": "no-store", "accept-ranges": "bytes", "access-control-allow-origin": "*" };
      const range = req.headers.range && /^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
      if (range) {
        let start = range[1] === "" ? size - Number(range[2]) : Number(range[1]);
        let end = range[1] === "" || range[2] === "" ? size - 1 : Math.min(Number(range[2]), size - 1);
        if (start >= size) {
          res.writeHead(416, { ...headers, "content-range": `bytes */${size}` }).end();
          return;
        }
        res.writeHead(206, { ...headers, "content-range": `bytes ${start}-${end}/${size}`, "content-length": end - start + 1 });
        createReadStream(file, { start, end }).pipe(res);
        return;
      }
      if (existsSync(gz) && /\bgzip\b/.test(req.headers["accept-encoding"] ?? "")) {
        res.writeHead(200, { ...headers, "content-encoding": "gzip", "content-length": statSync(gz).size });
        createReadStream(gz).pipe(res);
        return;
      }
      res.writeHead(200, { ...headers, "content-length": size });
      createReadStream(file).pipe(res);
    };
    if (url.pathname.startsWith("/data/")) return serveFrom(DATA_DIR, url.pathname.slice(6));
    if (url.pathname.startsWith("/bench-build/")) return serveFrom(BUILD, url.pathname.slice(13));
    const up = httpRequest({ host: "127.0.0.1", port: PORT + 1, path: req.url, method: req.method, headers: req.headers }, (r) => {
      res.writeHead(r.statusCode, r.headers);
      r.pipe(res);
    });
    up.on("error", (e) => res.writeHead(502).end(String(e)));
    req.pipe(up);
  });
  return new Promise((r) => server.listen(PORT, "127.0.0.1", () => r(server)));
}

// ---------------------------------------------------------------- /proc
function procTable() {
  const rows = [];
  for (const d of readdirSync("/proc")) {
    if (!/^\d+$/.test(d)) continue;
    try {
      const stat = readFileSync(`/proc/${d}/stat`, "utf8");
      const ppid = Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1]);
      rows.push({ pid: Number(d), ppid });
    } catch {}
  }
  return rows;
}
function descendants(root) {
  const rows = procTable();
  const out = [];
  const stack = [root];
  while (stack.length) {
    const p = stack.pop();
    for (const r of rows) if (r.ppid === p) (out.push(r.pid), stack.push(r.pid));
  }
  return out;
}
function rssOf(pid) {
  try {
    const m = /VmRSS:\s+(\d+) kB/.exec(readFileSync(`/proc/${pid}/status`, "utf8"));
    return m ? Number(m[1]) / 1024 : 0;
  } catch {
    return 0;
  }
}
function chromeProcs() {
  const procs = { renderer: [], gpu: [] };
  for (const pid of descendants(process.pid)) {
    let cmd = "";
    try {
      cmd = readFileSync(`/proc/${pid}/cmdline`, "utf8");
    } catch {
      continue;
    }
    if (cmd.includes("--type=renderer") && !cmd.includes("--extension-process")) procs.renderer.push(pid);
    else if (cmd.includes("--type=gpu-process")) procs.gpu.push(pid);
  }
  return procs;
}
function memSample() {
  const p = chromeProcs();
  const r = p.renderer.map(rssOf);
  return { renderer: r.length ? Math.max(...r) : 0, gpu: p.gpu.reduce((a, pid) => a + rssOf(pid), 0) };
}

// ---------------------------------------------------------------- raw CDP
class CDP {
  static async connect(port) {
    for (let i = 0; i < 100; i++) {
      try {
        const v = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
        const c = new CDP(v.webSocketDebuggerUrl);
        await c.open;
        return c;
      } catch {
        await sleep(100);
      }
    }
    throw new Error("no CDP endpoint");
  }
  constructor(url) {
    this.ws = new WebSocket(url);
    this.id = 0;
    this.pending = new Map();
    this.listeners = [];
    this.open = new Promise((r, j) => ((this.ws.onopen = r), (this.ws.onerror = j)));
    this.ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.id && this.pending.has(m.id)) {
        const p = this.pending.get(m.id);
        this.pending.delete(m.id);
        m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result);
      } else if (m.method) for (const l of this.listeners) l(m);
    };
  }
  send(method, params = {}, sessionId, timeout = 10_000) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      setTimeout(() => {
        if (this.pending.delete(id)) reject(new Error(`CDP timeout ${method}`));
      }, timeout);
    });
  }
  on(fn) {
    this.listeners.push(fn);
  }
  close() {
    this.ws.close();
  }
}

// ---------------------------------------------------------------- one run
const pct = (xs, p) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
};
const round = (x, d = 1) => (x == null ? null : Math.round(x * 10 ** d) / 10 ** d);

async function oneRun(chromium, variant, data) {
  const cdpPort = 9300 + Math.floor(Math.random() * 600);
  const args =
    GPU === "swiftshader"
      ? ["--use-gl=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"]
      : ["--use-gl=angle", "--use-angle=gl-egl", "--ignore-gpu-blocklist", "--enable-gpu"];
  const browser = await chromium.launch({ args: [...args, `--remote-debugging-port=${cdpPort}`] });
  const result = { variant, data, leg: LABEL, gpu: GPU, load: { start: loadavg() } };
  const timers = [];
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    page.on("pageerror", (e) => (result.pageErrors ??= []).push(e.message));
    const cdp = await CDP.connect(cdpPort);
    const targets = (await cdp.send("Target.getTargets")).targetInfos;
    const pageTarget = targets.find((t) => t.type === "page");
    const pageSession = (await cdp.send("Target.attachToTarget", { targetId: pageTarget.targetId, flatten: true })).sessionId;
    const workers = new Map(); // sessionId -> { url, name, peak }
    cdp.on((m) => {
      if (m.method === "Target.attachedToTarget" && m.params.targetInfo.type === "worker") {
        workers.set(m.params.sessionId, { url: m.params.targetInfo.url, title: m.params.targetInfo.title, peak: 0 });
        cdp.send("Runtime.runIfWaitingForDebugger", {}, m.params.sessionId).catch(() => {});
      }
      if (m.method === "Target.detachedFromTarget") workers.delete(m.params.sessionId);
    });
    await cdp.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }, pageSession);
    await cdp.send("HeapProfiler.enable", {}, pageSession);

    // Samplers: RSS (from outside, always answers) and heaps (CDP, may time out while busy).
    const peak = { renderer: 0, gpu: 0, mainHeap: 0, workerHeapSum: 0 };
    let sampling = true;
    timers.push(
      setInterval(() => {
        if (!sampling) return;
        const s = memSample();
        peak.renderer = Math.max(peak.renderer, s.renderer);
        peak.gpu = Math.max(peak.gpu, s.gpu);
      }, 250)
    );
    (async () => {
      while (sampling) {
        const t = Date.now();
        try {
          const h = await cdp.send("Runtime.getHeapUsage", {}, pageSession, 1000);
          peak.mainHeap = Math.max(peak.mainHeap, h.usedSize / 2 ** 20);
        } catch {}
        let sum = 0;
        for (const [sid, w] of workers) {
          try {
            const h = await cdp.send("Runtime.getHeapUsage", {}, sid, 1000);
            w.peak = Math.max(w.peak, h.usedSize / 2 ** 20);
            sum += h.usedSize / 2 ** 20;
          } catch {}
        }
        peak.workerHeapSum = Math.max(peak.workerHeapSum, sum);
        await sleep(Math.max(0, 250 - (Date.now() - t)));
      }
    })();

    const url = `http://127.0.0.1:${PORT}/scripts/bench/large-vector/pages/bench.html?variant=${variant}&data=${encodeURIComponent(data)}${opt.zoom ? `&zoom=${opt.zoom}` : ""}${opt.center ? `&center=${opt.center}` : ""}${opt.wq ? `&wq=${encodeURIComponent(opt.wq)}` : ""}`;
    const tNav = Date.now();
    await page.goto(url, { waitUntil: "commit" });
    // Poll for first render from outside; a stuck main thread does not answer, so each poll is bounded.
    const evalT = (fn, arg, ms = 5000) => Promise.race([page.evaluate(fn, arg), sleep(ms).then(() => ({ __timeout: true }))]);
    let state;
    for (;;) {
      state = await evalT(() => ({ done: !!window.__bench?.done, failed: !!window.__bench?.failed, errors: window.__bench?.errors ?? [] }));
      if (state.done || state.failed) break;
      if (Date.now() - tNav > RUN_TIMEOUT) {
        result.timeout = true;
        break;
      }
      await sleep(250);
    }
    sampling = false;
    await sleep(300);
    const loadInfo = await evalT(() => {
      const B = window.__bench;
      const fr = B.marks.firstRender;
      const lts = B.lt.filter(([s]) => fr === undefined || s <= fr);
      let gl = null;
      try {
        const c = document.querySelector("canvas");
        const ctx = c.getContext("webgl2") || c.getContext("webgl");
        const ext = ctx.getExtension("WEBGL_debug_renderer_info");
        gl = ctx.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : ctx.RENDERER);
      } catch {}
      return {
        version: B.version,
        marks: B.marks,
        info: B.info ? { ...B.info, reads: B.info.reads?.length } : null,
        errors: B.errors,
        failed: !!B.failed,
        longest: lts.reduce((m, [, d]) => Math.max(m, d), 0),
        ltTotal: lts.reduce((a, [, d]) => a + d, 0),
        ltCount: lts.length,
        gl,
        view: B.view,
      };
    }, undefined, 30_000);
    Object.assign(result, {
      version: loadInfo.version,
      gl: loadInfo.gl,
      firstRenderMs: round(loadInfo.marks?.firstRender, 0),
      dataLoadedMs: round(loadInfo.marks?.dataLoaded, 0),
      styleLoadedMs: round(loadInfo.marks?.styleLoaded, 0),
      longestTaskMs: round(loadInfo.longest, 0),
      longTaskTotalMs: round(loadInfo.ltTotal, 0),
      longTaskCount: loadInfo.ltCount,
      info: loadInfo.info,
      errors: loadInfo.errors?.slice(0, 5),
      failed: loadInfo.failed || undefined,
      peakRendererRssMB: round(peak.renderer, 0),
      peakGpuRssMB: round(peak.gpu, 0),
      peakMainHeapMB: round(peak.mainHeap, 0),
      peakWorkerHeapSumMB: round(peak.workerHeapSum, 0),
    });
    if (result.timeout || loadInfo.failed || loadInfo.__timeout) return result;

    // Settle, GC everywhere, then read the heaps.
    await sleep(1500);
    const gcHeap = async (sid) => {
      await cdp.send("HeapProfiler.collectGarbage", {}, sid, 60_000);
      await cdp.send("HeapProfiler.collectGarbage", {}, sid, 60_000);
      return (await cdp.send("Runtime.getHeapUsage", {}, sid, 30_000)).usedSize / 2 ** 20;
    };
    result.mainHeapAfterGcMB = round(await gcHeap(pageSession), 1);
    if (opt["heap-snapshot"]) {
      // --heap-snapshot <dir>: the main thread's heap after GC, for retainer analysis.
      const parts = [];
      const onChunk = (m) => m.method === "HeapProfiler.addHeapSnapshotChunk" && m.sessionId === pageSession && parts.push(m.params.chunk);
      cdp.on(onChunk);
      await cdp.send("HeapProfiler.takeHeapSnapshot", { reportProgress: false }, pageSession, 300_000);
      cdp.listeners = cdp.listeners.filter((l) => l !== onChunk);
      mkdirSync(resolve(opt["heap-snapshot"]), { recursive: true });
      const file = join(resolve(opt["heap-snapshot"]), `${LABEL}-${data}-${variant}-${Date.now()}.heapsnapshot`);
      writeFileSync(file, parts.join(""));
      result.heapSnapshot = file;
    }
    result.workerHeapsAfterGcMB = [];
    for (const [sid, w] of workers) {
      try {
        result.workerHeapsAfterGcMB.push({ name: w.title || w.url.split("/").pop(), mb: round(await gcHeap(sid), 1), peak: round(w.peak, 0) });
      } catch (e) {
        result.workerHeapsAfterGcMB.push({ name: w.url, error: String(e.message) });
      }
    }
    result.workerHeapSumAfterGcMB = round(result.workerHeapsAfterGcMB.reduce((a, w) => a + (w.mb ?? 0), 0), 1);
    await sleep(500);
    const settled = memSample();
    result.rendererRssAfterGcMB = round(settled.renderer, 0);
    result.gpuRssAfterGcMB = round(settled.gpu, 0);

    if (!opt["no-pan"]) {
      // Pan: rAF log + four drags and seven wheel steps, ~7 s at 60 Hz.
      const t0 = await evalT(() => {
        const B = window.__bench;
        B.frames = [];
        B.panStart = performance.now();
        const loop = (t) => {
          B.frames.push(t);
          if (!B.panStop) requestAnimationFrame(loop);
        };
        requestAnimationFrame(loop);
        return B.panStart;
      });
      const start = Date.now();
      const m = page.mouse;
      const cx = 640, cy = 400;
      const drags = [[300, 0], [0, 200], [-300, 0], [0, -200]];
      for (const [dx, dy] of drags) {
        await m.move(cx, cy);
        await m.down();
        for (let s = 1; s <= 30; s++) {
          await m.move(cx + (dx * s) / 30, cy + (dy * s) / 30);
          await sleep(16);
        }
        await m.up();
        await sleep(150);
      }
      const wheels = [-100, -100, -100, 100, 100, 100, 100];
      for (const d of wheels) {
        await m.move(cx, cy);
        await m.wheel(0, d);
        await sleep(400);
      }
      const left = 7000 - (Date.now() - start);
      if (left > 0) await sleep(left);
      const pan = await evalT(() => {
        const B = window.__bench;
        B.panStop = true;
        const end = performance.now();
        const f = B.frames;
        const iv = [];
        for (let i = 1; i < f.length; i++) iv.push(f[i] - f[i - 1]);
        const lts = B.lt.filter(([s]) => s >= B.panStart && s <= end);
        return { iv, span: end - B.panStart, lts };
      }, undefined, 60_000);
      if (!pan.__timeout) {
        result.panFps = round((pan.iv.length / pan.span) * 1000, 1);
        result.panP95Ms = round(pct(pan.iv, 95), 1);
        result.panLongTasks = pan.lts.length;
        result.panLongTaskMs = round(pan.lts.reduce((a, [, d]) => a + d, 0), 0);
        result.panWallMs = round(pan.span, 0);
      } else result.panTimeout = true;
      void t0;
    }

    // z14 at the view centre: time to idle, and D's tile round-trips.
    const z14 = await evalT(async () => {
      const B = window.__bench;
      const map = B.map;
      const before = B.tiles.length;
      const t = performance.now();
      map.jumpTo({ center: B.view.center, zoom: 14, bearing: 0, pitch: 0 });
      await new Promise((r) => map.once("idle", r));
      const idleMs = performance.now() - t;
      const tiles = B.tiles.slice(before).filter((x) => x.z === 14);
      let rendered = null;
      try {
        rendered = map.queryRenderedFeatures({ layers: ["lots"] }).length;
      } catch {}
      // Then one viewport east at z14: new z14 tiles whose z13-z11 parents
      // were just split ("warm"), the steady state of browsing at z14.
      const before2 = B.tiles.length;
      const t2 = performance.now();
      map.panBy([1280, 0], { animate: false });
      await new Promise((r) => map.once("idle", r));
      const panIdleMs = performance.now() - t2;
      const tiles2 = B.tiles.slice(before2).filter((x) => x.z === 14);
      return { idleMs, tiles, rendered, panIdleMs, tiles2 };
    }, undefined, 60_000);
    if (!z14.__timeout) {
      result.z14IdleMs = round(z14.idleMs, 0);
      result.z14Rendered = z14.rendered;
      result.z14PanIdleMs = round(z14.panIdleMs, 0);
      if (z14.tiles.length) {
        result.z14Tiles = z14.tiles.length;
        result.z14TileP95Ms = round(pct(z14.tiles.map((t) => t.ms), 95), 1);
        result.z14TileWorkerP95Ms = round(pct(z14.tiles.map((t) => t.workerMs), 95), 1);
      }
      if (z14.tiles2.length) {
        result.z14WarmTiles = z14.tiles2.length;
        result.z14WarmTileP95Ms = round(pct(z14.tiles2.map((t) => t.ms), 95), 1);
        result.z14WarmTileWorkerP95Ms = round(pct(z14.tiles2.map((t) => t.workerMs), 95), 1);
      }
    }
    cdp.close();
    return result;
  } catch (e) {
    result.error = String(e?.stack ?? e);
    return result;
  } finally {
    for (const t of timers) clearInterval(t);
    result.load.end = loadavg();
    await browser.close().catch(() => {});
  }
}

// ---------------------------------------------------------------- main
const { chromium } = require(require.resolve("@playwright/test", { paths: [ROOT] }));
await buildProto();
const server = await startServers();
for (let i = 0; i < 50; i++) {
  try {
    await fetch(`http://127.0.0.1:${PORT}/vendor/maplibre-gl.esm.js`);
    break;
  } catch {
    await sleep(200);
  }
}
mkdirSync(dirname(OUT), { recursive: true });
console.log(`leg ${LEG} (${LABEL}), gpu ${GPU}, port ${PORT}, out ${OUT}`);
let first = true;
try {
  for (const data of DATA)
    for (let r = 0; r < RUNS; r++)
      for (const v of VARIANTS) {
        await gate(first ? GATE : GATE_EACH);
        first = false;
        const res = await oneRun(chromium, v, data);
        res.run = r;
        res.at = new Date().toISOString();
        appendFileSync(OUT, JSON.stringify(res) + "\n");
        console.log(
          `${LABEL} ${data} ${v}#${r}: first ${res.firstRenderMs} ms, longest ${res.longestTaskMs} ms (total ${res.longTaskTotalMs}), ` +
            `main heap ${res.mainHeapAfterGcMB} MB (peak ${res.peakMainHeapMB}), workers ${res.workerHeapSumAfterGcMB} MB, ` +
            `rss ${res.peakRendererRssMB}/${res.rendererRssAfterGcMB} MB, gpu ${res.peakGpuRssMB}, pan ${res.panFps} fps p95 ${res.panP95Ms} lt ${res.panLongTasks}/${res.panLongTaskMs}, ` +
            `z14 ${res.z14IdleMs} ms tiles p95 ${res.z14TileP95Ms ?? "-"} warm ${res.z14WarmTileP95Ms ?? "-"} (worker ${res.z14WarmTileWorkerP95Ms ?? "-"}), load ${res.load.start[0]}->${res.load.end[0]}` +
            (res.error || res.timeout || res.failed ? `  !! ${res.error ?? (res.timeout ? "timeout" : "")} ${JSON.stringify(res.errors ?? [])}` : "") +
            ` [${res.gl}]`
        );
      }
} finally {
  server.close();
  child.kill();
}
process.exit(0);
