import { defineWorkspace } from "vitest/config";

// `vitest run` runs all three: the suite (vitest.config.ts), the corpora
// under the CDN build's yaml, its writer stubbed (vitest.config.cdn-yaml.ts,
// ml-7qa.5 U5), and the reader suites through the decode worker (below). A
// config file listed here must be named `vitest.config*`, and vitest 1.x
// keeps one config file per folder: a further project is written inline.
export default defineWorkspace([
  { extends: "./vitest.config.ts", test: { name: "core" } },
  "./vitest.config.cdn-yaml.ts",
  {
    // The reader suites again, every read through the decode worker's
    // protocol (ml-37r.18 U4): tests/helpers/decode-worker-channel.ts sets
    // the `"channel"` hook, so the worker half runs on this thread over a
    // `MessageChannel`. The suites' expectations, unchanged, are the parity
    // check — the same features, headers, supersession and failure wording
    // as the page's own decode.
    test: {
      name: "decode-worker",
      globals: true,
      environment: "jsdom",
      include: [
        "tests/formats/flatgeobuf.test.ts",
        "tests/formats/geoparquet.test.ts",
        "tests/formats/whole-file-guard.test.ts",
        "tests/formats/columns.test.ts",
        "tests/formats/student-path-polish.test.ts",
        "tests/formats/describe-failure.test.ts",
        "tests/renderer/cloud-sources.test.ts",
        "tests/renderer/cloud-reader-chunks.test.ts",
      ],
      setupFiles: ["tests/helpers/register-extensions.ts", "tests/helpers/decode-worker-channel.ts"],
    },
  },
]);
