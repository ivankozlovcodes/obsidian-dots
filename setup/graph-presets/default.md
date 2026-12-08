---
graph-presets-plugin: basic
---


---
```yaml:graph-preset
collapse-filter: false
search: ""
showTags: false
showAttachments: false
hideUnresolved: true
showOrphans: true
localBacklinks: true
localForelinks: true
localInterlinks: true
localJumps: 2
collapse-color-groups: false
colorGroups:
  - query: tag:#anno-hominis  OR file:human OR path:human
    color:
      a: 1
      rgb: 2588065
  - query: path:wiki/
    color:
      a: 1
      rgb: 5431473
  - query: '["type":project]'
    color:
      a: 1
      rgb: 15954476
  - query: path:projects -["type":projects]
    color:
      a: 1
      rgb: 16291358
  - query: path:tasks
    color:
      a: 1
      rgb: 16335172
  - query: path:issues
    color:
      a: 1
      rgb: 16369488
  - query: path:context/people
    color:
      a: 1
      rgb: 5083278
  - query: path:tmp
    color:
      a: 1
      rgb: 5731728
  - query: path:skills
    color:
      a: 1
      rgb: 10616586
  - query: path:inbox
    color:
      a: 1
      rgb: 14614282
  - query: path:archive/tasks
    color:
      a: 1
      rgb: 9119527
  - query: path:archive/issues
    color:
      a: 1
      rgb: 6770978
  - query: path:archive
    color:
      a: 1
      rgb: 3158064
  - query: path:archive/projects
    color:
      a: 1
      rgb: 9388569
collapse-display: true
showArrow: false
textFadeMultiplier: -1.9
nodeSizeMultiplier: 2.2
lineSizeMultiplier: 0.7
collapse-forces: false
centerStrength: 0.3
repelStrength: 20
linkStrength: 0.5
linkDistance: 185
scale: 0.09610953306708526
close: false
```

