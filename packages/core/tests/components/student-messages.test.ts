/**
 * The words behind <ml-map>'s error card and notice (ml-aot.13/14/15, ml-zft).
 * Pure builders, so every branch is checked here; the browser suite checks
 * the same text appears on a real page.
 */
import { describe, it, expect } from "vitest";
import {
  describeDataProblem,
  describeLayerProblem,
  describeSourceProblem,
  looksLikeHtml,
  srcFetchFailedCard,
  srcHtmlCard,
  srcHttpErrorCard,
  styleFailureCard,
  filePageWorkerCard,
  subpathBaseHint,
} from "../../src/components/student-messages";

const ajax = (status: number, statusText: string, url: string) =>
  Object.assign(new Error(`AJAXError: ${statusText} (${status}): ${url}`), { status, statusText, url });

describe("src fetch failures (ml-aot.13)", () => {
  it("file:// says to start a local server, with a command", () => {
    const card = srcFetchFailedCard("map.yaml", "file:///home/s/map.yaml", new TypeError("Failed to fetch"), true);
    expect(card.title).toBe("Open this page through a local web server");
    expect(card.errors[0]!.message).toBe(
      'This page was opened from a file (file://), and browsers block it from loading "map.yaml" that way.'
    );
    expect(card.hint).toContain('"npx serve ."');
    expect(card.hint).toContain("Live Server");
    expect(JSON.stringify(card)).not.toContain("Failed to fetch");
  });

  it("a network failure over http names the resolved URL", () => {
    const card = srcFetchFailedCard("map.yaml", "https://x.test/map.yaml", new TypeError("Failed to fetch"), false);
    expect(card.errors[0]!.message).toBe('Couldn\'t load src="map.yaml" (https://x.test/map.yaml): Failed to fetch.');
  });

  it("an HTTP error shows the status and where the browser looked", () => {
    const card = srcHttpErrorCard("/my-map.yaml", "https://u.github.io/my-map.yaml", 404, "");
    expect(card.title).toBe("Map file not found");
    expect(card.errors.map((e) => e.message)).toEqual([
      'Couldn\'t load src="/my-map.yaml": 404 Not Found.',
      "The browser looked for it at https://u.github.io/my-map.yaml",
    ]);
    expect(card.hint).toContain('one starting with "/" starts at the site root');
  });

  it("an HTML response is a wrong path, not a YAML syntax error", () => {
    expect(looksLikeHtml("<!doctype html><html>", "text/html")).toBe(true);
    expect(looksLikeHtml("\n  <!DOCTYPE html>", null)).toBe(true);
    expect(looksLikeHtml("<div>", "text/html; charset=utf-8")).toBe(true);
    expect(looksLikeHtml("type: map\n", "text/html")).toBe(false);
    expect(looksLikeHtml("<div>", "text/yaml")).toBe(false);
    const card = srcHtmlCard("maps/x.yaml", "http://localhost:5173/maps/x.yaml");
    expect(card.errors[0]!.message).toBe(
      'src="maps/x.yaml" points at an HTML page, not a YAML file — the path is probably wrong.'
    );
    expect(card.errors[1]!.message).toBe("The browser looked for it at http://localhost:5173/maps/x.yaml");
  });

  it("a worker that cannot start on a file:// page gets the server advice, not bundler advice", () => {
    const card = filePageWorkerCard();
    expect(card.title).toBe("Open this page through a local web server");
    expect(JSON.stringify(card)).not.toContain("setWorkerUrl");
  });
});

describe("basemap style failures (ml-aot.14)", () => {
  const url = "https://demotiles.maplibre.org/styles.json";
  it("404 (HTTP/2 sends no reason phrase)", () => {
    const card = styleFailureCard([ajax(404, "", url)], { url, isV2: false, filePage: false });
    expect(card.title).toBe("The basemap style didn't load");
    expect(card.errors).toEqual([
      {
        path: "config.mapStyle",
        message: `Could not load the basemap style "${url}": 404 Not Found. Nothing exists at that address.`,
      },
    ]);
    expect(card.hint).toContain("Check config.mapStyle");
  });

  it("403 explains keyed styles", () => {
    const card = styleFailureCard([ajax(403, "Forbidden", url)], { url, isV2: false, filePage: false });
    expect(card.errors[0]!.message).toContain("403 Forbidden");
    expect(card.errors[0]!.message).toContain("need your API key in the URL");
  });

  it("a network/CORS failure", () => {
    const card = styleFailureCard([ajax(0, "Failed to fetch", url)], { url, isV2: false, filePage: false });
    expect(card.errors[0]!.message).toContain("the request failed");
    expect(card.errors[0]!.message).toContain("CORS");
  });

  it("not JSON (a web page)", () => {
    const card = styleFailureCard([new SyntaxError("Unexpected token '<', \"<!doctype \"... is not valid JSON")], {
      url,
      isV2: false,
      filePage: false,
    });
    expect(card.errors[0]!.message).toContain("isn't JSON");
  });

  it("valid JSON that is not a style, counting the other problems; v2 names style.basemap", () => {
    const card = styleFailureCard(
      [new Error("version: missing required property"), new Error("sources: missing required property")],
      { url, isV2: true, filePage: false }
    );
    expect(card.errors[0]).toEqual({
      path: "style.basemap",
      message: `The basemap style "${url}" isn't a valid MapLibre style: version: missing required property (and 1 more problem).`,
    });
  });
});

describe("runtime layer and data problems (ml-aot.15)", () => {
  it("drops MapLibre's layers.<id>. prefix and adds a colour did-you-mean", () => {
    expect(describeLayerProblem("cities", 'layers.cities.paint.circle-color: color expected, "bleu" found')).toBe(
      'Layer `cities` isn\'t drawn: paint.circle-color: color expected, "bleu" found. Did you mean "blue"?'
    );
    expect(describeLayerProblem("p", "layers.p.paint.circle-color[2]: Could not parse color from value 'bleu'")).toContain(
      'Did you mean "blue"?'
    );
  });

  it("an unknown paint property gets the spec key", () => {
    expect(describeLayerProblem("cities", 'layers.cities.paint.circleColor: unknown property "circleColor"')).toBe(
      'Layer `cities` isn\'t drawn: paint.circleColor: unknown property "circleColor". Did you mean "circle-color"?'
    );
  });

  it("a notice that already names its layer is said once, not wrapped in a second (ui-review W3)", () => {
    const floor = "Layer `wind` isn't drawn: flow layers need maplibre-gl 5.0 or later (this page runs 4.7.1).";
    expect(describeLayerProblem("wind", floor)).toBe(floor);
    const ramp = "Layer `t`: `field-color`: not a colour; it draws in #888 instead.";
    expect(describeLayerProblem("t", ramp)).toBe(ramp);
  });

  it("a layer's inline `data: <url>` that 404s names the layer and the file, as `url:` does (ui-review W2)", () => {
    const layers = [{ id: "missing", type: "circle", source: { type: "geojson", data: "data/nope.geojson" } }];
    const error = Object.assign(new Error("AJAXError: Not Found (404): http://localhost:4380/class/data/nope.geojson"), {
      status: 404,
      url: "http://localhost:4380/class/data/nope.geojson",
    });
    expect(
      describeSourceProblem("missing-source", error.message, error, { pageUrl: "http://localhost:4380/class/index.html", layers })
    ).toBe(
      "Data file `data/nope.geojson` didn't load (404 Not Found), so layer `missing` has no data. " +
        "The browser looked for http://localhost:4380/class/data/nope.geojson."
    );
  });

  it("MapLibre's AJAXError reads as a status and a file, on a named source or a layer's other inline source (ui-review W2)", () => {
    const message = "AJAXError: Not Found (404): https://tiles.example.com/3/1/2.pbf";
    expect(describeSourceProblem("roads", message)).toBe("Source `roads` didn't load (404 Not Found): `https://tiles.example.com/3/1/2.pbf`.");
    const layers = [{ id: "r", type: "line", source: { type: "vector", tiles: ["https://tiles.example.com/{z}/{x}/{y}.pbf"] } }];
    expect(describeSourceProblem("r-source", message, undefined, { layers })).toBe(
      "The source of layer `r` didn't load (404 Not Found): `https://tiles.example.com/3/1/2.pbf`."
    );
    // What a caller appended (a refused Protomaps key's advice) stays.
    expect(
      describeSourceProblem("protomaps", "AJAXError: Forbidden (403): https://api.protomaps.com/tiles/v4.json?key=… — Protomaps refused the key (HTTP 403).", undefined, { basemap: true })
    ).toBe("The basemap didn't load (403 Forbidden): `https://api.protomaps.com/tiles/v4.json?key=…` — Protomaps refused the key (HTTP 403).");
  });

  it("a data 404 names the file, the status and the resolved URL", () => {
    const error = Object.assign(new Error("HTTP 404:  for data/x.geojson"), { url: "data/x.geojson" });
    expect(
      describeDataProblem("quakes", error, { pageUrl: "http://localhost:4380/class/index.html", filePage: false })
    ).toBe(
      "Data file `data/x.geojson` didn't load (404 Not Found), so layer `quakes` has no data. The browser looked for http://localhost:4380/class/data/x.geojson."
    );
  });

  it("a 416 says the file was found and the server refused the range — not to check the file name (ml-aot.114)", () => {
    const error = Object.assign(new Error("HTTP 416:  for data/tracts.parquet"), { url: "data/tracts.parquet" });
    const text = describeDataProblem("t", error, {
      pageUrl: "https://me.github.io/my-repo/index.html",
      base: "/my-repo/",
      filePage: false,
    });
    expect(text).toBe(
      "Data file `data/tracts.parquet` didn't load (416 Range Not Satisfiable), so layer `t` has no data. " +
        "The file was found, but the server refused the part of it that was asked for: the file may be " +
        "incomplete (upload it again), or the server doesn't serve parts of files correctly."
    );
    expect(text).not.toMatch(/file name|folder/);
  });

  it("a path written relative to the YAML file gets the page-relative fix (ml-zft)", () => {
    const error = Object.assign(new Error("HTTP 404: Not Found for cities.geojson"), { url: "cities.geojson" });
    const text = describeDataProblem("cities", error, {
      pageUrl: "http://localhost:4380/class/index.html",
      documentUrl: "http://localhost:4380/class/maps/city.yaml",
      filePage: false,
    });
    expect(text).toContain("The browser looked for http://localhost:4380/class/cities.geojson");
    expect(text).toContain(
      "relative paths start from the page, not from the YAML file. If the file is next to your YAML, write `maps/cities.geojson`."
    );
  });

  it("no relative-path hint when the YAML sits next to the page, or the path is absolute", () => {
    const error = Object.assign(new Error("HTTP 404: Not Found for x.geojson"), { url: "x.geojson" });
    const ctx = { pageUrl: "http://h/a/index.html", documentUrl: "http://h/a/map.yaml", filePage: false };
    expect(describeDataProblem("l", error, ctx)).not.toContain("relative paths");
    const abs = Object.assign(new Error("HTTP 404: Not Found for /x.geojson"), { url: "/x.geojson" });
    expect(describeDataProblem("l", abs, { ...ctx, documentUrl: "http://h/a/maps/m.yaml" })).not.toContain(
      "relative paths"
    );
  });

  it("JSON that isn't GeoJSON, and CSV, are each named for what they are (ml-aot.47, ml-aot.51)", () => {
    const notGeo = Object.assign(new Error("Response from d.json is not valid GeoJSON"), { url: "d.json" });
    expect(describeDataProblem("l", notGeo, { pageUrl: "http://h/", filePage: false })).toContain(
      'it is JSON but not GeoJSON (expected "type": "FeatureCollection")'
    );
    const csv = Object.assign(new Error("CSV data from data/places.csv is not supported"), {
      url: "data/places.csv",
    });
    const text = describeDataProblem("l", csv, { pageUrl: "http://h/", filePage: false });
    expect(text).toContain("CSV files aren't supported — convert it to GeoJSON (e.g. geojson.io or QGIS)");
    expect(text).toContain("https://docs.maplibre-yaml.org/guides/data-sources/#csv-and-spreadsheets");
    expect(text).not.toContain("isn't JSON");
  });

  it("an HTML response and a file:// page are explained", () => {
    const html = Object.assign(new Error("Invalid JSON response from d.geojson"), { url: "d.geojson" });
    expect(describeDataProblem("l", html, { pageUrl: "http://h/", filePage: false })).toContain(
      "it isn't JSON — a wrong path often returns a web page instead"
    );
    const file = Object.assign(new TypeError("Failed to fetch"), { url: "d.geojson" });
    const text = describeDataProblem("l", file, { pageUrl: "file:///s/index.html", filePage: true });
    expect(text).toContain("pages opened from a file (file://) can't load data files");
    expect(text).toContain("npx serve .");
  });
});

describe("a site path that 404s on a page under a subpath suggests base (ml-aot.30)", () => {
  const hint =
    'If this site is published under /my-repo/ (a GitHub Pages project site, for example), add base="/my-repo/" to <ml-map> so paths starting with "/" start there.';
  const notFound = (url: string) => Object.assign(new Error(`HTTP 404: Not Found for ${url}`), { url });

  it("names the page's first folder in the data notice", () => {
    const text = describeDataProblem("pts", notFound("/data/pts.geojson"), {
      pageUrl: "https://u.github.io/my-repo/blog/post/",
      filePage: false,
    });
    expect(text).toBe(
      "Data file `/data/pts.geojson` didn't load (404 Not Found), so layer `pts` has no data. " +
        `The browser looked for https://u.github.io/data/pts.geojson. ${hint}`
    );
    expect(subpathBaseHint("/data/pts.geojson", "https://u.github.io/my-repo/", undefined)).toBe(hint);
  });

  it("and on the src card", () => {
    const card = srcHttpErrorCard("/configs/map.yaml", "https://u.github.io/configs/map.yaml", 404, "", {
      pageUrl: "https://u.github.io/my-repo/index.html",
    });
    expect(card.hint).toContain(hint);
    const html = srcHtmlCard("/configs/map.yaml", "https://u.github.io/configs/map.yaml", {
      pageUrl: "https://u.github.io/my-repo/",
    });
    expect(html.hint).toContain(hint);
  });

  it("stays quiet when a base is set, the page is at the root, the path is relative or already under the folder", () => {
    expect(subpathBaseHint("/data/x.geojson", "https://u.github.io/my-repo/", "/my-repo/")).toBeUndefined();
    expect(subpathBaseHint("/data/x.geojson", "https://u.github.io/", undefined)).toBeUndefined();
    expect(subpathBaseHint("/data/x.geojson", "https://u.github.io/index.html", undefined)).toBeUndefined();
    expect(subpathBaseHint("data/x.geojson", "https://u.github.io/my-repo/", undefined)).toBeUndefined();
    expect(subpathBaseHint("//cdn.test/x.geojson", "https://u.github.io/my-repo/", undefined)).toBeUndefined();
    expect(subpathBaseHint("/my-repo/x.geojson", "https://u.github.io/my-repo/", undefined)).toBeUndefined();
    expect(subpathBaseHint("/x.geojson", "file:///home/s/site/index.html", undefined)).toBeUndefined();
    const card = srcHttpErrorCard("/x.yaml", "https://u.github.io/x.yaml", 500, "", {
      pageUrl: "https://u.github.io/my-repo/",
    });
    expect(card.hint).not.toContain("base=");
  });
});

describe("with base set, a 404 explains where files are looked up (ml-aot.36)", () => {
  it("page outside the base (local preview at /): names base and both fixes, drops the page-relative advice", () => {
    const card = srcHttpErrorCard("map.yaml", "http://localhost:4446/my-repo/map.yaml", 404, "", {
      pageUrl: "http://localhost:4446/",
      base: "/my-repo/",
    });
    expect(card.title).toBe("Map file not found");
    expect(card.hint).toBe(
      'This page sets base="/my-repo/", so files are looked up under /my-repo/ — but the page ' +
        "itself is at /, outside /my-repo/. If you're previewing locally, either remove base " +
        "while developing, or serve the folder one level up and open /my-repo/. That folder " +
        'must be named "my-repo" (a GitHub "Download ZIP" folder is called "my-repo-main": ' +
        "rename it)."
    );
    expect(card.hint).not.toContain("relative to this page's folder");
  });

  it("a page AT the base without its trailing slash (astro dev, npx serve) counts as under it (A1)", () => {
    const card = srcHttpErrorCard("configs/x.yaml", "http://localhost:4321/my-repo/configs/x.yaml", 404, "", {
      pageUrl: "http://localhost:4321/my-repo",
      base: "/my-repo/",
    });
    expect(card.hint).toContain("looked up under /my-repo/");
    expect(card.hint).not.toContain("previewing locally");
    expect(card.hint).not.toContain("remove base");
  });

  it('base "/" (what Astro always passes) talks about the site root, never base="/" (A1, ml-aot.51)', () => {
    const card = srcHttpErrorCard("configs/x.yaml", "http://localhost:4321/configs/x.yaml", 404, "", {
      pageUrl: "http://localhost:4321/blog/post/",
      base: "/",
    });
    expect(card.hint).not.toContain('base="/"');
    expect(card.hint).toContain("site root");
    expect(card.hint).toContain("public/");
    expect(card.hint).not.toContain("previewing locally");
    const notice = describeDataProblem(
      "pts",
      Object.assign(new Error("HTTP 404: Not Found for /data/pts.geojson"), { url: "/data/pts.geojson" }),
      { pageUrl: "http://localhost:4321/", filePage: false, base: "/" }
    );
    expect(notice).not.toContain('base="/"');
    expect(notice).toContain("site root");
  });

  it("a cross-origin base gives no local-preview advice (A1)", () => {
    const card = srcHttpErrorCard("map.yaml", "https://cdn.example.com/site/map.yaml", 404, "", {
      pageUrl: "http://localhost:4446/",
      base: "https://cdn.example.com/site/",
    });
    expect(card.hint).toContain("https://cdn.example.com/site/");
    expect(card.hint).not.toContain("previewing locally");
    expect(card.hint).not.toContain("remove base");
  });

  it("the same on the HTML-fallback card and the data notice", () => {
    const html = srcHtmlCard("story.yaml", "http://localhost:4321/my-repo/story.yaml", {
      pageUrl: "http://localhost:4321/index.html",
      base: "/my-repo",
    });
    expect(html.hint).toContain('This page sets base="/my-repo/"');
    expect(html.hint).toContain("previewing locally");
    const notice = describeDataProblem(
      "pts",
      Object.assign(new Error("HTTP 404: Not Found for /my-repo/data/pts.geojson"), { url: "/my-repo/data/pts.geojson" }),
      { pageUrl: "http://localhost:4446/", filePage: false, base: "/my-repo/" }
    );
    expect(notice).toContain('This page sets base="/my-repo/"');
    expect(notice).toContain("previewing locally");
  });

  it("page under the base: says every path starts at the base, not next to the page", () => {
    const card = srcHttpErrorCard("maps/x.yaml", "https://u.github.io/my-repo/maps/x.yaml", 404, "", {
      pageUrl: "https://u.github.io/my-repo/blog/post/",
      base: "/my-repo/",
    });
    expect(card.hint).toContain('base="/my-repo/"');
    expect(card.hint).toContain("looked up under /my-repo/");
    expect(card.hint).not.toContain("previewing locally");
    expect(card.hint).not.toContain("relative to this page's folder");
  });

  it("an absolute src outside the base keeps the ordinary advice", () => {
    const card = srcHttpErrorCard("https://cdn.test/x.yaml", "https://cdn.test/x.yaml", 404, "", {
      pageUrl: "http://localhost:4446/",
      base: "/my-repo/",
    });
    expect(card.hint).not.toContain("base=");
  });
});
