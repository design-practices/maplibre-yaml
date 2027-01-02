// @vitest-environment node
/**
 * What `resolveBasemap` does, pinned as a consumer sees it (ml-0vdf.9 U6).
 *
 * U6 folded the injectable `BasemapFetcher` into a `Transport`'s `fetchJson`
 * and kept the function form as a deprecated alias. This file calls only
 * what both wirings expose (no argument, or a function, in the second
 * place) and records, for each case, the result or the error's class and
 * words, and the requests the fixture server saw, in order. The snapshot
 * was recorded on the old wiring (the base's `src/emitter/basemap.ts`) and
 * is byte-identical on the new, which is what "behaviour-neutral" means
 * here (docs/solutions/transport-collapse-prove-neutral-on-old-code-with-a-strict-mock.md).
 *
 * Node's JSON parse reason differs between Node versions (the CI matrix
 * runs three), so a reason that is one is recorded as `<JSON parse reason>`.
 */

import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { resolveBasemap } from "../../src/emitter/basemap";

const SNAPSHOT = "./__snapshots__/basemap-consumers.json";

const STYLE = { version: 8, name: "Fixture", sources: {}, layers: [{ id: "bg", type: "background" }] };

let server: Server;
let base = "";
let requests: string[] = [];

const record = (req: IncomingMessage) =>
  requests.push(`${req.method} ${req.url} accept=${req.headers["accept"] ?? "-"} range=${req.headers["range"] ?? "-"}`);

beforeAll(async () => {
  server = createServer((req, res) => {
    record(req);
    switch (req.url) {
      case "/style.json":
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(STYLE));
        return;
      case "/no-type.json":
        res.writeHead(200).end(JSON.stringify(STYLE));
        return;
      case "/moved.json":
        res.writeHead(302, { location: "/style.json" }).end();
        return;
      case "/broken.json":
        res.writeHead(200, { "content-type": "application/json" }).end("{ not json");
        return;
      case "/empty.json":
        res.writeHead(200, { "content-type": "application/json" }).end();
        return;
      case "/array.json":
        res.writeHead(200, { "content-type": "application/json" }).end("[1,2]");
        return;
      case "/teapot.json":
        res.writeHead(418, "I'm a teapot").end("short and stout");
        return;
      case "/error.json":
        res.writeHead(500).end(JSON.stringify(STYLE));
        return;
      default:
        res.writeHead(404, "Not Found").end();
    }
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => new Promise<void>((done) => server.close(() => done())));

/**
 * The error's class and words, with the fixture servers' ports and Node's
 * JSON words made stable. Only a reason that is a JSON parse error's is
 * replaced, so any other reason on those two cases reaches the snapshot.
 */
function describeError(e: unknown): string {
  const name = e instanceof Error ? e.constructor.name : typeof e;
  const message = e instanceof Error ? e.message : String(e);
  const stable = message
    .split(base)
    .join("<server>")
    .replace(/http:\/\/127\.0\.0\.1:\d+\//g, "http://127.0.0.1:<port>/")
    .replace(/(<server>\/(?:broken|empty)\.json: )(.*?)(\. Emit needs)/, (whole, head: string, reason: string, tail: string) =>
      /JSON/.test(reason) ? `${head}<JSON parse reason>${tail}` : whole
    );
  return `${name}: ${stable}`;
}

/** A style is recorded whole, except a generated Protomaps one: its digest and its shape. */
function describeValue(value: unknown): unknown {
  if (value && typeof value === "object" && "layers" in value && Array.isArray((value as { layers: unknown[] }).layers)) {
    const layers = (value as { layers: unknown[] }).layers;
    if (layers.length > 5) {
      const json = JSON.stringify(value);
      return { layers: layers.length, bytes: json.length, sha256: createHash("sha256").update(json).digest("hex") };
    }
  }
  return value;
}

async function outcome(run: () => Promise<unknown>): Promise<Record<string, unknown>> {
  requests = [];
  try {
    const value = await run();
    return { value: describeValue(value), requests: [...requests] };
  } catch (e) {
    return { error: describeError(e), requests: [...requests] };
  }
}

describe("resolveBasemap, as a consumer sees it (U6 neutrality pin)", () => {
  it("records every case the same on the old and the new wiring", async () => {
    const url = (path: string) => `${base}${path}`;
    const inline = { ...STYLE, name: "Inline" };
    const recorded: Record<string, unknown> = {
      // No second argument: a plain fetch, as `mlym emit` calls it.
      "default, 200 JSON": await outcome(() => resolveBasemap(url("/style.json"))),
      "default, 200 without a content type": await outcome(() => resolveBasemap(url("/no-type.json"))),
      "default, redirect": await outcome(() => resolveBasemap(url("/moved.json"))),
      "default, 404": await outcome(() => resolveBasemap(url("/gone.json"))),
      "default, 418 with a status text": await outcome(() => resolveBasemap(url("/teapot.json"))),
      "default, 500 with a JSON body": await outcome(() => resolveBasemap(url("/error.json"))),
      "default, not JSON": await outcome(() => resolveBasemap(url("/broken.json"))),
      "default, empty body": await outcome(() => resolveBasemap(url("/empty.json"))),
      "default, JSON that is not a style": await outcome(() => resolveBasemap(url("/array.json"))),
      "default, undefined then options": await outcome(() => resolveBasemap(url("/style.json"), undefined, { includeProtomapsKey: true })),
      "default, nothing listening": await outcome(async () => {
        const closed = createServer();
        await new Promise<void>((done) => closed.listen(0, "127.0.0.1", done));
        const port = (closed.address() as AddressInfo).port;
        await new Promise<void>((done) => closed.close(() => done()));
        return resolveBasemap(`http://127.0.0.1:${port}/style.json`);
      }),
      // The function form (the alias after U6).
      "function, resolves": await outcome(async () => {
        const seen: unknown[][] = [];
        const value = await resolveBasemap("https://tiles.test/style.json", async (...args: unknown[]) => {
          seen.push(args);
          return STYLE;
        });
        return { same: value === STYLE, calledWith: seen };
      }),
      "function, resolves a non-object": await outcome(() => resolveBasemap("https://tiles.test/style.json", async () => "a string")),
      "function, throws an Error": await outcome(() =>
        resolveBasemap("https://tiles.test/gone.json", async () => {
          throw new Error("404 Not Found");
        })
      ),
      "function, throws a string": await outcome(() =>
        resolveBasemap("https://tiles.test/gone.json", async () => {
          throw "offline";
        })
      ),
      "function, not called for an inline style": await outcome(async () => {
        let called = false;
        const value = await resolveBasemap(inline, async () => {
          called = true;
          return STYLE;
        });
        return { same: value === inline, called };
      }),
      // Nothing to fetch.
      "inline style": await outcome(async () => ({ same: (await resolveBasemap(inline)) === inline })),
      "protomaps, own file, dark": await outcome(() => resolveBasemap({ pmtiles: "https://tiles.test/world.pmtiles", flavor: "dark" })),
      "protomaps, hosted, key left out": await outcome(() => resolveBasemap({ key: "K", flavor: "light" })),
      "protomaps, hosted, key included": await outcome(() => resolveBasemap({ key: "K" }, undefined, { includeProtomapsKey: true })),
      "protomaps, hosted, no key to include": await outcome(() => resolveBasemap({ flavor: "dark" }, undefined, { includeProtomapsKey: true })),
      // Not a basemap.
      "a number": await outcome(() => resolveBasemap(42)),
      "null": await outcome(() => resolveBasemap(null)),
      "undefined": await outcome(() => resolveBasemap(undefined)),
      "an array": await outcome(() => resolveBasemap([STYLE])),
    };
    await expect(`${JSON.stringify(recorded, null, 2)}\n`).toMatchFileSnapshot(SNAPSHOT);
  });
});
