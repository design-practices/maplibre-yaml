/**
 * @file The `sun` extension: `light.sun`'s solar code, filled on first use (ml-3mwb U3, KTD3)
 * @module @maplibre-yaml/core/sun/extension
 *
 * @description
 * A core-code chunk (`CORE_LOADERS.sun` in formats/decoders.ts,
 * `dist/chunks/sun.js` on the CDN). The parser loads it for a document with
 * `light.sun` (parser/extension-needs.ts) and fills the `sun` slot
 * (extension-slots.ts), so it is resident before first render and the
 * renderer resolves the light synchronously: no mis-lit first frame. The
 * entry carries only the zod shape and the hooks that read the slot.
 * Node, the npm root entry and the emitter import it as an ordinary module
 * (extensions-eager.ts, emitter/lower-light.ts).
 */

export { solarPosition, type SunAngles } from "./solar";
export { sunInstant, parseSunDate, parseSunTime, isTimeZone } from "./time";
export { resolveLight, fillSun, sunAngles, sunToLightPosition, lightToSunVector, type LightPosition, type ResolvedLight, type SunConfig } from "./light";
export { checkSun, sunProblems, type SunCheckError } from "./checks";
