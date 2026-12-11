---
graph-presets-plugin: basic
---


---
```yaml:graph-preset
collapse-filter: false
search: " -file:index -file:log -path:82-audit -path:tmp"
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
  - query: path:90-archives/projects
    color:
      a: 1
      rgb: 8026746
  - query: path:90-archives/issues
    color:
      a: 1
      rgb: 5921370
  - query: path:90-archives
    color:
      a: 1
      rgb: 3158064
  - query: tag:#anno-hominis  OR file:human OR path:human
    color:
      a: 1
      rgb: 16777215
  - query: path:wiki/people
    color:
      a: 1
      rgb: 3800968
  - query: path:wiki/
    color:
      a: 1
      rgb: 11060083
  - query: '["type":project]'
    color:
      a: 1
      rgb: 13989439
  - query: path:projects path:tasks/
    color:
      a: 1
      rgb: 14916206
  - query: path:81-issues
    color:
      a: 1
      rgb: 13648469
  - query: path:80-ai
    color:
      a: 1
      rgb: 10389192
  - query: path:82-skills
    color:
      a: 1
      rgb: 12035544
  - query: path:00-inbox
    color:
      a: 1
      rgb: 15054183
  - query: path:01-daily
    color:
      a: 1
      rgb: 15584147
  - query: path:10-areas
    color:
      a: 1
      rgb: 5223423
  - query: path:30-resources
    color:
      a: 1
      rgb: 8364106
collapse-display: false
showArrow: false
textFadeMultiplier: -1.9
nodeSizeMultiplier: 2.2
lineSizeMultiplier: 0.7
collapse-forces: false
centerStrength: 0.296023235031278
repelStrength: 20
linkStrength: 0.5
linkDistance: 185
scale: 0.015138533681819971
close: false
```

