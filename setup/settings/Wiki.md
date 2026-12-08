---
created: 2026-12-05
creator: 9a49adf5-ce27-403c-8d96-fbf8cc5059a9
description: Settings for the wiki log, topic index, and wiki page frontmatter keys.
log note: "[[wiki/log]]"
index note: "[[wiki/index]]"
updated key: updated
sources key: sources
---
# notes
- log note: points to the append-only wiki ingest and lint log, and if wrong wiki activity widgets cannot read recent entries.
- index note: points to the main wiki topic index, and if wrong wiki navigation and overview widgets cannot link to the catalog.

# frontmatter keys
- updated key: names the property recording when a wiki page was last refreshed, and if wrong staleness checks and recent-update lists break.
- sources key: names the property listing source notes or URLs backing a wiki page, and if wrong provenance widgets show no sources.
