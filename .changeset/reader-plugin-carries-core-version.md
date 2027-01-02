---
"@maplibre-yaml/core": patch
---

Core's built-in formats reader now registers in the plugin slot at core's own package version (for example `0.12.0`) instead of the placeholder `built-in`, so plugin-slot console messages that name it, such as a second `reader` plugin being refused, read `@maplibre-yaml/core@<version>`. The version now comes from `package.json` at build time, as the effects and 3D Tiles packages' registrations now do too.
