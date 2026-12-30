/**
 * The tiler's main-thread side (ml-37r.18, ml-yor8): `TiledFile` over a
 * worker that answers as the real one does — or stops after it started,
 * which settles `crashed` (the layer manager reads the file on the page
 * instead) where the file's own failure doesn't.
 */
import { describe, it, expect, vi } from "vitest";
import { TiledFile, TilerError, type LargeBody } from "../../src/formats/lib/geojson-tiler";

/** A worker double: what the file posts, and a way to answer as the worker would. */
function fakeWorker() {
  const posted: any[] = [];
  const worker = {
    onmessage: null as ((event: { data: unknown }) => void) | null,
    onerror: null as ((event: { message?: string; preventDefault?: () => void }) => void) | null,
    postMessage: vi.fn((message: unknown) => posted.push(message)),
    terminate: vi.fn(),
  };
  const say = (data: unknown) => worker.onmessage!({ data });
  return { worker, posted, say };
}

/** A body of `chunks` byte arrays, the first `head` of them already read. */
function body(chunks: Uint8Array[], head = 1): LargeBody & { done: ReturnType<typeof vi.fn> } {
  let i = head;
  const reader = {
    read: vi.fn(async () => (i < chunks.length ? { done: false, value: chunks[i++]! } : { done: true, value: undefined })),
    cancel: vi.fn(async () => undefined),
  };
  return { url: "/big.geojson", head: chunks.slice(0, head), reader: reader as never, done: vi.fn() };
}

const bytes = (n: number) => new Uint8Array(n).fill(32);
const OPTIONS = [{}, {}, { version: "6.12.0" }] as const;

describe("TiledFile", () => {
  it("counts the bytes it hands the worker, and resolves with the worker's facts", async () => {
    const { worker, posted, say } = fakeWorker();
    const file = new TiledFile(worker as never);
    const reading = file.read(body([bytes(10), bytes(20), bytes(5)]), ...OPTIONS);
    await vi.waitFor(() => expect(posted.some((m) => m.t === "end")).toBe(true));
    expect(file.bytes).toBe(35);
    say({ t: "ready", count: 3, bbox: [0, 1, 2, 3] });
    await expect(reading).resolves.toEqual({ count: 3, bbox: [[0, 1], [2, 3]] });
    file.dispose();
  });

  it("a worker that errors while it reads: the read rejects with its failure, and crashed settles", async () => {
    const { worker, say } = fakeWorker();
    const file = new TiledFile(worker as never);
    const reading = file.read(body([bytes(10)]), ...OPTIONS);
    worker.onerror!({ message: "Uncaught RangeError: Array buffer allocation failed", preventDefault: vi.fn() });
    await expect(reading).rejects.toMatchObject({ name: "TilerError", code: "worker", message: "Uncaught RangeError: Array buffer allocation failed" });
    await expect(file.crashed).resolves.toBeInstanceOf(TilerError);
    expect(file.crash?.code).toBe("worker");
    // Its words: the console's notice, and the data error for a file too large for the page.
    const { notice, tooLarge } = file.stopped("parcels", "/big.geojson");
    expect(notice).toBe(
      '[maplibre-yaml] Source "parcels": the worker tiling /big.geojson stopped (Uncaught RangeError: Array buffer allocation failed), so the file is read on the page instead, as a small one is.'
    );
    expect(tooLarge.message).toBe(
      "GeoJSON from /big.geojson is too large to read on the page (500 MB or more), and the worker that was tiling it stopped: Uncaught RangeError: Array buffer allocation failed"
    );
    // Later messages change nothing.
    say({ t: "ready", count: 3, bbox: null });
    file.dispose();
  });

  it("an error the worker's code threw (internal) is a crash too; the file's own failure is not", async () => {
    const internal = fakeWorker();
    const a = new TiledFile(internal.worker as never);
    const ra = a.read(body([bytes(10)]), ...OPTIONS);
    internal.say({ t: "error", code: "internal", message: "RangeError: Invalid array length" });
    await expect(ra).rejects.toMatchObject({ code: "internal" });
    await expect(a.crashed).resolves.toMatchObject({ code: "internal" });

    const broken = fakeWorker();
    const b = new TiledFile(broken.worker as never);
    const settled = vi.fn();
    void b.crashed.then(settled);
    const rb = b.read(body([bytes(10)]), ...OPTIONS);
    broken.say({ t: "error", code: "invalid-json", message: "Unexpected end of JSON input" });
    await expect(rb).rejects.toThrow("Invalid JSON response from /big.geojson");
    await new Promise((r) => setTimeout(r, 5));
    expect(settled).not.toHaveBeenCalled();
  });

  it("a worker that stops after the file was read: crashed settles then; its tiles are empty from then on", async () => {
    const { worker, posted, say } = fakeWorker();
    const file = new TiledFile(worker as never);
    const reading = file.read(body([bytes(10)]), ...OPTIONS);
    await vi.waitFor(() => expect(posted.some((m) => m.t === "end")).toBe(true));
    say({ t: "ready", count: 1, bbox: null });
    await reading;
    const tile = file.tile(14, 1, 1);
    await vi.waitFor(() => expect(posted.some((m) => m.t === "tile")).toBe(true));
    worker.onerror!({ message: "the tiler worker stopped" });
    await expect(file.crashed).resolves.toMatchObject({ code: "worker" });
    expect((await tile).data.byteLength).toBe(0);
    expect((await file.tile(0, 0, 0)).data.byteLength).toBe(0);
  });

  it("whole columns (computed classify breaks) never settle once the worker stopped — the page reads the file instead — but reject on the file's own failure", async () => {
    const stopped = fakeWorker();
    const a = new TiledFile(stopped.worker as never);
    void a.read(body([bytes(10)]), ...OPTIONS).catch(() => undefined);
    const settled = vi.fn();
    a.rows(["AssessTot"]).then(settled, settled);
    stopped.worker.onerror!({ message: "Uncaught RangeError: Array buffer allocation failed" });
    await new Promise((r) => setTimeout(r, 10));
    expect(settled).not.toHaveBeenCalled();

    const broken = fakeWorker();
    const b = new TiledFile(broken.worker as never);
    void b.read(body([bytes(10)]), ...OPTIONS).catch(() => undefined);
    const rows = b.rows(["AssessTot"]);
    broken.say({ t: "error", code: "not-geojson", message: "not a FeatureCollection" });
    await expect(rows).rejects.toMatchObject({ code: "not-geojson" });
  });

  it("disposing it is no crash", async () => {
    const { worker } = fakeWorker();
    const file = new TiledFile(worker as never);
    const settled = vi.fn();
    void file.crashed.then(settled);
    file.dispose();
    await new Promise((r) => setTimeout(r, 5));
    expect(settled).not.toHaveBeenCalled();
    expect(worker.terminate).toHaveBeenCalled();
  });

  it("asks the worker which properties hold nested values or nulls", async () => {
    const { worker, posted, say } = fakeWorker();
    const file = new TiledFile(worker as never);
    const reading = file.read(body([bytes(10)]), ...OPTIONS);
    await vi.waitFor(() => expect(posted.some((m) => m.t === "end")).toBe(true));
    say({ t: "ready", count: 1, bbox: null });
    await reading;
    const kinds = file.kinds(["Zoning"]);
    await vi.waitFor(() => expect(posted.some((m) => m.t === "kinds")).toBe(true));
    const ask = posted.find((m) => m.t === "kinds");
    expect(ask.fields).toEqual(["Zoning"]);
    say({ t: "kinds", id: ask.id, kinds: { Zoning: { nested: true, nulls: false } } });
    await expect(kinds).resolves.toEqual({ Zoning: { nested: true, nulls: false } });
    file.dispose();
  });
});
