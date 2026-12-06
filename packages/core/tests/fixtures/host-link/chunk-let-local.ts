// Uses a let exported as `export { hidden }`: the build must refuse it.
import { hidden } from "./shared";

export const read = (): number => hidden;
