---
type: task
status: Backlog
priority: Medium
horizon: Backlog
week: ""
scheduled: ""
est: ""
created: <% tp.date.now("YYYY-MM-DD") %>
creator: <% "human" %>
modifier: ""
assignee: ""
reviewer: ""
completed: ""
project: ""
blocker: []
cls: []
description: ""
tags: []
---
# Goal
<% tp.file.cursor() %>

# Waiting on
None. Fill the blocker field when the task waits on something outside. Tag the task `#needs-human-review` and say here in one line what is asked when it needs the human.

# Next steps
1. First concrete step.
2. Second concrete step.

# Result
Proof links only: CLs, test runs, diffs, or updated notes.

# Context
Keep this card scannable in 10 seconds. Put deep analysis, command logs, and technical context in [[wiki/]] and link those pages here.
