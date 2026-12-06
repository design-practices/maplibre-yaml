// The fixture's core-code chunk: ordinary imports of an entry-owned module and of its own.
import named, { Thing, bump } from "./shared";
import { own } from "./chunk-only";

export const make = (): Thing => new Thing();
export const tick = (): number => bump();
export const viaDefault = (): string => named();
export { own };
