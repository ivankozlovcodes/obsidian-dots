---
title: Human Task Queries
tags:
  - anno-hominis
---
# Due & Scheduled
```tasks
(status.type is TODO) OR (status.type is IN_PROGRESS)
(has due date) OR (has scheduled date)
path does not include /tasks/
path does not include _/demos/
path does not include _/tasks/
path does not include archive/
path does not include archived/
path does not include .trash/
path does not include templates/
path does not include audit/
path does not include conv/
path does not include issues/
path does not include tmp/
path does not include skills/
path does not include wiki/
filename does not include (T)
sort by due
sort by priority
```

# High Priority
```tasks
(status.type is TODO) OR (status.type is IN_PROGRESS)
priority is above medium
path does not include /tasks/
path does not include _/demos/
path does not include _/tasks/
path does not include archive/
path does not include archived/
path does not include .trash/
path does not include templates/
path does not include audit/
path does not include conv/
path does not include issues/
path does not include tmp/
path does not include skills/
path does not include wiki/
filename does not include (T)
sort by priority
sort by due
```

# Daily & Inbox
```tasks
(status.type is TODO) OR (status.type is IN_PROGRESS)
path includes inbox/
path does not include /tasks/
path does not include _/demos/
path does not include _/tasks/
path does not include archive/
path does not include archived/
path does not include .trash/
path does not include templates/
path does not include audit/
path does not include conv/
path does not include issues/
path does not include tmp/
path does not include skills/
path does not include wiki/
filename does not include (T)
group by filename
sort by priority
sort by due
limit 20
short mode
```

# Meetings & Notes
```tasks
(status.type is TODO) OR (status.type is IN_PROGRESS)
path does not include inbox/
path does not include /tasks/
path does not include _/demos/
path does not include _/tasks/
path does not include archive/
path does not include archived/
path does not include .trash/
path does not include templates/
path does not include audit/
path does not include conv/
path does not include issues/
path does not include tmp/
path does not include skills/
path does not include wiki/
filename does not include (T)
group by folder
sort by priority
sort by due
limit 20
short mode
```

# Recently Completed
```tasks
done
done after 7 days ago
path does not include /tasks/
path does not include _/demos/
path does not include _/tasks/
path does not include archive/
path does not include archived/
path does not include .trash/
path does not include templates/
path does not include audit/
path does not include conv/
path does not include issues/
path does not include tmp/
path does not include skills/
path does not include wiki/
filename does not include (T)
sort by done reverse
limit 15
short mode
```

# Human Quick Todos
```tasks
(status.type is TODO) OR (status.type is IN_PROGRESS)
path does not include /tasks/
path does not include _/demos/
path does not include _/tasks/
path does not include _/templates/
path does not include 90-archives/
path does not include archive/
path does not include archived/
path does not include .trash/
path does not include 80-ai/
path does not include tmp/
path does not include wiki/
path does not include conv/
path does not include audit/
path does not include issues/
path does not include 81-issues/
path does not include templates/
path does not include 82-skills/
path does not include skills/
filename does not include (T)
group by folder
sort by priority
sort by due
limit 15
short mode
```