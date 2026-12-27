/**
 * llms.txt and llms-full.txt (docs/scripts/generate-agent-assets.mjs) are
 * what an agent reads before it writes a map document, so they must not
 * steer it wrong: they name the current core version, recommend only the
 * schemas of documents that render, carry only examples that validate with
 * no warnings, and link only addresses that exist on this site.
 * check-stable-urls.mjs checks the same links against a served build.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { YAMLParser, parseDocumentText } from "@maplibre-yaml/core";
import {
  buildLlmsTxt,
  buildLlmsFullTxt,
  siteLinks,
  CURATED_CONFIGS,
  RECOMMENDED_BLOCKS,
} from "../scripts/generate-agent-assets.mjs";
import { safeSrc } from "../src/playground/share.mjs";

const DOCS = join(dirname(fileURLToPath(import.meta.url)), "..");
const CORE = join(DOCS, "..", "packages", "core");
const version = JSON.parse(readFileSync(join(CORE, "package.json"), "utf8")).version;
const haveSchemas = existsSync(join(CORE, "schemas", "map.schema.json"));

const llms = buildLlmsTxt(version);
const full = buildLlmsFullTxt(version);

/** The ```<lang> fences of a text. */
function fences(text, lang) {
  return [...text.matchAll(new RegExp("^```" + lang + "\\n([\\s\\S]*?)^```$", "gm"))].map((m) => m[1]);
}

test("llms.txt names the current core version and its CDN release line", () => {
  assert.match(llms, new RegExp(`Core version: ${version.replace(/\./g, "\\.")}\\.`));
  const line = version.split(".").slice(0, 2).join(".");
  assert.ok(llms.includes(`@maplibre-yaml/core@${line}/register.js`), `CDN pin is @${line}`);
});

test("llms.txt's CDN page preloads the import map's maplibre-gl and its own map.yaml (ml-7qa.7)", () => {
  const mapped = /"maplibre-gl": "([^"]+)"/.exec(llms)[1];
  assert.ok(llms.includes(`<link rel="modulepreload" href="${mapped}" />`));
  assert.ok(llms.includes('<link rel="preload" href="./map.yaml" as="fetch" crossorigin />'));
  assert.ok(llms.includes('<ml-map src="./map.yaml">'));
  assert.ok(llms.indexOf('rel="modulepreload"') > llms.indexOf('type="importmap"'), "after the import map");
});

test("llms.txt recommends format v1 and has no root (pages:) schema (ml-cxo)", () => {
  assert.ok(!RECOMMENDED_BLOCKS.includes("root"));
  assert.ok(!llms.includes("root.schema.json"), "the removed root schema is not named");
  assert.match(llms, /Write format v1, the default/);
  for (const b of RECOMMENDED_BLOCKS) {
    assert.ok(llms.includes(`https://docs.maplibre-yaml.org/schema/latest/${b}.schema.json`), b);
  }
  // A pages: document is an error, and the text says what to write instead.
  assert.match(llms, /Multi-page `pages:` documents: not supported\. Write one document per page/);
});

test("every curated config exists and opens in the playground", () => {
  for (const { file } of CURATED_CONFIGS) {
    assert.ok(existsSync(join(DOCS, "public", "configs", file)), file);
    assert.ok(safeSrc(`/configs/${file}`), `?src=/configs/${file} is accepted`);
  }
  assert.ok(
    CURATED_CONFIGS.some(({ file }) => YAMLParser.safeParseAny(readFileSync(join(DOCS, "public", "configs", file), "utf8")).blockType === "scrollytelling"),
    "a story map among the curated configs"
  );
});

test("every YAML example in llms.txt and llms-full.txt validates with no warnings", () => {
  const docs = fences(full, "yaml");
  assert.ok(docs.length >= fences(llms, "yaml").length + CURATED_CONFIGS.length);
  for (const text of docs) {
    const { result } = YAMLParser.safeParseAny(text);
    const id = text.match(/^id: (.+)$/m)?.[1];
    assert.ok(result.success, `${id}: ${JSON.stringify(result.errors ?? result.error)}`);
    assert.deepEqual((result.warnings ?? []).map((w) => `${w.path}: ${w.message}`), [], id);
  }
});

/** The lines of the section of llms.txt under a `## ` heading, up to the next one. */
function section(text, heading) {
  const start = text.indexOf(`## ${heading}`);
  assert.ok(start >= 0, `llms.txt has a "${heading}" section`);
  const end = text.indexOf("\n## ", start + 1);
  return text.slice(start, end === -1 ? undefined : end);
}

test("llms.txt says JSON and TOML documents are accepted, and links the guide", () => {
  assert.match(llms, /JSON and TOML documents are accepted/);
  assert.ok(llms.includes("https://docs.maplibre-yaml.org/guides/json-and-toml/"));
});

test("llms.txt's \"Validate loop\" section mentions converting between formats", () => {
  const loop = section(llms, "Validate loop (the whole agent workflow)");
  assert.match(loop, /mlym convert/);
  assert.ok(loop.includes("npx maplibre-yaml@latest convert"), "shows the convert command");
  assert.match(loop, /--strict/);
  // convert's machine-readable output, after (not validate's) -f json.
  assert.match(loop, /mlym convert[\s\S]*`-f json`[\s\S]*losses/, "names convert -f json for machine-readable losses");
});

test("llms.txt's \"Don't write these\" carries the TOML rules", () => {
  const dont = section(llms, "Don't write these");
  // An agent must never write a TOML null, an unquoted dotted key outside
  // locale, or a bare # colour (R23).
  assert.ok(dont.includes("`filter = null`"), "filter = null");
  assert.match(dont, /unquoted dotted key outside `locale`/);
  assert.ok(dont.includes("`circle-color = #e74c3c`"), "bare # colour");
  assert.ok(dont.includes('`circle-color = "#e74c3c"`'), "the quoted fix");
  assert.ok(dont.includes("$html"), "!html as $html");
});

test("llms-full.txt summarises the TOML gaps", () => {
  const start = full.indexOf("# JSON AND TOML DOCUMENTS");
  assert.ok(start >= 0);
  const summary = full.slice(start, full.indexOf("# FULL JSON SCHEMA REFERENCE"));
  for (const gap of ["No null", "No anchors", "No tags", "Dotted bare keys nest", "unquoted date", "[layers.paint]", "[[layers.interactive.click.popup]]", "#:schema", "convert"]) {
    assert.ok(summary.includes(gap), gap);
  }
});

test("the JSON and TOML examples in llms-full.txt validate with no warnings", async () => {
  for (const format of ["json", "toml"]) {
    const docs = fences(full, format).filter((text) => /"type": "map"|^type = "map"/m.test(text));
    assert.equal(docs.length, 1, `one ${format} example`);
    const { result } = await parseDocumentText(docs[0], { format });
    assert.ok(result.success, `${format}: ${JSON.stringify(result.errors)}`);
    assert.deepEqual(result.warnings.map((w) => `${w.path}: ${w.message}`), [], format);
  }
});

test("llms-full.txt prints the map and story schemas, and no root (pages:) one", { skip: !haveSchemas && "core schemas not built" }, () => {
  assert.ok(full.includes("----- map.schema.json -----"));
  assert.ok(full.includes("----- scrollytelling.schema.json -----"));
  assert.ok(!full.includes("----- root.schema.json -----"));
});

/** The source file behind a site path, or null. */
function sourceOf(path) {
  const p = path.split(/[?#]/)[0];
  const generated = ["/llms.txt", "/llms-full.txt"];
  if (generated.includes(p) || p.startsWith("/schema/latest/")) return "generated";
  if (p.endsWith("/")) {
    const slug = p.slice(1, -1);
    const candidates = slug
      ? [`src/content/docs/${slug}.mdx`, `src/content/docs/${slug}.md`, `src/content/docs/${slug}/index.mdx`, `src/pages/${slug}.astro`]
      : ["src/content/docs/index.mdx"];
    return candidates.find((c) => existsSync(join(DOCS, c))) ?? null;
  }
  return existsSync(join(DOCS, "public", p)) ? `public${p}` : null;
}

test("every docs-site link in llms.txt and llms-full.txt has a page or file behind it", () => {
  const links = siteLinks(full);
  assert.ok(links.length > 20);
  const missing = links.filter((l) => !sourceOf(l));
  assert.deepEqual(missing, []);
});

/*
 * The page's policy (ml-768): `emit` is inert unless the embedding page sets
 * `trust`, `!html` is escaped unless it sets `allow-html`, `allowed-origins`
 * limits fetches, and a page's Protomaps key wins over the document's. The
 * docs pages (reference/elements.mdx#trust-and-allowed-origins) say so, but
 * an agent reads llms.txt, llms-full.txt and the JSON Schemas (hosted at
 * /schema/, printed by `mlym schema`) instead — so each must say it too, or
 * an agent writes `click.emit` and ships a map that silently does nothing.
 */

/** Every `[name, node]` of a JSON Schema that is a property called `name`. */
function propertiesNamed(schema, name) {
  const out = [];
  (function walk(node, path) {
    if (!node || typeof node !== "object") return;
    if (node.properties && typeof node.properties === "object" && node.properties[name]) {
      out.push([`${path}/properties/${name}`, node.properties[name]]);
    }
    for (const [k, v] of Object.entries(node)) walk(v, `${path}/${k}`);
  })(schema, "#");
  return out;
}

function assertSaysPagePolicy(text, where) {
  assert.match(text, /`click\.emit` \/ `hover\.emit` are \*\*inert\*\*|emit` is inert unless the page sets `trust`/, `${where}: emit is inert`);
  for (const needle of ["`trust`", "ml-map:emit", "detail: { event, payload }", "`allow-html`", "`allowHtml`", "escaped", "`allowed-origins`", "`allowedOrigins`"]) {
    assert.ok(text.includes(needle), `${where} says ${needle}`);
  }
}

test("llms.txt says the page, not the document, decides emit, !html and allowed origins (ml-768)", () => {
  const first = section(llms, "Read these first — the mistakes agents make most");
  const item = first.slice(first.indexOf("6. **The page decides"));
  assert.ok(item.length > 0 && first.includes("6. **The page decides"), "a sixth mistake: the page's policy");
  assertSaysPagePolicy(item, "llms.txt");
  assert.ok(item.includes('capabilities: { trust: "trusted" }') && item.includes("hostHandlers"), "MapRenderer's form");
  // The listening page: trusts the document and handles ml-map:emit.
  const page = fences(item, "html")[0];
  assert.ok(page, "an HTML example of the listening page");
  assert.match(page, /<ml-map [^>]*\btrust\b[^>]*>/);
  assert.match(page, /addEventListener\("ml-map:emit"/);
  // TOML/JSON `$html` follows the same switch, named as allow-html, not "trust".
  assert.ok(!/same trust rule/.test(full), "the !html rule is allow-html, not trust");
});

test("llms.txt says the page's Protomaps key wins and `mlym emit` withholds the key (ml-768)", () => {
  const can = section(llms, "What it can do");
  for (const needle of ["protomaps-key", "protomapsKey", "page's key wins", "YOUR_PROTOMAPS_KEY", "--include-key"]) {
    assert.ok(can.includes(needle), needle);
  }
});

test("agents can find the Writing effects guide: llms.txt's capabilities and the AI-agents guide's resources link it (ml-3mwb.7)", () => {
  const can = section(llms, "What it can do");
  for (const needle of ["https://docs.maplibre-yaml.org/guides/effects/", "https://docs.maplibre-yaml.org/guides/writing-effects/", "registerEffect()", "`effect:`"]) {
    assert.ok(can.includes(needle), `llms.txt's "What it can do" says ${needle}`);
  }
  const guide = readFileSync(join(DOCS, "src", "content", "docs", "guides", "ai-agents.mdx"), "utf8");
  const start = guide.indexOf("## Resources to load");
  const resources = guide.slice(start, guide.indexOf("\n## ", start + 1));
  assert.match(resources, /^\| Writing effects[^|]*\| `https:\/\/docs\.maplibre-yaml\.org\/guides\/writing-effects\/` \|$/m, "a row of the resources table");
  assert.ok(existsSync(join(DOCS, "src", "content", "docs", "guides", "writing-effects.mdx")), "the page exists");
});

test("the AI-agents guide lists the page's policy among the mistakes (ml-768)", () => {
  const guide = readFileSync(join(DOCS, "src", "content", "docs", "guides", "ai-agents.mdx"), "utf8");
  const item = guide.slice(guide.indexOf("### 6. The page decides"));
  assert.ok(guide.includes("### 6. The page decides"), "a sixth mistake");
  assertSaysPagePolicy(item, "ai-agents.mdx");
  assert.ok(item.includes("--include-key") && item.includes("protomaps-key"), "the Protomaps key");
});

for (const block of RECOMMENDED_BLOCKS) {
  test(`${block}.schema.json carries the page's policy on emit, !html, images and the Protomaps key (ml-768)`, { skip: !haveSchemas && "core schemas not built" }, () => {
    const schema = JSON.parse(readFileSync(join(CORE, "schemas", `${block}.schema.json`), "utf8"));
    const root = schema.description;
    for (const needle of ["`trust`", "ml-map:emit", "`allow-html`", "`allowed-origins`", "inert"]) {
      assert.ok(root.includes(needle), `root description says ${needle}`);
    }

    // click.emit and hover.emit (on every layer kind, in stories too): a
    // property description overrides the shared EmitConfig's, so each one
    // must say it itself.
    const emits = propertiesNamed(schema, "emit");
    assert.ok(emits.length >= 2, "click.emit and hover.emit");
    for (const [path, node] of emits) {
      assert.match(node.description ?? "", /Inert unless the embedding page (sets|trusts)/, path);
      assert.ok(node.description.includes("ml-map:emit"), `${path} names ml-map:emit`);
    }

    // Popup `str`, whose object form is `{ $html }`.
    const htmlStrs = propertiesNamed(schema, "str").filter(([, n]) => JSON.stringify(n).includes('"$html"'));
    assert.ok(htmlStrs.length >= 1, "popup str");
    for (const [path, node] of htmlStrs) {
      assert.ok(node.description.includes("`allow-html`") && /escaped/.test(node.description), path);
    }

    // Popup images.
    const srcs = propertiesNamed(schema, "src").filter(([path]) => path.includes("popup"));
    assert.ok(srcs.length >= 1, "popup img src");
    for (const [path, node] of srcs) assert.ok(node.description.includes("`allowed-origins`"), path);

    // The Protomaps basemap's key:.
    const keys = propertiesNamed(schema, "key").filter(([, n]) => /Protomaps API key/.test(n.description ?? ""));
    assert.ok(keys.length >= 1, "mapStyle key:");
    for (const [path, node] of keys) {
      assert.ok(node.description.includes("protomaps-key") && node.description.includes("wins"), `${path}: the page's key wins`);
      assert.ok(node.description.includes("--include-key"), `${path}: mlym emit`);
    }

    // llms-full.txt prints the map and story schemas whole, so it says all this too.
    if (block !== "any") assert.ok(full.includes(JSON.stringify(schema, null, 2)), `llms-full.txt prints ${block}.schema.json as built`);
  });
}
