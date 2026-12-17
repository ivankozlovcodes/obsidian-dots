---
created: <% tp.date.now("YYYY-MM-DD") %>
creator: <% "human" %>
type: project
status: Active
area: ""
start: ""
end: ""
depends-on: ""
milestone: false
description: ""
cssclasses:
  - wide-embeds
  - bases-clean
  - bd-no-props
---

```ik-widgets
cockpit-header
```

`BUTTON[bd-new-task, bd-herdr, bd-jump, bd-archive-project]`

# Goal
<% tp.file.cursor() %>

> [!grid|1]
> > [!cell|red toolbar] Blockers
> > ![[_/bases/Tasks.base#Project Blockers]]

# Active Tasks
> [!grid|1]
> > [!cell|notitle h300 toolbar] Active Tasks
> > ![[_/bases/Tasks.base#Project Active Tasks]]

# Notes
> [!grid|1]
> > [!cell|notitle h300 toolbar] Project Notes
> > ![[_/bases/shared/Project Notes.base#Project Notes]]

> [!fold]- Done tasks
> > [!grid|1]
> > > [!cell|notitle h300] Done Tasks
> > > ![[_/bases/Tasks.base#Project Done Tasks]]

> [!fold]- Archived tasks & project activity (90d)
> > [!grid|2]
> > > [!cell|h240] Archived Tasks
> > > ![[_/bases/shared/TaskArchive.base#Project Tasks]]
> >
> > > [!cell|blue] Project Activity (90d)
> > > ![[_/bases/shared/Vault.base#Project Activity]]
