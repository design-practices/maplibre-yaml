/**
 * @file A GeoJSON FeatureCollection read as its bytes arrive (ml-37r.18 U10)
 * @module @maplibre-yaml/core/formats/lib/geojson-split
 *
 * @description
 * The tiler worker's reader. A large GeoJSON file is handed to the worker
 * in the chunks the network delivers; this splits the top-level `features`
 * array into its elements as they arrive and parses them a batch at a time
 * (the elements a chunk completes, as one `JSON.parse` of `[…]`), so no
 * string the size of the file ever exists — V8 caps a string at ~512 MiB,
 * and a 1.7 GB file still loads — and the parse overlaps the download.
 *
 * It is a byte-level state machine: outside strings only `" { } [ ]` (and,
 * at the two outer levels, `, :`) mean anything, and a UTF-8 continuation
 * byte is never one of them, so a chunk boundary anywhere — inside a
 * string, an escape, a multi-byte character, a key — is only a pause. A
 * leading byte-order mark is skipped (as `Response.text()` does).
 *
 * What it accepts is what `JSON.parse` + the library's GeoJSON check accept
 * today (data/data-fetcher.ts): invalid JSON anywhere — inside a feature,
 * between features, in another member, a truncated file — throws
 * {@link SplitError} `invalid-json`; valid JSON that is not a
 * FeatureCollection (or a single Feature or geometry, which become a
 * one-feature collection) throws `not-geojson`. Members other than
 * `features` are parsed only to check them; `type` is kept.
 *
 * No imports: it runs inside the worker the `geojson-tiler` chunk starts.
 */

/** Why a file could not be read: worded by the main thread exactly as the main-thread read words it. */
export type SplitErrorCode = "invalid-json" | "not-geojson";

/** A file that is not JSON, or JSON that is not GeoJSON. */
export class SplitError extends Error {
  constructor(
    readonly code: SplitErrorCode,
    detail: string
  ) {
    super(detail);
    this.name = "SplitError";
  }
}

const QUOTE = 0x22;
const BACKSLASH = 0x5c;
const LBRACE = 0x7b;
const RBRACE = 0x7d;
const LBRACK = 0x5b;
const RBRACK = 0x5d;
const COMMA = 0x2c;
const COLON = 0x3a;
/** UTF-8's byte-order mark. */
const BOM = [0xef, 0xbb, 0xbf];

/** 1 for the bytes nesting depends on outside strings: `" { } [ ]`. */
const STRUCTURAL = new Uint8Array(256);
for (const c of [QUOTE, LBRACE, RBRACE, LBRACK, RBRACK]) STRUCTURAL[c] = 1;

/** JSON whitespace. */
function isSpace(c: number): boolean {
  return c === 0x20 || c === 0x0a || c === 0x0d || c === 0x09;
}

/** States of the top-level object's members. */
const enum Member {
  /** After `{`: a key or `}`. */
  KeyOrEnd,
  /** After `,`: a key. */
  Key,
  /** Inside a key string. */
  InKey,
  /** After a key: `:`. */
  Colon,
  /** After `:`: a value starts. */
  Value,
  /** Inside a string value. */
  InString,
  /** Inside a number or literal (`true`, `null`…). */
  InScalar,
  /** Inside an object or array value (not `features`). */
  InComposite,
  /** After a value: `,` or `}`. */
  After,
}

/** States of the `features` array. */
const enum Elem {
  /** After `[`: an element or `]`. */
  ElemOrEnd,
  /** After `,`: an element. */
  Elem,
  /** After an element: `,` or `]`. */
  CommaOrEnd,
}

const GEOMETRY_TYPES = new Set([
  "Point",
  "MultiPoint",
  "LineString",
  "MultiLineString",
  "Polygon",
  "MultiPolygon",
  "GeometryCollection",
]);

/** Concatenate byte arrays. */
function concat(parts: readonly Uint8Array[]): Uint8Array {
  if (parts.length === 1) return parts[0]!;
  let length = 0;
  for (const p of parts) length += p.length;
  const out = new Uint8Array(length);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

/**
 * Splits a GeoJSON document's bytes into features: {@link push} each chunk
 * in order, then {@link end}. `onFeatures` receives each batch of parsed
 * features, in file order.
 */
export class FeatureCollectionSplitter {
  private readonly decoder = new TextDecoder();
  /** Bytes seen, for the byte-order mark (only the first three bytes may be one). */
  private seen = 0;
  /** Nesting: 1 inside the top-level object, 2 inside a member's value or `features`, 3+ inside a feature. */
  private depth = 0;
  private inString = false;
  private escape = false;
  /** The top-level object has closed. */
  private closed = false;
  private member = Member.KeyOrEnd;
  private elem = Elem.ElemOrEnd;
  /** Inside the `features` array. */
  private inFeatures = false;
  /** The `features` array was read element by element. */
  private split = false;
  /** The key of the member being read. */
  private key = "";
  private keyParts: Uint8Array[] = [];
  /** The value being read (a member other than `features`), for its check. */
  private valueParts: Uint8Array[] = [];
  /** The top-level `type`, once read. */
  private type: unknown = undefined;
  /** The open feature's bytes from earlier chunks. */
  private carry: Uint8Array[] = [];
  /**
   * Every byte, kept only until `features` is split: a document that turns
   * out not to be a FeatureCollection (a single Feature or geometry) is
   * parsed whole at the end, as the main thread would.
   */
  private whole: Uint8Array[] | null = [];

  constructor(private readonly onFeatures: (features: unknown[]) => void) {}

  /** Read the next chunk of the file. Throws {@link SplitError}. */
  push(chunk: Uint8Array): void {
    const n = chunk.length;
    if (n === 0) return;
    this.whole?.push(chunk);
    let i = 0;
    // A byte-order mark: the first three bytes only.
    while (this.seen < 3 && i < n && chunk[i] === BOM[this.seen]) {
      this.seen++;
      i++;
    }
    // Anything else ends the chance of one (a chunk that ended inside one waits for the next).
    if (i < n) this.seen = 3;

    let depth = this.depth;
    let inString = this.inString;
    let escape = this.escape;
    /** Where this chunk's part of the open key / value / feature run starts (0: it began earlier). */
    let keyStart = inString && depth === 1 && this.member === Member.InKey ? 0 : -1;
    let valueStart = this.member === Member.InString || this.member === Member.InScalar || this.member === Member.InComposite ? 0 : -1;
    /** The first feature this chunk completes starts here (0: in the carry). */
    let runStart = this.carry.length > 0 ? 0 : -1;
    /** Just past the last feature this chunk completes. */
    let runEnd = -1;
    /** Where the feature still open at the chunk's end starts in it. */
    let openStart = -1;

    while (i < n) {
      if (inString) {
        // Strings are short and need no scan of their own: to the closing quote.
        while (i < n) {
          const s = chunk[i]!;
          if (escape) escape = false;
          else if (s === BACKSLASH) escape = true;
          else if (s === QUOTE) break;
          i++;
        }
        if (i === n) break;
        inString = false;
        if (depth === 1) {
          if (this.member === Member.InKey) {
            this.keyParts.push(chunk.subarray(keyStart, i));
            this.key = this.text(this.keyParts, true);
            this.keyParts = [];
            keyStart = -1;
            this.member = Member.Colon;
          } else if (this.member === Member.InString) {
            this.finishValue(chunk.subarray(valueStart, i + 1));
            valueStart = -1;
          }
        }
        i++;
        continue;
      }
      // Inside a feature, or another member's object or array: only nesting matters.
      if (depth > 2 || (depth === 2 && !this.inFeatures)) {
        // Numbers, commas, colons, letters, whitespace: skipped in a tight loop.
        while (i < n && STRUCTURAL[chunk[i]!] === 0) i++;
        if (i === n) break;
        const c = chunk[i]!;
        if (c === QUOTE) inString = true;
        else if (c === LBRACE || c === LBRACK) depth++;
        else if (c === RBRACE || c === RBRACK) {
          depth--;
          if (depth === 2 && this.inFeatures) {
            // A feature closed.
            runEnd = i + 1;
            openStart = -1;
            this.elem = Elem.CommaOrEnd;
          } else if (depth === 1) {
            this.finishValue(chunk.subarray(valueStart, i + 1));
            valueStart = -1;
          }
        }
        i++;
        continue;
      }
      const c = chunk[i]!;
      if (depth === 2) {
        // The `features` array, between its elements.
        if (!isSpace(c)) {
          if (c === LBRACE && this.elem !== Elem.CommaOrEnd) {
            depth = 3;
            openStart = i;
            if (runStart === -1) runStart = i;
          } else if (c === COMMA && this.elem === Elem.CommaOrEnd) {
            this.elem = Elem.Elem;
          } else if (c === RBRACK && this.elem !== Elem.Elem) {
            depth = 1;
            this.inFeatures = false;
            this.member = Member.After;
          } else if (this.elem === Elem.CommaOrEnd || c === COMMA || c === RBRACK || c === RBRACE || c === COLON) {
            throw new SplitError("invalid-json", `unexpected "${String.fromCharCode(c)}" in "features"`);
          } else {
            throw new SplitError("not-geojson", `an element of "features" is not an object`);
          }
        }
        i++;
        continue;
      }
      if (depth === 0) {
        if (!isSpace(c)) {
          if (this.closed) throw new SplitError("invalid-json", "data after the end of the document");
          // The main thread only hands over a document that starts with `{`.
          if (c !== LBRACE) throw new SplitError("invalid-json", "not a JSON object");
          depth = 1;
          this.member = Member.KeyOrEnd;
        }
        i++;
        continue;
      }
      // depth === 1: the top-level object's members.
      switch (this.member) {
        case Member.InScalar:
          if (isSpace(c) || c === COMMA || c === RBRACE) {
            this.finishValue(chunk.subarray(valueStart, i));
            valueStart = -1;
            continue; // the delimiter is read as `After`
          }
          break;
        case Member.KeyOrEnd:
        case Member.Key:
          if (c === QUOTE) {
            inString = true;
            this.member = Member.InKey;
            keyStart = i + 1;
          } else if (c === RBRACE && this.member === Member.KeyOrEnd) {
            depth = 0;
            this.closed = true;
          } else if (!isSpace(c)) throw new SplitError("invalid-json", "a key was expected");
          break;
        case Member.Colon:
          if (c === COLON) this.member = Member.Value;
          else if (!isSpace(c)) throw new SplitError("invalid-json", `":" was expected after "${this.key}"`);
          break;
        case Member.Value:
          if (isSpace(c)) break;
          if (c === LBRACK && this.key === "features" && !this.split && (this.type === undefined || this.type === "FeatureCollection")) {
            // The features, read element by element; the bytes before them are not needed again.
            depth = 2;
            this.inFeatures = true;
            this.split = true;
            this.elem = Elem.ElemOrEnd;
            this.whole = null;
            break;
          }
          valueStart = i;
          if (c === QUOTE) {
            inString = true;
            this.member = Member.InString;
          } else if (c === LBRACE || c === LBRACK) {
            depth = 2;
            this.member = Member.InComposite;
          } else if (c === COMMA || c === RBRACE || c === RBRACK || c === COLON) {
            throw new SplitError("invalid-json", `a value was expected after "${this.key}"`);
          } else this.member = Member.InScalar;
          break;
        case Member.After:
          if (c === COMMA) this.member = Member.Key;
          else if (c === RBRACE) {
            depth = 0;
            this.closed = true;
          } else if (!isSpace(c)) throw new SplitError("invalid-json", `"," or "}" was expected after "${this.key}"`);
          break;
      }
      i++;
    }

    // The features this chunk completed: one parse.
    if (runEnd !== -1) {
      const run = this.carry.length > 0 ? concat([...this.carry, chunk.subarray(0, runEnd)]) : chunk.subarray(runStart, runEnd);
      this.carry = [];
      this.parseRun(run);
    }
    // A feature that goes on in the next chunk.
    if (depth > 2 && this.inFeatures) {
      if (openStart !== -1) this.carry = [chunk.subarray(openStart)];
      else this.carry.push(runEnd === -1 ? chunk : chunk.subarray(runEnd));
    }
    if (keyStart !== -1) this.keyParts.push(chunk.subarray(keyStart));
    if (valueStart !== -1) this.valueParts.push(chunk.subarray(valueStart));

    this.depth = depth;
    this.inString = inString;
    this.escape = escape;
  }

  /** The file has ended. Throws {@link SplitError}; a single Feature or geometry is delivered here. */
  end(): void {
    if (!this.closed || this.depth !== 0 || this.inString) throw new SplitError("invalid-json", "the document ends early");
    if (this.split) {
      if (this.type !== "FeatureCollection") throw new SplitError("not-geojson", "not a FeatureCollection");
      return;
    }
    // No `features` read element by element: the document whole (it was checked member by member).
    const value = JSON.parse(this.text(this.whole ?? [], false)) as Record<string, unknown>;
    this.whole = null;
    if (value["type"] === "Feature") this.onFeatures([value]);
    else if (typeof value["type"] === "string" && GEOMETRY_TYPES.has(value["type"])) {
      this.onFeatures([{ type: "Feature", properties: {}, geometry: value }]);
    } else if (value["type"] === "FeatureCollection" && Array.isArray(value["features"])) {
      this.onFeatures(value["features"] as unknown[]);
    } else throw new SplitError("not-geojson", "not a FeatureCollection");
  }

  /** A run of complete features, `{…}, {…}`, parsed as one array. */
  private parseRun(run: Uint8Array): void {
    let features: unknown[];
    try {
      features = JSON.parse(`[${this.decoder.decode(run)}]`) as unknown[];
    } catch (error) {
      throw new SplitError("invalid-json", String((error as Error).message));
    }
    this.onFeatures(features);
  }

  /** A member's value is complete: checked, and kept when it is `type`. */
  private finishValue(last: Uint8Array): void {
    this.valueParts.push(last);
    const text = this.text(this.valueParts, false);
    this.valueParts = [];
    this.member = Member.After;
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch (error) {
      throw new SplitError("invalid-json", String((error as Error).message));
    }
    if (this.key === "type") this.type = value;
  }

  /** Bytes as text; a key's are a JSON string's contents (escapes and all). */
  private text(parts: readonly Uint8Array[], key: boolean): string {
    const text = this.decoder.decode(concat(parts));
    if (!key) return text;
    if (!text.includes("\\")) return text;
    try {
      return JSON.parse(`"${text}"`) as string;
    } catch (error) {
      throw new SplitError("invalid-json", String((error as Error).message));
    }
  }
}
