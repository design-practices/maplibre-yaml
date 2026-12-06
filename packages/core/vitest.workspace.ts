import { defineWorkspace } from "vitest/config";

// `vitest run` runs both: the suite (vitest.config.ts) and the corpora under
// the CDN build's yaml, its writer stubbed (vitest.config.cdn-yaml.ts,
// ml-7qa.5 U5). A config file listed here must be named `vitest.config*`.
export default defineWorkspace([{ extends: "./vitest.config.ts", test: { name: "core" } }, "./vitest.config.cdn-yaml.ts"]);
