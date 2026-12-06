// The fixture's CDN entry: owns ./shared, reaches the chunk on demand.
import { Thing, bump, reassign } from "./shared";

export { Thing, bump, reassign };
export const loadChunk = () => import("./chunk");
