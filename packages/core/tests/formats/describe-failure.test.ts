/**
 * A reader chunk words the failures it raises (ml-7qa.5 U4): its
 * `describeFailure`, registered by the seam as the chunk loads. The entry
 * words only what it raises itself — a chunk that didn't download, a reader
 * that couldn't start, a format it can't read, CORS — and reads anything
 * else unregistered as "couldn't be read".
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { FailureFormat } from "../../src/formats/errors";

const SRC = join(dirname(fileURLToPath(import.meta.url)), "../../src");

/** A fresh describe-failure module: no wording registered (the setup file registers the npm root's). */
async function fresh() {
  vi.resetModules();
  return import("../../src/formats/describe-failure");
}

afterEach(() => {
  vi.doUnmock("../../src/formats/lib/pmtiles");
  vi.resetModules();
});

const tooLarge = {
  code: "too-large",
  format: "geoparquet",
  url: "/data/lots.parquet",
  features: 900_000,
  limits: { features: 400_000 },
} as const;

describe("the entry's own wording, with no reader chunk loaded", () => {
  it("words a chunk that didn't download, a reader that couldn't start, an unknown format and CORS", async () => {
    const { describeFormatFailure } = await fresh();
    expect(describeFormatFailure({ code: "chunk", format: "flatgeobuf", url: "chunks/flatgeobuf.js" })).toMatch(
      /^The FlatGeobuf reader \(`chunks\/flatgeobuf.js`\) couldn't be downloaded\. .*copy the whole `dist\/` folder/
    );
    expect(describeFormatFailure({ code: "chunk", format: "live" as never, url: "chunks/live.js" })).toMatch(/^The live-update code/);
    expect(describeFormatFailure({ code: "decoder", format: "cog", url: "/a.tif", detail: "no workers" })).toBe(
      "The Cloud Optimized GeoTIFF (COG) reader couldn't be set up (no workers), so `/a.tif` wasn't read. Other layers are unaffected."
    );
    expect(describeFormatFailure({ code: "unsupported", format: "pmtiles", url: "/a.pmtiles" })).toMatch(/can't read\. Update maplibre-yaml/);
    expect(describeFormatFailure({ code: "cors", format: "flatgeobuf", url: "https://x.org/a.fgb" })).toMatch(/allow the `Range` header\.$/);
    expect(describeFormatFailure({ code: "cors", format: "stac", url: "https://x.org/c.json" })).toMatch(/`Access-Control-Allow-Origin`\.$/);
  });

  it("the flow chunk's failure is typed as format \"flow\" (FailureFormat carries it) and worded as the flow layers' code", async () => {
    const { describeFormatFailure } = await fresh();
    const { chunkFailure } = await import("../../src/formats/decoders");
    const error = chunkFailure("flow", new TypeError("Failed to fetch"), "chunks/flow.js");
    // Typed without a cast: "flow" is one of FailureFormat's members.
    const format: FailureFormat = "flow";
    expect(error.failure.format).toBe(format);
    expect(describeFormatFailure(error.failure)).toMatch(/^The flow and field layers' code \(`chunks\/flow\.js`\)/);
  });

  it("reads a reader's failure as 'couldn't be read' until its wording is registered, then in the reader's words", async () => {
    const { describeFormatFailure, registerFailureWording } = await fresh();
    expect(describeFormatFailure(tooLarge)).toBe("`/data/lots.parquet` couldn't be read as GeoParquet.");
    const { describeCloudReaderFailure } = await import("../../src/formats/wording/large-data");
    registerFailureWording(describeCloudReaderFailure);
    registerFailureWording(describeCloudReaderFailure);
    expect(describeFormatFailure(tooLarge)).toMatch(/^`\/data\/lots\.parquet` has 900,000 features, more than a page loads whole \(400,000 features\)/);
    // What the entry raises keeps the entry's words.
    expect(describeFormatFailure({ code: "chunk", format: "geoparquet", url: "chunks/geoparquet.js" })).toMatch(/^The GeoParquet reader/);
  });
});

describe("the seam registers a reader chunk's wording as it loads", () => {
  it("getDecoder('pmtiles') registers the chunk's describeFailure before it resolves", async () => {
    const wording = vi.fn((failure: { code: string }) => (failure.code === "no-range" ? "the chunk's own words" : undefined));
    vi.doMock("../../src/formats/lib/pmtiles", () => ({ describeFailure: wording }));
    const { describeFormatFailure } = await fresh();
    const failure = { code: "no-range", format: "pmtiles", url: "/a.pmtiles" } as const;
    expect(describeFormatFailure(failure)).toBe("`/a.pmtiles` couldn't be read as PMTiles.");
    const { getDecoder } = await import("../../src/formats/decoders");
    await getDecoder("pmtiles");
    expect(describeFormatFailure(failure)).toBe("the chunk's own words");
    // A FormatError built from then on carries it, whole and synchronously.
    const { FormatError } = await import("../../src/formats/errors");
    expect(new FormatError(failure).message).toBe("the chunk's own words");
  });

  it("every reader chunk exports its wording (the seam registers it)", () => {
    for (const lib of ["flatgeobuf", "geoparquet", "cog", "pmtiles", "grid", "stac"]) {
      const source = readFileSync(join(SRC, `formats/lib/${lib}.ts`), "utf8");
      expect(source, lib).toMatch(/^export \{ describe\w+ as describeFailure \} from "\.\.\/wording\/\w[\w-]*";$/m);
    }
  });
});
