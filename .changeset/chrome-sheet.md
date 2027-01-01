---
"@maplibre-yaml/core": patch
---

The built-in legend's box and swatch shapes now come from one stylesheet the map adds to the page once, instead of inline `style=""` attributes. Pages that do not use the chrome token stylesheet see exactly the same legend as before, and a page's global element rules (`details {}`, `span {}`, `* {}`) still cannot deform it. Two things are new: a page rule one step more specific than the legend's own (`body .maplibre-legend { … }`) can now restyle the legend's box, which inline styles never allowed; and on an element marked `data-nolli` with the token stylesheet loaded, the legend takes the token surface, text colour and line height, and the chrome corners sit on the 8 px grid (they read `--nolli-corner-gap`, 10 px otherwise). A swatch's colour (and a graduated circle's size) is now on the element as `--nolli-swatch-color` / `--nolli-swatch-size`.
