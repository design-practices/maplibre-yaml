/**
 * @file The effect contract's inputs, as data (docs part)
 * @module @maplibre-yaml/effects/contract-inputs-doc
 * @experimental
 */

import { BUILT_KINDS, CONTRACT_INPUTS, CONTRACT_STRUCT_INPUTS, CONTRACT_STRUCT_NEUTRALS, neutralFor } from "./contract-inputs";
import type { BuiltKind, EffectInputName } from "./contract-inputs";

// What every `i.*` input means: its units, its coordinate frame, and on each
// kind of geometry the contract covers (R6) what the input reads and its
// neutral value — the value it reads where the kind cannot supply it. The
// built kinds (extrusion walls and roofs, fills, lines, the whole frame) take their neutral
// values from the runtime part (contract-inputs.ts), so the two cannot
// disagree; the pending kinds carry the intended contract, which the plan
// that builds each kind implements.
//
// This module is prose, so it is its own subpath
// (`@maplibre-yaml/effects/contract-inputs-doc`) and no main entry reaches
// it: the tests and the docs generator read it, a page never loads it
// (tests/size-budgets.test.ts checks). Its comments are `//` so the
// published declarations stay small (the .d.ts budget).

// Every kind of geometry the contract covers (R6), the built ones (BuiltKind) first.
export type ContractKind =
  | "wall"
  | "roof"
  | "fill"
  | "line"
  | "frame"
  | "tiles"
  | "model"
  | "circle"
  | "symbol"
  | "heatmap"
  | "raster"
  | "hillshade";

// One kind: its name in the guide, the MapLibre layer type it draws (null if none), built or pending.
export interface ContractKindDoc {
  id: ContractKind;
  label: string;
  layerType: string | null;
  status: "built" | "pending";
}

// The kinds, in the order the guide lists them. A 3D Tiles mesh is a document
// `3d-tiles` layer, which @maplibre-yaml/3d-tiles draws in a MapLibre custom
// layer (its `layerType` names the document's type, not MapLibre's "custom").
export const CONTRACT_KINDS: readonly ContractKindDoc[] = [
  { id: "wall", label: "Extrusion walls", layerType: "fill-extrusion", status: "built" },
  { id: "roof", label: "Extrusion roofs", layerType: "fill-extrusion", status: "built" },
  { id: "fill", label: "Fills", layerType: "fill", status: "built" },
  { id: "line", label: "Lines", layerType: "line", status: "built" },
  { id: "frame", label: "The whole frame (screen passes)", layerType: null, status: "built" },
  { id: "tiles", label: "3D Tiles meshes", layerType: "3d-tiles", status: "built" },
  { id: "model", label: "glTF models", layerType: null, status: "pending" },
  { id: "circle", label: "Circles", layerType: "circle", status: "pending" },
  { id: "symbol", label: "Symbols (icons and text)", layerType: "symbol", status: "pending" },
  { id: "heatmap", label: "Heatmaps", layerType: "heatmap", status: "pending" },
  { id: "raster", label: "Rasters", layerType: "raster", status: "pending" },
  { id: "hillshade", label: "Hillshade", layerType: "hillshade", status: "pending" },
];

// One input on one kind. `reads` is "neutral" when the kind always reads the
// neutral value (it has nothing more specific to supply) and "supplied" when
// it writes the input from its geometry or the scene. `neutral` is a GLSL
// literal of the input's type (for attr and has, of each member's type).
export interface InputKindDoc {
  reads: "supplied" | "neutral";
  meaning: string;
  neutral: string;
}

// One `i.*` input: its name, its GLSL type (EffectAttributes / EffectPresence
// for attr / has), units, coordinate frame ("—" for none) and per-kind docs.
export interface InputDoc {
  name: string;
  type: string;
  units: string;
  frame: string;
  summary: string;
  kinds: Record<ContractKind, InputKindDoc>;
}

type Cell = { reads: "supplied" | "neutral"; meaning: string; neutral?: string };
const S = (meaning: string): Cell => ({ reads: "supplied", meaning });
const N = (meaning: string, neutral?: string): Cell => ({ reads: "neutral", meaning, ...(neutral ? { neutral } : {}) });

interface Draft {
  units: string;
  frame: string;
  summary: string;
  /** The pending kinds' neutral value, unless a cell names its own (`attr`/`has`: their members'). */
  neutral?: string;
  kinds: Record<ContractKind, Cell>;
}

// Shared wording.
const SCENE = "the scene's value, the same for every kind";
const FLAT = "drawn flat on the ground";
const NO_FACE = "no face to measure";
const FRAME_LAYER = "a screen pass has no layer geometry: layer inputs read their neutral values";
const FRAME_SCENE = "the screen layer uploads no light or camera yet: the neutral value";
const FRAME_ONLY = "only the whole frame has a drawn frame to read";

const DRAFTS: Record<EffectInputName, Draft> = {
  uv: {
    units: "0..1",
    frame: "the drawn face: u along it, v up a wall or across a line's stroke",
    summary: "The position across the drawn face (a wall, a roof, a line's stroke).",
    neutral: "vec2(0.5)",
    kinds: {
      wall: S("(along the whole wall, up the wall), continuous across tile seams"),
      roof: N(`a roof has ${NO_FACE} in this sense: the face's centre`),
      fill: N(`a fill has ${NO_FACE} in this sense: the face's centre`),
      line: S("(along the segment, across the stroke): v is 0 on the stroke's left edge and 1 on its right"),
      frame: N(FRAME_LAYER),
      model: N("a model's surfaces are not walls or roofs (its texture coordinates are not the contract's uv)"),
      tiles: N("a 3D Tiles mesh has no walls or roofs (its texture coordinates are not the contract's uv), so hatching and outlines that read uv draw flat: the face's centre"),
      circle: S("the position across the circle's bounding square, (0.5, 0.5) at its centre"),
      symbol: S("the position across the icon's or glyph's quad"),
      heatmap: N(`a heatmap has ${NO_FACE}`),
      raster: N(`a raster has ${NO_FACE}`),
      hillshade: N(`a hillshade has ${NO_FACE}`),
    },
  },
  faceSize: {
    units: "metres",
    frame: "the drawn face: x along it, y up a wall or across a line's stroke",
    summary: "The drawn face's size in metres, as drawn.",
    neutral: "vec2(0.0)",
    kinds: {
      wall: S("(the whole wall's length, its height), as drawn (heightScale applied)"),
      roof: N(`a roof has ${NO_FACE} in this sense`),
      fill: N(`a fill has ${NO_FACE} in this sense`),
      line: S("(the segment's length, the stroke's width), on the ground"),
      frame: N(FRAME_LAYER),
      model: N(`a model has ${NO_FACE} in this sense`),
      tiles: N(`a 3D Tiles mesh has ${NO_FACE} in this sense`),
      circle: S("(the circle's diameter, its diameter), on the ground at this zoom"),
      symbol: N("a symbol is sized in pixels, not on the ground"),
      heatmap: N(`a heatmap has ${NO_FACE}`),
      raster: N(`a raster has ${NO_FACE}`),
      hillshade: N(`a hillshade has ${NO_FACE}`),
    },
  },
  normal: {
    units: "unit vector",
    frame: "x east, y north, z up",
    summary: "The surface's outward unit normal.",
    neutral: "vec3(0.0, 0.0, 1.0)",
    kinds: {
      wall: S("the wall's outward normal (horizontal)"),
      roof: N("a roof is flat: straight up"),
      fill: N(`a fill is ${FLAT}: straight up`),
      line: N(`a line is ${FLAT}: straight up`),
      frame: N(FRAME_LAYER),
      model: S("the mesh's normal, turned into the map's east/north/up frame"),
      tiles: S("the mesh's normal, turned into the map's east/north/up frame; a mesh without normals (Google's photorealistic tiles) reads each triangle's faceted normal"),
      circle: N(`a circle is ${FLAT}: straight up`),
      symbol: N("a symbol has no surface normal: straight up"),
      heatmap: N(`a heatmap is ${FLAT}: straight up`),
      raster: N(`a raster is ${FLAT}: straight up`),
      hillshade: S("the terrain's surface normal, from the DEM"),
    },
  },
  diffuse: {
    units: "0..~1.2",
    frame: "two fixed lights in a north-up world (Tangram's crosshatch lights), whatever the map's light",
    summary: "The library's lighting: two fixed lights on the surface's normal.",
    neutral: "0.9196919",
    kinds: {
      wall: S("the two fixed lights on the wall's normal"),
      roof: N("the two fixed lights on an upward face"),
      fill: N("the two fixed lights on an upward face"),
      line: N("the two fixed lights on an upward face"),
      frame: N(FRAME_LAYER),
      model: S("the two fixed lights on the mesh's normal"),
      tiles: S("the two fixed lights on the mesh's normal"),
      circle: N("the two fixed lights on an upward face"),
      symbol: N("the two fixed lights on an upward face"),
      heatmap: N("the two fixed lights on an upward face"),
      raster: N("the two fixed lights on an upward face"),
      hillshade: S("the two fixed lights on the terrain's normal"),
    },
  },
  height: {
    units: "metres",
    frame: "above the ground, as drawn",
    summary: "The fragment's height above the ground, as drawn (heightScale applied).",
    neutral: "0.0",
    kinds: {
      wall: S("from the wall's base to its top, above the ground"),
      roof: S("the roof's height"),
      fill: N(`a fill is ${FLAT}`),
      line: N(`a line is ${FLAT}`),
      frame: N(FRAME_LAYER),
      model: S("the mesh's height above the ground"),
      tiles: S("world.z: the mesh's height above the map's ground plane, as the layer's ground: sets it"),
      circle: N(`a circle is ${FLAT}`),
      symbol: N(`a symbol is placed on the ground`),
      heatmap: N(`a heatmap is ${FLAT}`),
      raster: N(`a raster is ${FLAT}`),
      hillshade: N(`a hillshade is ${FLAT} (its relief is in normal, not height)`),
    },
  },
  isRoof: {
    units: "boolean",
    frame: "—",
    summary: "True on an upward-facing surface.",
    neutral: "true",
    kinds: {
      wall: N("a wall faces sideways"),
      roof: N("a roof faces up"),
      fill: N(`a fill is ${FLAT}, facing up`),
      line: N(`a line is ${FLAT}, facing up`),
      frame: N(FRAME_LAYER),
      model: S("true where the mesh's surface faces up"),
      tiles: S("true where the mesh's surface faces up (normal.z > 0.7: on photogrammetry every flat patch, roads included)"),
      circle: N(`a circle is ${FLAT}, facing up`),
      symbol: N("a symbol is a flat layer, as fills are"),
      heatmap: N(`a heatmap is ${FLAT}, facing up`),
      raster: N(`a raster is ${FLAT}, facing up`),
      hillshade: N(`a hillshade is ${FLAT}, facing up`),
    },
  },
  screen: {
    units: "device pixels",
    frame: "the drawing buffer, origin bottom left, y up",
    summary: "gl_FragCoord.xy. Read only when the effect's source mentions `.screen` (else (0, 0)).",
    neutral: "vec2(0.0)",
    kinds: {
      ...allKinds(S("gl_FragCoord.xy, when the effect reads it")),
      frame: S("the pixel on the frame's grid, always: gl_FragCoord.xy (past DPR 2 on the DPR 2 grid), counting blocks under a block pass"),
    },
  },
  time: {
    units: "seconds",
    frame: "since attach",
    summary: "Seconds of animation, for an `animated` effect; 0 otherwise, frozen under reduced motion.",
    neutral: "0.0",
    kinds: allKinds(S(`seconds of animation: ${SCENE}`)),
  },
  world: {
    units: "metres",
    frame: "from the effect's anchor: x east, y north, z up",
    summary: "The fragment's position in metres from the effect's anchor.",
    neutral: "vec3(0.0)",
    kinds: {
      wall: S("the fragment's position"),
      roof: S("the fragment's position"),
      fill: S("the fragment's position on the ground (z 0)"),
      line: S("the fragment's position on the ground (z 0)"),
      frame: N(FRAME_LAYER),
      model: S("the fragment's position"),
      tiles: S("the fragment's position, from the tileset's centre (fixed when it loads; a planet-spanning tileset's, such as Google's: the map's centre when the effect attached)"),
      circle: S("the fragment's position on the ground (z 0)"),
      symbol: S("the symbol's anchor on the ground (z 0)"),
      heatmap: S("the fragment's position on the ground (z 0)"),
      raster: S("the fragment's position on the ground (z 0)"),
      hillshade: S("the fragment's position on the ground (z 0)"),
    },
  },
  sun: {
    units: "unit vector",
    frame: "toward the map's light: x east, y north, z up",
    summary: "The map's live light (`map.getLight()`); z < 0 is a sun below the horizon.",
    neutral: "vec3(0.0, 0.0, 1.0)",
    kinds: { ...allKinds(S(`the map's light: ${SCENE}`)), frame: N(FRAME_SCENE) },
  },
  lit: {
    units: "0..1",
    frame: "—",
    summary: "max(dot(normal, sun), 0): the map's light on the surface.",
    neutral: "1.0",
    kinds: {
      ...allKinds(S("max(dot(normal, sun), 0)")),
      roof: S("max(sun.z, 0) (the normal is straight up)"),
      fill: S("max(sun.z, 0) (the normal is straight up)"),
      line: S("max(sun.z, 0) (the normal is straight up)"),
      frame: N(`${FRAME_SCENE} (max(sun.z, 0) of the neutral sun)`),
    },
  },
  feature: {
    units: "[0, 1)",
    frame: "—",
    summary: "A per-feature hash, the same on every piece of a feature split by tile seams.",
    neutral: "0.0",
    kinds: {
      wall: S("the building's hash (its promoteId, else its footprint), when the effect reads the feature table"),
      roof: S("the building's hash (its promoteId, else its footprint), when the effect reads the feature table"),
      fill: S("the feature's hash (its promoteId, else its properties), when the effect reads the feature table"),
      line: S("the feature's hash (its promoteId, else its properties)"),
      frame: N(FRAME_LAYER),
      model: S("the hash of the feature that placed the model; 0 for a model placed without one"),
      tiles: S("the hash of the feature's properties (its batch table or property table row), the same in every tile and level of detail that carries them; a tileset with feature IDs but no properties: the ID's hash, per tile; 0 without feature IDs (Google's)"),
      circle: S("the feature's hash (its promoteId, else its properties)"),
      symbol: S("the feature's hash (its promoteId, else its properties)"),
      heatmap: N("a heatmap's colour pass draws a density, not features"),
      raster: N("a raster has no features"),
      hillshade: N("a hillshade has no features"),
    },
  },
  camera: {
    units: "metres",
    frame: "world's frame: from the effect's anchor, x east, y north, z up",
    summary: "The camera's position.",
    neutral: "vec3(0.0)",
    kinds: { ...allKinds(S(`the camera's position: ${SCENE}`)), frame: N(FRAME_SCENE) },
  },
  edge: {
    units: "metres",
    frame: "on the face, to its outline",
    summary: "Metres to the nearest true roof edge (never a tile's clip edge).",
    neutral: "1024.0",
    kinds: {
      wall: N("a wall carries no edge distance (0, which reads as on an edge)"),
      roof: S("metres to the nearest true roof edge; 1024 far from every edge"),
      fill: N("a fill's tiles carry no edge distances: far from any edge"),
      line: N("a line carries no edge distance: far from any edge"),
      frame: N(FRAME_LAYER),
      model: N("a model carries no edge distances: far from any edge"),
      tiles: N("a 3D Tiles mesh carries no edge distances: far from any edge"),
      circle: N("a circle carries no edge distance: far from any edge"),
      symbol: N("a symbol carries no edge distance: far from any edge"),
      heatmap: N("a heatmap has no edges: far from any edge"),
      raster: N("a raster has no edges: far from any edge"),
      hillshade: N("a hillshade has no edges: far from any edge"),
    },
  },
  along: {
    units: "metres",
    frame: "along the line, continuous across tile seams",
    summary: "Lines: metres along the line. Elsewhere 0.",
    neutral: "0.0",
    kinds: onlyLines(S("metres along the line, continuous across tile seams")),
  },
  across: {
    units: "-1..1",
    frame: "across the stroke: -1 on the right of the line's direction, +1 on its left",
    summary: "Lines: the position across the stroke. Elsewhere 0.",
    neutral: "0.0",
    kinds: onlyLines(S("-1 on the right of the line's direction .. +1 on its left")),
  },
  width: {
    units: "CSS pixels",
    frame: "—",
    summary: "Lines: the stroke's width. Elsewhere 0.",
    neutral: "0.0",
    kinds: onlyLines(S("the stroke's width, CSS pixels")),
  },
  block: {
    units: "drawing-buffer pixels per picture pixel",
    frame: "—",
    summary: "A pixelate screen pass's block at this frame's zoom; 1 without one.",
    neutral: "1.0",
    kinds: allKinds(S(`the pixelate pass's block, else 1: ${SCENE}`)),
  },
  color: {
    units: "premultiplied RGBA, 0..1",
    frame: "—",
    summary: "The whole frame: the frame drawn so far at this pixel (on a block grid, at the block's centre pixel).",
    neutral: "vec4(0.0)",
    kinds: { ...allKinds(N(FRAME_ONLY)), frame: S("the frame MapLibre (and the passes before) drew, at this pixel or block") },
  },
  frameUv: {
    units: "0..1",
    frame: "the drawing buffer, origin bottom left, y up",
    summary: "The whole frame: where `color` was read, 0..1 across the frame (for `fx_frame` and `fx_glow`).",
    neutral: "vec2(0.5)",
    kinds: { ...allKinds(N(FRAME_ONLY)), frame: S("this pixel's position across the frame; on a block grid, its block's centre pixel's") },
  },
  frameSize: {
    units: "device pixels (blocks under a block pass)",
    frame: "—",
    summary: "The whole frame: its size on the grid `screen` counts; one pixel in frameUv is 1.0 / frameSize.",
    neutral: "vec2(1.0)",
    kinds: { ...allKinds(N(FRAME_ONLY)), frame: S("the frame's size (past DPR 2 the DPR 2 size), counting blocks under a block pass") },
  },
  attr: {
    units: "each attribute's own, as the document binds it",
    frame: "—",
    summary: "The declared attributes (only for an effect with `attributes`): `i.attr.<name>`.",
    kinds: {
      wall: S("the building's bound values"),
      roof: S("the building's bound values"),
      fill: S("the feature's bound values"),
      line: S("the feature's bound values"),
      frame: N(FRAME_LAYER),
      model: S("the bound values of the feature that placed the model"),
      tiles: N("a tileset's features are not bound by style expressions"),
      circle: S("the feature's bound values"),
      symbol: S("the feature's bound values"),
      heatmap: N("a heatmap's colour pass draws a density, not features"),
      raster: N("a raster has no features"),
      hillshade: N("a hillshade has no features"),
    },
  },
  has: {
    units: "boolean per attribute",
    frame: "—",
    summary: "Per declared attribute: does this feature have a value? (only for an effect with `attributes`)",
    kinds: {
      wall: S("whether the building has a value"),
      roof: S("whether the building has a value"),
      fill: S("whether the feature has a value"),
      line: S("whether the feature has a value"),
      frame: N(FRAME_LAYER),
      model: S("whether the feature that placed the model has a value"),
      tiles: N("a tileset's features are not bound by style expressions"),
      circle: S("whether the feature has a value"),
      symbol: S("whether the feature has a value"),
      heatmap: N("a heatmap's colour pass draws a density, not features"),
      raster: N("a raster has no features"),
      hillshade: N("a hillshade has no features"),
    },
  },
};

function allKinds(cell: Cell): Record<ContractKind, Cell> {
  return Object.fromEntries(CONTRACT_KINDS.map((k) => [k.id, cell])) as Record<ContractKind, Cell>;
}

function onlyLines(line: Cell): Record<ContractKind, Cell> {
  return { ...allKinds(N("not a line")), line };
}

/** A struct input's member neutrals, as the guide shows them (one GLSL literal per member type). */
function memberNeutrals(neutral: Readonly<Record<string, string>>): string {
  return Object.entries(neutral)
    .map(([type, value]) => `${value} (${type})`)
    .join(", ");
}

const BUILT = new Set<string>(BUILT_KINDS);

// Every input, in struct order (attr and has last), with its doc on every
// kind. The built kinds' neutral values are the runtime part's.
export const EFFECT_INPUT_DOCS: readonly InputDoc[] = [
  ...CONTRACT_INPUTS.map(([type, name]) => {
    const d = DRAFTS[name];
    const kinds = Object.fromEntries(
      CONTRACT_KINDS.map(({ id }) => {
        const c = d.kinds[id];
        const neutral = BUILT.has(id) ? neutralFor(name, id as BuiltKind) : (c.neutral ?? d.neutral ?? "");
        return [id, { reads: c.reads, meaning: c.meaning, neutral }];
      })
    ) as Record<ContractKind, InputKindDoc>;
    return { name, type, units: d.units, frame: d.frame, summary: d.summary, kinds };
  }),
  ...CONTRACT_STRUCT_INPUTS.map(([type, name]) => {
    const d = DRAFTS[name];
    const neutral = memberNeutrals(CONTRACT_STRUCT_NEUTRALS[name]);
    const kinds = Object.fromEntries(
      CONTRACT_KINDS.map(({ id }) => [id, { reads: d.kinds[id].reads, meaning: d.kinds[id].meaning, neutral }])
    ) as Record<ContractKind, InputKindDoc>;
    return { name, type, units: d.units, frame: d.frame, summary: d.summary, kinds };
  }),
];
