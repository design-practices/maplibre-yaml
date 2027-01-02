/**
 * @file Params/toggle panel — the first reader of `parameters:` (U8, R11)
 * @module @maplibre-yaml/core/renderer
 *
 * @description
 * Renders a control panel from `parameters:` presentation metadata joined
 * with `state:` defaults (the value lives in `state:`, by design — the
 * metadata carries no `default`), plus visibility checkboxes for layers the
 * author labeled. Control writes go through callbacks, so this module stays
 * DOM-pure and testable: the renderer wires them to
 * `map.setGlobalStateProperty` and `LayerManager.setVisibility`.
 *
 * Honored `type` vocabulary v1: `range`, `select` (alias `enum`, options
 * from `values`), `toggle`. Absent types are inferred conservatively —
 * `values` present → select, boolean default → toggle — and anything else
 * degrades to a labeled read-only row rather than a dead control.
 *
 * Layer toggles list layers with an authored `label:` whose `toggleable` is
 * not `false`. The label gate is deliberate: `toggleable` defaults to true
 * on every layer, so "all toggleable layers" would put chrome on every map
 * ever written — an authored display label is the document saying "this
 * layer is user-facing".
 *
 * Below the state runtime floor (maplibre-gl < 5.6, no
 * `setGlobalStateProperty`) the parameter controls degrade to one
 * declared-absence notice instead of dead inputs; layer toggles use plain
 * layout visibility and keep working on every supported runtime.
 */

import { defaultStrings, type Strings } from "../i18n/strings";
import { formatNumber } from "../i18n/number-format";
import { stateDefault } from "../utils/state-default";
import { CHROME_PARAMS_BOX } from "./chrome-style";
import { addChromeRules, type ChromeRule } from "./chrome-sheet";

/** One `parameters:` entry's presentation metadata (schema-validated). */
export interface ParameterMeta {
  label?: string;
  type?: string;
  values?: unknown[];
  /** A `type: time` parameter's display text per value (ml-nb1.4 U6). */
  labels?: string[];
  min?: number;
  max?: number;
  step?: number;
  [key: string]: unknown;
}

/** One layer the panel offers a visibility checkbox for. */
export interface ToggleableLayer {
  id: string;
  label: string;
  visible: boolean;
}

export interface ParamsPanelConfig {
  /** `parameters:` metadata, keyed by state key. */
  parameters?: Record<string, ParameterMeta>;
  /** `state:` block — `{ key: { default } }`; supplies each control's value. */
  state?: Record<string, unknown>;
  /**
   * The current values by key (the renderer's state with a reader's writes
   * and the panel's own seeds, KTD6): a key present here wins over `state`,
   * so a rebuilt panel shows what the map reads, not the document's
   * default. External value changes reach the panel by a rebuild.
   */
  values?: Record<string, unknown>;
  /** Labeled, toggleable layers, in document order. */
  toggleableLayers?: ToggleableLayer[];
  /**
   * Whether the runtime supports `setGlobalStateProperty` (maplibre-gl 5.6
   * or later). False renders the declared-absence notice in place of
   * parameter controls.
   */
  stateSupported: boolean;
  /** The running maplibre-gl version, for that notice. */
  runtime?: string | undefined;
}

export interface ParamsPanelCallbacks {
  /**
   * A control wrote `value` for `key`. `seed` marks the panel's own write
   * for a key with no current value (a slider's midpoint, an unchecked
   * toggle's `false`), made once at build so the displayed value is the
   * applied one — not a reader's change.
   */
  onStateChange?: (key: string, value: unknown, seed?: boolean) => void;
  onToggleLayer?: (layerId: string, visible: boolean) => void;
}

// The predicate and the `state:` reading live in the entry (ml-7qa.5 U3):
// the renderer decides from them whether a map needs this module's chunk.
import { hasPanelContent } from "./extras-needs";
export { hasPanelContent };

/** Options for {@link ParamsBuilder}. */
export interface ParamsBuilderOptions {
  /** The document's UI strings (the declared-absence notice). */
  strings?: Strings;
  /**
   * The page's language, read when a slider's value is written out (the
   * readout is a number in the reader's locale: `0,5` on a German page).
   */
  language?: () => string | undefined;
}

/** A slider's value as text: its own decimals, in the page's locale. */
function sliderText(raw: string, language: string | undefined): string {
  const value = Number(raw);
  if (raw === "" || !Number.isFinite(value)) return raw;
  const decimals = (raw.split(".")[1] ?? "").length;
  return formatNumber(
    value,
    { "min-fraction-digits": decimals, "max-fraction-digits": decimals },
    language
  );
}

/**
 * The panel's root: playback also wears `.ml-map-params` and shares its box
 * (CHROME_PARAMS_BOX), but not its min-width, so that rule leaves it out.
 * Every rule is one class in specificity (the qualifiers in `:where()`), as the legend's are, so a page
 * rule one compound stronger (`body .ml-map-params`) overrides it; a later
 * rule of the same weight wins by order.
 */
const PANEL = ".ml-map-params:where(:not(.ml-map-playback))";
/** The checkbox kinds: a boolean parameter's (`toggle`) and a layer's visibility (`layer`). */
const CHECKBOX_KINDS = "[data-kind=toggle],[data-kind=layer]";
const CHECKBOX_ROW = `.ml-map-params-row:where(${CHECKBOX_KINDS})`;

/**
 * The panel's box and its rows' geometry (ml-djax.9), in the chrome sheet
 * (chrome-sheet.ts) rather than inline, as the legend's are (ml-djax.5): the
 * declarations the inline styles carried, so a page without the token
 * stylesheet computes what it did. The anatomy (brainstorm §4a) is on the
 * elements: `data-part` root, field, label, control, value and notice (the
 * declared-absence notice), and `data-kind` on each field (range, select,
 * toggle, readonly, and layer for a layer's visibility row, which also keeps
 * its `ml-map-params-layer` class).
 */
const PARAMS_RULES: ChromeRule[] = [
  [PANEL, "min-width:min(160px,100%)"],
  [".ml-map-params-row", "display:block;margin:4px 0"],
  // A checkbox row (a boolean parameter's `toggle`, a layer's `layer`): the whole
  // <label> is the target, at least 24 px tall (WCAG 2.2 2.5.8; ml-djax.6),
  // with no margin so the pitch stays 24 rather than 32.
  [CHECKBOX_ROW, "display:flex;gap:6px;align-items:center;min-height:24px;margin:0"],
  // A caption over its control. Beside a checkbox it stays unstyled, as it
  // was: plain text the page's own rules reach.
  [`.ml-map-params-row:where(:not(${CHECKBOX_KINDS}))>.ml-map-params-label`, "display:block;font-weight:600"],
  [".ml-map-params-row>:where(select,[type=range])", "width:100%;display:block"],
  [".ml-map-params-notice", "max-width:200px;color:#666"],
];

export class ParamsBuilder {
  private readonly strings: Strings;
  private readonly language: () => string | undefined;
  /** The last built panel's controls, by key: each shows a value in place, or answers false when it can't. */
  private setters = new Map<string, (value: unknown) => boolean>();
  /** The keys the last built panel was given: a write to any other key (playback's own) is not the panel's to show. */
  private keys = new Set<string>();

  constructor(options: ParamsBuilderOptions = {}) {
    this.strings = options.strings ?? defaultStrings;
    this.language = options.language ?? (() => undefined);
  }

  /**
   * Show `values` in the built panel's controls in place, so a write from
   * elsewhere (a playback step, a host's `setState`) keeps a reader's focus,
   * open menu or slider drag. False when a key has no control that can
   * show its value (none built, a notice, a read-only row, a value outside
   * a dropdown's list): the caller rebuilds the panel then. A key the panel
   * was not given (a time parameter playback owns) needs nothing.
   */
  setValues(values: Record<string, unknown>): boolean {
    return Object.keys(values).every((key) => !this.keys.has(key) || this.setters.get(key)?.(values[key]) === true);
  }

  /** Build the panel into `container`. No content → container left empty. */
  build(
    container: HTMLElement,
    config: ParamsPanelConfig,
    callbacks: ParamsPanelCallbacks = {}
  ): void {
    this.setters.clear();
    this.keys = new Set(Object.keys(config.parameters ?? {}));
    if (!hasPanelContent(config)) return;

    addChromeRules(CHROME_PARAMS_BOX);
    addChromeRules(PARAMS_RULES);
    const panel = document.createElement("div");
    panel.className = "ml-map-params";
    panel.dataset.part = "root";

    let noticed = false;
    for (const [key, meta] of Object.entries(config.parameters ?? {})) {
      // A time parameter drives source URLs, not `global-state`: its control
      // works on any runtime (ml-nb1.4 U6).
      if (config.stateSupported || meta?.type === "time") {
        panel.appendChild(this.controlRow(key, meta ?? {}, config, callbacks));
      } else if (!noticed) {
        // Declared absence, not dead controls: the document asked for
        // parameter controls the runtime cannot drive.
        noticed = true;
        const notice = document.createElement("div");
        notice.className = "ml-map-params-notice";
        notice.dataset.part = "notice";
        notice.textContent = this.strings("maplibre-yaml.Params.StateUnsupported", { version: config.runtime ?? "an older one" });
        panel.appendChild(notice);
      }
    }

    for (const layer of config.toggleableLayers ?? []) {
      panel.appendChild(this.layerToggleRow(layer, callbacks));
    }

    container.appendChild(panel);
  }

  /**
   * A key's current value, else its state default. Spec shape is
   * `{ key: { default } }`; bare non-object entries are accepted as raw
   * values, mirroring what the renderer actually applies to the map — the
   * panel must seed from the same value the document set.
   */
  private stateDefault(config: ParamsPanelConfig, key: string): unknown {
    if (config.values && key in config.values) return config.values[key];
    return stateDefault(config.state?.[key]);
  }

  /**
   * Resolve the control kind (the field's `data-kind`): explicit type wins,
   * then shape inference. A range without both bounds is read-only rather
   * than a guess at them.
   */
  private controlKind(meta: ParameterMeta, current: unknown): string {
    const declared = meta.type?.toLowerCase();
    if (declared === "enum" || declared === "select" || declared === "time") return "select";
    if (declared === "range") return meta.min === undefined || meta.max === undefined ? "readonly" : "range";
    if (declared === "toggle") return "toggle";
    if (declared !== undefined) return "readonly";
    if (Array.isArray(meta.values)) return "select";
    if (typeof current === "boolean") return "toggle";
    return "readonly";
  }

  private controlRow(
    key: string,
    meta: ParameterMeta,
    config: ParamsPanelConfig,
    callbacks: ParamsPanelCallbacks
  ): HTMLElement {
    const current = this.stateDefault(config, key);
    const row = this.field(meta.label ?? key);

    const kind = this.controlKind(meta, current);
    row.dataset.kind = kind;
    switch (kind) {
      case "range": {
        const input = document.createElement("input");
        input.dataset.part = "control";
        input.type = "range";
        input.min = String(meta.min);
        input.max = String(meta.max);
        if (meta.step !== undefined) input.step = String(meta.step);
        if (typeof current === "number") input.value = String(current);
        const value = this.value(sliderText(input.value, this.language()));
        input.addEventListener("input", () => {
          value.textContent = sliderText(input.value, this.language());
          callbacks.onStateChange?.(key, Number(input.value));
        });
        this.setters.set(key, (next) => {
          if (typeof next !== "number") return false;
          input.value = String(next);
          value.textContent = sliderText(input.value, this.language());
          return true;
        });
        // No state entry: the browser seeds the slider at its midpoint —
        // write that once so the displayed value IS the applied state,
        // instead of the panel showing a number global-state never saw.
        if (current === undefined) callbacks.onStateChange?.(key, Number(input.value), true);
        row.appendChild(input);
        row.appendChild(value);
        break;
      }
      case "select": {
        const values = meta.values ?? [];
        const select = document.createElement("select");
        select.dataset.part = "control";
        let matched = false;
        values.forEach((v, i) => {
          const option = document.createElement("option");
          option.value = String(i);
          // A time parameter's `labels:` name its values (ml-nb1.4 U6).
          option.textContent = String(meta.labels?.[i] ?? v);
          if (v === current) {
            option.selected = true;
            matched = true;
          }
          select.appendChild(option);
        });
        if (!matched) {
          // The applied state default is not among the authored values —
          // show IT (disabled placeholder) rather than displaying values[0]
          // while the map renders something else.
          const placeholder = document.createElement("option");
          placeholder.value = "";
          placeholder.disabled = true;
          placeholder.textContent = current === undefined ? "—" : String(current);
          select.prepend(placeholder);
          select.selectedIndex = 0;
        }
        // Values keep their authored TYPE (a numeric enum stays numeric):
        // options carry indexes and the change handler writes the original.
        select.addEventListener("change", () => {
          callbacks.onStateChange?.(key, values[Number(select.value)]);
        });
        this.setters.set(key, (next) => {
          const index = values.indexOf(next);
          if (index < 0) return false;
          // A value the list has now: the placeholder for one it lacked goes.
          select.querySelector('option[value=""]')?.remove();
          select.value = String(index);
          return true;
        });
        row.appendChild(select);
        break;
      }
      case "toggle": {
        // A checkbox and its label on one line, as a layer's visibility row (ui-review L10).
        const input = this.checkbox(current === true);
        input.addEventListener("change", () => {
          callbacks.onStateChange?.(key, input.checked);
        });
        this.setters.set(key, (next) => {
          input.checked = next === true;
          return true;
        });
        // No state entry: the unchecked box must MEAN false to the map.
        if (current === undefined) callbacks.onStateChange?.(key, false, true);
        row.prepend(input);
        break;
      }
      default:
        // Unrecognized type: a labeled read-only row, never a dead control.
        row.appendChild(this.value(current === undefined ? "—" : String(current)));
    }
    return row;
  }

  /** A field: a <label> holding its caption; the caller sets its `data-kind` and adds the control. */
  private field(label: string): HTMLLabelElement {
    const row = document.createElement("label");
    row.className = "ml-map-params-row";
    row.dataset.part = "field";
    const caption = document.createElement("span");
    caption.className = "ml-map-params-label";
    caption.dataset.part = "label";
    caption.textContent = label;
    row.appendChild(caption);
    return row;
  }

  private checkbox(checked: boolean): HTMLInputElement {
    const input = document.createElement("input");
    input.dataset.part = "control";
    input.type = "checkbox";
    input.checked = checked;
    return input;
  }

  /** A value as text: a slider's readout, or a read-only row's value. */
  private value(text: string): HTMLElement {
    const value = document.createElement("span");
    value.className = "ml-map-params-value";
    value.dataset.part = "value";
    value.textContent = text;
    return value;
  }

  private layerToggleRow(
    layer: ToggleableLayer,
    callbacks: ParamsPanelCallbacks
  ): HTMLElement {
    const row = this.field(layer.label);
    row.classList.add("ml-map-params-layer");
    row.dataset.kind = "layer";
    const input = this.checkbox(layer.visible);
    input.addEventListener("change", () => {
      callbacks.onToggleLayer?.(layer.id, input.checked);
    });
    row.prepend(input);
    return row;
  }
}
