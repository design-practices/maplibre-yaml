/**
 * Cross-field rules for `grid` sources at validation time (ml-nb1.2, U1):
 * geometry (`bounds:` or `grid:`, per encoding), `range:` per encoding,
 * `nodata:` shape, `bands:` only with geotiff, `format:` pointing at
 * `encoding:`, and the error for a layer drawn over a grid, which no layer
 * type does yet (AE3). In v1 and v2 documents.
 */
import { describe, it, expect } from "vitest";
import { YAMLParser } from "../../src/parser";
import { formatOfSource } from "../../src/formats/detect";

const v1 = (sources: string, layers = "layers: []") => `type: map
id: m
config:
  center: [0, 0]
  zoom: 2
  mapStyle: https://example.com/style.json
sources:
${sources}
${layers}
`;

const v2 = (sources: string, layers = "  layers: []") => `version: 2
type: map
id: m
style:
  basemap: https://example.com/style.json
  center: [0, 0]
  zoom: 2
  sources:
${sources}
${layers}
`;

/** A v1 document with one grid source `t` whose body is `lines` (4-space indented). */
const one = (lines: string) =>
  v1(
    `  t:
    type: grid
    url: data/f.png
${lines}`
  );

const parse = (doc: string) => YAMLParser.safeParseMapBlock(doc);
const errorAt = (doc: string, path: string) => parse(doc).errors.find((e) => e.path === path);

describe("geometry: bounds: or grid:, as the encoding allows", () => {
  it("both present is an error at grid:", () => {
    const doc = one(`    encoding: scalar-r
    range: [0, 1]
    bounds: [0, 0, 1, 1]
    grid: { nx: 2, ny: 2, lo1: 0, la1: 1, dx: 0.5, dy: 0.5 }`);
    const error = errorAt(doc, "sources.t.grid");
    expect(error).toBeDefined();
    expect(error!.message).toBe("A grid source takes bounds: or grid:, not both.");
    expect(error!.line).toBe(14);
  });

  it("neither, on an image encoding, is an error at the source", () => {
    const doc = one(`    encoding: rg-uv
    range: [-40, 40]`);
    const error = errorAt(doc, "sources.t");
    expect(error).toBeDefined();
    expect(error!.message).toContain("encoding: rg-uv needs the field's geometry");
    expect(error!.message).toContain("bounds: [west, south, east, north]");
    expect(error!.message).toContain("grid: { nx, ny, lo1, la1, dx, dy }");
  });

  it("bounds: on nullschool-json, and grid: on geotiff, are redundant with the file", () => {
    const json = errorAt(
      one(`    encoding: nullschool-json
    bounds: [-180, -90, 180, 90]`),
      "sources.t.bounds"
    );
    expect(json?.message).toBe(
      "encoding: nullschool-json reads the field's geometry from the file; remove bounds:."
    );
    const tiff = errorAt(
      one(`    encoding: geotiff
    grid: { nx: 2, ny: 2, lo1: 0, la1: 1, dx: 0.5, dy: 0.5 }`),
      "sources.t.grid"
    );
    expect(tiff?.message).toBe("encoding: geotiff reads the field's geometry from the file; remove grid:.");
  });
});

describe("bounds: [west, south, east, north]", () => {
  const withBounds = (bounds: string) =>
    one(`    encoding: scalar-r
    range: [0, 1]
    bounds: ${bounds}`);

  it("a node-centred global grid overshooting the poles by half a cell is accepted", () => {
    const result = parse(withBounds("[-180.5, -90.5, 179.5, 90.5]"));
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
  });

  it("the globe plus one duplicated column, and a 0..360 longitude convention, are accepted", () => {
    expect(parse(withBounds("[-180, -90, 181, 90]")).errors).toEqual([]);
    expect(parse(withBounds("[0, -90, 360, 90]")).errors).toEqual([]);
  });

  it("overshooting the pole by two cells is rejected, naming the 1° tolerance", () => {
    const error = errorAt(withBounds("[-180, -90, 180, 92]"), "sources.t.bounds");
    expect(error).toBeDefined();
    expect(error!.message).toContain("north (92)");
    expect(error!.message).toContain("1°");
  });

  it("south at or above north is an order error", () => {
    const error = errorAt(withBounds("[-10, 50, 10, 40]"), "sources.t.bounds");
    expect(error?.message).toBe(
      "bounds: south (50) must be below north (40); bounds are [west, south, east, north]."
    );
  });

  it("latitude values far outside ±90 with longitudes inside: the lat/lon swap did-you-mean", () => {
    const error = errorAt(withBounds("[40, -74, 41, -73]"), "sources.t.bounds");
    // Both pairs are plausible here, so nothing can be said: this is accepted.
    expect(error).toBeUndefined();
    const swapped = errorAt(withBounds("[-74, -180, -73, 180]"), "sources.t.bounds");
    expect(swapped).toBeDefined();
    expect(swapped!.message).toContain("longitude first");
    expect(swapped!.message).toContain("did you mean [-180, -74, 180, -73]?");
    expect(swapped!.suggestion).toBe("[-180, -74, 180, -73]");
  });

  it("west at or above east, a span past the globe plus a column, and longitudes far outside", () => {
    expect(errorAt(withBounds("[10, 0, -10, 1]"), "sources.t.bounds")?.message).toBe(
      "bounds: west (10) must be below east (-10); bounds are [west, south, east, north]."
    );
    expect(errorAt(withBounds("[-180, 0, 200, 1]"), "sources.t.bounds")?.message).toContain("361°");
    expect(errorAt(withBounds("[-200, 0, 100, 1]"), "sources.t.bounds")?.message).toContain("-200");
  });
});

describe("grid: { nx, ny, lo1, la1, dx, dy }", () => {
  const withGrid = (grid: string) =>
    one(`    encoding: scalar-r
    range: [0, 1]
    grid: ${grid}`);

  it("dy is positive and counted southward from la1 (the top row)", () => {
    expect(parse(withGrid("{ nx: 360, ny: 181, lo1: -180, la1: 90, dx: 1, dy: 1 }")).errors).toEqual([]);
    const error = errorAt(withGrid("{ nx: 360, ny: 181, lo1: -180, la1: 90, dx: 1, dy: -1 }"), "sources.t.grid.dy");
    expect(error).toBeDefined();
    expect(error!.message).toContain("positive");
    expect(error!.message).toContain("southward");
  });

  it("nx and ny are positive whole numbers; dx positive; lo1 and la1 in range", () => {
    const bad = withGrid("{ nx: 0, ny: 2.5, lo1: 400, la1: 91, dx: 0, dy: 1 }");
    const paths = parse(bad).errors.map((e) => e.path).sort();
    expect(paths).toEqual([
      "sources.t.grid.dx",
      "sources.t.grid.la1",
      "sources.t.grid.lo1",
      "sources.t.grid.nx",
      "sources.t.grid.ny",
    ]);
  });
});

describe("range: per encoding", () => {
  it("missing on scalar-r", () => {
    const error = errorAt(
      one(`    encoding: scalar-r
    bounds: [0, 0, 1, 1]`),
      "sources.t"
    );
    expect(error?.message).toBe("encoding: scalar-r needs range: [lo, hi], the values bytes 0 and 255 stand for.");
  });

  it("present on nullschool-json", () => {
    const error = errorAt(
      one(`    encoding: nullschool-json
    range: [0, 1]`),
      "sources.t.range"
    );
    expect(error?.message).toBe("encoding: nullschool-json carries physical values; remove range:.");
  });

  it("reversed", () => {
    const error = errorAt(
      one(`    encoding: rg-uv
    bounds: [0, 0, 1, 1]
    range: [40, -40]`),
      "sources.t.range"
    );
    expect(error?.message).toBe("range: [40, -40] must be [lo, hi] with lo below hi.");
  });
});

describe("nodata: per encoding", () => {
  it("an image encoding takes { channel, below | above | equals } with one comparator", () => {
    const base = `    encoding: scalar-r
    bounds: [0, 0, 1, 1]
    range: [0, 1]
`;
    expect(parse(one(base + "    nodata: { channel: a, equals: 0 }")).errors).toEqual([]);
    expect(errorAt(one(base + "    nodata: -9999"), "sources.t.nodata")?.message).toContain(
      "{ channel: r | g | b | a, below | above | equals: n }"
    );
    expect(errorAt(one(base + "    nodata: { channel: a, below: 1, above: 254 }"), "sources.t.nodata")?.message).toContain(
      "one comparator"
    );
    expect(errorAt(one(base + "    nodata: { channel: a }"), "sources.t.nodata")).toBeDefined();
  });

  it("geotiff takes a number; nullschool-json takes none", () => {
    expect(
      errorAt(
        one(`    encoding: geotiff
    nodata: { channel: a, equals: 0 }`),
        "sources.t.nodata"
      )?.message
    ).toBe("nodata: on encoding: geotiff is a number, the file's missing-value marker.");
    expect(
      errorAt(
        one(`    encoding: nullschool-json
    nodata: -9999`),
        "sources.t.nodata"
      )?.message
    ).toBe("encoding: nullschool-json marks missing nodes as null; remove nodata:.");
  });
});

describe("bands: only with geotiff", () => {
  it("bands: [0] on rg-uv is rejected", () => {
    const error = errorAt(
      one(`    encoding: rg-uv
    bounds: [0, 0, 1, 1]
    range: [0, 1]
    bands: [0]`),
      "sources.t.bands"
    );
    expect(error?.message).toBe("bands: only applies to encoding: geotiff; remove it.");
  });

  it("one or two whole numbers from 0", () => {
    expect(parse(one(`    encoding: geotiff
    bands: [2]`)).errors).toEqual([]);
    expect(errorAt(one(`    encoding: geotiff
    bands: [0, 1, 2]`), "sources.t.bands")?.message).toBe(
      "bands: lists 1 or 2 band indices (whole numbers from 0)."
    );
    expect(errorAt(one(`    encoding: geotiff
    bands: [-1]`), "sources.t.bands")).toBeDefined();
  });
});

describe("format: on a grid points at encoding:", () => {
  it("v1: an error at format:, and no duplicate unknown-key warning", () => {
    const result = parse(
      one(`    encoding: scalar-r
    bounds: [0, 0, 1, 1]
    range: [0, 1]
    format: cog`)
    );
    expect(result.success).toBe(false);
    expect(result.errors).toContainEqual(
      expect.objectContaining({
        path: "sources.t.format",
        message: "grid sources describe their pixel packing with encoding:, not format:.",
        line: 14,
      })
    );
    expect(result.warnings.filter((w) => w.path === "sources.t.format")).toEqual([]);
  });

  it("v2: under runtime:, and flat", () => {
    const under = parse(
      v2(`    t:
      type: grid
      url: data/f.tif
      encoding: geotiff
      runtime: { format: cog }`)
    );
    expect(under.errors.map((e) => e.path)).toContain("style.sources.t.runtime.format");
    const flat = parse(
      v2(`    t:
      type: grid
      url: data/f.tif
      encoding: geotiff
      format: cog`)
    );
    expect(flat.errors.map((e) => e.path)).toContain("style.sources.t.format");
    expect(flat.warnings.filter((w) => w.path === "style.sources.t.format")).toEqual([]);
  });

  it("a .tif grid is not sniffed as a COG, and the cloud-format checks leave it alone", () => {
    expect(formatOfSource({ type: "grid", url: "data/f.tif", encoding: "geotiff" })).toBeUndefined();
    expect(formatOfSource({ type: "grid", url: "cog://data/f.tif", encoding: "geotiff" })).toBeUndefined();
    const result = parse(
      one(`    encoding: geotiff`).replace("data/f.png", "data/f.tif")
    );
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
  });
});

describe("a layer over a grid (AE3)", () => {
  const layerOverGrid = v1(
    `  temperature:
    type: grid
    url: data/t.png
    encoding: scalar-r
    bounds: [-180, -90, 180, 90]
    range: [193, 328]`,
    `layers:
  - id: heat
    type: fill
    source: temperature
    paint: { fill-color: "#f00" }`
  );

  it("fails at the layer's source: line with the documented wording", () => {
    const result = parse(layerOverGrid);
    expect(result.success).toBe(false);
    expect(result.errors).toContainEqual(
      expect.objectContaining({
        path: "layers.0.source",
        message:
          '"temperature" is a grid source, which only flow and field layers draw: use type: flow ' +
          '(a vector grid) or type: field (a scalar one), or read its values from page code with ' +
          'getGrid("temperature").sample(lngLat).',
        line: 17,
        column: 13,
      })
    );
  });

  it("mlym validate (safeParseAny) agrees; a grid-only document passes with no warnings", () => {
    const failing = YAMLParser.safeParseAny(layerOverGrid);
    expect(failing.result.success).toBe(false);
    expect(failing.result.errors.map((e) => e.path)).toContain("layers.0.source");
    const passing = YAMLParser.safeParseAny(
      v1(`  temperature:
    type: grid
    url: data/t.png
    encoding: scalar-r
    bounds: [-180, -90, 180, 90]
    range: [193, 328]`)
    );
    expect(passing.result.success).toBe(true);
    expect(passing.result.warnings).toEqual([]);
  });

  it("an inline grid source on a layer, and a v2 layer over a grid", () => {
    const inline = parse(
      v1(
        "  {}",
        `layers:
  - id: heat
    type: raster
    source:
      type: grid
      url: data/t.png
      encoding: scalar-r
      bounds: [-180, -90, 180, 90]
      range: [193, 328]`
      )
    );
    expect(inline.success).toBe(false);
    const error = inline.errors.find((e) => e.path === "layers.0.source");
    expect(error?.message).toContain('Layer "heat" has an inline grid source, which only flow and field layers draw.');
    expect(error?.message).toContain("getGrid(id).sample(lngLat)");

    const two = parse(
      v2(
        `    temperature:
      type: grid
      url: data/t.png
      encoding: scalar-r
      bounds: [-180, -90, 180, 90]
      range: [193, 328]`,
        `  layers:
    - id: heat
      type: fill
      source: temperature`
      )
    );
    expect(two.success).toBe(false);
    expect(two.errors.map((e) => e.path)).toContain("style.layers.0.source");
  });
});

describe("flow and field layers over a grid (ml-nb1.3, U1)", () => {
  const SOURCES = `  wind:
    type: grid
    url: data/wind.png
    encoding: rg-uv
    bounds: [-180, -90, 180, 90]
    range: [-40, 40]
  temperature:
    type: grid
    url: data/t.png
    encoding: scalar-r
    bounds: [-180, -90, 180, 90]
    range: [193, 328]
  nullschool:
    type: grid
    url: data/wind.json
    encoding: nullschool-json
  tiff:
    type: grid
    url: data/f.tif
    encoding: geotiff
  tiff1:
    type: grid
    url: data/f.tif
    encoding: geotiff
    bands: [0]
  tiff2:
    type: grid
    url: data/f.tif
    encoding: geotiff
    bands: [0, 1]
  points:
    type: geojson
    data: { type: FeatureCollection, features: [] }`;

  /** A v1 document with the sources above and one layer of `type` over `source`. */
  const over = (type: string, source: string, extra = "") =>
    v1(
      SOURCES,
      `layers:
  - id: l
    type: ${type}
    source: ${source}${extra}`
    );

  it("field over scalar-r and flow over rg-uv: no errors or warnings", () => {
    for (const doc of [over("field", "temperature"), over("flow", "wind")]) {
      const result = parse(doc);
      expect(result.errors).toEqual([]);
      expect(result.warnings).toEqual([]);
    }
  });

  it("flow over a scalar grid errors at the layer's source: line, naming the encoding", () => {
    const result = parse(over("flow", "temperature"));
    expect(result.success).toBe(false);
    expect(result.errors).toContainEqual(
      expect.objectContaining({
        path: "layers.0.source",
        message:
          'A flow layer draws a vector grid (encoding: rg-uv); "temperature" is encoding: scalar-r, ' +
          "a scalar. Use a field layer to colour it.",
        line: 44,
        column: 13,
      })
    );
  });

  it("field over a vector grid errors, naming the encoding", () => {
    const error = errorAt(over("field", "wind"), "layers.0.source");
    expect(error?.message).toBe(
      'A field layer draws a scalar grid (encoding: scalar-r); "wind" is encoding: rg-uv, ' +
        "a vector. Use a flow layer to animate it."
    );
  });

  it("nullschool-json and geotiff without bands: are only known after decode, so no parse error", () => {
    for (const doc of [
      over("flow", "nullschool"),
      over("field", "nullschool"),
      over("flow", "tiff"),
      over("field", "tiff"),
      over("field", "tiff1"),
      over("flow", "tiff2"),
    ]) {
      const result = parse(doc);
      expect(result.errors).toEqual([]);
    }
  });

  it("geotiff bands: says the kind: one band is a scalar, two a vector", () => {
    expect(errorAt(over("flow", "tiff1"), "layers.0.source")?.message).toBe(
      'A flow layer draws a vector grid (encoding: rg-uv); "tiff1" is encoding: geotiff with one band, ' +
        "a scalar. Use a field layer to colour it."
    );
    expect(errorAt(over("field", "tiff2"), "layers.0.source")?.message).toBe(
      'A field layer draws a scalar grid (encoding: scalar-r); "tiff2" is encoding: geotiff with two bands, ' +
        "a vector. Use a flow layer to animate it."
    );
  });

  it("a flow or field layer over a source that is not a grid errors at source:", () => {
    expect(errorAt(over("flow", "points"), "layers.0.source")?.message).toBe(
      'A flow layer draws a grid source; "points" is type: geojson.'
    );
    // No grid in the document at all: the check still runs.
    const noGrid = parse(
      v1(
        `  points:
    type: geojson
    data: { type: FeatureCollection, features: [] }`,
        `layers:
  - id: l
    type: field
    source: points`
      )
    );
    expect(noGrid.success).toBe(false);
    expect(noGrid.errors.find((e) => e.path === "layers.0.source")?.message).toBe(
      'A field layer draws a grid source; "points" is type: geojson.'
    );
  });

  it("an inline grid source on a flow layer is drawn; a scalar one is refused", () => {
    const inline = (encoding: string, range: string) =>
      v1(
        "  {}",
        `layers:
  - id: winds
    type: flow
    source:
      type: grid
      url: data/w.png
      encoding: ${encoding}
      bounds: [-180, -90, 180, 90]
      range: ${range}`
      );
    const ok = parse(inline("rg-uv", "[-40, 40]"));
    expect(ok.errors).toEqual([]);
    expect(ok.warnings).toEqual([]);
    expect(errorAt(inline("scalar-r", "[0, 1]"), "layers.0.source")?.message).toBe(
      'A flow layer draws a vector grid (encoding: rg-uv); its inline source is encoding: scalar-r, ' +
        "a scalar. Use a field layer to colour it."
    );
  });

  it("a source: { $ref: \"#/sources/<name>\" } is resolved to the named grid before the kind check", () => {
    const ref = (type: string, name: string) => over(type, `{ $ref: "#/sources/${name}" }`);
    const ok = parse(ref("field", "temperature"));
    expect(ok.errors).toEqual([]);
    expect(errorAt(ref("flow", "temperature"), "layers.0.source")?.message).toBe(
      'A flow layer draws a vector grid (encoding: rg-uv); "temperature" is encoding: scalar-r, ' +
        "a scalar. Use a field layer to colour it."
    );
    expect(errorAt(ref("field", "points"), "layers.0.source")?.message).toBe(
      'A field layer draws a grid source; "points" is type: geojson.'
    );
  });

  it("every other layer type over a grid keeps the existing error", () => {
    for (const type of ["fill", "line", "circle", "raster", "heatmap", "hillshade", "color-relief"]) {
      const error = errorAt(over(type, "wind"), "layers.0.source");
      expect(error?.message, type).toContain('"wind" is a grid source, which only flow and field layers draw');
    }
  });

  it("v2: flow over a scalar grid errors at style.layers.N.source", () => {
    const doc = v2(
      `    temperature:
      type: grid
      url: data/t.png
      encoding: scalar-r
      bounds: [-180, -90, 180, 90]
      range: [193, 328]`,
      `  layers:
    - id: winds
      type: flow
      source: temperature`
    );
    const error = errorAt(doc, "style.layers.0.source");
    expect(error?.message).toContain('A flow layer draws a vector grid (encoding: rg-uv); "temperature"');
  });
});

describe("flow-color and field-color ramps (ml-nb1.3, U1, KTD13)", () => {
  const SOURCES = `  wind:
    type: grid
    url: data/wind.png
    encoding: rg-uv
    bounds: [-180, -90, 180, 90]
    range: [-40, 40]
  temperature:
    type: grid
    url: data/t.png
    encoding: scalar-r
    bounds: [-180, -90, 180, 90]
    range: [193, 328]`;

  /** A layer of `type` whose `key` ramp is the flow-style YAML list `ramp`. */
  const ramp = (type: "flow" | "field", ramp: string) =>
    v1(
      SOURCES,
      `layers:
  - id: l
    type: ${type}
    source: ${type === "flow" ? "wind" : "temperature"}
    paint:
      ${type}-color: ${ramp}`
    );

  it("linear and exponential ramps over the right input pass", () => {
    for (const doc of [
      ramp("flow", '["interpolate", ["linear"], ["flow-speed"], 0, "#fff", 30, "red"]'),
      ramp("flow", '["interpolate", ["exponential", 2], ["flow-speed"], 0, "#fff", 10, "#f00", 30, "rgb(0,0,0)"]'),
      ramp("field", '["interpolate", ["linear"], ["field-value"], 193, "#313695", 328, "#a50026"]'),
      ramp("field", '"#808080"'),
    ]) {
      const result = parse(doc);
      expect(result.errors).toEqual([]);
      expect(result.warnings).toEqual([]);
    }
  });

  it('flow-color reading ["get", "speed"] errors and names ["flow-speed"]', () => {
    const doc = ramp("flow", '["interpolate", ["linear"], ["get", "speed"], 0, "#fff", 30, "red"]');
    const error = errorAt(doc, "layers.0.paint.flow-color");
    expect(error?.message).toBe(
      'flow-color is a ramp over ["flow-speed"], the particle\'s speed; it cannot read ["get", "speed"].'
    );
    expect(error?.suggestion).toBe('["flow-speed"]');
    expect(error?.line).toBe(25);
  });

  it('field-color reading ["flow-speed"] errors and names ["field-value"]', () => {
    const doc = ramp("field", '["interpolate", ["linear"], ["flow-speed"], 0, "#fff", 30, "red"]');
    expect(errorAt(doc, "layers.0.paint.field-color")?.message).toBe(
      'field-color is a ramp over ["field-value"], the grid\'s value; it cannot read ["flow-speed"].'
    );
  });

  it("interpolate-hcl and interpolate-lab error and name the supported forms", () => {
    const hcl = errorAt(
      ramp("field", '["interpolate-hcl", ["linear"], ["field-value"], 193, "#313695", 328, "#a50026"]'),
      "layers.0.paint.field-color"
    );
    expect(hcl?.message).toBe(
      'field-color supports ["interpolate", ["linear"] or ["exponential", base], …]; ' +
        "interpolate-hcl is not supported."
    );
    const lab = errorAt(
      ramp("flow", '["interpolate-lab", ["linear"], ["flow-speed"], 0, "#fff", 30, "red"]'),
      "layers.0.paint.flow-color"
    );
    expect(lab?.message).toContain("interpolate-lab is not supported.");
  });

  it("cubic-bezier interpolation errors and names linear and exponential", () => {
    const error = errorAt(
      ramp("flow", '["interpolate", ["cubic-bezier", 0.4, 0, 0.6, 1], ["flow-speed"], 0, "#fff", 30, "red"]'),
      "layers.0.paint.flow-color"
    );
    expect(error?.message).toBe(
      'flow-color supports ["interpolate", ["linear"] or ["exponential", base], …]; ' +
        "cubic-bezier is not supported."
    );
  });

  it("a step, a match or a feature expression is not a ramp", () => {
    for (const expr of [
      '["step", ["flow-speed"], "#fff", 10, "red"]',
      '["get", "color"]',
    ]) {
      const error = errorAt(ramp("flow", expr), "layers.0.paint.flow-color");
      expect(error?.message, expr).toContain('flow-color supports ["interpolate", ["linear"] or ["exponential", base], …];');
    }
  });

  it("stops must be ascending number/colour pairs", () => {
    expect(
      errorAt(
        ramp("field", '["interpolate", ["linear"], ["field-value"], 300, "#fff", 200, "red"]'),
        "layers.0.paint.field-color"
      )?.message
    ).toBe("field-color: stop inputs must be numbers in ascending order (200 follows 300).");
    expect(
      errorAt(ramp("field", '["interpolate", ["linear"], ["field-value"], 200, "#fff", 300]'), "layers.0.paint.field-color")
        ?.message
    ).toBe("field-color: write each stop as an input number followed by a colour.");
    expect(
      errorAt(
        ramp("field", '["interpolate", ["linear"], ["field-value"], 200, "#fff", 300, "bleu"]'),
        "layers.0.paint.field-color"
      )?.message
    ).toContain('field-color: stop colour "bleu"');
  });

  it("an exponential base must be a number above 0, and stop inputs numbers (not strings)", () => {
    const at = (expr: string) => errorAt(ramp("flow", expr), "layers.0.paint.flow-color")?.message;
    for (const base of ['"2"', "-1", "0"]) {
      expect(at(`["interpolate", ["exponential", ${base}], ["flow-speed"], 0, "#fff", 30, "red"]`), base).toBe(
        `flow-color: the exponential base must be a number above 0 (${base === '"2"' ? '"2"' : base}).`
      );
    }
    expect(at('["interpolate", ["linear"], ["flow-speed"], "0", "#fff", 30, "red"]')).toBe(
      'flow-color: stop inputs must be numbers in ascending order ("0").'
    );
  });

  it("v2: the ramp error is at style.layers.N.paint", () => {
    const doc = v2(
      `    wind:
      type: grid
      url: data/wind.png
      encoding: rg-uv
      bounds: [-180, -90, 180, 90]
      range: [-40, 40]`,
      `  layers:
    - id: winds
      type: flow
      source: wind
      paint:
        flow-color: ["interpolate", ["linear"], ["zoom"], 0, "#fff", 30, "red"]`
    );
    expect(errorAt(doc, "style.layers.0.paint.flow-color")?.message).toContain('cannot read ["zoom"]');
  });
});
