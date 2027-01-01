/**
 * @file Legend builder for map layers
 * @module @maplibre-yaml/core/renderer
 */

import type { z } from 'zod/v3';
import { LayerSchema, LegendConfigSchema, LegendItemSchema } from '../schemas';
import { escapeHtml } from '../utils/html';
import { defaultStrings, elementLanguage, type Strings } from '../i18n';
import { legendHeadingText } from '../i18n/strings';
import { classifyRecordOf, isPending, type ClassifyRecord } from '../classify/record';
import { isExtensionPending, requireExtension } from '../extension-slots';
import type { ClassifyConfig } from '../schemas/classify.schema';
import { CHEVRON_STYLE, CHROME_BOX } from './chrome-style';
import { addChromeRules, type ChromeRule } from './chrome-sheet';
import { consoleWarn } from '../brand';

/**
 * The legend's box and swatch geometry (ml-djax.5), in the chrome sheet
 * (chrome-sheet.ts) rather than inline: the shared box of chrome-style.ts
 * (MapLibre's 4 px radius and 2 px ring, 8/12 padding, 12 px system type)
 * and 12 px swatches, each value a `--nolli-*` token with today's value as
 * its fallback, so a page without the token stylesheet computes exactly
 * what the inline styles did. A swatch keeps its colour (and a graduated
 * circle its size) on the element as `--nolli-swatch-color` /
 * `--nolli-swatch-size`. Rules key off the legend's own classes, not
 * `@scope (ml-map)`: the same markup draws in a story's pinned legend and in
 * a plain div when MapRenderer is used without the element.
 */
const LEGEND_RULES: ChromeRule[] = [
  // The box is the same declarations the inline style carried.
  ['.maplibre-legend', `display:block;${CHROME_BOX}min-width:min(140px, 100%)`],
  // On a token host: the surface, text and type tokens (the rest equal the box).
  [':where(.nolli,[data-nolli]) .maplibre-legend', 'font:12px/var(--nolli-type-leading-s,18px) var(--nolli-font,system-ui,sans-serif);color:var(--nolli-text,#333);background:var(--nolli-surface,rgba(255,255,255,0.95))'],
  ['.legend-symbol', 'display:inline-block;flex:none;width:var(--nolli-swatch-size,12px);height:var(--nolli-swatch-size,12px);border-radius:2px;background:var(--nolli-swatch-color)'],
  ['.legend-symbol.circle', 'border-radius:50%'],
  ['.legend-symbol.line', 'width:16px;height:3px'],
  // An icon swatch had no inline style: the browser's own span.
  ['.legend-symbol.icon', 'display:inline;flex:0 1 auto;width:auto;height:auto;border-radius:0'],
];

type Layer = z.infer<typeof LayerSchema>;
type LegendConfig = z.infer<typeof LegendConfigSchema>;
type LegendItem = z.infer<typeof LegendItemSchema>;

/**
 * One legend line: an authored item, or a line generated from a layer's
 * `classify:` — which may be a group heading (the layer's label) or carry a
 * swatch size (graduated circles).
 */
export type LegendEntry = LegendItem & {
  /** A group heading naming a classified layer; no swatch. */
  heading?: true;
  /** Swatch diameter in px (graduated circles). */
  size?: number;
  /**
   * How the entry was made, rendered as `data-kind` on it (chrome anatomy,
   * ml-djax): a class of a `classify:` with breaks (`steps`), with `radius`
   * (`graduated`) or with `categories`; an author's `legend:` item or a
   * block's `items:` entry (`authored`).
   */
  kind?: LegendKind;
};

/** A legend entry's provenance, as styling sees it (`data-kind`). */
export type LegendKind = 'steps' | 'categories' | 'graduated' | 'authored';

/** Per-layer classify records that supersede what the layers carry (a story's map reports them). */
export type ClassifyOverrides = ReadonlyMap<string, ClassifyRecord>;

// In the entry (i18n/strings): a story's legend reads it before this
// module's chunk has arrived (ml-7qa.5 U3).
export { legendHeadingText };

/** Options for {@link LegendBuilder}. */
export interface LegendBuilderOptions {
  /** The document's UI strings (the toggle reads `maplibre-yaml.Legend.Title`). */
  strings?: Strings;
  /**
   * Locale for generated (classify) class edges when their `format:` names
   * none. Default: the legend container's page language.
   */
  locale?: string;
}

/**
 * Builds legend HTML from layer configurations
 */
export class LegendBuilder {
  private readonly strings: Strings;
  private locale: string | undefined;

  constructor(options: LegendBuilderOptions = {}) {
    this.strings = options.strings ?? defaultStrings;
    this.locale = options.locale;
  }

  /**
   * Build legend in container from layers
   */
  build(container: string | HTMLElement, layers: Layer[], config?: Partial<LegendConfig>): void {
    const el = typeof container === 'string' ? document.getElementById(container) : container;
    if (!el) return;
    this.locale ??= elementLanguage(el);

    const items: LegendEntry[] = this.entries(layers, config);

    // Nothing to show → no box. An empty "Legend" panel reads as broken chrome;
    // say what's missing instead (entries come from layers' `legend:` fields
    // or the block's own `items:`).
    if (items.length === 0) {
      el.innerHTML = "";
      el.hidden = true;
      // A classify layer still computing its breaks fills the legend when its
      // data lands (the renderer redraws it) — nothing is missing yet.
      if (this.hasPendingClassify(layers)) return;
      consoleWarn(
        "legend: has no entries — add `legend:` to the layers that " +
          "should appear, or list `items:` on the legend block. No legend is shown."
      );
      return;
    }
    el.hidden = false;

    // <details>/<summary> makes `collapsed:` real (the schema field existed
    // with no implementation — ml-tfd.8 contract audit): `collapsed: true`
    // starts closed, default stays fully visible. The toggle always says what
    // it is — "Legend", or its translation (`maplibre-yaml.Legend.Title`) —
    // as a story's legend button does (0.9): a screen reader announces
    // "Legend, expanded" whatever the author titled it. The author's
    // `title:` heads the panel instead.
    const heading = legendHeadingText(config?.title, this.strings);
    //
    // The summary draws the story legend's chevron (ui-review L10) in place
    // of the browser's triangle: `display:flex` drops the marker, and the
    // chevron turns with the details' `toggle`.
    //
    // `data-part` names each piece of the legend's anatomy and `data-state`
    // / `data-kind` its state (chrome design system, ml-djax §4a): hooks for
    // a stylesheet, beside the classes. The box and swatch geometry are in
    // the chrome sheet (LEGEND_RULES); the toggle, heading and per-item
    // layout still write their styles inline.
    let html = `<details class="maplibre-legend" data-part="root" data-state="${config?.collapsed ? "collapsed" : "open"}"${config?.collapsed ? "" : " open"}>`;
    html += `<summary class="legend-title" data-part="toggle" style="cursor:pointer;font-weight:600;display:flex;align-items:center;gap:6px;list-style:none;">${escapeHtml(this.strings('maplibre-yaml.Legend.Title'))}<span aria-hidden="true" style="${CHEVRON_STYLE}"></span></summary>`;
    if (heading) {
      html += `<div class="legend-heading" data-part="title" style="font-weight:600;margin-top:4px;">${escapeHtml(heading)}</div>`;
    }
    html += '<div class="legend-items" data-part="group">';
    for (const item of items) {
      html += this.renderItem(item);
    }
    html += '</div></details>';

    addChromeRules(LEGEND_RULES);
    el.innerHTML = html;
    const details = el.querySelector('details');
    const turn = () => {
      const chevron = details?.querySelector<HTMLElement>('summary > span');
      if (chevron) chevron.style.transform = `rotate(${details!.open ? 225 : 45}deg) translate(-1px,-1px)`;
      if (details) details.dataset.state = details.open ? 'open' : 'collapsed';
    };
    details?.addEventListener('toggle', turn);
    turn();
  }

  /**
   * The legend's entries: the block's own `items:`, else every layer's
   * `legend:` field. Empty when there is nothing to show.
   *
   * @remarks
   * A classified layer's classes are shown either way (ml-aot.94): after the
   * block's `items:` when it lists its own, since those were written by hand
   * and cannot describe classes computed from the data. A layer opts out with
   * `legend: false` (or replaces its classes with its own `legend:` entry).
   */
  entries(
    layers: Layer[],
    config?: Partial<LegendConfig>,
    overrides?: ClassifyOverrides
  ): LegendEntry[] {
    if (!config?.items) return this.extractItems(layers, overrides);
    return [
      ...config.items.map((item): LegendEntry => ({ ...item, kind: 'authored' })),
      ...this.extractItems(layers, overrides, { classifiedOnly: true }),
    ];
  }

  /**
   * The entries' markup (swatch + label each), without the box or a title:
   * for a host that puts them in its own panel (a story's pinned legend).
   */
  itemsHTML(items: LegendEntry[]): string {
    // A story's panel lives outside any <ml-map>: the swatches need the sheet there too.
    addChromeRules(LEGEND_RULES);
    return `<div class="legend-items" data-part="group">${items.map((item) => this.renderItem(item)).join('')}</div>`;
  }

  /**
   * Render a single legend item
   */
  private renderItem(item: LegendEntry): string {
    const kindAttr = item.kind ? ` data-kind="${item.kind}"` : '';
    if (item.heading) {
      // A classified layer's group heading (its label) — distinct from the
      // panel's `.legend-heading` (the legend's own title).
      return `<div class="legend-group-heading" data-part="group-heading"${kindAttr} style="font-weight:600;margin-top:6px;">${escapeHtml(item.label)}</div>`;
    }
    const shape = item.shape || 'square';
    let symbol = '';

    // A graduated circle's swatch is drawn at its class's size, centred in a
    // fixed-width cell so the labels stay aligned.
    const swatch = (kind: 'circle' | 'line' | 'square') => {
      const size = item.size !== undefined && kind === 'circle' ? `;--nolli-swatch-size:${item.size}px` : '';
      const span = `<span class="legend-symbol ${kind}" data-part="swatch" style="--nolli-swatch-color:${escapeHtml(item.color)}${size}"></span>`;
      return item.size !== undefined
        ? `<span class="legend-symbol-cell" style="display:inline-flex;flex:none;justify-content:center;align-items:center;width:${this.cellWidth}px;">${span}</span>`
        : span;
    };

    switch (shape) {
      case 'circle':
        symbol = swatch('circle');
        break;
      case 'line':
        symbol = swatch('line');
        break;
      case 'icon':
        if (item.icon) {
          symbol = `<span class="legend-symbol icon" data-part="swatch">${escapeHtml(item.icon)}</span>`;
        } else {
          symbol = swatch('square');
        }
        break;
      default:
        symbol = swatch('square');
    }

    // A numeric class's label is a range (tabular numerals stack); the rest are labels.
    const labelPart = item.kind === 'steps' || item.kind === 'graduated' ? 'range' : 'label';
    return `<div class="legend-item" data-part="item"${kindAttr} style="display:flex;align-items:center;gap:6px;margin-top:4px;">${symbol}<span class="legend-label" data-part="${labelPart}">${escapeHtml(item.label)}</span></div>`;
  }

  /** Width of the swatch cell when graduated circles are drawn (their largest). */
  private cellWidth = 12;

  /**
   * Extract legend items from layers: a layer's authored `legend:` item, or
   * — for a `classify:` layer without one — a heading and one line per class.
   */
  private extractItems(
    layers: Layer[],
    overrides?: ClassifyOverrides,
    options: { classifiedOnly?: boolean } = {}
  ): LegendEntry[] {
    const items: LegendEntry[] = [];
    for (const layer of layers) {
      // `legend: false`: the layer (and its classify classes) stays out.
      if ((layer as { legend?: unknown }).legend === false) continue;
      // A flow or field layer has no swatch: its ramp is a colour bar, not an entry (U5); a 3d-tiles mesh has none either.
      if (layer.type === 'flow' || layer.type === 'field' || layer.type === '3d-tiles') continue;
      if (layer.legend && typeof layer.legend === 'object') {
        // Beside the block's own `items:`, a layer's hand-written entry is
        // the author's to list there; only generated classes are added.
        if (!options.classifiedOnly) items.push({ ...(layer.legend as LegendItem), kind: 'authored' });
        continue;
      }
      const record = this.classifyRecord(layer, overrides);
      if (!record) continue;
      const kind: LegendKind = record.kind === 'categorical' ? 'categories' : record.radius ? 'graduated' : 'steps';
      const own = (layer as { paint?: Record<string, unknown> }).paint;
      const literal = Object.entries(own ?? {}).find(
        ([key, value]) => key.endsWith('-color') && typeof value === 'string'
      );
      items.push(
        // The `classify` slot (ml-7qa.5 U2): a layer with a record was parsed with it.
        ...(
          requireExtension('classify').classifyLegendEntries(record, {
            title: (layer as { label?: string }).label,
            layerType: layer.type,
            strings: this.strings,
            ...(this.locale ? { locale: this.locale } : {}),
            ...(literal ? { color: literal[1] as string } : {}),
          }) as LegendEntry[]
        ).map((entry) => ({ ...entry, kind }))
      );
    }
    const sizes = items.map((i) => i.size ?? 0);
    this.cellWidth = Math.max(12, ...sizes);
    return items;
  }

  /** The classify record for a layer: reported, compiled (metadata), or raw `classify:`. */
  private classifyRecord(layer: Layer, overrides?: ClassifyOverrides): ClassifyRecord | undefined {
    const reported = overrides?.get(layer.id);
    if (reported) return reported;
    const compiled = classifyRecordOf(layer);
    if (compiled) return compiled;
    // An uncompiled layer (a story's own `layers:`): resolve the block here.
    const raw = (layer as { classify?: unknown }).classify;
    if (raw && typeof raw === 'object') {
      try {
        return requireExtension('classify').resolveClassify(raw as ClassifyConfig, layer.type);
      } catch (error) {
        // The slot empty (a story controller driven without a parse): say so,
        // rather than drop the layer's classes from the legend quietly.
        if (isExtensionPending(error)) throw error;
        return undefined;
      }
    }
    return undefined;
  }

  /** Whether some classify layer is still waiting for its data. */
  private hasPendingClassify(layers: Layer[]): boolean {
    return layers.some((layer) => {
      if ((layer as { legend?: unknown }).legend === false) return false;
      const record = this.classifyRecord(layer);
      return record !== undefined && isPending(record);
    });
  }

}
