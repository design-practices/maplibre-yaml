/**
 * A worker script inlined as a string by the build (scripts/worker-source.ts):
 * `import SOURCE from "./x?worker-source"` is `./x.ts` bundled into one
 * classic script, started from a `blob:` URL.
 */
declare module "*?worker-source" {
  const source: string;
  export default source;
}
