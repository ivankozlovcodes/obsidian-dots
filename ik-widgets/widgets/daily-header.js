"use strict";

// Daily note header: prev/next links, Home + year/quarter/week links,
// week strip with open todo counts, and a one-line summary of the day.
module.exports = {
  id: "daily-header",
  title: "Daily Header",
  options: ["date"],
  sample: {
    daily: true,
    input: {},
  },

  async render(ctx) {
    const { app, W, dv, input } = ctx;
    const slot = W.stable(dv, "daily-header", input);

    const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
    const DAY_LABELS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

    const formatYMD = (d) =>
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

    const parseYMD = (str) => {
      const m = String(str || "").trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
      if (!m) return null;
      const y = Number(m[1]);
      const mo = Number(m[2]);
      const day = Number(m[3]);
      const d = new Date(y, mo - 1, day, 12, 0, 0);
      if (d.getFullYear() !== y || d.getMonth() !== mo - 1 || d.getDate() !== day) return null;
      return d;
    };

    const normYMD = (val) => {
      if (!val) return "";
      if (val instanceof Date) return formatYMD(val);
      const m = String(val).match(/(\d{4}-\d{2}-\d{2})/);
      return m ? m[1] : "";
    };

    const isoWeekInfo = (dateObj) => {
      const d = new Date(Date.UTC(dateObj.getFullYear(), dateObj.getMonth(), dateObj.getDate()));
      const dayNum = d.getUTCDay() || 7;
      d.setUTCDate(d.getUTCDate() + 4 - dayNum);
      const isoYear = d.getUTCFullYear();
      const yearStart = new Date(Date.UTC(isoYear, 0, 1));
      const isoWeek = Math.ceil(((d - yearStart) / 86400000 + 1) / 7);
      return { isoYear, isoWeek };
    };

    const resolveTargetDate = () => {
      if (input?.date && parseYMD(input.date)) {
        return String(input.date).trim();
      }
      const curName = dv.current()?.file?.name ?? "";
      if (DATE_RE.test(curName) && parseYMD(curName)) return curName;
      return formatYMD(new Date());
    };

    const targetDateStr = resolveTargetDate();
    const targetDate = parseYMD(targetDateStr);
    const yearStr = String(targetDate.getFullYear());
    const quarterStr = `${yearStr}/Q${Math.floor(targetDate.getMonth() / 3) + 1}`;
    const { isoYear, isoWeek } = isoWeekInfo(targetDate);
    const weekStr = `${isoYear}/week ${isoWeek}`;

    const dailyEntries = W.dailyNotes();
    const dailyByDate = new Map(dailyEntries.map((e) => [e.date, e.file]));

    let prevDate = null;
    let nextDate = null;
    for (const e of dailyEntries) {
      if (e.date < targetDateStr) prevDate = e.date;
      else if (e.date > targetDateStr && nextDate === null) nextDate = e.date;
    }

    // Monday..Sunday of the target date's ISO week.
    const dayNum = targetDate.getDay() || 7;
    const monday = new Date(targetDate.getFullYear(), targetDate.getMonth(), targetDate.getDate() - (dayNum - 1));
    const weekDays = [];
    for (let i = 0; i < 7; i++) {
      const d = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i);
      const ymd = formatYMD(d);
      weekDays.push({
        label: DAY_LABELS[i],
        dayOfMonth: d.getDate(),
        ymd,
        file: dailyByDate.get(ymd) ?? null,
        isTarget: ymd === targetDateStr,
        openTodos: 0,
        doneTodos: 0,
      });
    }

    await Promise.all(
      weekDays.map(async (wd) => {
        if (!wd.file) return;
        const todos = await W.todosOf(wd.file);
        for (const t of todos) {
          if (t.open) wd.openTodos += 1;
          else if (t.done) wd.doneTodos += 1;
        }
      })
    );

    const targetEntry = weekDays.find((wd) => wd.isTarget);
    const targetFile = targetEntry?.file ?? null;

    // Tasks completed on targetDate via Tasks base scope.
    const completedTasks = [];
    const scope = await W.tasksInScope();
    const completedAtKey = W.map.value("fm_completed_at");
    if (scope.ok) {
      for (const f of scope.files) {
        const info = W.taskInfo(f);
        const compVal = (completedAtKey && info.fm[completedAtKey]) || info.completed;
        if (normYMD(compVal) === targetDateStr) completedTasks.push(info);
      }
    }

    // Notes modified on targetDate, excluding mapped skip folders and the daily note itself.
    const skipPrefixes = W.map.skipFolders().map((p) => p + "/");
    let modifiedCount = 0;
    for (const f of app.vault.getMarkdownFiles()) {
      if (skipPrefixes.some((pre) => f.path.startsWith(pre))) continue;
      if (targetFile && f.path === targetFile.path) continue;
      if (!f.stat?.mtime) continue;
      if (formatYMD(new Date(f.stat.mtime)) === targetDateStr) modifiedCount += 1;
    }

    // --- Render ---

    const homePath = W.map.note("home");
    const sig = [
      targetDateStr,
      prevDate,
      nextDate,
      homePath,
      weekDays.map((wd) => [wd.ymd, wd.file?.path || "", wd.openTodos, wd.doneTodos]),
      completedTasks.map((t) => [t.path, t.title]),
      modifiedCount,
      scope.ok ? "" : scope.error,
    ];

    slot.commit(sig, () => {
      const open = (target) => app.workspace.openLinkText(target, "", false);

      const card = W.card();
      card.style.margin = "4px 0 10px";
      card.style.padding = "11px 14px";
      card.style.gap = "9px";
      W.map.warn(card);

      // Row 1: Prev / Home / Next + Year / Quarter / Week links.
      const topRow = W.el(
        "div",
        "display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; font-size: 0.85em;"
      );

      const navLeft = W.el("div", "display: flex; align-items: center; gap: 8px; font-variant-numeric: tabular-nums;");
      if (prevDate) {
        const prevLink = W.link(dailyByDate.get(prevDate), `\u2190 ${prevDate}`);
        prevLink.style.fontWeight = "500";
        navLeft.appendChild(prevLink);
      } else {
        navLeft.appendChild(W.el("span", "color: var(--text-faint);", "\u2190 none"));
      }
      if (homePath) {
        navLeft.appendChild(W.el("span", "color: var(--text-faint);", "\u00b7"));
        const homeLink = W.link(homePath, "Home");
        homeLink.style.color = "var(--text-accent)";
        homeLink.style.fontWeight = "500";
        navLeft.appendChild(homeLink);
      }
      navLeft.appendChild(W.el("span", "color: var(--text-faint);", "\u00b7"));
      if (nextDate) {
        const nextLink = W.link(dailyByDate.get(nextDate), `${nextDate} \u2192`);
        nextLink.style.fontWeight = "500";
        navLeft.appendChild(nextLink);
      } else {
        navLeft.appendChild(W.el("span", "color: var(--text-faint);", "latest \u2192"));
      }
      topRow.appendChild(navLeft);

      const periodRight = W.el("div", "display: flex; align-items: center; gap: 8px; font-size: 0.92em;");
      const addPeriodLink = (target, label) => {
        const a = W.link(target, label);
        a.style.color = "var(--text-muted)";
        periodRight.appendChild(a);
      };
      addPeriodLink(yearStr, yearStr);
      periodRight.appendChild(W.el("span", "color: var(--text-faint);", "/"));
      addPeriodLink(quarterStr, quarterStr.split("/")[1]);
      periodRight.appendChild(W.el("span", "color: var(--text-faint);", "/"));
      addPeriodLink(weekStr, `week ${isoWeek}`);
      topRow.appendChild(periodRight);

      card.appendChild(topRow);

      // Row 2: Week strip (Mon..Sun).
      const strip = W.el("div", "display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 6px;");

      for (const wd of weekDays) {
        const hasNote = Boolean(wd.file);
        const borderColor = wd.isTarget ? "var(--interactive-accent)" : "var(--background-modifier-border)";
        const bgColor = wd.isTarget
          ? "var(--background-primary-alt, var(--background-primary))"
          : hasNote
            ? "var(--background-primary)"
            : "transparent";
        const opacity = hasNote || wd.isTarget ? "1" : "0.45";
        const cursor = hasNote ? "pointer" : "default";

        const cell = W.el(
          "div",
          `display: flex; flex-direction: column; align-items: center; gap: 3px; padding: 6px 4px; border-radius: 6px; border: 1px solid ${borderColor}; background: ${bgColor}; opacity: ${opacity}; cursor: ${cursor}; transition: background 80ms;`
        );
        cell.setAttribute("data-widget-row", "1");

        if (hasNote) {
          cell.setAttribute("role", "button");
          cell.title = `Open ${wd.ymd} (${wd.openTodos} open todo${wd.openTodos === 1 ? "" : "s"})`;
          cell.addEventListener("mouseenter", () => {
            if (!wd.isTarget) cell.style.background = "var(--background-modifier-hover)";
          });
          cell.addEventListener("mouseleave", () => {
            if (!wd.isTarget) cell.style.background = "var(--background-primary)";
          });
          cell.addEventListener("click", () => open(wd.file.path));
        } else {
          cell.title = `${wd.ymd} (no daily note)`;
        }

        cell.appendChild(
          W.el(
            "span",
            `font-size: 0.72em; color: ${wd.isTarget ? "var(--text-accent)" : "var(--text-faint)"}; font-weight: ${wd.isTarget ? "600" : "400"};`,
            wd.label
          )
        );
        cell.appendChild(
          W.el(
            "span",
            `font-size: 0.9em; font-weight: ${wd.isTarget ? "700" : "500"}; color: ${hasNote ? "var(--text-normal)" : "var(--text-muted)"}; font-variant-numeric: tabular-nums;`,
            String(wd.dayOfMonth)
          )
        );

        const meta = W.el("div", "display: flex; align-items: center; gap: 4px; height: 14px;");
        if (hasNote) {
          const dotColor = wd.isTarget ? "var(--interactive-accent)" : "var(--color-green, #9ece6a)";
          meta.appendChild(W.el("span", `width: 5px; height: 5px; border-radius: 50%; background: ${dotColor};`));
          const todoColor = wd.openTodos > 0 ? "var(--color-orange, #ff9e64)" : "var(--text-faint)";
          meta.appendChild(
            W.el(
              "span",
              `font-size: 0.72em; color: ${todoColor}; font-variant-numeric: tabular-nums;`,
              String(wd.openTodos)
            )
          );
        }
        cell.appendChild(meta);
        strip.appendChild(cell);
      }

      card.appendChild(strip);

      // Row 3: One-line summary of the day.
      const summary = W.el(
        "div",
        "display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 0.78em; color: var(--text-muted); font-variant-numeric: tabular-nums;"
      );

      const todoSummary = targetFile
        ? `Todos: ${targetEntry.doneTodos} done, ${targetEntry.openTodos} open`
        : "No daily note for this date";
      summary.appendChild(W.el("span", "", todoSummary));
      summary.appendChild(W.el("span", "color: var(--text-faint);", "\u00b7"));

      const taskSpan = W.el(
        "span",
        completedTasks.length > 0 ? "color: var(--text-normal);" : "",
        `Tasks completed: ${completedTasks.length}`
      );
      if (completedTasks.length > 0) {
        taskSpan.title = completedTasks.map((t) => t.title).join("\n");
      }
      summary.appendChild(taskSpan);

      summary.appendChild(W.el("span", "color: var(--text-faint);", "\u00b7"));
      summary.appendChild(W.el("span", "", `Notes modified: ${modifiedCount}`));

      card.appendChild(summary);
      if (!scope.ok) card.appendChild(W.message(scope.error, "warn"));

      return card;
    });
  },
};
