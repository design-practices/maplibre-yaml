/**
 * Exporting Protomaps' hosted basemap (ml-wvt.3): the emitted style.json
 * never carries the key unless asked (`includeProtomapsKey`, the CLI's
 * `--include-key`) — it reads `key=YOUR_PROTOMAPS_KEY` instead, with a
 * worded contract warning. The key is never in a warning or an error.
 */
import { describe, it, expect } from "vitest";
import { resolveBasemap } from "../../src/emitter/basemap";
import { projectStyle, EmitError } from "../../src/emitter/project";
import { toModel } from "../../src/model/to-model";

const KEY = "pk_secret_0123456789abcdef";
const HOSTED = "https://api.protomaps.com/tiles/v4.json";

const model = (mapStyle: unknown) =>
  toModel({ type: "map", id: "m", config: { center: [0, 0], zoom: 2, mapStyle }, layers: [] } as never);

describe("emit: Protomaps' hosted basemap (ml-wvt.3)", () => {
  it("writes a placeholder in place of the key by default", async () => {
    const style = (await resolveBasemap({ key: KEY, flavor: "dark" })) as any;
    expect(style.sources.protomaps.url).toBe(`${HOSTED}?key=YOUR_PROTOMAPS_KEY`);
    expect(JSON.stringify(style)).not.toContain(KEY);
    // The rest of the generated style is there.
    expect(style.layers.length).toBeGreaterThan(10);
  });

  it("writes the document's key only when asked", async () => {
    const style = (await resolveBasemap({ key: KEY }, undefined, { includeProtomapsKey: true })) as any;
    expect(style.sources.protomaps.url).toBe(`${HOSTED}?key=${KEY}`);
  });

  it("a shorthand whose key the page supplies exports with the placeholder; asking to include a key it doesn't have is an error", async () => {
    const style = (await resolveBasemap({ flavor: "dark" })) as any;
    expect(style.sources.protomaps.url).toBe(`${HOSTED}?key=YOUR_PROTOMAPS_KEY`);
    await expect(resolveBasemap({ flavor: "dark" }, undefined, { includeProtomapsKey: true })).rejects.toThrow(EmitError);
    await expect(resolveBasemap({ flavor: "dark" }, undefined, { includeProtomapsKey: true })).rejects.toThrow(
      /no key: to include/
    );
  });

  it("a contract warning says the key was left out, what to replace and how to include it — never the key", () => {
    const { warnings } = projectStyle(model({ key: KEY }));
    const w = warnings.find((x) => x.path === "basemap.key")!;
    expect(w).toMatchObject({ kind: "contract", construct: "basemap.key", exportClass: "exports-with-fallback" });
    expect(w.message).toContain("YOUR_PROTOMAPS_KEY");
    expect(w.message).toContain("--include-key");
    expect(w.message).not.toContain(KEY);
    const keyless = projectStyle(model({ flavor: "dark" })).warnings.find((x) => x.path === "basemap.key")!;
    expect(keyless.message).toContain("YOUR_PROTOMAPS_KEY");
    expect(keyless.message).toMatch(/no key:/);
  });

  it("with the key included, the warning says the style carries it (restrict it), still without the key", () => {
    const { warnings } = projectStyle(model({ key: KEY }), "with-fallbacks", { includeProtomapsKey: true });
    const w = warnings.find((x) => x.path === "basemap.key")!;
    expect(w).toMatchObject({ kind: "contract", exportClass: "exports" });
    expect(w.message).toMatch(/carries the document's Protomaps key/);
    expect(w.message).toMatch(/allowed domains|restrict/i);
    expect(w.message).not.toContain(KEY);
  });

  it("a pmtiles: basemap gets no key warning", () => {
    const { warnings } = projectStyle(model({ pmtiles: "https://h/x.pmtiles" }));
    expect(warnings.find((x) => x.path === "basemap.key")).toBeUndefined();
  });
});
