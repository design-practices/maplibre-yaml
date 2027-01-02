// @vitest-environment node
/**
 * The reader-chunk contract (reader U5, ml-0vdf.9): the seam expects
 * `READER_CHUNK_PROTOCOL` (formats/host-link.ts, the document side) and each
 * reader chunk declares `chunkProtocol` (formats/lib/chunk-protocol.ts, the
 * formats side's own copy, so a chunk imports nothing from the document
 * side). The two numbers must agree, and every reader chunk module the seam
 * loads must carry it, or this version refuses its own chunks.
 */
import { describe, it, expect } from "vitest";
import "../helpers/cloud-host";
import { READER_CHUNK_PROTOCOL } from "../../src/formats/host-link";
import { chunkProtocol } from "../../src/formats/lib/chunk-protocol";
import { getDecoder } from "../../src/formats/decoders";

describe("the reader-chunk contract", () => {
  it("the formats side's copy is the seam's number", () => {
    expect(chunkProtocol).toBe(READER_CHUNK_PROTOCOL);
  });

  for (const name of ["pmtiles", "flatgeobuf", "geoparquet", "cog", "grid", "stac"] as const) {
    it(`${name}: the chunk declares it, and the seam hands it over`, async () => {
      const library = (await getDecoder(name)) as { chunkProtocol?: unknown };
      expect(library.chunkProtocol).toBe(READER_CHUNK_PROTOCOL);
    });
  }
});
