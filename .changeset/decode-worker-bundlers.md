---
"@maplibre-yaml/core": patch
---

FlatGeobuf and GeoParquet files are now decoded in the background worker in apps that bundle the npm package. Under a Vite production build (and webpack 5) the worker never started and every file was decoded on the page, freezing it while large files loaded, with no sign of it: the worker imported the app's rebundled reader chunk, which pulls in the app's entry (Vite's modulepreload polyfill touches `document`), and webpack rewrites `import.meta.url` to a `file:` URL. The npm build's readers now hand the worker the package's self-contained `dist/chunks/<reader>.js`, named with `new URL(…, import.meta.url)` so bundlers emit it (falling back to the reader's own chunk, which is what Vite's dev server serves), and when a worker can't start the console says so once per format, with the reason, instead of falling back silently.
