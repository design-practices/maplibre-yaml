**maplibre-gl-js version**: 6.23.1 (from 6.18.0; 6.17.0 and earlier return the feature)

**browser**: Chromium 1.62 headless (Playwright, swiftshader); also desktop Chrome

### Steps to Trigger Behavior

 1. A map at zoom 0, centre `[30, 40]`, `setProjection({type: 'globe'})`, with one `fill-extrusion` polygon covering `[-120, 120] × [-10, 10]` at `fill-extrusion-height: 150000` (and, as a control, a flat `fill` of the same polygon).
 2. Once idle, `map.queryRenderedFeatures(map.project([0, 0]), {layers: ['ext']})`.
 3. Read the canvas pixel at that point: it is the extrusion's colour.

### Link to Demonstration

https://raw.githack.com/design-practices/maplibre-yaml/main/docs/upstream/maplibre-gl-js/ml-6dv.html?v=6.23.1

(Single file; `?v=6.17.0` shows the previous behaviour. It prints the hit counts for both layers and the pixel colour at the queried point. Source: https://github.com/design-practices/maplibre-yaml/blob/main/docs/upstream/maplibre-gl-js/ml-6dv.html)

### Expected Behavior

The extrusion feature is returned for a pixel where it is drawn, as on 6.17.0 (1 hit) and as the flat fill still is.

### Actual Behavior

`[]` for the extrusion layer on 6.18.0 through 6.23.1, while the pixel at the point is the extrusion's shaded red (148, 49, 27 in the demo) and the flat fill of the same polygon hits (1).

Bisected to 6.18.0, i.e. #8926 ("Fix queryRenderedFeatures missing fill-extrusion walls and roofs on the globe", closing #8864), which replaced the footprint-only hit test. That PR reports hits going from 54% to 95% of drawn pixels at zoom 10; this zoom-0 case, a 240°-wide band on the globe, seems to be in the remaining 5%, but at the band's centre rather than its edge. Reporting it as a residue of that fix rather than a regression in intent: at ≤ 6.17.0 the old footprint test happened to hit here.

We pin a version floor in our tests for this (globe extrusion queries skipped from 6.18.0), which I would like to turn into a range once it is fixed.

*AI assistance: the reproduction page and this report were drafted with an AI tool from our own bisect; I reviewed both.*
