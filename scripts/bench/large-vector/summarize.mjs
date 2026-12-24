#!/usr/bin/env node
/**
 * Medians per (leg, data, variant) from run.mjs's JSON lines, as a Markdown table.
 *
 *   node scripts/bench/large-vector/summarize.mjs <results.jsonl> [--data <substring>] [--leg <label>]
 */
import { readFileSync } from "node:fs";

const [file, ...rest] = process.argv.slice(2);
const opt = {};
for (let i = 0; i < rest.length; i += 2) opt[rest[i].replace(/^--/, "")] = rest[i + 1];
const rows = readFileSync(file, "utf8")
  .split("\n")
  .filter(Boolean)
  .map((l) => JSON.parse(l))
  .filter((r) => (!opt.data || r.data.includes(opt.data)) && (!opt.leg || r.leg === opt.leg));

const median = (xs) => {
  const s = xs.filter((x) => typeof x === "number").sort((a, b) => a - b);
  if (!s.length) return null;
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const COLS = [
  ["firstRenderMs", "first render ms"],
  ["longestTaskMs", "longest task ms"],
  ["longTaskTotalMs", "long tasks total ms"],
  ["mainHeapAfterGcMB", "main heap after GC MB"],
  ["peakMainHeapMB", "main heap peak MB (lower bound)"],
  ["workerHeapSumAfterGcMB", "worker heaps after GC MB"],
  ["peakRendererRssMB", "renderer RSS peak MB"],
  ["rendererRssAfterGcMB", "renderer RSS after GC MB"],
  ["panFps", "pan FPS"],
  ["panP95Ms", "pan p95 ms"],
  ["panLongTaskMs", "pan long tasks ms"],
  ["z14IdleMs", "z14 jump idle ms"],
  ["z14PanIdleMs", "z14 pan idle ms"],
  ["z14TileP95Ms", "z14 tile p95 cold ms"],
  ["z14WarmTileP95Ms", "z14 tile p95 warm ms"],
  ["z14WarmTileWorkerP95Ms", "z14 tile worker p95 warm ms"],
];
const groups = new Map();
for (const r of rows) {
  const k = `${r.leg}|${r.data}|${r.variant}`;
  if (!groups.has(k)) groups.set(k, []);
  groups.get(k).push(r);
}
console.log(`| leg | data | variant | n | ${COLS.map((c) => c[1]).join(" | ")} | load start→end |`);
console.log(`|${"---|".repeat(COLS.length + 5)}`);
for (const [k, rs] of groups) {
  const [leg, data, variant] = k.split("|");
  const ok = rs.filter((r) => !r.error && !r.timeout && !r.failed);
  const cells = COLS.map(([key]) => {
    const m = median(ok.map((r) => r[key]));
    return m == null ? "–" : String(Math.round(m * 10) / 10);
  });
  const loads = rs.map((r) => `${r.load?.start?.[0]}→${r.load?.end?.[0]}`).join(", ");
  const bad = rs.length - ok.length ? ` (${rs.length - ok.length} failed)` : "";
  console.log(`| ${leg} | ${data} | ${variant} | ${ok.length}${bad} | ${cells.join(" | ")} | ${loads} |`);
}
