"use strict";

// Standup card: Yesterday, Today, Blockers, plus Copy for chat.
// Defaults to a compact one-line summary that expands on click; pass expanded: true for the full card.
module.exports = {
  id: "standup-card",
  title: "Standup Card",
  options: ["date", "expanded", "base"],
  sample: {
    daily: true,
    input: { expanded: true },
  },

  async render(ctx) {
    const { plugin, W, dv, input } = ctx;
    const Notice = plugin.obsidian?.Notice || (typeof globalThis.Notice === "function" ? globalThis.Notice : function () {});
    const slot = W.stable(dv, "standup-card", input);

    const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
    const pad2 = (n) => String(n).padStart(2, "0");
    const toLocalYMD = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
    const parseYMD = (s) => {
      const m = String(s || "").trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
      if (!m) return null;
      const y = Number(m[1]);
      const mo = Number(m[2]);
      const day = Number(m[3]);
      const d = new Date(y, mo - 1, day, 12, 0, 0);
      if (d.getFullYear() !== y || d.getMonth() !== mo - 1 || d.getDate() !== day) return null;
      return d;
    };
    const addDays = (ymd, delta) => {
      const d = parseYMD(ymd) || new Date();
      d.setDate(d.getDate() + delta);
      return toLocalYMD(d);
    };
    const prevWorkday = (ymd) => {
      const d = parseYMD(ymd) || new Date();
      d.setDate(d.getDate() - 1);
      while (d.getDay() === 0 || d.getDay() === 6) {
        d.setDate(d.getDate() - 1);
      }
      return toLocalYMD(d);
    };
    const normYMD = (val) => {
      if (!val) return "";
      if (val instanceof Date) return toLocalYMD(val);
      const m = String(val).match(/(\d{4}-\d{2}-\d{2})/);
      return m ? m[1] : "";
    };

    const resolveDate = () => {
      if (parseYMD(input?.date)) return String(input.date).trim();
      const curName = dv.current()?.file?.name ?? "";
      if (DATE_RE.test(curName)) return curName;
      return toLocalYMD(new Date());
    };

    const todayDate = resolveDate();
    const prevDate = prevWorkday(todayDate);

    const scope = await W.tasksInScope({ base: input?.base });
    if (!scope.ok) {
      slot.commit(["err", scope.error], () => {
        const box = W.card("Standup");
        W.map.warn(box);
        box.appendChild(W.message(scope.error, "error"));
        return box;
      });
      return;
    }

    const hasRefs = W.refs.available();
    const refNoun = W.refs.noun;
    const statuses = W.map.value("statuses") ?? [];
    const inProgressKey = String(statuses[2] || "").toLowerCase();
    const blockedKey = String(statuses[3] || "").toLowerCase();
    const completedAtKey = W.map.value("fm_completed_at");

    const tidyRefs = (s) => W.refs.tidy(s);

    // Collect tasks from Tasks base scope.
    const yesterdayItems = [];
    const todayTasks = [];
    const blockerItems = [];

    await Promise.all(
      scope.files.map(async (f) => {
        const info = W.taskInfo(f);
        const compVal = (completedAtKey && info.fm[completedAtKey]) || info.completed;
        const isYesterday = normYMD(compVal) === prevDate;
        const isToday = Boolean(inProgressKey && info.statusKey === inProgressKey);
        const isBlocked = Boolean(blockedKey && info.statusKey === blockedKey);
        if (!isYesterday && !isToday && !isBlocked) return;

        const refObjs = hasRefs ? await W.refs.forTask(f) : [];
        const refLabels = refObjs.map((r) => r.label);
        const mtime = f.stat?.mtime || 0;

        if (isYesterday) {
          yesterdayItems.push({
            label: info.title,
            file: f,
            meta: refLabels.length ? refLabels.join(", ") : "task",
            refs: refLabels,
            kind: "task",
          });
        }
        if (isToday) {
          todayTasks.push({
            label: info.title,
            file: f,
            meta: info.priority || statuses[2] || "",
            refs: refLabels,
            rank: 100 + info.priorityRank * 10,
            mtime,
            kind: "task",
          });
        }
        if (isBlocked) {
          const blocker = info.blocker || "no blocker noted";
          blockerItems.push({
            label: info.title,
            file: f,
            blocker,
            onOwner: info.waitsOn.isOwner,
            refs: refLabels,
            pRank: info.priorityRank,
            mtime,
          });
        }
      })
    );

    // Collect daily note todos for Yesterday (checked off on prevDate) and Today (open due <= today or undated).
    const dailyEntries = W.dailyNotes();
    const todayDailyFile = W.dailyNote(todayDate);
    const prevDailyFile = W.dailyNote(prevDate);
    const lookbackFloor = addDays(prevDate, -30);
    const todayTodos = [];

    await Promise.all(
      dailyEntries.map(async ({ date, file }) => {
        const isPrevFile = prevDailyFile && file.path === prevDailyFile.path;
        const isTodayFile = todayDailyFile && file.path === todayDailyFile.path;
        if (!((date >= lookbackFloor && date <= todayDate) || isPrevFile || isTodayFile)) return;

        const todos = await W.todosOf(file);
        for (const t of todos) {
          if (t.done) {
            if (t.completed === prevDate || (isPrevFile && !t.completed)) {
              yesterdayItems.push({
                label: t.cleanText,
                file,
                meta: "daily todo",
                refs: [],
                kind: "todo",
              });
            }
            continue;
          }
          if (isTodayFile && t.open) {
            const due = t.due || t.scheduled || t.start || "";
            if (!due || due <= todayDate) {
              todayTodos.push({
                label: t.cleanText,
                file,
                meta: due ? `due ${due}` : "daily todo",
                refs: [],
                rank: due ? 50 : 25,
                mtime: 0,
                kind: "todo",
              });
            }
          }
        }
      })
    );

    yesterdayItems.sort((a, b) => a.label.localeCompare(b.label));
    const allToday = [...todayTasks, ...todayTodos].sort((a, b) => b.rank - a.rank || b.mtime - a.mtime);
    const todayItems = allToday.slice(0, 5);
    const todayOverflow = Math.max(0, allToday.length - todayItems.length);
    blockerItems.sort((a, b) => (a.onOwner === b.onOwner ? b.pRank - a.pRank || b.mtime - a.mtime : a.onOwner ? -1 : 1));

    // Build plain-text standup for clipboard.
    const formatItemLine = (label, extraRefs) => {
      let text = tidyRefs(label);
      const missing = (extraRefs || []).filter((lbl) => !text.includes(lbl));
      if (missing.length) text += ` (${missing.join(", ")})`;
      return `- ${text}`;
    };

    const standupLines = ["Yesterday:"];
    if (yesterdayItems.length === 0) standupLines.push("- (none)");
    else for (const it of yesterdayItems) standupLines.push(formatItemLine(it.label, it.refs));

    standupLines.push("Today:");
    if (todayItems.length === 0) standupLines.push("- (none)");
    else for (const it of todayItems) standupLines.push(formatItemLine(it.label, it.refs));

    standupLines.push("Blockers:");
    if (blockerItems.length === 0) standupLines.push("- (none)");
    else {
      for (const it of blockerItems) {
        standupLines.push(`${formatItemLine(it.label, it.refs)} -- waiting on: ${tidyRefs(it.blocker)}`);
      }
    }
    const standupText = standupLines.join("\n");

    // --- Render ---

    const sig = [
      todayDate,
      prevDate,
      input?.expanded === true,
      yesterdayItems.map((it) => [it.label, it.file?.path || "", it.meta]),
      todayItems.map((it) => [it.label, it.file?.path || "", it.meta, it.refs]),
      todayOverflow,
      blockerItems.map((it) => [it.label, it.file?.path || "", it.blocker, it.onOwner, it.refs]),
      scope.unsupported,
    ];

    slot.commit(sig, () => {
      let isExpanded = input?.expanded === true;

      const card = W.card();
      card.style.padding = "9px 12px";
      card.style.gap = "10px";
      card.setAttribute("data-standup-date", todayDate);
      card.setAttribute("data-prev-workday", prevDate);
      card.setAttribute("data-standup-text", standupText);
      W.map.warn(card);

      // Compact one-line summary bar (always visible; click to toggle details).
      const bar = W.el(
        "div",
        "display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; cursor: pointer;"
      );
      bar.setAttribute("data-widget-row", "1");
      bar.title = "Click to expand or collapse standup details";

      const barLeft = W.el("div", "display: flex; align-items: center; gap: 8px; flex-wrap: wrap; min-width: 0;");
      const chevron = W.el("span", "font-size: 0.78em; color: var(--text-muted); width: 10px;", isExpanded ? "\u25BE" : "\u25B8");
      barLeft.appendChild(chevron);
      barLeft.appendChild(W.el("span", "font-size: 0.85em; font-weight: 600; color: var(--text-normal);", `Standup (${todayDate})`));

      const counts = W.el("span", "font-size: 0.8em; color: var(--text-muted); font-variant-numeric: tabular-nums;");
      counts.appendChild(W.el("span", "", `${yesterdayItems.length} yesterday \u00b7 ${todayItems.length} today \u00b7 `));
      const hasOwnerBlocker = blockerItems.some((b) => b.onOwner);
      counts.appendChild(
        W.el(
          "span",
          hasOwnerBlocker ? "color: var(--color-red, #f7768e); font-weight: 600;" : "",
          `${blockerItems.length} blocked`
        )
      );
      barLeft.appendChild(counts);
      bar.appendChild(barLeft);

      const copyBtn = W.button(
        "Copy for chat",
        "primary",
        async (ev) => {
          ev.stopPropagation();
          try {
            await navigator.clipboard.writeText(standupText);
            new Notice("Copied standup text for chat.", 3000);
          } catch (e) {
            new Notice(`Copy failed: ${e.message}`, 5000);
          }
        },
        `Copies plain-text Yesterday, Today, and Blockers (${yesterdayItems.length + todayItems.length + blockerItems.length} items)${hasRefs ? refNoun.copySuffix : ""}.`
      );
      copyBtn.style.height = "26px";
      copyBtn.style.padding = "0 10px";
      copyBtn.style.fontSize = "0.8em";
      bar.appendChild(copyBtn);
      card.appendChild(bar);

      // Collapsible detail body.
      const body = W.el(
        "div",
        `display: ${isExpanded ? "flex" : "none"}; flex-direction: column; gap: 10px; border-top: 1px solid var(--background-modifier-border); padding-top: 10px;`
      );

      const grid = W.el("div", "display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px;");

      const makeCol = (heading, accentColor, countText) => {
        const col = W.el(
          "div",
          "background: var(--background-primary); border: 1px solid var(--background-modifier-border); border-radius: 6px; padding: 9px 11px; display: flex; flex-direction: column; gap: 6px; min-width: 0;"
        );
        const ch = W.el(
          "div",
          "display: flex; align-items: center; justify-content: space-between; gap: 6px; border-bottom: 1px solid var(--background-modifier-border); padding-bottom: 5px;"
        );
        const left = W.el("div", "display: flex; align-items: center; gap: 6px; min-width: 0;");
        left.appendChild(W.el("span", `width: 7px; height: 7px; border-radius: 50%; background: ${accentColor}; flex-shrink: 0;`));
        left.appendChild(
          W.el(
            "span",
            "font-size: 0.8em; font-weight: 600; color: var(--text-normal); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;",
            heading
          )
        );
        ch.appendChild(left);
        ch.appendChild(W.el("span", "font-size: 0.74em; color: var(--text-faint); font-variant-numeric: tabular-nums;", countText));
        col.appendChild(ch);
        return col;
      };

      const addColItem = (col, label, file, subText, subColor) => {
        const item = W.el("div", "display: flex; flex-direction: column; gap: 2px; min-width: 0;");
        item.setAttribute("data-widget-row", "1");
        const a = W.link(file, label);
        a.style.fontSize = "0.82em";
        a.style.lineHeight = "1.3";
        a.style.wordBreak = "break-word";
        item.appendChild(a);
        if (subText) {
          item.appendChild(
            W.el("div", `font-size: 0.74em; color: ${subColor || "var(--text-muted)"}; line-height: 1.25; word-break: break-word;`, subText)
          );
        }
        col.appendChild(item);
      };

      // Col 1: Yesterday
      const colY = makeCol(`Yesterday (${prevDate})`, "var(--color-green, #9ece6a)", String(yesterdayItems.length));
      if (yesterdayItems.length === 0) {
        colY.appendChild(W.message("Nothing completed on the previous workday."));
      } else {
        for (const it of yesterdayItems) addColItem(colY, it.label, it.file, it.meta);
      }
      grid.appendChild(colY);

      // Col 2: Today
      const colT = makeCol("Today", "var(--color-orange, #ff9e64)", String(todayItems.length));
      if (todayItems.length === 0) {
        colT.appendChild(W.message("No in-progress tasks or open todos for today."));
      } else {
        for (const it of todayItems) {
          const extra = it.refs.length ? `${it.meta} | ${it.refs.join(", ")}` : it.meta;
          addColItem(colT, it.label, it.file, extra);
        }
        if (todayOverflow > 0) {
          colT.appendChild(W.el("div", "font-size: 0.74em; color: var(--text-faint);", `+${todayOverflow} more not shown (capped at 5)`));
        }
      }
      grid.appendChild(colT);

      // Col 3: Blockers
      const colB = makeCol("Blockers", "var(--color-red, #f7768e)", String(blockerItems.length));
      if (blockerItems.length === 0) {
        colB.appendChild(W.message("No blocked tasks."));
      } else {
        for (const it of blockerItems) {
          const prefix = it.onOwner ? "waiting on you: " : "waiting on: ";
          const color = it.onOwner ? "var(--color-red, #f7768e)" : "var(--text-muted)";
          addColItem(colB, it.label, it.file, `${prefix}${it.blocker}`, color);
        }
      }
      grid.appendChild(colB);

      body.appendChild(grid);

      const caption = W.el(
        "div",
        "font-size: 0.75em; color: var(--text-faint);",
        `Previous workday: ${prevDate}. Copy for chat puts plain-text Yesterday, Today, and Blockers (${yesterdayItems.length + todayItems.length + blockerItems.length} items) on the clipboard.`
      );
      body.appendChild(caption);

      if (scope.unsupported.length) {
        body.appendChild(
          W.message(`Base filter lines this card cannot read (treated as true): ${scope.unsupported.join(" ; ")}`, "error")
        );
      }

      card.appendChild(body);

      bar.addEventListener("click", () => {
        isExpanded = !isExpanded;
        body.style.display = isExpanded ? "flex" : "none";
        chevron.textContent = isExpanded ? "\u25BE" : "\u25B8";
      });

      return card;
    });
  },
};
