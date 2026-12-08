---
created: 2026-12-05
creator: 9a49adf5-ce27-403c-8d96-fbf8cc5059a9
description: Settings for task, project, area, and issue notes that bases cannot supply.
tasks base: "[[_/bases/Tasks.base]]"
task template: "[[_/templates/20-task]]"
project template: "[[_/templates/20-project]]"
area template: "[[_/templates/10-area]]"
issue template: "[[_/templates/81-issue]]"
resource template: "[[_/templates/30-resource]]"
archive folders:
  - "[[90-archives/sharps]]"
skip folders:
  - .trash
  - "[[80-ai/START HERE]]"
  - tmp
goal heading: "[[_/templates/20-task#Goal]]"
waiting on heading: "[[_/templates/20-task#Waiting on]]"
next steps heading: "[[_/templates/20-task#Next steps]]"
result heading: "[[_/templates/20-task#Result]]"
context heading: "[[_/templates/20-task#Context]]"
status key: status
priority key: priority
blocker key: blocker
project key: project
created key: created
completed key: completed
completed at key: completed-at
cls key: cls
handed in by key: handed-in-by
reviewed by key: reviewed-by
area key: area
type key: type
description key: description
source key: source
priority order:
  - Critical
  - High
  - Medium
  - Low
---
# notes and folders
- tasks base: points to the tasks base file so widgets can read task views and status order, and if wrong task boards and status lists fail to load.
- task template: points to the template used when creating a new task note, and if wrong the new task command and project wizard cannot scaffold tasks.
- project template: points to the template used when creating a new project cockpit, and if wrong the new project command and wizard cannot scaffold projects.
- area template: points to the template used when creating a new area hub, and if wrong the new area command cannot scaffold areas.
- issue template: points to the template used when creating a new issue, and if wrong the new issue command cannot scaffold an issue note.
- resource template: points to the template used when creating a new resource note, and if wrong the new resource command cannot scaffold resources.
- archive folders: lists anchor notes inside archived folders that widgets skip when scanning active work, and if wrong archived notes leak into active views.
- skip folders: lists non-active folders to ignore using an anchor note where one exists and plain paths for .trash and tmp, and if wrong scratch or deleted notes show up in widgets.

# task headings
- goal heading: links to the goal section in the task template, and if wrong task cards cannot read or display a task goal.
- waiting on heading: links to the waiting on section in the task template, and if wrong blocked task views miss the waiting details.
- next steps heading: links to the next steps section in the task template, and if wrong task summaries cannot pull the next actions.
- result heading: links to the result section in the task template, and if wrong completed task views miss proof links and outcomes.
- context heading: links to the context section in the task template, and if wrong context widgets cannot find or append background links.

# frontmatter keys
- status key: names the property holding a task or project status, and if wrong status filters and groupings break across task widgets.
- priority key: names the property holding task priority, and if wrong task sorting and priority badges stop working.
- blocker key: names the property saying who or what blocks a task, and if wrong blocked items disappear from waiting views.
- project key: names the property linking a task or issue to its project, and if wrong project cockpits cannot group their tasks.
- created key: names the property recording when a note was created, and if wrong date sorting and age indicators break.
- completed key: names the property marking a task completion date, and if wrong recently completed lists miss finished tasks.
- completed at key: names the property recording a task completion timestamp, and if wrong time-ordered completion views lose precision.
- cls key: names the property listing changelists attached to a task, and if wrong task review and completion checks miss linked changelists.
- handed in by key: names the property recording which session submitted a task for review, and if wrong review handoff checks fail.
- reviewed by key: names the property recording who reviewed a task, and if wrong completion checks cannot verify that a task was reviewed.
- area key: names the property linking a project to its parent area, and if wrong area dashboards cannot list their projects.
- type key: names the property identifying what kind of note a file is, and if wrong widgets misclassify projects and issues.
- description key: names the property holding a one-line summary of a note, and if wrong card subtitles and table summaries go blank.
- source key: names the property recording where an issue came from, and if wrong issue triage views lose the origin link.
- priority order: lists task priority names from highest to lowest, and if wrong task sorting and high-priority filters stop ranking tasks properly.
