**maplibre-gl-js version**: 6.23.1 (also 5.24.2)

**browser**: Chromium 1.62 headless (Playwright), also seen on desktop Chrome and Firefox

### Steps to Trigger Behavior

 1. A `fill` layer with a `fill-pattern` (any image; vertical stripes make it easy to measure).
 2. Zoom in smoothly across an integer zoom, so that one frame is evaluated at exactly `z = 16.00` (the demo drives the clock with `setNow` and `redraw` and steps the zoom by 0.01; a camera animation lands on the integer often enough to see it as a flicker).
 3. Watch the pattern (or count its period) on the frames around the integer.

### Link to Demonstration

https://raw.githack.com/design-practices/maplibre-yaml/main/docs/upstream/maplibre-gl-js/ml-aot.140.html?v=6.23.1

(Single file; the page prints the stripe transitions per frame and marks the integer-zoom frame. Source: https://github.com/design-practices/maplibre-yaml/blob/main/docs/upstream/maplibre-gl-js/ml-aot.140.html)

### Expected Behavior

The pattern's on-screen period changes smoothly through the integer zoom: it grows with the fractional zoom, then cross-fades to the rescaled pattern over `fadeDuration`.

### Actual Behavior

The frame evaluated at exactly `z = 16.00` draws the pattern at the *new* scale, fully, with no cross-fade; the frames before and after draw it at (close to) the old scale. In the demo the middle row of the canvas has 31 stripe transitions at z 15.99, **63** at z 16.00 and 33 at z 16.01, on both 6.23.1 and 5.24.2. On screen it is a one-frame flicker of every pattern layer, each time an animation lands on an integer zoom.

Cause, as far as I can tell: `EvaluationParameters.getCrossfadeParameters` ([src/style/evaluation_parameters.ts](https://github.com/maplibre/maplibre-gl-js/blob/main/src/style/evaluation_parameters.ts#L47-L55)) picks the zoom-in branch with `z > this.zoomHistory.lastIntegerZoom`. When zooming in lands exactly on the integer, `ZoomHistory.update` has just set `lastIntegerZoom = floor(z) = z`, so the test is false and the zoom-out branch runs with `fraction = 0`: `{fromScale: 0.5, toScale: 1, t: 1 - (1 - t) * 0 = 1}`, i.e. the new scale at full weight before the fade has begun. One frame later `z > lastIntegerZoom` holds again and the fade starts from `t ≈ 0`, so the pattern jumps back. Treating `z === lastIntegerZoom` as "just crossed" (`>=`) gives `{fromScale: 2, toScale: 1, t: crossFadingFactor()}` on that frame, which is continuous with its neighbours; zooming out is unaffected because `lastIntegerZoom` is then `floor(z) + 1`.

Not fixable from the style spec (the branch is taken before any property is evaluated). We measured it while making a static crosshatch stable across integer zooms, at devicePixelRatio 2, where the one-frame jump is about 2.5× the motion-compensated residual of the surrounding frames.

*AI assistance: the reproduction page and this report were drafted with an AI tool from our own measurements; I reviewed both.*
