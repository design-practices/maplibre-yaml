---
"@maplibre-yaml/core": patch
---

The parameters panel's checkbox rows (each layer's show/hide toggle and a boolean parameter) are now at least 24 px tall, meeting WCAG 2.2's minimum target size (2.5.8). They were 19 px tall with 4 px between them, too small to tap reliably on a phone. The whole row, caption included, is the target; rows now sit flush at a 24 px pitch, so a panel grows by about 1 px per checkbox row.
