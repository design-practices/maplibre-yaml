// Uses a let export the module reassigns: the build must refuse it.
import { reassigned } from "./shared";

export const read = (): number => reassigned;
