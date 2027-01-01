---
"@maplibre-yaml/core": patch
---

A story's pinned legend reads `--nolli-corner-gap` for its insets (10 px unless set), the same variable the map's chrome corners read, so on an element marked `data-nolli` with the token stylesheet loaded it sits 8 px from the map's edge and 8 px below the map's own chrome in its corner, on the grid, instead of staying 10 px out. Pages without the token stylesheet see no change.
