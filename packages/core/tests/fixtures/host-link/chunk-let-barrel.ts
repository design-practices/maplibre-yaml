// Uses a reassigned let through the barrel's renaming re-export: the build must refuse it.
import { viaBarrel } from "./barrel";

export const read = (): number => viaBarrel;
