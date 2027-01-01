// @vitest-environment node
/**
 * @file The two transports (ml-0vdf.9 U2): the runtime's (renderer/transport.ts) and the CLI's (cli lib/transport.ts)
 *
 * @description
 * Both against one local HTTP server over the gallery fixtures — no
 * network — whose range behaviour a test picks: a server that serves
 * ranges, one that ignores them (`python -m http.server`), and Fastly's 416
 * on a suffix longer than the file. The node environment: Node's `fetch`
 * refuses jsdom's `AbortSignal`, and the runtime transport is given its
 * base URL instead of reading the page's.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createServer, type Server } from "node:http";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { AddressInfo } from "node:net";
import { createRuntimeTransport, TAIL_BYTES } from "../../src/renderer/transport";
import { createNodeTransport } from "../../../cli/src/lib/transport";
import type { CapabilityPolicy } from "../../src/capabilities";
import type { Transport } from "../../src/formats/reader";

const ASSETS = join(dirname(fileURLToPath(import.meta.url)), "../../../../docs/public/gallery-assets");
const COG = "cloud-native/elevation.cog.tif"; // 178 KB: slices before the tail are requests
const SMALL = "cloud-native/districts.parquet"; // 13 KB: inside one tail
const JSON_DOC = "stac/catalog.json";
const bytesOf = (rel: string) => new Uint8Array(readFileSync(join(ASSETS, rel)));

/**
 * - `ranges`: serves ranges (the default); `no-range`: ignores them;
 * - `fastly`: a suffix longer than the file is 416 with the size;
 * - `status`, `whole`, `short`: the first (suffix) range is served, any
 *   later range is a 503, a 200 with the whole file, or one byte short;
 * - `chunked`: a 200 streamed with no `Content-Length`.
 * An inverted range (`bytes=10-9`) is 416, as real servers answer it.
 */
type Mode = "ranges" | "no-range" | "fastly" | "status" | "whole" | "short" | "chunked";
let server: Server;
let origin = "";
const requests: { path: string; range?: string }[] = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    const mode = (url.searchParams.get("mode") ?? "ranges") as Mode;
    const range = req.headers.range;
    requests.push({ path: url.pathname, ...(range ? { range } : {}) });
    let body: Buffer;
    try {
      body = readFileSync(join(ASSETS, normalize(decodeURIComponent(url.pathname))));
    } catch {
      res.writeHead(404, { "content-type": "text/plain" }).end("not found");
      return;
    }
    const size = body.byteLength;
    if (mode === "chunked") {
      res.writeHead(200);
      for (let at = 0; at < size; at += 4096) res.write(body.subarray(at, at + 4096));
      res.end();
      return;
    }
    const m = mode === "no-range" ? null : /^bytes=(\d*)-(\d*)$/.exec(range ?? "");
    if (m && m[1] !== "" && (mode === "status" || mode === "whole")) {
      if (mode === "status") {
        res.writeHead(503).end();
        return;
      }
      res.writeHead(200, { "content-length": size }).end(body);
      return;
    }
    if (!m) {
      res.writeHead(200, { "content-length": size });
      res.end(req.method === "HEAD" ? undefined : body);
      return;
    }
    let start: number;
    let end: number;
    if (m[1] === "") {
      const suffix = Number(m[2]);
      if (mode === "fastly" && suffix > size) {
        res.writeHead(416, { "content-range": `bytes */${size}` }).end();
        return;
      }
      start = Math.max(size - suffix, 0);
      end = size - 1;
    } else {
      start = Number(m[1]);
      end = Math.min(m[2] === "" ? size - 1 : Number(m[2]), size - 1);
      if (end < start) {
        res.writeHead(416, { "content-range": `bytes */${size}` }).end();
        return;
      }
      if (mode === "short") {
        res.writeHead(206, { "content-range": `bytes ${start}-${end}/${size}` });
        res.end(body.subarray(start, end));
        return;
      }
    }
    res.writeHead(206, { "content-range": `bytes ${start}-${end}/${size}`, "content-length": end - start + 1 });
    res.end(body.subarray(start, end + 1));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

const at = (rel: string, mode: Mode = "ranges") => `${origin}/${rel}${mode === "ranges" ? "" : `?mode=${mode}`}`;
const policy = (allowedOrigins: string[]): CapabilityPolicy => ({ trust: "untrusted", allowedOrigins }) as CapabilityPolicy;

describe("the runtime transport", () => {
  const transport = createRuntimeTransport({ baseUrl: "https://example.org/maps/" });

  it("reads byte ranges: inside the first tail from memory, before it with one range request", async () => {
    const want = bytesOf(COG);
    const file = await transport.open(at(COG));
    expect(file.byteLength).toBe(want.length);
    requests.length = 0;
    expect(new Uint8Array(await file.slice(want.length - 100))).toEqual(want.slice(-100));
    expect(requests).toEqual([]); // served from the tail
    expect(new Uint8Array(await file.slice(0, 4096))).toEqual(want.slice(0, 4096));
    expect(requests).toEqual([{ path: `/${COG}`, range: "bytes=0-4095" }]);
    expect((await file.slice(10, 10)).byteLength).toBe(0);
  });

  it("holds a file smaller than a tail whole, from a server that answers an oversized suffix with 416", async () => {
    const want = bytesOf(SMALL);
    expect(want.length).toBeLessThan(TAIL_BYTES);
    const file = await transport.open(at(SMALL, "fastly"));
    requests.length = 0;
    expect(new Uint8Array(await file.slice(0, 64))).toEqual(want.slice(0, 64));
    expect(new Uint8Array(await file.slice(-8))).toEqual(want.slice(-8));
    expect(requests).toEqual([]);
  });

  it("rejects a slice before the tail the server answers wrongly: its status, the whole file, or a short part", async () => {
    await expect((await transport.open(at(COG, "status"))).slice(0, 10)).rejects.toMatchObject({ status: 503 });
    await expect((await transport.open(at(COG, "whole"))).slice(0, 10)).rejects.toMatchObject({ code: "no-range" });
    await expect((await transport.open(at(COG, "short"))).slice(0, 10)).rejects.toMatchObject({ code: "short-read" });
  });

  it("answers an empty slice before the tail without a request", async () => {
    const file = await transport.open(at(COG));
    requests.length = 0;
    expect((await file.slice(10, 10)).byteLength).toBe(0);
    expect((await file.slice(20, 5)).byteLength).toBe(0);
    expect(requests).toEqual([]);
  });

  it("rejects `no-range` for a file bigger than a tail from a server that ignores ranges", async () => {
    await expect(transport.open(at(COG, "no-range"))).rejects.toMatchObject({ name: "RangeReadError", code: "no-range" });
  });

  it("reads a whole body up to the cap, and refuses one past it as BodyTooLarge", async () => {
    const want = bytesOf(SMALL);
    expect(new Uint8Array(await transport.fetchWhole(at(SMALL), { maxBytes: want.length }))).toEqual(want);
    await expect(transport.fetchWhole(at(SMALL), { maxBytes: want.length - 1 })).rejects.toMatchObject({ name: "BodyTooLarge" });
    await expect(transport.fetchWhole(at("missing.bin"), { maxBytes: 100 })).rejects.toMatchObject({ status: 404 });
  });

  it("reads JSON up to the cap", async () => {
    const want = JSON.parse(readFileSync(join(ASSETS, JSON_DOC), "utf8"));
    const size = bytesOf(JSON_DOC).length;
    await expect(transport.fetchJson(at(JSON_DOC), { maxBytes: size })).resolves.toEqual(want);
    await expect(transport.fetchJson(at(JSON_DOC), { maxBytes: 10 })).rejects.toMatchObject({ name: "BodyTooLarge" });
    await expect(transport.fetchJson(at(SMALL), { maxBytes: 1e6 })).rejects.toBeInstanceOf(SyntaxError);
  });

  it("refuses a URL outside allowedOrigins, before any request, in every method", async () => {
    let current: CapabilityPolicy | undefined = policy(["https://tiles.example.org"]);
    const gated = createRuntimeTransport({ capabilities: () => current });
    const refused = gated.allowsUrl(at(JSON_DOC));
    expect(refused).toMatchObject({ name: "OriginRefused", url: at(JSON_DOC) });
    expect(gated.allowsUrl("https://tiles.example.org/a.pmtiles")).toBeUndefined();
    requests.length = 0;
    await expect(gated.open(at(COG))).rejects.toMatchObject({ name: "OriginRefused" });
    await expect(gated.fetchWhole(at(SMALL), { maxBytes: 1e6 })).rejects.toMatchObject({ name: "OriginRefused" });
    await expect(gated.fetchJson(at(JSON_DOC), { maxBytes: 1e6 })).rejects.toMatchObject({ name: "OriginRefused" });
    expect(requests).toEqual([]);
    // The policy is read at call time, by every request a buffer makes too.
    current = policy([origin]);
    expect(gated.allowsUrl(at(JSON_DOC))).toBeUndefined();
    const file = await gated.open(at(COG));
    current = policy(["https://tiles.example.org"]);
    requests.length = 0;
    await expect(file.slice(0, 10)).rejects.toMatchObject({ name: "OriginRefused" });
    expect(requests).toEqual([]);
  });

  it("resolves a relative href against `base`, else its own base URL", () => {
    expect(transport.absoluteUrl("a.json", "https://stac.example.org/cat/catalog.json")).toBe("https://stac.example.org/cat/a.json");
    expect(transport.absoluteUrl("../data/x.parquet")).toBe("https://example.org/data/x.parquet");
    // Not resolveStacSources' words (they stay in the source-checks chunk, whose marker they are).
    expect(() => createRuntimeTransport().absoluteUrl("x.json")).toThrow(/is relative, and there is no base URL/);
  });
});

describe("the CLI transport", () => {
  const transport = createNodeTransport();
  const fileUrl = (rel: string) => pathToFileURL(join(ASSETS, rel)).href;

  it("reads a `file:` URL: ranges, whole with the cap, JSON with the cap", async () => {
    const want = bytesOf(COG);
    const file = await transport.open(fileUrl(COG));
    expect(file.byteLength).toBe(want.length);
    expect(new Uint8Array(await file.slice(1000, 1500))).toEqual(want.slice(1000, 1500));
    expect(new Uint8Array(await file.slice(-8))).toEqual(want.slice(-8));
    expect(new Uint8Array(await transport.fetchWhole(fileUrl(SMALL), { maxBytes: 1e6 }))).toEqual(bytesOf(SMALL));
    await expect(transport.fetchWhole(fileUrl(SMALL), { maxBytes: 10 })).rejects.toMatchObject({ name: "BodyTooLarge" });
    const json = JSON.parse(readFileSync(join(ASSETS, JSON_DOC), "utf8"));
    await expect(transport.fetchJson(fileUrl(JSON_DOC), { maxBytes: 1e6 })).resolves.toEqual(json);
    await expect(transport.fetchJson(fileUrl(JSON_DOC), { maxBytes: 10 })).rejects.toMatchObject({ name: "BodyTooLarge" });
  });

  it("reads http: ranges, a capped whole body, and an error status with `status`", async () => {
    const want = bytesOf(COG);
    const file = await transport.open(at(COG));
    expect(new Uint8Array(await file.slice(0, 4096))).toEqual(want.slice(0, 4096));
    await expect(transport.open(at(COG, "no-range"))).rejects.toMatchObject({ code: "no-range" });
    await expect(transport.fetchWhole(at(SMALL), { maxBytes: 10 })).rejects.toMatchObject({ name: "BodyTooLarge" });
    await expect(transport.fetchJson(at("missing.json"), { maxBytes: 100 })).rejects.toMatchObject({ status: 404 });
  });

  it("stops a streamed body with no Content-Length at the cap", async () => {
    const want = bytesOf(COG);
    expect(new Uint8Array(await transport.fetchWhole(at(COG, "chunked"), { maxBytes: want.length }))).toEqual(want);
    await expect(transport.fetchWhole(at(COG, "chunked"), { maxBytes: 10_000 })).rejects.toMatchObject({ name: "BodyTooLarge" });
  });

  it("reads a head: one range request, a server that ignores ranges cut short, a file:", async () => {
    const want = bytesOf(COG);
    requests.length = 0;
    expect(await transport.fetchHead(at(COG), { length: 1024 })).toEqual(want.slice(0, 1024));
    expect(requests).toEqual([{ path: `/${COG}`, range: "bytes=0-1023" }]);
    expect(await transport.fetchHead(at(COG, "no-range"), { length: 1024 })).toEqual(want.slice(0, 1024));
    expect(await transport.fetchHead(at(COG, "chunked"), { length: 5000 })).toEqual(want.slice(0, 5000));
    expect(await transport.fetchHead(fileUrl(SMALL), { length: 1e6 })).toEqual(bytesOf(SMALL));
    await expect(transport.fetchHead(at("missing.tif"), { length: 10 })).rejects.toMatchObject({ status: 404 });
  });

  it("refuses any scheme but http(s) and file:", async () => {
    expect(transport.allowsUrl("s3://bucket/key")?.message).toMatch(/only http\(s\) URLs/);
    expect(transport.allowsUrl("file:///tmp/x")).toBeUndefined();
    await expect(transport.fetchJson("ftp://example.org/x.json", { maxBytes: 100 })).rejects.toThrow(/only http\(s\) URLs/);
  });
});

describe("both transports read the same fixtures to the same bytes", () => {
  const transports: [string, Transport][] = [
    ["runtime", createRuntimeTransport()],
    ["cli", createNodeTransport()],
  ];
  const slices: [number, number | undefined][] = [[0, 16], [4096, 70_000], [-512, undefined], [100_000, 100_001]];

  it.each([COG, SMALL])("%s", async (rel) => {
    const results: Uint8Array[][] = [];
    for (const [, transport] of transports) {
      const file = await transport.open(at(rel));
      results.push(await Promise.all(slices.map(async ([s, e]) => new Uint8Array(await file.slice(s, e)))));
      results.push([new Uint8Array(await transport.fetchWhole(at(rel), { maxBytes: 1e6 }))]);
    }
    const want = bytesOf(rel);
    expect(results[0]).toEqual(slices.map(([s, e]) => want.slice(s, e)));
    expect(results[1]).toEqual([want]);
    expect(results[2]).toEqual(results[0]);
    expect(results[3]).toEqual(results[1]);
  });
});
