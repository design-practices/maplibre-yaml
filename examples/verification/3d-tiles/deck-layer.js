// The deck.gl route (ml-u5np spike): Tile3DLayer (loaders.gl) through
// deck's MapLibre overlay in interleaved mode, so deck draws inside
// MapLibre's render pass as a custom layer, in MapLibre's context, against
// its depth buffer. Loaded from jsDelivr (+esm bundles) only when
// ?renderer=deck. ?deck=9 (default: 9.4.3, MapboxOverlay from @deck.gl/mapbox)
// or ?deck=10 (10.0.0: MapLibreOverlay from @deck.gl/maplibre, which
// deck.gl 10 split out; MapboxOverlay refuses MapLibre there).
//
// Heights: loaders.gl places tiles at their ellipsoidal height above
// MapLibre's ground plane, so the tileset is moved down by `ground` metres
// along the local up through Tileset3D's `modelMatrix` (an ECEF transform,
// fixed when the tileset loads: changing ground reloads the layer).
import { enuAxes, lngLatFromEcef } from "./geo.js";

// The deck.gl umbrella bundle (one script: core, layers, geo-layers,
// mesh-layers, the Mapbox/MapLibre overlay, loaders.gl's 3D Tiles loader):
// jsDelivr's per-package +esm graph pulls skewed luma.gl versions and deck
// refuses to start ("multiple versions detected"), and 10.0.0's graph is
// ~100 modules. The bundle is also the honest size of "bring deck.gl".
const CDN = "https://cdn.jsdelivr.net/npm";
function loadScript(src) {
  return new Promise((resolve, reject) => {
    const el = document.createElement("script");
    el.src = src;
    el.onload = resolve;
    el.onerror = () => reject(new Error(`failed to load ${src}`));
    document.head.append(el);
  });
}
async function loadDeck(major) {
  const version = major === 10 ? "10.0.0" : "9.4.3";
  if (!window.deck) await loadScript(`${CDN}/deck.gl@${version}/dist.min.js`);
  const d = window.deck;
  // 10 splits the MapLibre overlay out of MapboxOverlay (which refuses MapLibre there)
  const Overlay = d.MapLibreOverlay ?? d.MapboxOverlay;
  // Tileset3D's modelMatrix (ECEF): math.gl has no dependencies, so its own +esm copy is safe
  const { Matrix4 } = await import(`${CDN}/@math.gl/core@${major === 10 ? "5.0.7/matrix" : "4.1.0"}/+esm`);
  return { Overlay, Tile3DLayer: d.Tile3DLayer, Matrix4, version };
}

export async function createDeckTilesLayer(o) {
  const { Overlay, Tile3DLayer, Matrix4, version: deckVersion } = await loadDeck(o.deckMajor);
  const state = { ground: o.ground ?? null, tileset: null, renderMs: 0, lastError: null, credits: new Map(), beforeId: o.beforeId };
  let overlay = null, map = null, version = 0;

  function modelMatrix(anchor) {
    if (!state.ground || !anchor) return undefined;
    const { up } = enuAxes(anchor.lng, anchor.lat);
    return new Matrix4().translate(up.map((v) => -v * state.ground));
  }

  function makeLayer(anchor) {
    return new Tile3DLayer({
      id: `3d-tiles-deck-${version}`,
      beforeId: state.beforeId,
      data: o.url,
      loadOptions: {
        ...(o.googleKey ? { fetch: { headers: { "X-GOOG-API-KEY": o.googleKey } } } : {}),
        tileset: { ...(modelMatrix(anchor) ? { modelMatrix: modelMatrix(anchor) } : {}), throttleRequests: true },
      },
      onTilesetLoad(ts) {
        state.tileset = ts;
        const c = ts.cartographicCenter; // [lng, lat, h]
        if (!state.anchor && c) {
          state.anchor = { lng: c[0], lat: c[1] };
          if (state.ground === null && !o.googleKey) {
            // the root's lowest bound, as the three.js route does
            const bv = ts.root?.header?.boundingVolume;
            if (bv?.region) state.ground = bv.region[4];
            else if (ts.root?.boundingVolume?.center) {
              const r = ts.root.boundingVolume.radius ?? ts.root.boundingVolume.halfSize?.[2] ?? 0;
              state.ground = lngLatFromEcef(Array.from(ts.root.boundingVolume.center)).h - r * 0.25;
            }
            if (state.ground) rebuild();
          }
        }
      },
      onTileLoad(tile) {
        const cr = tile.content?.gltf?.asset?.copyright;
        if (cr) for (const s of cr.split(";")) state.credits.set(s.trim(), (state.credits.get(s.trim()) ?? 0) + 1);
        map?.triggerRepaint();
      },
      onTileUnload(tile) {
        const cr = tile.content?.gltf?.asset?.copyright;
        if (cr) for (const s of cr.split(";")) { const k = s.trim(); const n = (state.credits.get(k) ?? 1) - 1; n > 0 ? state.credits.set(k, n) : state.credits.delete(k); }
      },
      onTileError(_t, _u, message) { state.lastError = String(message); },
    });
  }

  function rebuild() {
    version += 1;
    overlay?.setProps({ layers: [makeLayer(state.anchor)] });
  }

  return {
    state,
    async addTo(m) {
      map = m;
      overlay = new Overlay({
        interleaved: true,
        layers: [makeLayer(null)],
        onAfterRender: () => { state.renderMs = performance.now() - (state._t ?? performance.now()); },
        onBeforeRender: () => { state._t = performance.now(); },
      });
      m.addControl(overlay);
    },
    setGround(h) { state.ground = h; rebuild(); },
    groundHere() { return null; },
    setDepthTest() {},
    setEffect() {},
    attributions() {
      return [...state.credits.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k).filter(Boolean);
    },
    stats() {
      const ts = state.tileset;
      return {
        variant: `${map?.getProjection?.()?.type ?? "mercator"} (deck.gl ${deckVersion})`,
        renderMs: state.renderMs,
        tilesVisible: ts?.selectedTiles?.length ?? 0,
        tilesLoaded: ts?.tiles?.length ?? 0,
        cachedBytes: ts?.gpuMemoryUsageInBytes ?? null,
        ground: state.ground,
        error: state.lastError,
      };
    },
  };
}
