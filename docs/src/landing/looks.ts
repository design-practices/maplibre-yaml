/**
 * The landing pages' looks: for each, the page tokens it sets, the hatching
 * paint, the camera the page hands over, and the excerpt of its document
 * shown beside the map. Values are copied from public/looks/*.yaml, with a
 * few text shades darkened or lightened for contrast; ml-0vdf.7.1 replaces
 * this table with one generated from the documents and tested for contrast.
 */
import type { Knob } from "./yaml-html";

export type Camera = { center: [number, number]; zoom: number; pitch: number; bearing: number };
export type Look = {
  id: string;
  label: string;
  file: string;
  /** The folder under public/looks/ holding effect.js */
  dir: string;
  blurb: string;
  paper: string; ink: string; mute: string; rule: string; wash: string; scheme: "light" | "dark";
  acc: [string, string, string, string];
  key: string; str: string; num: string;
  /** The hatching's paint: water, land, and four building tones. */
  plan: { water: string; land: string; fig: string[] };
  /**
   * The camera the page hands over, over the document's own. An integer
   * zoom: a zoom-dependent height is evaluated at the tile's integer zoom
   * and the next and blended, so only an integer zoom gives every tile its
   * full height. A pitch that keeps the view inside the tiles that are warm.
   * The night looks sit at 16: their window grid is drawn in metres (a
   * floor is 3.4 m), and at 15 a window is about one pixel on a desktop
   * screen, so the windows only showed on phones' denser screens.
   */
  demo: Camera;
  /** The excerpt of the document shown beside the map. */
  excerpt: string[];
  /** Values in the excerpt the reader can tap; how each is applied to the running map. */
  knobs?: LookKnob[];
};
export type LookKnob = Knob & (
  | { kind: "state"; key: string }
  | { kind: "effect"; layer: string; key: string }
  | { kind: "camera"; key: "pitch" | "zoom" | "bearing" }
);

export const LOOKS: Look[] = [
  {
    id: "watercolour", label: "Watercolour", file: "watercolour.yaml", dir: "watercolour",
    blurb: "Lower Manhattan in washes on paper, lit by the sun at any hour of a midsummer day.",
    paper: "#f6efe0", ink: "#3a2a33", mute: "#6f5f68", rule: "#d8cbb2", wash: "#e7dabf", scheme: "light",
    acc: ["#b8623a", "#806e98", "#4f7f9f", "#688c52"], key: "#5d4a7e", str: "#9c4f2c", num: "#3f6f8f",
    plan: { water: "#7fa8c4", land: "#d8cbb2", fig: ["#3a2a33", "#dca447", "#cf7f55", "#806e98"] },
    demo: { center: [-74.0128, 40.7075], zoom: 15, pitch: 58, bearing: 10 },
    excerpt: [
      "# watercolour.yaml", "type: map", "id: watercolour", "config:",
      "  center: [-74.0145, 40.7045]", "  zoom: 15.7", "  pitch: 72", "  bearing: 10",
      "state:", "  hour: { default: \"10:00\" }",
      "parameters:", "  hour: { type: time, values: [\"06:00\", \"07:00\", …, \"20:00\"] }",
      "light:", "  sun: { date: 2026-06-21, time: \"{hour}\", timezone: America/New_York }",
      "lighting:", "  shadows: { color: \"#5d4a7e\", opacity: 0.38 }",
      "layers:",
      "  - id: water", "    type: fill", "    source-layer: water", "    paint: { fill-color: \"#a9c6d3\" }",
      "    effect: { type: watercolour-wash }",
      "  - id: buildings", "    type: fill-extrusion", "    source-layer: building",
      "    paint:", "      fill-extrusion-color: \"#d8b07a\"", "      fill-extrusion-height: [\"get\", \"render_height\"]",
      "    effect:", "      type: watercolour-facade", "      ochre: \"#dca447\"", "      mauve: \"#806e98\"", "      window: \"#f2c14e\"",
      "screen:", "  - type: watercolour-paper", "  - type: grain",
    ],
    knobs: [
      { id: "pitch", line: 6, text: "72", values: ["72", "0", "45", "58"], kind: "camera", key: "pitch" },
      { id: "hour", line: 9, text: "\"10:00\"", values: ["\"10:00\"", "\"14:00\"", "\"18:00\"", "\"20:00\"", "\"06:00\""], kind: "state", key: "hour" },
      { id: "ochre", line: 30, text: "\"#dca447\"", values: ["\"#dca447\"", "\"#c94f3a\"", "\"#6f8f5a\"", "\"#4f7f9f\""], kind: "effect", layer: "buildings", key: "ochre" },
    ],
  },
  {
    id: "kodachrome", label: "Kodachrome", file: "night-kodachrome.yaml", dir: "night",
    blurb: "The city at night in deep blue, with warm windows and red light trails.",
    paper: "#030716", ink: "#ffd9a0", mute: "#8ea2d8", rule: "#15296a", wash: "#0d1630", scheme: "dark",
    acc: ["#ff7a3a", "#ffbe5c", "#9fd0ff", "#ff2a12"], key: "#9fd0ff", str: "#ffbe5c", num: "#ff7a3a",
    plan: { water: "#13204a", land: "#15296a", fig: ["#3c5a9e", "#ffbe5c", "#ff7a3a", "#9fd0ff"] },
    demo: { center: [-74.0122, 40.7085], zoom: 16, pitch: 58, bearing: 30 },
    excerpt: [
      "# night-kodachrome.yaml", "type: map", "id: night-kodachrome", "config:",
      "  center: [-74.0125, 40.7065]", "  zoom: 15.8", "  pitch: 60", "  bearing: 30",
      "light:", "  position: [1.15, 190, 30]", "  color: \"#9db8ff\"",
      "layers:",
      "  - id: avenues-glow", "    type: line", "    source-layer: transportation",
      "    paint: { line-color: \"#ff7a3a\", line-blur: 8 }",
      "    effect:", "      type: night-streaks", "      head: \"#ffd9a0\"", "      tail: \"#ff2a12\"", "      speed: 6",
      "  - id: buildings", "    type: fill-extrusion", "    source-layer: building",
      "    paint: { fill-extrusion-color: \"#0d1630\" }",
      "    effect:", "      type: night-windows", "      window: \"#ffbe5c\"", "      lit: 0.2", "      floor: 3.4",
      "screen:", "  - { type: night-film, halation: \"#ff5a2a\" }", "  - type: grain", "  - type: vignette",
    ],
  },
  {
    id: "metropolis", label: "Metropolis", file: "night.yaml", dir: "night",
    blurb: "The same night and the same shader file as a black-and-white film still.",
    paper: "#060606", ink: "#f2efe8", mute: "#9a9a9a", rule: "#3a3a3a", wash: "#161616", scheme: "dark",
    acc: ["#ffffff", "#d8d8d8", "#9a9a9a", "#5a5a5a"], key: "#ffffff", str: "#d8d8d8", num: "#9a9a9a",
    plan: { water: "#262626", land: "#3a3a3a", fig: ["#9a9a9a", "#f2efe8", "#d8d8d8", "#5a5a5a"] },
    demo: { center: [-74.0122, 40.7085], zoom: 16, pitch: 58, bearing: 30 },
    excerpt: [
      "# night.yaml", "type: map", "id: night", "config:",
      "  center: [-74.0125, 40.7065]", "  zoom: 15.8", "  pitch: 60", "  bearing: 30",
      "layers:",
      "  - id: avenues-glow", "    type: line", "    paint: { line-color: \"#d8d8d8\" }", "    effect: { type: night-streaks }",
      "  - id: buildings", "    type: fill-extrusion", "    paint: { fill-extrusion-color: \"#161616\" }", "    effect: { type: night-windows }",
      "screen:", "  - { type: night-film, mono: 1 }", "  - type: grain", "  - type: vignette",
    ],
  },
];

export const lookById = (id: string): Look => LOOKS.find((l) => l.id === id) ?? LOOKS[0]!;

/** The look's tokens as inline CSS custom properties, to scope a section to it. */
export function lookVars(l: Look): string {
  return `--paper:${l.paper};--ink:${l.ink};--mute:${l.mute};--rule:${l.rule};--wash:${l.wash};` +
    l.acc.map((c, i) => `--a${i + 1}:${c}`).join(";") + `;--y-key:${l.key};--y-str:${l.str};--y-num:${l.num};color-scheme:${l.scheme}`;
}
