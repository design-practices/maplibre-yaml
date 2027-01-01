---
"@maplibre-yaml/core": patch
---

A story's pinned legend now sits the same distance from the map's edge as the map's own chrome corners: its insets read `--nolli-corner-gap` (10 px unless set), so on an element marked `data-nolli` with the token stylesheet loaded it moves onto the 8 px grid with the legend, the params panel and the skinned controls instead of staying 10 px out. Pages without the token stylesheet see no change.
