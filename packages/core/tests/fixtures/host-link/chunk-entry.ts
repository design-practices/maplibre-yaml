// Imports the entry module itself: its exports are not published before its body runs.
import { bump } from "./entry";

export const tick = (): number => bump();
