/**
 * @file `controls.playback`: play, pause, step and speed for a time parameter (ml-nb1.4 U8, R16, R7)
 * @module @maplibre-yaml/core/renderer/playback-control
 *
 * @description
 * Document chrome in the `extras` chunk (KTD11), mounted in a chrome corner
 * like the params panel. It steps one `type: time` parameter through its
 * `values:` by writing the key through the renderer's `setState` — one state
 * write per step, never a document update (KTD9) — and shows the current
 * value's label (its `labels:` entry, else the value) in a menu of every
 * value, to jump to any of them. The control owns its parameter: the params
 * panel leaves it out, so the key has one control on the page.
 *
 * | Option | Default |
 * | --- | --- |
 * | `position` | `bottom-left` |
 * | `interval` | 1000 ms per step at 1× |
 * | `speeds` | `[0.5, 1, 2, 4]`, starting at 1× (else the first) |
 * | `loop` | `false`: playback stops at the last value; Play there starts over |
 * | `autoplay` | `false`; never under `prefers-reduced-motion: reduce` (one warning) |
 *
 * Playback never outruns decoding: after each write it waits for
 * `timeSettled()` (every retargeted source has its frame, or failed) before
 * it schedules the next step. A failed or refused frame settles too, already
 * reported by the renderer, so playback goes on past it. Play is disabled
 * until the first frame is ready. A value changed elsewhere (the panel, a
 * host's `setState`) moves the menu and buttons with it (`state:change`).
 *
 * The menu is the control; a separate, visually hidden polite live region
 * announces a value reached without it (a step, playing, a write from
 * elsewhere). A jump made with the menu is not announced again there: the
 * menu already says it.
 */

import type { ControlPosition } from "../schemas/map.schema";
import { defaultStrings, type Strings } from "../i18n/strings";
import { formatNumber } from "../i18n/number-format";
import { CHROME_PARAMS_BOX, CHROME_SHADOW } from "./chrome-style";
import { addChromeRules, type ChromeRule } from "./chrome-sheet";
import { consoleWarn } from "../brand";

/** `controls.playback` as the schema reads it. */
export interface PlaybackConfig {
  parameter: string;
  position?: ControlPosition;
  interval?: number;
  speeds?: number[];
  loop?: boolean;
  autoplay?: boolean;
}

type StateListener = (data: { changed: string[] }) => void;

/** What the control reads from and writes to: the renderer's state, through its public methods. */
export interface PlaybackHost {
  setState(values: Record<string, unknown>): void;
  getState(): Record<string, unknown>;
  timeSettled(): Promise<string[]>;
  on(event: "state:change", callback: StateListener): void;
  off(event: "state:change", callback: StateListener): void;
}

export interface PlaybackOptions {
  strings?: Strings;
  /** The page's language, for the speed menu's numbers. */
  language?: () => string | undefined;
  /** Mounts the control in a chrome corner. */
  mount: (corner: ControlPosition, el: HTMLElement) => void;
  /**
   * The document's `parameters:`, read each time: the renderer's, which an
   * update moves to the next document's before its controls are added, so
   * a parameter added with the control is found.
   */
  parameters: () => Record<string, unknown> | undefined;
}

/** Each icon's shapes in a 12 × 12 box: `r` x,y,w,h rects and `p` path data. */
const ICONS = {
  back: { r: [1.5, 1.5, 2, 9], p: "M10.5 1.5v9L3.5 6z" },
  forward: { r: [8.5, 1.5, 2, 9], p: "M1.5 1.5v9L8.5 6z" },
  play: { p: "M2.5 1.5v9L10.5 6z" },
  pause: { r: [2.5, 1.5, 2.5, 9, 7, 1.5, 2.5, 9] },
} satisfies Record<string, { r?: number[]; p?: string }>;

/**
 * The control's icons, drawn: U+23EE/U+23ED (⏮ ⏭), and ▶/❚❚ in some fonts,
 * are missing or turn into emoji on many systems (a stock Linux desktop,
 * headless Chromium), where the buttons showed empty boxes. Bars and
 * triangles in the button's text colour, centred by the button's grid (a grid
 * item takes no vertical-align, so the icon carries none).
 */
function icon(kind: keyof typeof ICONS): SVGSVGElement {
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", "0 0 12 12");
  svg.setAttribute("width", "12");
  svg.setAttribute("height", "12");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("fill", "currentColor");
  const shape: { r?: number[]; p?: string } = ICONS[kind];
  const r = shape.r ?? [];
  for (let i = 0; i < r.length; i += 4) {
    const rect = document.createElementNS(NS, "rect");
    (["x", "y", "width", "height"] as const).forEach((a, j) => rect.setAttribute(a, String(r[i + j])));
    svg.append(rect);
  }
  if (shape.p) {
    const path = document.createElementNS(NS, "path");
    path.setAttribute("d", shape.p);
    svg.append(path);
  }
  return svg;
}

/** Disable a button and keep it focusable: a click on it is ignored (see the constructor); the sheet dims it. */
function off(button: HTMLButtonElement, disabled: boolean): void {
  button.setAttribute("aria-disabled", String(disabled));
}

/** Name a control, and show the name as its tooltip. */
function setName(el: HTMLElement, text: string): void {
  el.setAttribute("aria-label", text);
  el.title = text;
}

const PLAYBACK = ".ml-map-playback";
const BUTTON = `${PLAYBACK}-group>*`;

/**
 * The control's rows and buttons (ml-djax.10), in the chrome sheet
 * (chrome-sheet.ts) rather than inline, as the legend's and the params
 * panel's are: the declarations the inline styles carried, so a page without
 * the token stylesheet computes what it did. Its box is the params panel's
 * (`CHROME_PARAMS_BOX`, on the class both wear). Every rule is one class in
 * specificity (qualifiers in `:where()`). The anatomy (brainstorm §4a) is on
 * the elements: `data-part` root, label, step-back, play, step-forward, speed
 * and menu (the value menu). The live region's visually-hidden box stays
 * inline: it must hold on an engine without cascade layers, which drops the
 * sheet (the text would show).
 */
const PLAYBACK_RULES: ChromeRule[] = [
  [`${PLAYBACK}-label`, "font-weight:600;margin:0 0 4px"],
  // The controls' row: it wraps on a narrow map, the menu then on a row of its own.
  [`${PLAYBACK}-row`, "display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin:0"],
  // The step and play buttons as one MapLibre control group (ui-review L8):
  // white, 29 px, a shared ring and hairlines between them. It stays white on
  // a token host, as MapLibre's own controls do; the box takes the tokens.
  [`${PLAYBACK}-group`, `display:inline-flex;flex:none;background:#fff;border-radius:4px;box-shadow:${CHROME_SHADOW}`],
  // margin:0 — a host page's flow spacing (Starlight's `* + *` margin-top) would stagger the row.
  [BUTTON, "margin:0;padding:0;width:29px;height:29px;display:grid;place-items:center;border:0;background:none;color:#333;cursor:pointer"],
  [`${PLAYBACK}-row>:where(select)`, "margin:0"],
  // The first button rounds the group's left end, the last its right end. The
  // middle one had no radius of its own and still has none (a page's
  // `button {}` reaches it, as it always did). The four button rules below
  // follow BUTTON, whose cursor and border they override; among themselves
  // no two set one property on one element, so their order is gzip's.
  [`${BUTTON}:where(:first-child)`, "border-radius:4px 0 0 4px"],
  [`${BUTTON}:where(:last-child)`, "border-radius:0 4px 4px 0"],
  [`${BUTTON}:where([aria-disabled=true])`, "opacity:.45;cursor:default"],
  // A hairline before each button but the first (after BUTTON's border:0).
  [`${BUTTON}+*`, "border-left:1px solid #ddd"],
  // The menu (the row's last child) fills the rest of its row, and the whole row
  // once it wraps (a phone): never wider than the panel, never pushed out by a
  // margin (ui-review W15).
  [`${PLAYBACK}-row>:where(:last-child)`, "flex:1 1 auto;min-width:0;max-width:100%;font-variant-numeric:tabular-nums"],
];

export class PlaybackControl {
  /** The control's root, in the page once mounted. */
  readonly element: HTMLElement = document.createElement("div");
  private readonly strings: Strings;
  private readonly toggle = document.createElement("button");
  private readonly back = document.createElement("button");
  private readonly forward = document.createElement("button");
  private readonly speed = document.createElement("select");
  /** The current value, as a menu of every value: choosing one jumps there. */
  private readonly jump = document.createElement("select");
  /** The values and labels the menu's options were built from. */
  private jumpOptions = "";
  /** Announces a value reached without the menu (visually hidden). */
  private readonly value = document.createElement("span");
  /** The value the menu just jumped to: the live region stays quiet for it. */
  private quiet: string | undefined;
  private readonly speeds: number[];
  private ready = false;
  private playing = false;
  private destroyed = false;
  /** The latest write's number: a settle for an older one is stale. */
  private writes = 0;
  /** A write whose frame has not settled. */
  private pending = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly onState: StateListener = ({ changed }) => {
    if (changed.includes(this.config.parameter)) this.render();
  };

  constructor(
    private readonly host: PlaybackHost,
    private readonly config: PlaybackConfig,
    private readonly options: PlaybackOptions
  ) {
    this.strings = options.strings ?? defaultStrings;
    this.speeds = config.speeds?.length ? config.speeds : [0.5, 1, 2, 4];
    if (!this.values()) {
      consoleWarn(
        `controls.playback: "${config.parameter}" is not a type: time parameter; the control is not shown.`
      );
      this.destroyed = true;
      return;
    }

    // The box, shared with the params panel (chrome-style.ts), then the control's own.
    addChromeRules(CHROME_PARAMS_BOX);
    addChromeRules(PLAYBACK_RULES);
    const el = this.element;
    el.className = "ml-map-params ml-map-playback";
    el.dataset["part"] = "root";
    el.setAttribute("role", "group");
    const meta = this.meta();
    const label = String(meta?.["label"] ?? config.parameter);
    el.setAttribute("aria-label", label);

    // The parameter's label, as a params row shows its own (ui-review W15).
    // The group's name already says it: hidden from assistive tech.
    const caption = document.createElement("div");
    caption.className = "ml-map-playback-label";
    caption.dataset["part"] = "label";
    caption.textContent = label;
    caption.setAttribute("aria-hidden", "true");
    const row = document.createElement("div");
    row.className = "ml-map-playback-row";
    el.append(caption, row);

    const group = document.createElement("span");
    group.className = "ml-map-playback-group";
    row.appendChild(group);
    const buttons: Array<
      [HTMLButtonElement, "back" | "toggle" | "forward", "step-back" | "play" | "step-forward", () => void]
    > = [
      [this.back, "back", "step-back", () => this.step(-1)],
      [this.toggle, "toggle", "play", () => (this.playing ? this.pause() : this.play())],
      [this.forward, "forward", "step-forward", () => this.step(1)],
    ];
    for (const [button, name, part, act] of buttons) {
      button.type = "button";
      button.dataset["playback"] = name;
      button.dataset["part"] = part;
      // The toggle's icon, play or pause, is render()'s.
      if (name !== "toggle") button.replaceChildren(icon(name));
      // aria-disabled, not disabled (ui-review A3): disabling the button that
      // holds focus (step forward at the last value) drops focus to <body>.
      button.addEventListener("click", () => {
        if (button.getAttribute("aria-disabled") !== "true") act();
      });
      group.appendChild(button);
    }
    setName(this.back, this.strings("maplibre-yaml.Playback.StepBack"));
    setName(this.forward, this.strings("maplibre-yaml.Playback.StepForward"));

    const language = options.language?.();
    const one = this.speeds.indexOf(1);
    this.speeds.forEach((s, i) => {
      const option = document.createElement("option");
      option.value = String(i);
      option.textContent = `${formatNumber(s, {}, language)}×`;
      option.selected = i === (one < 0 ? 0 : one);
      this.speed.appendChild(option);
    });
    setName(this.speed, this.strings("maplibre-yaml.Playback.Speed"));
    // A new speed applies to the wait in progress too.
    this.speed.addEventListener("change", () => {
      if (this.playing && this.timer !== undefined) this.schedule();
    });
    this.speed.dataset["part"] = "speed";
    row.appendChild(this.speed);

    this.jump.dataset["playback"] = "jump";
    this.jump.dataset["part"] = "menu";
    setName(this.jump, this.strings("maplibre-yaml.Playback.Value"));
    this.jump.addEventListener("change", () => this.jumpTo(Number(this.jump.value)));
    row.appendChild(this.jump);

    this.value.dataset["playback"] = "value";
    // Announced as it steps, without focus (as components/map-notice.ts); the
    // menu shows the value, so this is for assistive tech only.
    this.value.setAttribute("role", "status");
    this.value.setAttribute("aria-live", "polite");
    this.value.style.cssText =
      "position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;" +
      "clip:rect(0,0,0,0);white-space:nowrap;border:0;";
    el.appendChild(this.value);

    host.on("state:change", this.onState);
    this.render();
    options.mount(config.position ?? "bottom-left", el);

    // The first frame: play waits for it.
    void host.timeSettled().then(() => {
      if (this.destroyed) return;
      this.ready = true;
      this.render();
      if (!config.autoplay) return;
      if (reducedMotion()) {
        consoleWarn(
          `controls.playback: autoplay is off because the reader asked for reduced motion ` +
            "(prefers-reduced-motion: reduce); the Play button still plays."
        );
      } else {
        this.play();
      }
    });
  }

  /** Stop, and take the control off the page; no timer or listener stays behind. */
  destroy(): void {
    this.stop();
    this.destroyed = true;
    this.host.off("state:change", this.onState);
    this.element.remove();
  }

  private meta(): Record<string, unknown> | undefined {
    const meta = this.options.parameters()?.[this.config.parameter];
    return meta && typeof meta === "object" ? (meta as Record<string, unknown>) : undefined;
  }

  /** The parameter's values (read each time: a live update may change them), or undefined if it is not a time parameter. */
  private values(): string[] | undefined {
    const meta = this.meta();
    const values = meta?.["values"];
    return meta?.["type"] === "time" && Array.isArray(values) && values.length ? values.map(String) : undefined;
  }

  private index(values: string[]): number {
    return values.indexOf(String(this.host.getState()[this.config.parameter]));
  }

  /** The index `delta` steps from the current one, or -1 at a non-looping end. */
  private next(delta: number): number {
    const values = this.values() ?? [];
    const at = this.index(values);
    const n = values.length;
    // A current value outside the list: forward starts at the first value, back at the last.
    if (at < 0) return delta > 0 ? 0 : n - 1;
    const to = at + delta;
    if (to >= 0 && to < n) return to;
    return this.config.loop ? (to + n) % n : -1;
  }

  private render(): void {
    if (this.destroyed) return;
    const values = this.values() ?? [];
    const at = this.index(values);
    const labels = this.meta()?.["labels"];
    const current = this.host.getState()[this.config.parameter];
    const labelOf = (i: number) => (Array.isArray(labels) && labels[i] !== undefined ? String(labels[i]) : values[i]!);
    const label = at >= 0 ? labelOf(at) : String(current ?? "");
    this.renderJump(values, labelOf, at, label);
    // The menu's own jump is announced by the menu; anything else by the live region.
    if (this.quiet !== undefined && this.quiet === String(current)) {
      this.value.textContent = "";
    } else {
      this.quiet = undefined;
      this.value.textContent = label;
    }

    const action = this.strings(this.playing ? "maplibre-yaml.Playback.Pause" : "maplibre-yaml.Playback.Play");
    const drawn = this.playing ? "pause" : "play";
    if (this.toggle.dataset["icon"] !== drawn) {
      this.toggle.dataset["icon"] = drawn;
      this.toggle.replaceChildren(icon(drawn));
    }
    setName(this.toggle, action);
    off(this.toggle, !this.ready || (this.pending && !this.playing));
    off(this.back, !this.ready || this.next(-1) < 0);
    off(this.forward, !this.ready || this.next(1) < 0);
  }

  /** The menu: its options rebuilt when the values or labels change (a live update), the current one selected. */
  private renderJump(values: string[], labelOf: (i: number) => string, at: number, label: string): void {
    const signature = JSON.stringify(values.map((v, i) => [v, labelOf(i)]));
    if (signature !== this.jumpOptions) {
      this.jumpOptions = signature;
      this.jump.replaceChildren(
        ...values.map((_, i) => {
          const option = document.createElement("option");
          option.value = String(i);
          option.textContent = labelOf(i);
          return option;
        })
      );
    }
    // A current value outside the list shows itself, disabled, until the list has it (as the params panel).
    this.jump.querySelector('option[value=""]')?.remove();
    if (at >= 0) {
      this.jump.value = String(at);
    } else {
      const placeholder = document.createElement("option");
      placeholder.value = "";
      placeholder.disabled = true;
      placeholder.textContent = label || "—";
      this.jump.prepend(placeholder);
      this.jump.selectedIndex = 0;
    }
  }

  /** The menu: playback pauses (as a step does), and the value jumps to `index`. */
  private jumpTo(index: number): void {
    if (!Number.isInteger(index) || index < 0) return;
    this.stop();
    const value = this.values()?.[index];
    if (value === undefined) return this.render();
    this.quiet = value;
    this.write(index);
    this.render();
  }

  private play(): void {
    if (!this.ready || this.pending || this.playing) return;
    this.playing = true;
    // At the end without loop, Play starts over.
    if (this.next(1) < 0) {
      this.write(0);
    } else {
      this.schedule();
    }
    this.render();
  }

  private pause(): void {
    this.stop();
    this.render();
  }

  private stop(): void {
    this.playing = false;
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  /** A step button: playback pauses, and the value moves one step. */
  private step(delta: number): void {
    if (!this.ready) return;
    this.stop();
    const to = this.next(delta);
    if (to >= 0) this.write(to);
    this.render();
  }

  /** The next step, one interval (at the chosen speed) from now. */
  private schedule(): void {
    clearTimeout(this.timer);
    const speed = this.speeds[Number(this.speed.value)] ?? 1;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      // Off the page (the element was removed without a destroy): stop.
      if (!this.element.isConnected) return this.stop();
      const to = this.next(1);
      if (to < 0) return this.pause();
      this.write(to);
    }, (this.config.interval ?? 1000) / speed);
  }

  /** Write the value at `index`, then, once its frame has settled, go on playing. */
  private write(index: number): void {
    const value = this.values()?.[index];
    if (value === undefined) return this.pause();
    const write = ++this.writes;
    this.pending = true;
    try {
      this.host.setState({ [this.config.parameter]: value });
    } catch (error) {
      this.pending = false;
      this.pause();
      consoleWarn(`controls.playback could not step:`, error);
      return;
    }
    // A failed or refused frame settles too (and was reported): playback goes on.
    void this.host.timeSettled().then(() => {
      if (this.destroyed || write !== this.writes) return;
      this.pending = false;
      if (this.playing) {
        // The last value without loop: playback ends here.
        if (this.next(1) < 0) this.stop();
        else this.schedule();
      }
      this.render();
    });
  }
}

/** Whether the reader asked for reduced motion. */
function reducedMotion(): boolean {
  try {
    return Boolean(globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
  } catch {
    return false;
  }
}
