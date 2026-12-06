// Uses a reassigned let through the barrel's `export *`: the build must refuse it.
import { hidden } from "./barrel";

export const read = (): number => hidden;
