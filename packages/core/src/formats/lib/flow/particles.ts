/*! @license Copyright 2025 Deltares. SPDX-License-Identifier: MIT. Adapted from @deltares/webgl-streamline-visualizer 5.2.0 (https://github.com/Deltares/webgl-streamline-visualizer). Full notice: THIRD_PARTY_NOTICES.md */
/**
 * @file The flow layer's programs, and how many particles it runs (flow and field layers U4)
 * @module @maplibre-yaml/core/formats/lib/flow/particles
 *
 * @description
 * Four programs, forked from Deltares' `GeographicStreamlineVisualiser`
 * (5.2.0) and fitted to this chunk's field sampler (textures.ts):
 *
 * - **propagate** (transform feedback, projected for its visibility test):
 *   each particle is `vec4(lon, lat, dir·s)` in radians, plus an age. It
 *   moves by a midpoint (RK2) step on the sphere — `lonlat_rate = v / (R cos φ)`
 *   — at `flow-speed × {@link PIXELS_PER_SECOND} × s` CSS pixels a second,
 *   turned into metres with the map's metres per pixel at the screen's
 *   centre. `s = (speed / max speed)^0.7` (the null.earth curve) is stored
 *   with the direction, so zero means "place me": a new particle, or one in
 *   a calm or missing cell. A particle respawns (spawn.ts) when it is older
 *   than `flow-max-age`, unplaced, or off screen on every world copy (a
 *   `projectTile` clip test); it stops at Mercator's ±85.05°.
 * - **particles** (projected): an instanced quad per particle per world
 *   copy, `flow-size` CSS pixels across, a round dot whose alpha is
 *   `MAX`-blended into the trail. It grows in over its first moments and
 *   shrinks out over its last 0.1 s (half its life, when that is shorter),
 *   as the fork's do; a still frame (`u_growth` ≤ 0) draws it full size.
 * - **fade** (screen space): multiplies the trail's alpha by the frame's
 *   fade, less half an 8-bit step (reverse-subtract blending against the
 *   constant colour; the fork's `FadeRenderer` subtracted).
 * - **composite** (projected, the field layer's mesh): the trail's alpha
 *   at each fragment, coloured by `flow-color` at the field's speed there
 *   and `flow-opacity`, premultiplied.
 *
 * **Count.** `flow-count` is the count for a 1280 × 800 CSS-pixel canvas
 * ({@link REFERENCE_AREA}); a canvas of another size runs it scaled by its
 * area, between 1 and {@link PARTICLE_CAP} ({@link particleCount}), so the
 * density on screen stays put as the map resizes.
 *
 * Particle state is plain float32 (no maplibre-gl import), and positions
 * map to Web Mercator inline in GLSL.
 */

import { GLSL_FIELD_SAMPLER } from "./textures";
import type { ProgramSource } from "./programs";

/** The canvas area `flow-count` is given for, CSS px². */
export const REFERENCE_AREA = 1280 * 800;
/** The most particles a flow layer runs, whatever the canvas. */
export const PARTICLE_CAP = 200_000;
/** How fast, in CSS pixels a second, a particle at the field's highest speed moves at `flow-speed: 1`. */
export const PIXELS_PER_SECOND = 100;

/** The particles to run for `flowCount` on a `width × height` CSS-pixel canvas (see the module notes). */
export function particleCount(flowCount: number, width: number, height: number): number {
  const area = Math.max(width, 0) * Math.max(height, 0);
  const n = Math.round((flowCount * area) / REFERENCE_AREA);
  return Math.min(Math.max(Number.isFinite(n) ? n : 1, 1), PARTICLE_CAP);
}

/** Radians, the sphere and Web Mercator, shared by the projected programs. */
const GLSL_GEO = `
const float FLOW_PI = 3.141592653589793;
const float FLOW_EARTH_RADIUS = 6371008.8;
const float FLOW_MAX_LATITUDE = 1.4844222297;
vec2 flow_to_mercator(vec2 p) {
  float lat = clamp(p.y, -FLOW_MAX_LATITUDE, FLOW_MAX_LATITUDE);
  return vec2(p.x / (2.0 * FLOW_PI) + 0.5, 0.5 - log(tan(0.25 * FLOW_PI + 0.5 * lat)) / (2.0 * FLOW_PI));
}
`;

const PROPAGATE_VERTEX = `${GLSL_FIELD_SAMPLER}${GLSL_GEO}
layout(location = 0) in vec4 a_particle;
layout(location = 1) in float a_age;
out vec4 v_particle;
out float v_age;
uniform highp sampler2D u_spawn_table;
uniform ivec2 u_spawn_size;
uniform uint u_seed;
uniform float u_speed_max;
uniform float u_metres_per_second;
uniform float u_dt;
uniform float u_max_age;
uniform int u_copy_min;
uniform int u_copy_max;
const int SPAWN_ATTEMPTS = 4;
uint flow_hash(uint x) {
  x ^= x >> 16u; x *= 0x7feb352du; x ^= x >> 15u; x *= 0x846ca68bu; x ^= x >> 16u;
  return x;
}
float flow_random(inout uint state) {
  state = flow_hash(state);
  return float(state >> 8u) / 16777216.0;
}
bool flow_spawn(inout uint state, out vec2 position) {
  position = vec2(0.0);
  ivec2 last = u_spawn_size - 1;
  for (int attempt = 0; attempt < SPAWN_ATTEMPTS; attempt++) {
    vec2 at = vec2(flow_random(state), flow_random(state)) * vec2(u_spawn_size) - 0.5;
    ivec2 base = clamp(ivec2(floor(at)), ivec2(0), max(last - 1, ivec2(0)));
    ivec2 next = min(base + 1, last);
    vec2 f = at - vec2(base);
    vec4 c00 = texelFetch(u_spawn_table, base, 0);
    vec4 c10 = texelFetch(u_spawn_table, ivec2(next.x, base.y), 0);
    vec4 c01 = texelFetch(u_spawn_table, ivec2(base.x, next.y), 0);
    vec4 c11 = texelFetch(u_spawn_table, next, 0);
    float acceptance = min(min(c00.w, c10.w), min(c01.w, c11.w));
    if (acceptance == 0.0 || flow_random(state) >= acceptance) continue;
    vec3 x = mix(mix(c00.xyz, c10.xyz, f.x), mix(c01.xyz, c11.xyz, f.x), f.y);
    if (length(x) < 1e-6) continue;
    x = normalize(x);
    position = vec2(atan(x.y, x.x), atan(x.z, length(x.xy)));
    return true;
  }
  return false;
}
vec2 flow_velocity(vec2 p) {
  vec2 lnglat = degrees(p);
  float west = u_field_geo.x - 0.5 * u_field_geo.z;
  lnglat.x = west + mod(lnglat.x - west, 360.0);
  vec2 uv;
  if (!flow_field_sample(lnglat, uv)) return vec2(0.0);
  float speed = length(uv);
  if (speed == 0.0 || u_speed_max <= 0.0) return vec2(0.0);
  return uv / speed * pow(min(speed / u_speed_max, 1.0), 0.7);
}
vec2 flow_rate(vec2 p, vec2 v) {
  return vec2(v.x / (FLOW_EARTH_RADIUS * cos(p.y)), v.y / FLOW_EARTH_RADIUS) * u_metres_per_second;
}
vec2 flow_step(vec2 p, vec2 v) {
  vec2 mid = p + flow_rate(p, v) * (0.5 * u_dt);
  vec2 vm = flow_velocity(mid);
  if (vm == vec2(0.0)) vm = v;
  vec2 q = p + flow_rate(mid, vm) * u_dt;
  q.x -= 2.0 * FLOW_PI * floor((q.x + FLOW_PI) / (2.0 * FLOW_PI));
  return q;
}
bool flow_on_screen(vec4 c) {
#ifdef GLOBE
  return c.w > 0.0 && all(lessThanEqual(abs(c.xyz), vec3(c.w)));
#else
  return c.w > 0.0 && all(lessThanEqual(abs(c.xy), vec2(c.w)));
#endif
}
bool flow_visible(vec2 p) {
  vec2 m = flow_to_mercator(p);
  for (int k = u_copy_min; k <= u_copy_max; k++) {
    if (flow_on_screen(projectTile(m + vec2(float(k), 0.0)))) return true;
  }
  return false;
}
void main() {
  uint state = flow_hash(uint(gl_VertexID) ^ flow_hash(u_seed));
  vec2 p = a_particle.xy;
  vec2 v = a_particle.zw;
  bool respawn = true;
  float age = 0.0;
  if (a_age > u_max_age) {
    age = 0.0;
  } else if (v == vec2(0.0)) {
    age = flow_random(state) * u_max_age;
  } else if (!flow_visible(p)) {
    age = 0.0;
  } else {
    respawn = false;
    p = flow_step(p, v);
    age = a_age + u_dt;
  }
  bool placed = respawn ? flow_spawn(state, p) : true;
  vec2 next = vec2(0.0);
  if (placed && abs(p.y) <= FLOW_MAX_LATITUDE) next = flow_velocity(p);
  v_particle = vec4(p, next);
  v_age = age;
}`;

const PROPAGATE_FRAGMENT = "out vec4 fragColor;\nvoid main() { fragColor = vec4(0.0); }";

const PARTICLE_VERTEX = `${GLSL_GEO}
layout(location = 0) in vec4 a_particle;
layout(location = 1) in float a_age;
uniform vec2 u_viewport;
uniform float u_size;
uniform float u_world_offset;
uniform float u_max_age;
uniform float u_growth;
out vec2 v_corner;
float flow_size(float age) {
  if (u_growth <= 0.0) return u_size; // still mode: full size, no grow-in or shrink-out
  float shrink = min(0.1, 0.5 * u_max_age);
  float start = u_max_age - shrink;
  if (age > start) return min(max(start, 0.0) * u_growth, 1.0) * max(1.0 - (age - start) / shrink, 0.0) * u_size;
  return min(age * u_growth, 1.0) * u_size;
}
void main() {
  vec2 corner = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1)) * 2.0 - 1.0;
  v_corner = corner;
  if (a_particle.z == 0.0 && a_particle.w == 0.0) {
    gl_Position = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }
  vec4 c = projectTile(flow_to_mercator(a_particle.xy) + vec2(u_world_offset, 0.0));
  gl_Position = c + vec4(corner * flow_size(a_age) * 2.0 / u_viewport * c.w, 0.0, 0.0);
}`;

const PARTICLE_FRAGMENT = `uniform float u_size;
in vec2 v_corner;
out vec4 fragColor;
void main() {
  float a = clamp((1.0 - length(v_corner)) * max(u_size, 0.5) + 0.5, 0.0, 1.0);
  fragColor = vec4(0.0, 0.0, 0.0, a);
}`;

const FADE_VERTEX = `void main() {
  gl_Position = vec4(float((gl_VertexID & 1) << 2) - 1.0, float((gl_VertexID & 2) << 1) - 1.0, 0.0, 1.0);
}`;

const FADE_FRAGMENT = "uniform float u_fade;\nout vec4 fragColor;\nvoid main() { fragColor = vec4(0.0, 0.0, 0.0, u_fade); }";

const COMPOSITE_FRAGMENT = `${GLSL_FIELD_SAMPLER}
uniform highp sampler2D u_trail;
uniform vec2 u_ramp_domain;
uniform float u_opacity;
in vec2 v_lnglat;
out vec4 fragColor;
void main() {
  float trail = texelFetch(u_trail, ivec2(gl_FragCoord.xy), 0).a;
  if (trail <= 0.0) discard;
  vec2 uv;
  float speed = flow_field_sample(v_lnglat, uv) ? length(uv) : 0.0;
  vec4 color = flow_ramp(speed, u_ramp_domain);
  float alpha = color.a * trail * u_opacity;
  fragColor = vec4(color.rgb * alpha, alpha);
}`;

/** The flow layer's programs; the composite's vertex shader is the field layer's mesh shader. */
export function flowPrograms(meshVertex: string): Record<string, ProgramSource> {
  return {
    propagate: { vertex: PROPAGATE_VERTEX, fragment: PROPAGATE_FRAGMENT, feedback: { varyings: ["v_particle", "v_age"], mode: "separate" } },
    particles: { vertex: PARTICLE_VERTEX, fragment: PARTICLE_FRAGMENT },
    fade: { vertex: FADE_VERTEX, fragment: FADE_FRAGMENT, projected: false },
    composite: { vertex: meshVertex, fragment: COMPOSITE_FRAGMENT },
  };
}
