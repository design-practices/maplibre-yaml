---
"@maplibre-yaml/effects": patch
"@maplibre-yaml/core": patch
---

An effect's texture URLs now honour the page's `allowedOrigins`. Before, a document could make the page request any origin by naming a URL as an effect's texture (tonal-hatch's `atlas:`, or any `textures()` entry), bypassing the policy every other document URL goes through. The effects runtime now asks the host's URL check before it fetches a texture: a refused URL is never requested, and the effect declares absence with core's usual wording (``texture "u_atlas": `https://…` wasn't requested: its origin, …, isn't in the page's allowedOrigins.``) while the static layer draws, its fallback. Hosts pass the check as `refuseUrl` — `attachEffects(map, layers, { refuseUrl })`, or the new optional third argument of core's `EffectsHost.attach(map, layers, { refuseUrl })` (still apiVersion 1) — built from their policy with `originRefusal(policy, [url])`, which core now exports. Named `images:` textures and URLs with no check passed behave as before.
