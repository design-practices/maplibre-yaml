/**
 * Streaming FeatureCollection splitter (prototype, ml-37r.18 U0).
 *
 * Feed it the bytes of a GeoJSON FeatureCollection in arbitrary chunks; it
 * calls `onFeature(bytes)` with the UTF-8 bytes of each element of the
 * top-level `features` array, so each feature is `JSON.parse`d on its own and
 * no string the size of the file ever exists (V8 caps strings at ~512 MiB;
 * PLUTO's full-column GeoJSON is 1.7 GB). Other top-level members are skipped.
 *
 * A byte-level state machine: depth of `{`/`[`, in-string, escape. Multi-byte
 * UTF-8 never contains bytes < 0x80, so scanning bytes is safe. The hot loop
 * keeps its state in locals; inside a string it jumps to the next quote or
 * backslash with indexOf.
 */
export class FeatureSplitter {
  constructor(onFeature) {
    this.onFeature = onFeature;
    this.depth = 0;
    this.inString = false;
    this.escape = false;
    this.inFeatures = false;
    /** The last string seen at depth 1 (the key before a value). */
    this.key = "";
    /** Bytes of a depth-1 string split across chunks. */
    this.keyPart = "";
    /** Bytes of the feature being read, across chunks. */
    this.parts = [];
    this.carried = false;
    this.count = 0;
  }

  push(chunk) {
    const n = chunk.length;
    let depth = this.depth;
    let inString = this.inString;
    let escape = this.escape;
    let inFeatures = this.inFeatures;
    let start = this.carried ? 0 : -1;
    let keyStart = inString && depth === 1 ? 0 : -1;
    let i = 0;
    while (i < n) {
      if (inString) {
        // GeoJSON strings are short: a plain loop beats indexOf's call cost.
        let q = i;
        while (q < n) {
          const s = chunk[q];
          if (escape) escape = false;
          else if (s === 0x5c) escape = true;
          else if (s === 0x22) break;
          q++;
        }
        if (q === n) {
          i = n;
          break;
        }
        inString = false;
        if (keyStart !== -1) {
          this.key = this.keyPart + String.fromCharCode.apply(null, chunk.subarray(keyStart, q));
          this.keyPart = "";
          keyStart = -1;
        }
        i = q + 1;
        continue;
      }
      const c = chunk[i];
      // Digits, signs, commas, colons, letters, whitespace: nothing to do.
      if (CLASS[c] === 0) {
        i++;
        continue;
      }
      if (c === 0x22) {
        inString = true;
        if (depth === 1) keyStart = i + 1;
      } else if (c === 0x7b || c === 0x5b) {
        if (depth === 1 && c === 0x5b && this.key === "features") inFeatures = true;
        else if (depth === 2 && inFeatures && c === 0x7b) start = i;
        depth++;
      } else if (c === 0x7d || c === 0x5d) {
        depth--;
        if (depth === 2 && inFeatures && c === 0x7d) {
          const tail = chunk.subarray(start === -1 ? 0 : start, i + 1);
          if (this.parts.length) {
            this.parts.push(tail);
            this.emit(concat(this.parts));
            this.parts = [];
          } else this.emit(tail);
          start = -1;
        } else if (depth === 1 && inFeatures && c === 0x5d) inFeatures = false;
      }
      i++;
    }
    if (inString && keyStart !== -1) this.keyPart += String.fromCharCode.apply(null, chunk.subarray(keyStart, n));
    // A feature continues into the next chunk.
    this.carried = start !== -1;
    if (this.carried) this.parts.push(chunk.slice(start));
    this.depth = depth;
    this.inString = inString;
    this.escape = escape;
    this.inFeatures = inFeatures;
  }

  emit(bytes) {
    this.count++;
    this.onFeature(bytes);
  }
}

/** 1 for the bytes the scanner acts on outside strings: " { } [ ]. */
const CLASS = new Uint8Array(256);
for (const c of [0x22, 0x7b, 0x7d, 0x5b, 0x5d]) CLASS[c] = 1;

function concat(parts) {
  let len = 0;
  for (const p of parts) len += p.length;
  const out = new Uint8Array(len);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}
