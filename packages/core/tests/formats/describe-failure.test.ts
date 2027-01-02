/**
 * The readers' failures and notes are worded by the document side (reader
 * U5; ml-7qa.5 U4 before it, by each chunk): the `reader-words` chunk, which
 * the seam loads beside a reader chunk and registers before handing the
 * reader over. The entry words only what it raises itself — a chunk that
 * didn't download, a reader that couldn't start, a format it can't read,
 * CORS — and reads anything else unregistered as "couldn't be read".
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
  vi.doUnmock("../../src/formats/wording/reader-words");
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
    const { describeFailure } = await import("../../src/formats/wording/reader-words");
    registerFailureWording(describeFailure);
    registerFailureWording(describeFailure);
    expect(describeFormatFailure(tooLarge)).toMatch(/^`\/data\/lots\.parquet` has 900,000 features, more than a page loads whole \(400,000 features\)/);
    // What the entry raises keeps the entry's words.
    expect(describeFormatFailure({ code: "chunk", format: "geoparquet", url: "chunks/geoparquet.js" })).toMatch(/^The GeoParquet reader/);
  });
});

describe("the seam registers the readers' words as a reader chunk loads (reader U5)", () => {
  const failure = { code: "no-range", format: "pmtiles", url: "/a.pmtiles" } as const;

  it("getDecoder('pmtiles') loads the words chunk beside it and registers its failure and note wording before it resolves", async () => {
    const wording = vi.fn((f: { code: string }) => (f.code === "no-range" ? "the document side's words" : undefined));
    const notes = vi.fn(() => "a note in words");
    vi.doMock("../../src/formats/lib/pmtiles", () => ({ chunkProtocol: 2 }));
    vi.doMock("../../src/formats/wording/reader-words", () => ({ describeFailure: wording, describeNote: notes }));
    const { describeFormatFailure, describeReaderNote } = await fresh();
    expect(describeFormatFailure(failure)).toBe("`/a.pmtiles` couldn't be read as PMTiles.");
    const { getDecoder } = await import("../../src/formats/decoders");
    await getDecoder("pmtiles");
    expect(describeFormatFailure(failure)).toBe("the document side's words");
    expect(describeReaderNote({ code: "unsorted", url: "/a.parquet" })).toBe("a note in words");
    // A FormatError built from then on carries it, whole and synchronously.
    const { FormatError } = await import("../../src/formats/errors");
    expect(new FormatError(failure).message).toBe("the document side's words");
  });

  it("a reader chunk without this version's chunkProtocol is another version's (one that words itself, or older): the foreign-chunk notice, asked again next time", async () => {
    const { FOREIGN_CHUNK_DETAIL } = await import("../../src/formats/host-link");
    // (A module namespace reads an export it lacks as undefined; vitest's mock must be told.)
    vi.doMock("../../src/formats/lib/pmtiles", () => ({ Protocol: class {}, describeFailure: () => "its own words", chunkProtocol: undefined }));
    const { describeFormatFailure } = await fresh();
    const { getDecoder } = await import("../../src/formats/decoders");
    await expect(getDecoder("pmtiles")).rejects.toMatchObject({
      failure: { code: "chunk", format: "pmtiles", url: "chunks/pmtiles.js", detail: FOREIGN_CHUNK_DETAIL },
    });
    // Its own wording is never registered; the words chunk's was not either (the reader was refused first).
    expect(describeFormatFailure(failure)).toBe("`/a.pmtiles` couldn't be read as PMTiles.");
    // Not kept: the next call asks again (the same module here, so the same notice).
    await expect(getDecoder("pmtiles")).rejects.toMatchObject({ failure: { detail: FOREIGN_CHUNK_DETAIL } });
  });

  it("a words chunk that can't be downloaded: the reader can't run, so the chunk notice names the words file under the reader's name", async () => {
    vi.doMock("../../src/formats/lib/pmtiles", () => ({ chunkProtocol: 2 }));
    vi.doMock("../../src/formats/wording/reader-words", () => {
      throw new TypeError("Failed to fetch");
    });
    await fresh();
    const { getDecoder } = await import("../../src/formats/decoders");
    const error = (await getDecoder("pmtiles").catch((e: unknown) => e)) as Error & { failure: object };
    expect(error.failure).toMatchObject({ code: "chunk", format: "pmtiles", url: "chunks/reader-words.js" });
    expect(error.message).toMatch(/^The PMTiles reader \(`chunks\/reader-words\.js`\) couldn't be downloaded\./);
  });

  it("no reader chunk ships words: none imports formats/wording/ or the brand, and each declares the contract", () => {
    for (const lib of ["flatgeobuf", "geoparquet", "cog", "pmtiles", "grid", "stac", "cloud-reader", "cog-reader", "decode-worker"]) {
      const source = readFileSync(join(SRC, `formats/lib/${lib}.ts`), "utf8");
      expect(source, lib).not.toMatch(/from "\.\.\/wording\//);
      expect(source, lib).not.toMatch(/from "\.\.\/\.\.\/brand"/);
      expect(source, lib).not.toMatch(/describeFailure/);
    }
    for (const lib of ["flatgeobuf", "geoparquet", "cog", "pmtiles", "grid", "stac"]) {
      expect(readFileSync(join(SRC, `formats/lib/${lib}.ts`), "utf8"), lib).toMatch(/^export \{ chunkProtocol \} from "\.\/chunk-protocol";$/m);
    }
  });
});
