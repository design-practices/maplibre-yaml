---
"@maplibre-yaml/core": patch
---

The published JSON schemas now mark a layer reference, `{ $ref: "#/layers/name" }`, as `deprecated`, and describe it as never resolving. Editors grey it out, and agents generating documents steer away from it. No document has had a `layers:` record to point at since `pages:` documents were removed in this release, because a map or story document's `layers:` is a list. Validation is unchanged: such an entry still gets one worded error at its `$ref` line telling you to write the layer inline, and to reuse one with a YAML anchor. A source reference, `{ $ref: "#/sources/name" }`, still resolves against the document's own `sources:` and is not marked.
