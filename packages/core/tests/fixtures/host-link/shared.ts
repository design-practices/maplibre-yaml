// The entry-owned module: a class, module state, and a string only its code carries.
export class Thing {
  readonly label = "host-link fixture: shared module code";
}

let count = 0;

/** Module state the entry and the chunk must share. */
export function bump(): number {
  return ++count;
}

export default function named(): string {
  return "default export";
}

export let reassigned = 1;

export function reassign(): void {
  reassigned++;
}

// A let exported by name rather than by declaration: the build must still see it.
let hidden = 1;

export function bumpHidden(): void {
  hidden++;
}

export { hidden };
