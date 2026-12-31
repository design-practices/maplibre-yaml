/**
 * @file `pnpm --filter @maplibre-yaml/tokens build`: tokens.json → dist/
 *
 * Writes dist/nolli.css, dist/tokens.d.ts, dist/tokens.js and
 * dist/tokens.resolved.json. Fails (non-zero) on the first shape problem in
 * the token file, naming the token, so a bad edit never reaches a consumer.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { toCss, toDts, toJs, toResolvedJson, validate, type Group } from "./lib";

const PKG_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DIST = join(PKG_ROOT, "dist");

const root = JSON.parse(readFileSync(join(PKG_ROOT, "tokens.json"), "utf8")) as Group;
const tokens = validate(root);

mkdirSync(DIST, { recursive: true });
writeFileSync(join(DIST, "nolli.css"), toCss(root, tokens));
writeFileSync(join(DIST, "tokens.d.ts"), toDts(root, tokens));
writeFileSync(join(DIST, "tokens.js"), toJs(root, tokens));
writeFileSync(join(DIST, "tokens.resolved.json"), `${JSON.stringify(toResolvedJson(tokens), null, 2)}\n`);

const tiers = ["primitive", "semantic", "component"].map((tier) => `${tier} ${tokens.filter((t) => t.path.startsWith(`${tier}.`)).length}`);
console.log(`[tokens] ${tokens.length} tokens (${tiers.join(", ")}) → dist/nolli.css, tokens.d.ts, tokens.js, tokens.resolved.json`);
