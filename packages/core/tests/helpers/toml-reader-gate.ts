/**
 * The TOML reader's download, held or failed per test, through every seam it
 * is asked for through (ADR-002 decoders split, step 3): the ingest's prefetch
 * for a `.toml` src goes through formats/decoders (whose `getDecoder`
 * delegates), the parser's read through formats/document-loaders. A spy on
 * one seam does not see a call that enters through the other — the module a
 * `vi.mock` factory's `importOriginal` loads binds to unmocked dependencies,
 * so the runtime seam's real implementation reaches the real document seam,
 * not the mocked one — so every gate is installed on both, and each test
 * reads its assertion from the seam its call enters through.
 *
 * `seams` are the `vi.mocked(getDecoder)` spies of the two modules, whose
 * current implementation (the real one) is what every other name gets.
 */
import type { Mock } from "vitest";
import { FormatError } from "../../src/formats/errors";

/** A seam module's mocked `getDecoder`. */
type SeamSpy = Pick<Mock<[name: never], Promise<unknown>>, "getMockImplementation" | "mockImplementation">;

export function tomlReaderGate(seams: SeamSpy[]) {
  const real = seams.map((seam) => seam.getMockImplementation()!);
  /** `toml` through either seam is answered by `answer(load)`, where `load` is the real load; every other name as before. */
  const gate = (answer: (load: () => Promise<unknown>) => Promise<unknown>): void =>
    seams.forEach((seam, i) =>
      seam.mockImplementation((name: never) => (name === "toml" ? answer(() => real[i]!(name)) : real[i]!(name)))
    );
  return {
    /** Every seam answers as it really does again. */
    restore: (): void => seams.forEach((seam, i) => seam.mockImplementation(real[i]!)),
    /** Hold the TOML reader's download until the returned `release()`. */
    hold(): () => void {
      let release!: () => void;
      const held = new Promise<void>((resolve) => (release = resolve));
      gate((load) => held.then(load));
      return release;
    },
    /** The TOML reader can't be downloaded: the `chunk` failure, as offline. */
    block: (): void =>
      gate(() => Promise.reject(new FormatError({ code: "chunk", format: "toml" as never, url: "chunks/toml.js", detail: "offline" }))),
  };
}
