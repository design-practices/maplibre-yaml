---
"@maplibre-yaml/core": patch
---

MLT tiles with 64-bit integer columns draw on maplibre-gl 6.21 or later, which reads them as numbers; on older versions the one notice for such a source now also names that upgrade as a fix, and the new `MLT_INT64_RUNTIME_FLOOR` constant (`"6.21.0"`) exports the release for code that needs it.
