---
"@maplibre-yaml/core": minor
---

`resolveBasemap` now reads a basemap URL through a `Transport`'s `fetchJson`: pass any object with `fetchJson(url, { maxBytes })` (the new exported `BasemapTransport` type), or a whole `Transport`, as its second argument, and a build's cache, offline mirror or the CLI's transport plugs in with the same shape the readers use. The style is asked for whole (`maxBytes: Infinity`), as before. The function form, `resolveBasemap(url, (url) => style)`, and its type `BasemapFetcher` still work and are deprecated from 0.13.0: the alias is kept through 0.13.x and removed in 0.14.0. With no second argument nothing changes: one plain `fetch`, with the same error words.
