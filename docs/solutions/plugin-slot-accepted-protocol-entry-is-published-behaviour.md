---
title: Adding a kind to the plugin slot's ACCEPTED map changes what registerPlugin refuses, so it is published behaviour that needs a changeset
date: 2027-01-01
tags: [plugin-slot, changesets, adr-002, reader]
modules: [packages/core/src/plugins.ts, packages/effects/src/host.ts]
---

# Problem

Reader U1 (ml-0vdf.9) added `READER_PROTOCOL = 1`, `"reader"` to
`PluginKind`, and a `reader: [1]` entry to the slot's `ACCEPTED` map, all
described as "additive, types only". The review pass caught that the third
is not.

# Why

`registerPlugin` refuses a registration whose protocol is outside the
accepted range for its kind, and stores any protocol for a kind the map
does not list. Listing `reader` therefore changes an observable outcome for
anyone already registering a `reader` kind under an unlisted protocol: today
it is stored, afterwards it is refused. CLAUDE.md treats any consumer-
observable change as published surface, which needs a changeset. The
`PluginKind` literal and the protocol constant are type-only on an open
string union and observably change nothing.

# Resolution

The `ACCEPTED` entry leaves U1 and joins U3, the unit that registers the
`reader` kind, where it ships with the changeset that describes the new
kind. The effects package's copy of `PluginKind` follows the core one, as
its diff test requires.

# Rule

In the plugin slot, constants and type literals are free; anything that
changes what `registerPlugin` accepts or refuses ships with the
registration it serves, and with a changeset.
