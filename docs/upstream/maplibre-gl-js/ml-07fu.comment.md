Some numbers in support of this, from a benchmark we ran while deciding how to load large GeoJSON in [maplibre-yaml](https://github.com/design-practices/maplibre-yaml) (NYC MapPLUTO citywide, one GeoJSON of 359 MB, city view, Chromium on the same machine; harness in our repo under `scripts/bench/large-vector/`):

| maplibre-gl | `addSource({type: 'geojson', data: url})`: first render | longest main-thread task | main-thread heap after GC |
|---|---|---|---|
| 4.7.1 (no post-back) | 6.6 s | 0 ms | 3.3 MB |
| 5.24.1 | 18.9 s | 5,613 ms | 487 MB |
| 6.12.0 | 18.5 s | 5,526 ms | 487 MB |

The 5.5 s task on 5.x and 6.x is the receive of the parsed data posted back from the worker (a heap snapshot shows the parsed object retained on the main thread as well as in the worker); 4.7.1, which did not post it back, has no long task at all and renders the same file in a third of the time. For a URL-loaded source nothing on the main thread had asked for the object.

A smaller, self-contained version of the same shape: 300,000 random points (47 MB) served from a blob URL, on 6.23.1 the longest task during the load is about 830 ms, with the page otherwise idle ([single-file measurement page](https://raw.githack.com/design-practices/maplibre-yaml/main/docs/upstream/maplibre-gl-js/ml-07fu.html?v=6.23.1&n=300000)).

On the API shape: an opt-in that keeps the data in the worker, with `getData()` / `getBounds()` fetched from the worker and `getStyle()` returning the URL, is what we would use; we would accept `updateData` reloading. We steer authors to tiles above a size threshold as the docs suggest, but a 15–50 MB file is common in classrooms and newsrooms and is exactly where this copy hurts. Happy to re-run the benchmark on a branch if that helps, and to test a v7 implementation against it.

*The benchmark was ours; this comment was drafted with an AI tool and reviewed by me.*
