/**
 * @file What the STAC chunk says about a catalog that doesn't hold what a source asked for (ml-7qa.5 U4)
 * @module @maplibre-yaml/core/formats/wording/stac
 *
 * @description
 * The `stac-*` failures (STAC sources U2): what the resolver found in the
 * catalog instead of what the source asked for, listing what is there
 * (R9) — worded in the `stac` chunk that raises them
 * (formats/wording/reader.ts).
 */

import type { FormatFailure } from "../errors";
import { wholeFileCause } from "./large-data";
import { describeReaderFailure } from "./reader";

/** The `stac-*` codes' sentences, about "Collection `boundaries/districts`" (else the document's URL). */
function describeStacFailure(f: FormatFailure): string {
  const d = f.document;
  const s = d?.id ? `${d.kind} \`${d.id}\`` : d ? `the ${d.kind} at \`${f.url}\`` : `\`${f.url}\``;
  const S = s[0]!.toUpperCase() + s.slice(1);
  const list = (xs: readonly string[] | undefined) => (xs?.length ? xs.join(", ") : "none");
  const mean = f.suggestion ? ` Did you mean \`${f.suggestion}\`?` : "";
  const assets = list(f.assets?.map((a) => `${a.key} (${[a.format, ...a.roles].filter(Boolean).join(", ")})`));
  const has = `; it has: ${assets}`;
  switch (f.code) {
    case "stac-fetch":
      return (
        `\`${f.url}\` couldn't be read as a STAC catalog, collection or item${f.detail ? ` (${f.detail})` : ""}. ` +
        "`stac:` takes the URL of a `catalog.json`, `collection.json` or item JSON."
      );
    case "stac-collection":
      if (d?.kind !== "catalog") return `\`${f.url}\` is ${d?.kind === "item" ? "an item of " : ""}collection \`${f.children?.[0] ?? "?"}\`, not \`${f.wanted}\`.`;
      return f.wanted === undefined
        ? `${S} is a catalog: add \`collection:\` naming one of its collections (${list(f.children)}).`
        : `${S} has no collection \`${f.wanted}\`; it has: ${list(f.children)}.${mean}`;
    case "stac-item":
      if (d?.kind === "item") return `\`${f.url}\` is item \`${d.id ?? "?"}\`, not \`${f.wanted}\`.`;
      return `${S} has no item \`${f.wanted}\`; its items are: ${list(f.items)}.`;
    case "stac-asset":
      if (f.ambiguous) return `${S} has several assets with role \`${f.wanted}\`: ${assets}; name one by key.`;
      if (f.detail) return `${S}: asset \`${f.wanted}\` is ${f.detail}, which a ${f.sourceType} source cannot read${has}.`;
      if (f.wanted !== undefined) return `${S} has no asset \`${f.wanted}\` (as a key or a role)${has}.${mean}`;
      return `${S} has no asset for a ${f.sourceType} source${has}.${f.itemCount ? ` Its ${f.itemCount} items hold the data: name one with \`item:\`.` : ""}`;
    case "stac-version":
      return `${S} has no \`version-${f.wanted}\` asset; its versions are: ${list(f.versions)}.`;
    case "stac-unreachable":
      return `\`${f.url}\` couldn't be reached${f.detail ? ` (${f.detail})` : ""}. Check the address, and that the catalog's host is up.`;
    case "stac-scheme":
    default:
      return `${S} ${f.wanted ? `keeps asset \`${f.wanted}\` at` : "links to"} \`${f.href ?? f.url}\`, which browsers cannot fetch; publish it over https.`;
  }
}

/** A STAC source's own failures in plain language; `undefined` for any other format or code. */
export function describeStacSourceFailure(failure: FormatFailure): string | undefined {
  if (failure.code.startsWith("stac-")) return describeStacFailure(failure);
  // A catalog's JSON is read whole and is small by nature: the cause, nothing to tune.
  if (failure.format === "stac" && failure.code === "too-large") return `\`${failure.url}\` ${wholeFileCause(failure).text}.`;
  return undefined;
}

/** The STAC chunk's wording (its `describeFailure`, registered by the seam). */
export function describeStacReaderFailure(failure: FormatFailure): string | undefined {
  return describeStacSourceFailure(failure) ?? describeReaderFailure(failure);
}
