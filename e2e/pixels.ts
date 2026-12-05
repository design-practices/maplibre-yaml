/**
 * Screenshot comparisons the browser specs share (not a spec: Playwright
 * runs only *.spec.ts). PNGs from `PNG.sync.read(await locator.screenshot())`.
 */
import { expect } from "@playwright/test";
import type { PNG } from "pngjs";

/** How many pixels differ between two same-size screenshots. */
export function differingPixels(a: PNG, b: PNG): number {
  expect([a.width, a.height]).toEqual([b.width, b.height]);
  let n = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    if (a.data[i] !== b.data[i] || a.data[i + 1] !== b.data[i + 1] || a.data[i + 2] !== b.data[i + 2]) n++;
  }
  return n;
}

/**
 * How many pixels of `a` have no pixel of `b` within `radius` pixels whose
 * colour is within `tolerance` (Euclidean RGB), and the same the other way
 * round: two drawings of the same place that may differ by resampling, and
 * by up to `radius` pixels of position, count few.
 */
export function unmatchedPixels(a: PNG, b: PNG, { radius = 1, tolerance = 24 } = {}): number {
  expect([a.width, a.height]).toEqual([b.width, b.height]);
  const { width, height } = a;
  const t2 = tolerance * tolerance;
  const oneWay = (p: PNG, q: PNG) => {
    let n = 0;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        let found = false;
        for (let dy = -radius; dy <= radius && !found; dy++) {
          const yy = y + dy;
          if (yy < 0 || yy >= height) continue;
          for (let dx = -radius; dx <= radius && !found; dx++) {
            const xx = x + dx;
            if (xx < 0 || xx >= width) continue;
            const j = (yy * width + xx) * 4;
            const dr = p.data[i]! - q.data[j]!;
            const dg = p.data[i + 1]! - q.data[j + 1]!;
            const db = p.data[i + 2]! - q.data[j + 2]!;
            found = dr * dr + dg * dg + db * db <= t2;
          }
        }
        if (!found) n++;
      }
    }
    return n;
  };
  return oneWay(a, b) + oneWay(b, a);
}

/**
 * Where `png` is drawn on: black where it differs from `blank` by more than
 * `tolerance`, white elsewhere. Two masks compare the outline of what is
 * drawn, not its texture (a hillshade's resampling stripes).
 */
export function paintedMask(blank: PNG, png: PNG, tolerance = 24): PNG {
  expect([blank.width, blank.height]).toEqual([png.width, png.height]);
  const t2 = tolerance * tolerance;
  const data = Buffer.alloc(png.data.length);
  for (let i = 0; i < png.data.length; i += 4) {
    const dr = png.data[i]! - blank.data[i]!;
    const dg = png.data[i + 1]! - blank.data[i + 1]!;
    const db = png.data[i + 2]! - blank.data[i + 2]!;
    const v = dr * dr + dg * dg + db * db > t2 ? 0 : 255;
    data[i] = data[i + 1] = data[i + 2] = v;
    data[i + 3] = 255;
  }
  return { width: png.width, height: png.height, data } as PNG;
}
