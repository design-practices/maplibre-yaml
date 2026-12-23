---
"@maplibre-yaml/core": minor
"@maplibre-yaml/cli": minor
"@maplibre-yaml/astro": minor
---

The Protomaps basemap shorthand takes `key:` as the alternative to `pmtiles:`: `mapStyle: { key, flavor?, lang?, glyphs?, sprite? }` builds the same generated style on Protomaps' hosted tiles (`https://api.protomaps.com/tiles/v4.json?key=…`, the v4 tile schema), with flavors, labels in the page's language, the right-to-left plugin, the missing-icon placeholder and the basemap notices — in v1 and v2 documents, stories and `defaultMapStyle`. Exactly one of `key:` and `pmtiles:`: both is an error. The key can stay out of shared YAML: `<ml-map protomaps-key="…">` (each map's own, never an ancestor's) and `<ml-scrollytelling protomaps-key="…">` (passed on to the story's map, live), the `protomapsKey` property, the Astro components' `protomapsKey` prop and `mlym preview --protomaps-key` supply it and win over the document's; a document with neither then validates with a note (an empty `mapStyle: {}` stays an error), and on a page with no key the map draws on a plain background with a notice saying what to add. The hosted URL goes through `allowedOrigins` like any fetched URL, a refused key gets a notice saying what to check, and the key is never printed in a notice, error or warning. `mlym emit` writes `key=YOUR_PROTOMAPS_KEY` in place of the key, with a warning, unless `--include-key`.
