---
"@maplibre-yaml/core": patch
---

A number below an exclusive minimum now says so: `flow-max-age: 0`, `flow-size: 0` or a marker's `size: 0` reports "Value must be greater than 0" instead of "Value must be >= 0", which 0 satisfies. An exclusive maximum likewise says "less than"; inclusive bounds keep their `>=`/`<=` wording.
