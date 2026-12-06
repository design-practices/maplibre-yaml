// The fixture's CDN entry: owns ./shared (and the barrel over it), reaches the chunk on demand.
import { Thing, bump, reassign } from "./shared";
import { bumpHidden } from "./barrel";

export { Thing, bump, reassign, bumpHidden };
export const loadChunk = () => import("./chunk");
