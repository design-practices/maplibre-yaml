/**
 * @file Params/toggle panel — controls, writes, degradation (U8, R11)
 */

import { describe, it, expect, vi } from "vitest";
import {
  ParamsBuilder,
  hasPanelContent,
  type ParamsPanelConfig,
} from "../../src/renderer/params-builder";
import { ChromeLayout } from "../../src/renderer/chrome-layout";

const build = (
  config: Partial<ParamsPanelConfig>,
  callbacks: Parameters<ParamsBuilder["build"]>[2] = {}
) => {
  const container = document.createElement("div");
  new ParamsBuilder().build(
    container,
    { stateSupported: true, ...config },
    callbacks
  );
  return container;
};

describe("ParamsBuilder", () => {
  it("renders nothing when neither parameters nor toggleable layers exist", () => {
    expect(hasPanelContent({ stateSupported: true })).toBe(false);
    expect(build({}).children).toHaveLength(0);
  });

  it("a range parameter renders a slider seeded from the state default, writes numbers", () => {
    const writes: Array<[string, unknown]> = [];
    const container = build(
      {
        parameters: { minPop: { label: "Min population", type: "range", min: 0, max: 20, step: 1 } },
        state: { minPop: { default: 5 } },
      },
      { onStateChange: (k, v) => writes.push([k, v]) }
    );

    const input = container.querySelector("input[type=range]") as HTMLInputElement;
    expect(input.value).toBe("5");
    expect(container.textContent).toContain("Min population");

    input.value = "12";
    input.dispatchEvent(new Event("input"));
    expect(writes).toEqual([["minPop", 12]]); // number, not "12"
    expect(container.querySelector(".ml-map-params-value")!.textContent).toBe("12");
  });

  it("select (and its enum alias) renders options and writes the ORIGINAL value type", () => {
    const writes: Array<[string, unknown]> = [];
    const container = build(
      {
        parameters: { year: { type: "enum", values: [2000, 2010, 2020] } },
        state: { year: { default: 2010 } },
      },
      { onStateChange: (k, v) => writes.push([k, v]) }
    );

    const select = container.querySelector("select") as HTMLSelectElement;
    expect(select.selectedIndex).toBe(1); // seeded from the state default
    select.value = "2";
    select.dispatchEvent(new Event("change"));
    expect(writes).toEqual([["year", 2020]]); // numeric value survives
  });

  it("toggle parameters render a checkbox writing booleans", () => {
    const writes: Array<[string, unknown]> = [];
    const container = build(
      {
        parameters: { labels: { type: "toggle" } },
        state: { labels: { default: true } },
      },
      { onStateChange: (k, v) => writes.push([k, v]) }
    );
    const input = container.querySelector("input[type=checkbox]") as HTMLInputElement;
    expect(input.checked).toBe(true);
    input.checked = false;
    input.dispatchEvent(new Event("change"));
    expect(writes).toEqual([["labels", false]]);
  });

  it("absent types infer from shape: values → select, boolean default → toggle", () => {
    const container = build({
      parameters: { scenario: { values: ["built", "zoned"] }, night: {} },
      state: { scenario: { default: "built" }, night: { default: false } },
    });
    expect(container.querySelector("select")).not.toBeNull();
    expect(container.querySelector("input[type=checkbox]")).not.toBeNull();
  });

  it("an unrecognized type degrades to a labeled read-only row, never a dead control", () => {
    const container = build({
      parameters: { magic: { label: "Magic", type: "quaternion" } },
      state: { magic: { default: 7 } },
    });
    expect(container.querySelector("input, select")).toBeNull();
    expect(container.textContent).toContain("Magic");
    expect(container.textContent).toContain("7");
  });

  it("a range without min/max degrades read-only instead of guessing bounds", () => {
    const container = build({
      parameters: { loose: { type: "range" } },
      state: { loose: { default: 3 } },
    });
    expect(container.querySelector("input")).toBeNull();
    expect(container.textContent).toContain("3");
  });

  it("below the state floor, parameter controls become one declared-absence notice", () => {
    const container = build({
      stateSupported: false,
      runtime: "4.7.1",
      parameters: { minPop: { type: "range", min: 0, max: 20 } },
      state: { minPop: { default: 5 } },
    });
    expect(container.querySelector("input, select")).toBeNull();
    const notice = container.querySelector(".ml-map-params-notice")!;
    // What happens, not a false promise of defaults (ui-review W1).
    expect(notice.textContent).toBe("Parameter controls need maplibre-gl 5.6 or later (this page runs 4.7.1), so they aren't shown.");
  });

  it("below the state floor, a time parameter keeps its dropdown beside one notice for the others (ml-nb1.4)", () => {
    const container = build({
      stateSupported: false,
      parameters: {
        minPop: { type: "range", min: 0, max: 20 },
        time: { type: "time", values: ["t0", "t1"], labels: ["Zero", "One"] },
        maxPop: { type: "range", min: 0, max: 20 },
      },
      state: { minPop: { default: 5 }, time: { default: "t1" }, maxPop: { default: 9 } },
    });
    const selects = container.querySelectorAll("select");
    expect(selects).toHaveLength(1);
    expect(selects[0]!.options[selects[0]!.selectedIndex]!.textContent).toBe("One");
    expect(container.querySelector("input")).toBeNull();
    expect(container.querySelectorAll(".ml-map-params-notice")).toHaveLength(1);
  });

  it("layer toggles keep working below the state floor — they are plain visibility", () => {
    const toggles: Array<[string, boolean]> = [];
    const container = build(
      {
        stateSupported: false,
        toggleableLayers: [{ id: "roads", label: "Roads", visible: true }],
      },
      { onToggleLayer: (id, visible) => toggles.push([id, visible]) }
    );
    const input = container.querySelector("input[type=checkbox]") as HTMLInputElement;
    expect(input.checked).toBe(true);
    input.checked = false;
    input.dispatchEvent(new Event("change"));
    expect(toggles).toEqual([["roads", false]]);
  });

  it("layer rows honor the document's initial visibility", () => {
    const container = build({
      toggleableLayers: [{ id: "hidden", label: "Hidden", visible: false }],
    });
    const input = container.querySelector("input[type=checkbox]") as HTMLInputElement;
    expect(input.checked).toBe(false);
  });
});

describe("ParamsBuilder anatomy and the chrome sheet (ml-djax.9)", () => {
  /** The chrome sheet's text as jsdom sees it (a <style>, no constructable sheets). */
  const css = () => [...document.head.querySelectorAll("style")].map((s) => s.textContent).join("");

  it("names its parts and each field's kind; no element carries an inline style", () => {
    const container = build({
      parameters: {
        year: { label: "Year", type: "range", min: 0, max: 10 },
        mode: { label: "Mode", values: ["a", "b"] },
        dot: { label: "Dot", type: "toggle" },
        odd: { label: "Odd", type: "wavelet" },
        loose: { label: "Loose", type: "range" },
      },
      state: { year: { default: 5 }, mode: { default: "a" }, dot: { default: true } },
      toggleableLayers: [{ id: "roads", label: "Roads", visible: true }],
    });
    const panel = container.querySelector<HTMLElement>(".ml-map-params")!;
    expect(panel.dataset.part).toBe("root");
    const fields = [...panel.querySelectorAll<HTMLElement>('[data-part="field"]')];
    expect(fields.map((f) => [f.querySelector('[data-part="label"]')!.textContent, f.dataset.kind])).toEqual([
      ["Year", "range"],
      ["Mode", "select"],
      ["Dot", "toggle"],
      ["Odd", "readonly"],
      ["Loose", "readonly"],
      ["Roads", "layer"],
    ]);
    expect(fields[0].querySelector('input[type=range][data-part="control"]')).not.toBeNull();
    expect(fields[0].querySelector('[data-part="value"]')!.textContent).toBe("5");
    expect(fields[1].querySelector('select[data-part="control"]')).not.toBeNull();
    // A checkbox row: the box first, then its caption (ui-review L10).
    expect(fields[2].firstElementChild!.matches('input[type=checkbox][data-part="control"]')).toBe(true);
    expect(fields[5].classList.contains("ml-map-params-layer")).toBe(true);
    expect(fields[5].firstElementChild!.matches('input[type=checkbox][data-part="control"]')).toBe(true);
    expect(fields[3].querySelector('[data-part="value"]')!.textContent).toBe("—");
    // The geometry is the sheet's now, so a page rule can reach it.
    expect(container.querySelectorAll("[style]")).toHaveLength(0);
  });

  it("the declared-absence notice is a part of its own, styled by the sheet, not inline (ml-djax.11)", () => {
    const container = build({ stateSupported: false, parameters: { a: { type: "range", min: 0, max: 1 } } });
    const notice = container.querySelector<HTMLElement>(".ml-map-params-notice")!;
    expect(notice.dataset.part).toBe("notice");
    expect(notice.getAttribute("style")).toBeNull();
    expect(container.querySelectorAll('[data-part="notice"]')).toHaveLength(1);
  });

  it("adds the panel's rules to the chrome sheet: the box shared with playback, the min-width the panel's own", () => {
    build({ parameters: { a: { type: "toggle" } } });
    const text = css();
    // The box is on the class the panel and playback both wear (ml-djax.10).
    expect(text).toContain("@layer nolli.base{.ml-map-params{background:rgba(255,255,255,0.95);");
    expect(text).toContain(":where(.nolli,[data-nolli]) .ml-map-params{font:12px/var(--nolli-type-leading-s,18px)");
    expect(text).toContain(".ml-map-params:where(:not(.ml-map-playback)){min-width:min(160px,100%)}");
    // The unlayered half reverts exactly the formerly-inline properties.
    expect(text).toContain(".ml-map-params-row{display:revert-layer;margin:revert-layer}");
    expect(text).toContain(
      ".ml-map-params-row:where([data-kind=toggle],[data-kind=layer]){display:flex;gap:6px;align-items:center;min-height:24px;margin:0}"
    );
    // Beside either kind of checkbox the caption stays unstyled (ml-djax.11).
    expect(text).toContain(
      ".ml-map-params-row:where(:not([data-kind=toggle],[data-kind=layer]))>.ml-map-params-label{display:block;font-weight:600}"
    );
    // Only the shared box and its token-host rule (each layered and reverted) key on the bare shared class.
    expect(text.match(/(^|[{}\s,])\.ml-map-params\{/g)).toHaveLength(4);
  });
});

describe("ParamsBuilder: current values and seeds (live documents, U5)", () => {
  const meta = {
    year: { type: "range", min: 2000, max: 2030, step: 1 },
    mode: { type: "select", values: ["all", "some"] },
    night: { type: "toggle" },
  };
  const state = { year: { default: 2010 }, mode: { default: "all" }, night: { default: false } };

  it("a current value wins over the state default for every control kind", () => {
    const container = build({
      parameters: meta,
      state,
      values: { year: 2020, mode: "some", night: true },
    });
    expect((container.querySelector("input[type=range]") as HTMLInputElement).value).toBe("2020");
    expect((container.querySelector("select") as HTMLSelectElement).selectedIndex).toBe(1);
    expect((container.querySelector("input[type=checkbox]") as HTMLInputElement).checked).toBe(true);
  });

  it("a key absent from values falls back to its state default", () => {
    const container = build({ parameters: meta, state, values: { mode: "some" } });
    expect((container.querySelector("input[type=range]") as HTMLInputElement).value).toBe("2010");
  });

  it("the panel's own seed is marked; a reader's input is not", () => {
    const writes: Array<[string, unknown, boolean | undefined]> = [];
    const container = build(
      { parameters: { year: meta.year, night: meta.night } },
      { onStateChange: (k, v, seed) => writes.push([k, v, seed]) }
    );
    const slider = container.querySelector("input[type=range]") as HTMLInputElement;
    expect(writes).toEqual([
      ["year", Number(slider.value), true],
      ["night", false, true],
    ]);
    slider.value = "2020";
    slider.dispatchEvent(new Event("input"));
    expect(writes[2]).toEqual(["year", 2020, undefined]);
  });

  it("a key with a current value is never seeded again — a rebuild shows the value and writes nothing", () => {
    const writes: unknown[] = [];
    const container = document.createElement("div");
    const builder = new ParamsBuilder();
    const callbacks = { onStateChange: (...write: unknown[]) => writes.push(write) };
    builder.build(container, { stateSupported: true, parameters: { year: meta.year } }, callbacks);
    expect(writes).toHaveLength(1);
    // An external write (setState) reaches the panel by a rebuild from current values.
    container.replaceChildren();
    builder.build(container, { stateSupported: true, parameters: { year: meta.year }, values: { year: 2025 } }, callbacks);
    expect((container.querySelector("input[type=range]") as HTMLInputElement).value).toBe("2025");
    expect(writes).toHaveLength(1);
  });
});

describe("ParamsBuilder edge semantics", () => {
  it("bare non-object state entries seed controls — the value the renderer applied", () => {
    const container = build({
      parameters: { year: { type: "range", min: 1900, max: 2100 }, night: {} },
      state: { year: 1980, night: false } as any,
    });
    const slider = container.querySelector("input[type=range]") as HTMLInputElement;
    expect(slider.value).toBe("1980");
    // The bare boolean still infers a toggle.
    expect(container.querySelector("input[type=checkbox]")).not.toBeNull();
  });

  it("a select whose state default matches no value shows the APPLIED default, disabled", () => {
    const container = build({
      parameters: { year: { type: "select", values: [2000, 2010] } },
      state: { year: { default: "2010" } }, // string vs numeric values
    });
    const select = container.querySelector("select") as HTMLSelectElement;
    const selected = select.selectedOptions[0]!;
    expect(selected.disabled).toBe(true);
    expect(selected.textContent).toBe("2010");
    // The authored values remain pickable.
    expect(select.options).toHaveLength(3);
  });

  it("no type, no values, non-boolean default → read-only row (inference exhaustion)", () => {
    const container = build({
      parameters: { radius: {} },
      state: { radius: { default: 6 } },
    });
    expect(container.querySelector("input, select")).toBeNull();
    expect(container.textContent).toContain("6");
  });

  it("a parameter with no state entry renders its label with an em-dash value", () => {
    const container = build({ parameters: { ghost: { label: "Ghost" } } });
    expect(container.textContent).toContain("Ghost");
    expect(container.textContent).toContain("—");
  });

  it("hostile markup in labels and values stays inert text", () => {
    const XSS = '<img src=x onerror="window.__pwned=1">';
    const container = build({
      parameters: { evil: { label: XSS, type: "select", values: [XSS] } },
      state: { evil: { default: XSS } },
      toggleableLayers: [{ id: "l", label: XSS, visible: true }],
    });
    expect(container.querySelector("img")).toBeNull();
    expect(container.textContent).toContain(XSS);
    expect((window as any).__pwned).toBeUndefined();
  });
});

describe("ChromeLayout (KTD10)", () => {
  it("same-corner occupants stack in registration order, opting into pointer events", () => {
    const host = document.createElement("div");
    const chrome = new ChromeLayout(host);
    const legend = document.createElement("div");
    const panel = document.createElement("div");
    chrome.mount("top-right", legend);
    chrome.mount("top-right", panel);

    const corners = host.querySelectorAll(".ml-map-chrome");
    expect(corners).toHaveLength(1); // one container per corner, reused
    const corner = corners[0] as HTMLElement;
    expect([...corner.children]).toEqual([legend, panel]);
    expect(corner.style.pointerEvents).toBe("none");
    expect(legend.style.pointerEvents).toBe("auto");
  });

  it("bottom corners grow upward so the first occupant hugs the edge", () => {
    const host = document.createElement("div");
    const corner = new ChromeLayout(host).corner("bottom-left");
    expect(corner.style.flexDirection).toBe("column-reverse");
    // Edges read the corner gap (ml-djax.5): 10px unless a token host sets the grid's 8.
    expect(corner.style.bottom).toBe("calc(var(--nolli-corner-gap,10px) + 0px)");
    expect(corner.style.left).toBe("var(--nolli-corner-gap,10px)");
    expect(corner.style.right).toBe("calc(2*var(--nolli-corner-gap,10px) + 24px)");
    expect(corner.style.gap).toBe("var(--nolli-corner-gap,10px)");
  });

  it("collapses MapLibre's expanded compact attribution while bottom-left chrome is mounted (ml-aot.26)", () => {
    const attribution = () => {
      const el = document.createElement("details");
      el.className =
        "maplibregl-ctrl maplibregl-ctrl-attrib maplibregl-compact maplibregl-compact-show";
      el.setAttribute("open", "");
      const corner = document.createElement("div");
      corner.className = "maplibregl-ctrl-bottom-right";
      corner.appendChild(el);
      return { corner, el };
    };

    // Nothing bottom-left: MapLibre's behaviour is left alone.
    const host = document.createElement("div");
    const a = attribution();
    host.appendChild(a.corner);
    const chrome = new ChromeLayout(host);
    chrome.mount("bottom-right", document.createElement("div"));
    expect(chrome.collapseCompactAttribution()).toBe(false);
    expect(a.el.classList.contains("maplibregl-compact-show")).toBe(true);

    // A bottom-left legend: the attribution starts collapsed, as after a drag
    // (the bottom-left mount itself collapses it, UI review L2).
    chrome.mount("bottom-left", document.createElement("div"));
    expect(a.el.classList.contains("maplibregl-compact-show")).toBe(false);
    expect(a.el.hasAttribute("open")).toBe(false);
    expect(a.el.classList.contains("maplibregl-compact")).toBe(true);
    a.el.classList.add("maplibregl-compact-show");
    expect(chrome.collapseCompactAttribution()).toBe(true);
    expect(a.el.classList.contains("maplibregl-compact-show")).toBe(false);

    // A wide map's (non-compact) attribution is never touched.
    const wideHost = document.createElement("div");
    const wide = attribution();
    wide.el.className = "maplibregl-ctrl maplibregl-ctrl-attrib";
    wideHost.appendChild(wide.corner);
    const wideChrome = new ChromeLayout(wideHost);
    wideChrome.mount("bottom-left", document.createElement("div"));
    expect(wideChrome.collapseCompactAttribution()).toBe(false);
    expect(wide.el.hasAttribute("open")).toBe(true);
  });

  it("onlyNew collapses an attribution that went compact since, never the reader's (i) toggle (UI review L2)", () => {
    const host = document.createElement("div");
    const el = document.createElement("details");
    // No credit yet: MapLibre leaves an empty attribution non-compact.
    el.className = "maplibregl-ctrl maplibregl-ctrl-attrib maplibregl-attrib-empty";
    el.setAttribute("open", "");
    host.appendChild(el);
    const chrome = new ChromeLayout(host);
    chrome.mount("bottom-left", document.createElement("div"));
    expect(chrome.collapseCompactAttribution(true)).toBe(false);

    // The credit arrives with a source's data: MapLibre goes compact, expanded.
    el.className = "maplibregl-ctrl maplibregl-ctrl-attrib maplibregl-compact maplibregl-compact-show";
    expect(chrome.collapseCompactAttribution(true)).toBe(true);
    expect(el.classList.contains("maplibregl-compact-show")).toBe(false);

    // The reader opens it with (i): later data events leave it open.
    el.classList.add("maplibregl-compact-show");
    expect(chrome.collapseCompactAttribution(true)).toBe(false);
    expect(el.classList.contains("maplibregl-compact-show")).toBe(true);

    // Wide again, then narrow: MapLibre's fresh expansion is collapsed again.
    el.classList.remove("maplibregl-compact", "maplibregl-compact-show");
    expect(chrome.collapseCompactAttribution(true)).toBe(false);
    el.classList.add("maplibregl-compact", "maplibregl-compact-show");
    expect(chrome.collapseCompactAttribution(true)).toBe(true);
  });

  it("destroy removes every corner container", () => {
    const host = document.createElement("div");
    const chrome = new ChromeLayout(host);
    chrome.mount("top-left", document.createElement("div"));
    chrome.mount("bottom-right", document.createElement("div"));
    chrome.destroy();
    expect(host.querySelectorAll(".ml-map-chrome")).toHaveLength(0);
  });
});
