/**
 * Cloudflare Pages Function: answer HTTP Range requests for the docs
 * gallery's data files on preview deployments.
 *
 * PMTiles, COG, and by-view FlatGeobuf/GeoParquet readers fetch byte ranges.
 * The production custom domain (docs.maplibre-yaml.org) answers them through
 * the zone's cache, but `*.pages.dev` preview deployments return the whole
 * file with 200, so every COG and PMTiles example fails on a PR preview.
 * This Function slices the static asset for a single `bytes=` range and
 * leaves every other request (and the production host) to the static asset
 * handler unchanged.
 *
 * Note: Pages Functions count against the account's Workers request quota;
 * the production host returns early, so only preview traffic is sliced.
 */

/** The production host already answers ranges; leave it to the asset handler. */
const PRODUCTION_HOSTS = new Set(["docs.maplibre-yaml.org"]);

/**
 * Parse a single-range `Range` header against a body of `size` bytes.
 *
 * @returns `{ start, end }` (inclusive), `"unsatisfiable"`, or `null` when the
 * header isn't one we answer (multiple ranges, other units, malformed): the
 * caller then serves the whole file, which HTTP allows.
 */
export function parseRange(header, size) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(String(header ?? "").trim());
  if (!match) return null;
  const [, first, last] = match;
  if (first === "" && last === "") return null;
  let start;
  let end;
  if (first === "") {
    // Suffix range: the last N bytes.
    const length = Number(last);
    if (length === 0) return "unsatisfiable";
    start = Math.max(0, size - length);
    end = size - 1;
  } else {
    start = Number(first);
    end = last === "" ? size - 1 : Math.min(Number(last), size - 1);
    if (start >= size) return "unsatisfiable";
    if (end < start) return null;
  }
  return { start, end };
}

/**
 * Build the response for a ranged request from the full asset response.
 * Exported for tests; `full` is the static asset's 200 response.
 */
export async function rangeResponse(full, rangeHeader, method = "GET") {
  if (full.status !== 200) return full;
  const body = await full.arrayBuffer();
  const size = body.byteLength;
  const headers = new Headers(full.headers);
  headers.set("Accept-Ranges", "bytes");
  const range = parseRange(rangeHeader, size);
  if (range === null) {
    headers.set("Content-Length", String(size));
    return new Response(method === "HEAD" ? null : body, { status: 200, headers });
  }
  if (range === "unsatisfiable") {
    headers.set("Content-Range", `bytes */${size}`);
    headers.delete("Content-Length");
    return new Response(null, { status: 416, headers });
  }
  const { start, end } = range;
  headers.set("Content-Range", `bytes ${start}-${end}/${size}`);
  headers.set("Content-Length", String(end - start + 1));
  return new Response(method === "HEAD" ? null : body.slice(start, end + 1), { status: 206, headers });
}

export async function onRequest(context) {
  const { request, env } = context;
  const method = request.method;
  const rangeHeader = request.headers.get("Range");
  const host = new URL(request.url).hostname;
  if ((method !== "GET" && method !== "HEAD") || !rangeHeader || PRODUCTION_HOSTS.has(host)) {
    return context.next();
  }
  // Fetch the whole asset without the Range or conditional headers, then slice.
  const headers = new Headers(request.headers);
  for (const name of ["Range", "If-Range", "If-None-Match", "If-Modified-Since"]) headers.delete(name);
  const full = await env.ASSETS.fetch(new Request(request.url, { method: "GET", headers }));
  return rangeResponse(full, rangeHeader, method);
}
