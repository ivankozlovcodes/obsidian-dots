---
created: <% tp.date.now("YYYY-MM-DD") %>
---

# Journal
```dataview
LIST
WHERE Date AND Date = this.file.day
```
---
```contributionGraph
title: Contributions
graphType: default
dateRangeValue: 180
dateRangeType: LATEST_DAYS
startOfWeek: 0
showCellRuleIndicators: true
titleStyle:
  textAlign: left
  fontSize: 15px
  fontWeight: normal
dataSource:
  type: PAGE
  value: ""
  dateField:
    formatType: moment
    type: FILE_CTIME
fillTheScreen: false
enableMainContainerShadow: false
cellStyleRules: []

```



