/**
 * decode-worker.html (ml-xe2c): no React, just the package as a Vite app
 * imports it — `<ml-map>` registered from the npm build, whose FlatGeobuf
 * and GeoParquet readers Vite rebundles into lazy chunks of this app. Under
 * each map, the features it drew (e2e/react-example.spec.ts compares them
 * with `?inline`, every file decoded on the page).
 */
import "../maplibre-worker"; // maplibre-gl 6: before any map is built
import "maplibre-gl/dist/maplibre-gl.css";
import "@maplibre-yaml/core/register";

document.addEventListener("ml-map:layer-data-loaded", (event) => {
  const map = (event.target as HTMLElement).closest("ml-map");
  const out = map && document.querySelector(`output[data-for="${map.id}"]`);
  if (out) out.textContent = `${(event as CustomEvent<{ featureCount: number }>).detail.featureCount} features`;
});
