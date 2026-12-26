---
"@maplibre-yaml/core": minor
---

Documents can set the camera's vertical field of view: `config.verticalFieldOfView` (v2: `runtime.map.verticalFieldOfView`), in degrees from 0.1 to 150, named after MapLibre's own `map.setVerticalFieldOfView()`. Without it the map keeps MapLibre's default (36.87°). A narrow value puts the camera far away, so a tilted city's walls stay nearly parallel, close to an isometric drawing. The renderer sets it as the map is built and on a live update, with no rebuild; removing the key restores the default. MapLibre has no field-of-view map option and the style spec has no key for it, so `mlym emit` reports it with the other map options (`runtime.map`). It needs maplibre-gl 5 or later: on maplibre-gl 4, which cannot set it, the map keeps the default field of view and logs one console warning instead of failing. The Isometric look in the effects gallery now sets its 10° field of view in its document, so a copied YAML file draws the same view.
