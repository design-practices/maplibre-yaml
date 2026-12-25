---
"@maplibre-yaml/effects": patch
---

Fill and line effects now keep their tile meshes within the same 48 MB byte budget as building extrusions, so a long pan over dense fill or line data can no longer grow GPU memory until a phone's browser kills the tab. Past the budget the least recently used tiles out of view are dropped first and rebuilt when the view returns to them; the tiles in view are never dropped, so nothing on screen pops. Each fill and line effect's handle now reports `stats.meshBytes`, the GPU bytes its mesh cache holds, as extrusion effects already did.
