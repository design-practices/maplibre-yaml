---
"@maplibre-yaml/core": patch
---

The JSON Schemas (hosted under `/schema/`, printed by `mlym schema`) now say what the embedding page decides and the document can't. `click.emit` and `hover.emit` are described as inert unless the page sets `trust` (`<ml-map trust>`, Astro `trust`), and then arriving as `ml-map:emit` events. A popup's `str` says an `!html` (or `{ $html }`) value is escaped unless the page sets `allow-html`. A popup image says the page's `allowed-origins` can refuse it. The Protomaps `key:` says the page's `protomaps-key` wins over it and that `mlym emit` writes a placeholder unless `--include-key`. Each schema's root description sums this up. Before, an editor or an agent working from the schema alone could write `emit:` and ship a map that silently did nothing. The scrollytelling schema's description also names `<ml-scrollytelling src>`, not `<ml-map src>`, as the element that renders it.
