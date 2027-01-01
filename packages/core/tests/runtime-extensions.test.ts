/**
 * The extension slots split by owner (ADR-002 decoders split, step 4): the
 * parser's loader (parser/extension-needs.ts) fills the document side's slots
 * from the document seam only, and the runtime's slots (`extras`, `messages`)
 * load through runtime-extensions.ts from the runtime seam.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// Fresh modules, so the slots start empty and both seam mocks reach every import.
vi.hoisted(() => vi.resetModules());

vi.mock("../src/formats/decoders", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/formats/decoders")>();
  return { ...actual, getDecoder: vi.fn(actual.getDecoder) };
});
vi.mock("../src/formats/document-loaders", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/formats/document-loaders")>();
  return { ...actual, getDecoder: vi.fn(actual.getDecoder) };
});

import { getDecoder as getRuntimeDecoder } from "../src/formats/decoders";
import { getDecoder as getDocumentDecoder } from "../src/formats/document-loaders";
import { FormatError } from "../src/formats/errors";
import { emptyExtensionSlotsForTests, extensionSlot, ExtensionPending, isDocumentExtension, registerExtension } from "../src/extension-slots";
import { loadExtensions, pendingDocumentSlots, withExtensions } from "../src/parser/extension-needs";
import { loadRuntimeExtensions, prefetchRuntimeExtensions } from "../src/runtime-extensions";

const askedOf = (seam: typeof getRuntimeDecoder | typeof getDocumentDecoder) => vi.mocked(seam).mock.calls.map(([name]) => name);

afterEach(() => {
  emptyExtensionSlotsForTests();
  vi.mocked(getRuntimeDecoder).mockClear();
  vi.mocked(getDocumentDecoder).mockClear();
});

describe("who loads which slot", () => {
  it("the parser's loader asks the document seam for classify, source-checks and sun, and never the runtime one", async () => {
    emptyExtensionSlotsForTests();
    await loadExtensions(["classify", "source-checks", "sun"]);
    expect(askedOf(getDocumentDecoder).sort()).toEqual(["classify", "source-checks", "sun"]);
    expect(askedOf(getRuntimeDecoder)).toEqual([]);
    expect(extensionSlot("sun")).toBeDefined();
  });

  it("the runtime's loader asks the runtime seam for extras and messages, and never the document one", async () => {
    emptyExtensionSlotsForTests();
    await loadRuntimeExtensions(["extras", "messages"]);
    expect(askedOf(getRuntimeDecoder).sort()).toEqual(["extras", "messages"]);
    expect(askedOf(getDocumentDecoder)).toEqual([]);
    expect(extensionSlot("extras")).toBeDefined();
    expect(extensionSlot("messages")).toBeDefined();
  });

  it("a runtime slot's failure carries what needed it, as a document slot's does", async () => {
    emptyExtensionSlotsForTests(["extras"]);
    vi.mocked(getRuntimeDecoder).mockRejectedValueOnce(
      new FormatError({ code: "chunk", format: "extras" as never, url: "chunks/extras.js", detail: "offline" })
    );
    await expect(loadRuntimeExtensions(["extras"], { extras: "legend:" })).rejects.toMatchObject({ neededBy: "legend:" });
    expect(extensionSlot("extras")).toBeUndefined();
  });

  it("prefetch skips a slot already filled and never rejects", async () => {
    emptyExtensionSlotsForTests();
    registerExtension("extras", await import("../src/renderer/extras"));
    vi.mocked(getRuntimeDecoder).mockRejectedValueOnce(new Error("offline"));
    prefetchRuntimeExtensions(["extras", "messages"]);
    await Promise.resolve();
    expect(askedOf(getRuntimeDecoder)).toEqual(["messages"]);
  });
});

describe("the npm root entry fills both owners' slots at import", () => {
  it("index.ts imports both eager halves, and the runtime's fills extras and messages", async () => {
    const index = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../src/index.ts"), "utf8");
    expect(index).toMatch(/^import "\.\/extensions-eager";$/m);
    expect(index).toMatch(/^import "\.\/runtime-extensions-eager";$/m);
    emptyExtensionSlotsForTests();
    await import("../src/runtime-extensions-eager");
    expect(extensionSlot("extras")).toBeDefined();
    expect(extensionSlot("messages")).toBeDefined();
    expect(askedOf(getRuntimeDecoder)).toEqual([]);
  });
});

describe("the parser leaves a runtime slot alone", () => {
  it("the owner split of the names", () => {
    expect(["classify", "source-checks", "sun"].every((n) => isDocumentExtension(n as never))).toBe(true);
    expect(isDocumentExtension("extras")).toBe(false);
    expect(isDocumentExtension("messages")).toBe(false);
  });

  it("pendingDocumentSlots takes a pending document slot, not a runtime one", () => {
    const doc = new ExtensionPending(["classify", "sun"], { classify: "classify:" });
    expect(pendingDocumentSlots(doc)).toBe(doc);
    expect(pendingDocumentSlots(new ExtensionPending(["extras"]))).toBeUndefined();
    expect(pendingDocumentSlots(new ExtensionPending(["classify", "messages"]))).toBeUndefined();
    expect(pendingDocumentSlots(new Error("x"))).toBeUndefined();
  });

  it("withExtensions rethrows a parse waiting on a runtime slot, asking no seam", () => {
    const pending = new ExtensionPending(["extras"]);
    expect(() =>
      withExtensions(() => {
        throw pending;
      })
    ).toThrow(pending);
    expect(askedOf(getRuntimeDecoder)).toEqual([]);
    expect(askedOf(getDocumentDecoder)).toEqual([]);
  });
});
