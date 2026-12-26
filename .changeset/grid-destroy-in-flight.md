---
"@maplibre-yaml/core": patch
---

A map destroyed while the grid chunk is still downloading no longer downloads grid frames afterwards: neither the next time frame a `type: grid` source warms its cache with, nor the source's own frame (a cached load carries no abort signal, so nothing used to stop it), and no field or `source:loaded` follows. A templated source registered and destroyed in the same turn likewise prefetches no next grid frame and preloads no first image frame, and a flow or field layer torn down while its source was being added no longer downloads the flow chunk.
