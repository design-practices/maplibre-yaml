/**
 * Mounting a look on a landing page: its document from public/looks/, its
 * shaders registered through the effects package (the page registers them,
 * never a document; the effects gallery's ClassicViewer does the same), and
 * the document patched for a page that owns the camera.
 */
import { registerEffect, backends, z, getAttachedEffects } from "@maplibre-yaml/effects/register";
import { parse } from "yaml";
import type { Map as MLMap } from "maplibre-gl";
import type { Camera, Look } from "./looks";

export type Doc = Record<string, any>;
export type MLMapElement = HTMLElement & {
  config: Doc | null;
  mapReady(): Promise<MLMap>;
  getMap(): MLMap | null;
  update(doc: Doc): Promise<{ outcome: string; errors?: unknown[] }>;
  setState(values: Record<string, unknown>): void;
};

const docs = new Map<string, Promise<Doc>>();
/** The look's document, parsed, fetched once. */
export function loadDoc(file: string): Promise<Doc> {
  let p = docs.get(file);
  if (!p) {
    p = fetch(`/looks/${file}`).then((r) => { if (!r.ok) throw new Error(`${file}: ${r.status}`); return r.text(); }).then((t) => parse(t) as Doc);
    docs.set(file, p);
  }
  return p;
}

const registered = new Map<string, Promise<void>>();
/** Register the look's effects once; a map parsed after this names only registered effects. */
export function registerLook(dir: string): Promise<void> {
  let p = registered.get(dir);
  if (!p) {
    p = import(/* @vite-ignore */ `/looks/${dir}/effect.js`).then((mod) => { mod.register({ registerEffect, backends, z }); });
    registered.set(dir, p);
  }
  return p;
}

/** The look's document with the page's camera over its own, and no panel or playback. */
export function pageDocument(doc: Doc, camera: Partial<Camera>, options: Record<string, unknown> = {}): Doc {
  const d = structuredClone(doc);
  const c = d.config ?? {};
  d.config = { ...c, ...camera, ...options };
  d.controls = { parameters: false, attribution: c.attribution ?? d.controls?.attribution };
  return d;
}

/** Mount a look in a fresh `<ml-map>` inside `host`; resolves with the map once it has loaded. */
export async function mountLook(host: HTMLElement, look: Look, doc: Doc, attrs: Record<string, string> = {}): Promise<{ el: MLMapElement; map: MLMap }> {
  await registerLook(look.dir);
  const el = document.createElement("ml-map") as MLMapElement;
  el.setAttribute("quiet", "");
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  host.append(el);
  el.config = doc;
  const map = await el.mapReady();
  return { el, map };
}

/**
 * Resolves once the map's tiles are loaded and every attached effect has
 * built its visible tiles (or given up), within a bound. An animated effect
 * never lets the map idle, so `render` is watched as well.
 */
export function settled(m: MLMap, ms: number): Promise<void> {
  return new Promise((resolve) => {
    const t0 = performance.now();
    let done = false;
    const finish = () => { if (!done) { done = true; m.off("render", check); m.off("idle", check); clearInterval(poll); resolve(); } };
    const check = () => {
      // Past the bound, give up on the effects but never on the map itself:
      // a pane revealed before its first frame is a black rectangle.
      if (performance.now() - t0 > ms && m.loaded()) return finish();
      if (!m.loaded() || !m.areTilesLoaded()) return;
      const fx = getAttachedEffects(m);
      if (fx.length === 0) return; // the element attaches once the map has loaded
      Promise.all(fx.map((e) => e.handle?.ready())).then(finish);
    };
    m.on("render", check);
    m.on("idle", check);
    const poll = setInterval(check, 500); // a map that has stopped rendering fires neither event
    check();
  });
}
