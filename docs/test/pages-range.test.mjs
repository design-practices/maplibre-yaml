// Tests for the Pages Function that answers Range requests on preview
// deployments (functions/gallery-assets/[[path]].js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseRange, rangeResponse, onRequest } from "../../functions/gallery-assets/[[path]].js";

const BODY = new Uint8Array(Array.from({ length: 100 }, (_, i) => i));
const asset = () =>
  new Response(BODY, { status: 200, headers: { "Content-Type": "image/tiff", ETag: '"abc"' } });

test("parseRange: explicit, open-ended and suffix ranges", () => {
  assert.deepEqual(parseRange("bytes=0-9", 100), { start: 0, end: 9 });
  assert.deepEqual(parseRange("bytes=90-", 100), { start: 90, end: 99 });
  assert.deepEqual(parseRange("bytes=-10", 100), { start: 90, end: 99 });
  assert.deepEqual(parseRange("bytes=95-200", 100), { start: 95, end: 99 });
  assert.deepEqual(parseRange("bytes=-500", 100), { start: 0, end: 99 });
});

test("parseRange: unsatisfiable and ignored headers", () => {
  assert.equal(parseRange("bytes=100-", 100), "unsatisfiable");
  assert.equal(parseRange("bytes=-0", 100), "unsatisfiable");
  assert.equal(parseRange("bytes=0-9,20-29", 100), null);
  assert.equal(parseRange("items=0-9", 100), null);
  assert.equal(parseRange("bytes=9-0", 100), null);
  assert.equal(parseRange("bytes=-", 100), null);
});

test("rangeResponse: 206 with the requested bytes and headers", async () => {
  const res = await rangeResponse(asset(), "bytes=10-19");
  assert.equal(res.status, 206);
  assert.equal(res.headers.get("Content-Range"), "bytes 10-19/100");
  assert.equal(res.headers.get("Content-Length"), "10");
  assert.equal(res.headers.get("Accept-Ranges"), "bytes");
  assert.equal(res.headers.get("Content-Type"), "image/tiff");
  assert.deepEqual([...new Uint8Array(await res.arrayBuffer())], [10, 11, 12, 13, 14, 15, 16, 17, 18, 19]);
});

test("rangeResponse: 416 past the end, 200 for a header it doesn't answer, HEAD has no body", async () => {
  const past = await rangeResponse(asset(), "bytes=500-");
  assert.equal(past.status, 416);
  assert.equal(past.headers.get("Content-Range"), "bytes */100");
  const multi = await rangeResponse(asset(), "bytes=0-1,5-6");
  assert.equal(multi.status, 200);
  assert.equal((await multi.arrayBuffer()).byteLength, 100);
  const head = await rangeResponse(asset(), "bytes=0-9", "HEAD");
  assert.equal(head.status, 206);
  assert.equal(head.headers.get("Content-Length"), "10");
  assert.equal(head.body, null);
});

test("rangeResponse: a non-200 asset response passes through", async () => {
  const missing = await rangeResponse(new Response("nope", { status: 404 }), "bytes=0-9");
  assert.equal(missing.status, 404);
});

test("onRequest: slices on a preview host, defers to the asset handler otherwise", async () => {
  let assetRequest;
  const env = {
    ASSETS: {
      fetch: async (req) => {
        assetRequest = req;
        return asset();
      },
    },
  };
  const next = async () => new Response("from-next", { status: 200 });

  const preview = await onRequest({
    request: new Request("https://abc123.maplibre-yaml-docs.pages.dev/gallery-assets/x.tif", {
      headers: { Range: "bytes=0-3", "If-None-Match": '"abc"' },
    }),
    env,
    next,
  });
  assert.equal(preview.status, 206);
  assert.equal(assetRequest.headers.get("Range"), null, "the asset is fetched whole");
  assert.equal(assetRequest.headers.get("If-None-Match"), null);

  const production = await onRequest({
    request: new Request("https://docs.maplibre-yaml.org/gallery-assets/x.tif", { headers: { Range: "bytes=0-3" } }),
    env,
    next,
  });
  assert.equal(await production.text(), "from-next");

  const noRange = await onRequest({
    request: new Request("https://abc123.maplibre-yaml-docs.pages.dev/gallery-assets/x.tif"),
    env,
    next,
  });
  assert.equal(await noRange.text(), "from-next");

  const post = await onRequest({
    request: new Request("https://abc123.maplibre-yaml-docs.pages.dev/gallery-assets/x.tif", {
      method: "POST",
      headers: { Range: "bytes=0-3" },
    }),
    env,
    next,
  });
  assert.equal(await post.text(), "from-next");
});
