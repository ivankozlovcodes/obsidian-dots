---
created: 2026-12-05
creator: 9a49adf5-ce27-403c-8d96-fbf8cc5059a9
description: Settings for daily notes, the home dashboard, and the scratchpad.
home note: "[[HOME]]"
scratchpad note: "[[SCRATCHPAD]]"
todo heading: "[[_/templates/00-daily-note#todo]]"
notes heading: Notes
ai heading: "[[_/templates/00-daily-note#AI]]"
aliases key: aliases
---
# notes
- home note: points to the main vault dashboard note, and if wrong navigation links back to home break.
- scratchpad note: points to the root scratchpad scanned for quick inline todos, and if wrong scratchpad todos disappear from daily and inbox widgets.

# daily headings
- todo heading: links to the todo section in the daily note template, and if wrong daily widgets cannot find or add today's tasks.
- notes heading: plain heading text written by the day wrap-up widget because the daily template has no notes heading, and if wrong wrap-up entries land under the wrong section name.
- ai heading: links to the agent message section in the daily note template, and if wrong daily widgets miss notes left by agents.

# frontmatter keys
- aliases key: names the property holding alternate names on a note, and if wrong alias lookups on daily notes, people, and projects fail.
