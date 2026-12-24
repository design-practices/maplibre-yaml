/**
 * A GL-object ledger the memory specs share (not a spec: Playwright runs
 * only *.spec.ts). ml-06fe.
 *
 * @remarks
 * `installGlLedger` runs in the page before any script (page.addInitScript):
 * it wraps `getContext` and the WebGL2 create/delete/allocate entry points,
 * so a spec can read, per context and in total:
 *
 *  - how many WebGL contexts the page created, and how many are LIVE (not
 *    lost) — a context MapLibre's `map.remove()` released is lost at once
 *    (`WEBGL_lose_context`); one merely dropped stays live until GC, which is
 *    what exhausts a browser's context budget;
 *  - every live GL object by kind (textures, buffers, framebuffers,
 *    renderbuffers, VAOs, programs, shaders), so a spec can assert a detach
 *    returns them to baseline;
 *  - an ESTIMATE of the GPU bytes behind them: texture storage
 *    (texImage2D/texStorage2D/texImage3D/texStorage3D at their formats, mips
 *    counted), buffer storage (bufferData), renderbuffer storage (samples
 *    counted), plus each live context's drawing buffer (colour + depth/stencil,
 *    ×samples when antialiased, plus one front buffer for the compositor);
 *  - the same bytes by OWNER — the script that allocated them (maplibre-gl,
 *    @maplibre-yaml/effects, other), from the first stack frame outside this
 *    ledger — and, for the effects, by the allocating function.
 *
 * Driver-side padding, mip tails, and the browser's own copies are not
 * visible from here: treat the numbers as a floor, good for comparing
 * before and after, not as the GPU process's footprint.
 */
import type { CDPSession, Page } from "@playwright/test";

/** What `window.__glLedger.read()` returns. */
export interface GlLedgerReading {
  contextsCreated: number;
  contextsLive: number;
  /** Live contexts whose canvas is no longer in the document. */
  contextsOrphaned: number;
  objects: Record<string, number>;
  /** Live objects by the script that created them, then by kind. */
  objectsByOwner: Record<string, Record<string, number>>;
  bytes: { textures: number; buffers: number; renderbuffers: number; drawingBuffers: number; total: number };
  byOwner: Record<string, number>;
  bySite: Record<string, number>;
  perContext: Array<{
    id: number;
    lost: boolean;
    connected: boolean;
    width: number;
    height: number;
    antialias: boolean;
    objects: Record<string, number>;
    bytes: number;
    drawingBuffer: number;
  }>;
}

/** The init script (serialised into the page; it must not close over anything). */
export function installGlLedger(): void {
  const W = window as unknown as { __glLedger?: unknown };
  if (W.__glLedger || typeof WebGL2RenderingContext === "undefined") return;

  type Obj = { kind: string; bytes: number; owner: string; site: string; levels?: Map<string, number> };
  type Ctx = { id: number; gl: WebGL2RenderingContext; canvas: HTMLCanvasElement | OffscreenCanvas; lost: boolean; live: Map<object, Obj> };
  const contexts: Ctx[] = [];
  const byGl = new WeakMap<object, Ctx>();

  // bytes per pixel by (sized) internal format; unsized formats go by format × type
  const SIZED: Record<number, number> = {
    0x8229: 1, 0x822b: 2, 0x8051: 4, 0x8058: 4, 0x8c41: 4, 0x8c43: 4, // R8 RG8 RGB8(padded) RGBA8 SRGB8 SRGB8_ALPHA8
    0x822d: 2, 0x822f: 4, 0x881b: 8, 0x881a: 8, // R16F RG16F RGB16F(padded) RGBA16F
    0x822e: 4, 0x8230: 8, 0x8815: 16, 0x8814: 16, // R32F RG32F RGB32F(padded) RGBA32F
    0x8232: 1, 0x8236: 4, 0x8d7c: 4, 0x8d70: 16, 0x8d76: 8, 0x8234: 2, // R8UI R32UI RGBA8UI RGBA32UI RGBA16UI R16UI
    0x81a5: 2, 0x81a6: 4, 0x8cac: 4, 0x88f0: 4, 0x8cad: 8, 0x8d48: 1, // DEPTH16 DEPTH24 DEPTH32F D24S8 D32FS8 STENCIL8
    0x8056: 2, 0x8057: 2, 0x8d62: 2, 0x8c3a: 4, 0x8c3d: 4, 0x8059: 4, // RGBA4 RGB5_A1 RGB565 R11G11B10F RGB9E5 RGB10_A2
  };
  const CHANNELS: Record<number, number> = { 0x1908: 4, 0x1907: 3, 0x190a: 2, 0x1909: 1, 0x1906: 1, 0x1903: 1, 0x8227: 2, 0x1902: 1, 0x84f9: 1 };
  const TYPE: Record<number, number> = { 0x1401: 1, 0x1400: 1, 0x1403: 2, 0x1402: 2, 0x1405: 4, 0x1404: 4, 0x1406: 4, 0x140b: 2, 0x8d61: 2 };
  const PACKED: Record<number, number> = { 0x8033: 2, 0x8034: 2, 0x8363: 2, 0x84fa: 4, 0x8368: 4, 0x8c3b: 4, 0x8c3e: 4, 0x8dad: 8 };
  const bpp = (internal: number, format?: number, type?: number): number => {
    if (SIZED[internal]) return SIZED[internal]!;
    if (type !== undefined && PACKED[type]) return PACKED[type]!;
    const ch = CHANNELS[format ?? internal] ?? CHANNELS[internal] ?? 4;
    const b = type !== undefined ? (TYPE[type] ?? 1) : 1;
    // the GPU pads three channels to four
    return (ch === 3 ? 4 : ch) * b;
  };

  // who allocated: the first stack frame outside this ledger
  const where = (): { owner: string; site: string } => {
    const stack = (new Error().stack ?? "").split("\n").slice(1);
    const frame = stack.find((l) => !l.includes("__glLedgerFrame") && /https?:\/\//.test(l)) ?? "";
    const url = /(https?:\/\/[^\s)]+)/.exec(frame)?.[1] ?? "";
    const fn = /at\s+(?:new\s+)?([\w$.<>]+)\s+\(/.exec(frame)?.[1] ?? "?";
    const file = url.replace(/:\d+:\d+$/, "").split("/").pop() ?? "?";
    const owner = /maplibre-gl|maplibregl/i.test(url)
      ? "maplibre-gl"
      : /effects|screen|extrusions|fills|lines|mesh-worker|shadows/i.test(url)
        ? "effects"
        : /\/looks\//.test(url)
          ? "look"
          : "other";
    return { owner, site: owner === "maplibre-gl" ? "maplibre-gl" : `${owner}:${fn}@${file}` };
  };

  const KINDS: Array<[string, string, string]> = [
    ["texture", "createTexture", "deleteTexture"],
    ["buffer", "createBuffer", "deleteBuffer"],
    ["framebuffer", "createFramebuffer", "deleteFramebuffer"],
    ["renderbuffer", "createRenderbuffer", "deleteRenderbuffer"],
    ["vao", "createVertexArray", "deleteVertexArray"],
    ["program", "createProgram", "deleteProgram"],
    ["shader", "createShader", "deleteShader"],
  ];
  const proto = WebGL2RenderingContext.prototype as unknown as Record<string, (...a: unknown[]) => unknown>;
  const ctxOf = (gl: unknown): Ctx | undefined => byGl.get(gl as object);
  for (const [kind, create, del] of KINDS) {
    const c = proto[create]!;
    const d = proto[del]!;
    proto[create] = function __glLedgerFrame(this: WebGL2RenderingContext, ...a: unknown[]) {
      const obj = c.apply(this, a);
      const ctx = ctxOf(this);
      if (obj && ctx) ctx.live.set(obj as object, { kind, bytes: 0, ...where() });
      return obj;
    };
    proto[del] = function __glLedgerFrame(this: WebGL2RenderingContext, obj: unknown) {
      ctxOf(this)?.live.delete(obj as object);
      return d.call(this, obj);
    };
  }

  const bound = (gl: WebGL2RenderingContext, pname: number): Obj | undefined => {
    const obj = gl.getParameter(pname) as object | null;
    return obj ? ctxOf(gl)?.live.get(obj) : undefined;
  };
  const texBinding = (target: number): number =>
    target === 0x0de1 ? 0x8069 : target >= 0x8515 && target <= 0x851a ? 0x8514 : target === 0x8513 ? 0x8514 : target === 0x806f ? 0x806a : target === 0x8c1a ? 0x8c1d : 0x8069;
  const setLevel = (o: Obj | undefined, key: string, bytes: number) => {
    if (!o) return;
    o.levels ??= new Map();
    o.levels.set(key, bytes);
    let sum = 0;
    for (const v of o.levels.values()) sum += v;
    o.bytes = sum;
    Object.assign(o, where());
  };
  const wrap = (name: string, fn: (gl: WebGL2RenderingContext, a: unknown[]) => void) => {
    const orig = proto[name]!;
    proto[name] = function __glLedgerFrame(this: WebGL2RenderingContext, ...a: unknown[]) {
      const r = orig.apply(this, a);
      try {
        if (ctxOf(this)) fn(this, a);
      } catch {
        /* the ledger never breaks the page */
      }
      return r;
    };
  };
  const sourceSize = (s: unknown): [number, number] => {
    const x = s as { naturalWidth?: number; videoWidth?: number; width?: number; naturalHeight?: number; videoHeight?: number; height?: number };
    return [x.naturalWidth || x.videoWidth || x.width || 0, x.naturalHeight || x.videoHeight || x.height || 0];
  };
  wrap("texImage2D", (gl, a) => {
    const [target, level, internal] = a as number[];
    let w: number, h: number, format: number, type: number;
    if (a.length >= 8) [w, h, , format, type] = (a as number[]).slice(3, 8) as [number, number, number, number, number];
    else {
      [format, type] = (a as number[]).slice(3, 5) as [number, number];
      [w, h] = sourceSize(a[5]);
    }
    setLevel(bound(gl, texBinding(target!)), `${target}:${level}`, w * h * bpp(internal!, format, type));
  });
  wrap("texStorage2D", (gl, a) => {
    const [target, levels, internal, w, h] = a as number[];
    const faces = target === 0x8513 ? 6 : 1;
    let bytes = 0;
    for (let l = 0; l < levels!; l++) bytes += Math.max(1, w! >> l) * Math.max(1, h! >> l) * bpp(internal!);
    setLevel(bound(gl, texBinding(target!)), "storage", bytes * faces);
  });
  wrap("texImage3D", (gl, a) => {
    const [target, level, internal, w, h, d, , format, type] = a as number[];
    setLevel(bound(gl, texBinding(target!)), `${target}:${level}`, w! * h! * d! * bpp(internal!, format, type));
  });
  wrap("texStorage3D", (gl, a) => {
    const [target, levels, internal, w, h, d] = a as number[];
    let bytes = 0;
    for (let l = 0; l < levels!; l++) bytes += Math.max(1, w! >> l) * Math.max(1, h! >> l) * (target === 0x8c1a ? d! : Math.max(1, d! >> l)) * bpp(internal!);
    setLevel(bound(gl, texBinding(target!)), "storage", bytes);
  });
  wrap("generateMipmap", (gl, a) => {
    const o = bound(gl, texBinding(a[0] as number));
    const base = o?.levels?.get(`${a[0]}:0`);
    if (o && base) setLevel(o, "mips", Math.round(base / 3));
  });
  const BUFFER_BINDING: Record<number, number> = {
    0x8892: 0x8894, 0x8893: 0x8895, 0x8a11: 0x8a28, 0x8f36: 0x8f36, 0x8f37: 0x8f37, 0x88eb: 0x88ed, 0x88ec: 0x88ef, 0x8c8e: 0x8c8f,
  };
  wrap("bufferData", (gl, a) => {
    const [target, data] = a as [number, unknown];
    const len = a[4] as number | undefined;
    const bytes = typeof data === "number" ? data : len ?? (data as ArrayBufferView | null)?.byteLength ?? 0;
    setLevel(bound(gl, BUFFER_BINDING[target] ?? 0x8894), "data", bytes);
  });
  wrap("renderbufferStorage", (gl, a) => {
    const [, internal, w, h] = a as number[];
    setLevel(bound(gl, 0x8ca7), "storage", w! * h! * bpp(internal!));
  });
  wrap("renderbufferStorageMultisample", (gl, a) => {
    const [, samples, internal, w, h] = a as number[];
    setLevel(bound(gl, 0x8ca7), "storage", w! * h! * bpp(internal!) * Math.max(1, samples!));
  });

  let nextId = 1;
  const getContext = HTMLCanvasElement.prototype.getContext as (this: HTMLCanvasElement, ...a: unknown[]) => unknown;
  (HTMLCanvasElement.prototype as unknown as { getContext: unknown }).getContext = function (this: HTMLCanvasElement, ...a: unknown[]) {
    const gl = getContext.apply(this, a);
    if (gl && typeof a[0] === "string" && /webgl/.test(a[0]) && !byGl.has(gl as object)) {
      const ctx: Ctx = { id: nextId++, gl: gl as WebGL2RenderingContext, canvas: this, lost: false, live: new Map() };
      contexts.push(ctx);
      byGl.set(gl as object, ctx);
      this.addEventListener("webglcontextlost", () => {
        ctx.lost = true;
        ctx.live.clear();
      });
      this.addEventListener("webglcontextrestored", () => {
        ctx.lost = false;
      });
    }
    return gl;
  };

  const read = () => {
    const objects: Record<string, number> = {};
    const objectsByOwner: Record<string, Record<string, number>> = {};
    const byOwner: Record<string, number> = {};
    const bySite: Record<string, number> = {};
    const bytes = { textures: 0, buffers: 0, renderbuffers: 0, drawingBuffers: 0, total: 0 };
    let live = 0;
    let orphaned = 0;
    const perContext = contexts.map((c) => {
      const lost = c.lost || c.gl.isContextLost();
      if (lost) c.live.clear();
      const connected = "isConnected" in c.canvas ? (c.canvas as HTMLCanvasElement).isConnected : true;
      const o: Record<string, number> = {};
      let b = 0;
      for (const obj of c.live.values()) {
        o[obj.kind] = (o[obj.kind] ?? 0) + 1;
        objects[obj.kind] = (objects[obj.kind] ?? 0) + 1;
        const mine = (objectsByOwner[obj.owner] ??= {});
        mine[obj.kind] = (mine[obj.kind] ?? 0) + 1;
        b += obj.bytes;
        if (obj.kind === "texture") bytes.textures += obj.bytes;
        else if (obj.kind === "buffer") bytes.buffers += obj.bytes;
        else if (obj.kind === "renderbuffer") bytes.renderbuffers += obj.bytes;
        if (obj.bytes) {
          byOwner[obj.owner] = (byOwner[obj.owner] ?? 0) + obj.bytes;
          bySite[obj.site] = (bySite[obj.site] ?? 0) + obj.bytes;
        }
      }
      const attrs = lost ? null : c.gl.getContextAttributes();
      const w = lost ? 0 : c.gl.drawingBufferWidth;
      const h = lost ? 0 : c.gl.drawingBufferHeight;
      const aa = !!attrs?.antialias;
      const depth = attrs?.depth || attrs?.stencil ? 4 : 0;
      // back buffer (×4 samples + a resolve when antialiased) + one front buffer
      const db = lost ? 0 : w * h * ((aa ? 4 * (4 + depth) + 4 : 4 + depth) + 4);
      if (!lost) {
        live++;
        if (!connected) orphaned++;
        bytes.drawingBuffers += db;
        byOwner["drawing buffers"] = (byOwner["drawing buffers"] ?? 0) + db;
      }
      return { id: c.id, lost, connected, width: w, height: h, antialias: aa, objects: o, bytes: b, drawingBuffer: db };
    });
    bytes.total = bytes.textures + bytes.buffers + bytes.renderbuffers + bytes.drawingBuffers;
    return { contextsCreated: contexts.length, contextsLive: live, contextsOrphaned: orphaned, objects, objectsByOwner, bytes, byOwner, bySite, perContext };
  };
  W.__glLedger = { read, contexts };
}

/** The ledger's reading now. */
export function readGlLedger(page: Page): Promise<GlLedgerReading> {
  return page.evaluate(() => (window as unknown as { __glLedger: { read(): GlLedgerReading } }).__glLedger.read());
}

/** The main thread's JS heap after a forced GC, bytes (CDP; workers' heaps are not included). */
export async function jsHeap(cdp: CDPSession): Promise<{ used: number; total: number }> {
  await cdp.send("HeapProfiler.collectGarbage");
  const { usedSize, totalSize } = (await cdp.send("Runtime.getHeapUsage")) as { usedSize: number; totalSize: number };
  return { used: usedSize, total: totalSize };
}

/** Megabytes, one decimal, for logs. */
export const mb = (n: number): string => `${(n / 1048576).toFixed(1)} MB`;
