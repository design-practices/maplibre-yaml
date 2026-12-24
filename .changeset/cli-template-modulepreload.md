---
"@maplibre-yaml/cli": patch
---

The pages `mlym init --template basic` and `--template story` write now start maplibre-gl and the map's document downloading with the page: two optional lines under the import map, `<link rel="modulepreload">` for the import map's `maplibre-gl.mjs` and `<link rel="preload" as="fetch" crossorigin>` for `map.yaml` (or `story.yaml`). Without them the browser finds each file only after the one before it has arrived; with them a scaffolded page shows its map about two seconds sooner on a slow (Fast 3G) connection. Each line names exactly the address the page asks for later, so nothing downloads twice; delete both and the page works as before.
