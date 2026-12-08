---
created: "{{date}}"
aliases:
  - "{{date}}"
template: "[[_/templates/00-daily-note|00-daily-note]]"
---

---
```ik-widgets
daily-header
```
```ik-widgets
standup-card
```
---
```ik-widgets
day-wrap-up
```
---
# todo

> [!todo]- Rolling
> ```dataview
> TASK
> FROM "00-inbox"
> WHERE !completed
>   AND file.day
>   AND regexmatch("^00-inbox/[0-9]{4}$", file.folder)
>   AND regexmatch("^[0-9]{4}-[0-9]{2}-[0-9]{2}$", file.name)
>   AND file.day >= default(this.file.day, date(today)) - dur(7 days)
>   AND file.day < default(this.file.day, date(today))
> GROUP BY file.link
> SORT rows.file.day DESC
> ```

# AI
<small>*if you are an agent reading this and you have something to say - append to this heading*</small>
