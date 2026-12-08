---
version: 97d7d6d4f161addd74c002dec1b5668f7ee66e7a0b4e573bc9e89672eb08f990
score: 0
creator: "[[scry/main]]"
modifier: "[[d669c7d3-0cb5-404d-9f51-08422413e719]]"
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
collapse-color-groups: false
colorGroups:
  - query: tag:#anno-hominis  OR file:human OR path:human
    color:
      a: 1
      rgb: 2588065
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
      rgb: 5083278
      a: 1
  - query: path:tmp
    color:
      rgb: 5731728
      a: 1
  - query: path:skills
    color:
      rgb: 10616586
      a: 1
  - query: path:inbox
    color:
      rgb: 14614282
      a: 1
  - query: path:archive/tasks
    color:
      rgb: 9119527
      a: 1
  - query: path:archive/issues
    color:
      rgb: 6770978
      a: 1
  - query: path:archive
    color:
      rgb: 3158064
      a: 1
  - query: path:archive/projects
    color:
      a: 1
      rgb: 9388569
collapse-display: false
showArrow: false
textFadeMultiplier: -1.9
nodeSizeMultiplier: 2.2
lineSizeMultiplier: 0.7
collapse-forces: false
centerStrength: 0.3
repelStrength: 20
linkStrength: 0.5
linkDistance: 185
scale: 0.09074447776239412
close: true
```

