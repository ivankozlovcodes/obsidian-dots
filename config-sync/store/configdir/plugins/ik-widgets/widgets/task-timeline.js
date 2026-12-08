"use strict";

// Compact horizontal task timeline: open tasks plus tasks finished in the last N days (default 14).
// Options:
//   days: lookback window in days (default 14)
//   project: optional project slug filter
//   base: optional tasks base path override

module.exports = {
  id: "task-timeline",
  title: "Task Timeline",
  options: ["days", "project", "base"],
  sample: {
    home: true,
    input: {},
  },
  async render(ctx) {
    const { app, W, dv, input } = ctx;
    const slot = W.stable(dv, "task-timeline", input);

    const DAYS = Number.isFinite(Number(input?.days)) && Number(input?.days) > 0 ? Number(input.days) : 14;
    const AHEAD_DAYS = 7;
    const PROJECT_FILTER = input?.project ? String(input.project).trim().toLowerCase() : "";
    const DAY_MS = 86400000;

    const scope = await W.tasksInScope({ base: input?.base });
    if (!scope.ok) {
      slot.commit(["err", scope.error], () => {
        const box = W.card("Task Timeline");
        W.map.warn(box);
        box.appendChild(W.message(scope.error, "error"));
        return box;
      });
      return;
    }

    const statuses = W.map.value("statuses") ?? [];
    const projectsKind = W.kind("projects");
    const fmCompletedAt = W.map.value("fm_completed_at");

    const STATUS_META = [
      { color: "var(--color-yellow, #e0af68)", order: 3 },
      { color: "var(--color-blue, #7aa2f7)", order: 2 },
      { color: "var(--color-orange, #ff9e64)", order: 1 },
      { color: "var(--color-red, #f7768e)", order: 0 },
      { color: "var(--color-green, #9ece6a)", order: 4 },
    ];
    const STATUS_LIST = STATUS_META.map((meta, i) => ({
      label: statuses[i] ?? "",
      key: String(statuses[i] ?? "").toLowerCase(),
      ...meta,
    }));
    const STATUS_MAP = new Map(STATUS_LIST.filter((s) => s.key).map((s) => [s.key, s]));
    const BLOCKED_KEY = STATUS_LIST[3].key;
    const DONE_KEY = STATUS_LIST[4].key;

    const parseDateMs = (raw) => {
      if (!raw) return null;
      const m = String(raw).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
      if (!m) return null;
      return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    };

    const msFromTimestamp = (ts) => {
      if (!Number.isFinite(ts)) return null;
      const d = new Date(ts);
      return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
    };

    const formatShort = (ms) => {
      const d = new Date(ms);
      const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
      return `${months[d.getUTCMonth()]} ${d.getUTCDate()}`;
    };

    const formatIso = (ms) => new Date(ms).toISOString().slice(0, 10);

    const now = new Date();
    const todayMs = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
    const windowStart = todayMs - DAYS * DAY_MS;
    const windowEnd = todayMs + AHEAD_DAYS * DAY_MS;
    const totalSpan = windowEnd - windowStart;

    const tasks = [];
    for (const f of scope.files) {
      const info = W.taskInfo(f);
      const statusInfo = STATUS_MAP.get(info.statusKey);
      if (!statusInfo) continue;

      const slug = info.project || "unscoped";
      if (PROJECT_FILTER && slug.toLowerCase() !== PROJECT_FILTER) continue;

      const isDone = Boolean(DONE_KEY && info.statusKey === DONE_KEY);
      const createdExplicit = parseDateMs(info.created);
      const startMs = createdExplicit ?? msFromTimestamp(f.stat?.ctime) ?? todayMs;
      const completedAtVal = fmCompletedAt ? String(info.fm[fmCompletedAt] ?? "").trim() : "";
      const completedRaw = completedAtVal || info.completed;
      const completedExplicit = parseDateMs(completedRaw);
      let endMs = isDone ? (completedExplicit ?? msFromTimestamp(f.stat?.mtime) ?? startMs) : todayMs;
      if (endMs < startMs) endMs = startMs;

      // Compact default: always keep open tasks; keep done tasks finished within the last DAYS days.
      if (isDone && (endMs < windowStart || endMs > windowEnd)) continue;

      tasks.push({
        file: f,
        title: info.title,
        project: slug,
        status: statusInfo,
        blocker: info.blocker,
        startMs,
        endMs,
        createdExplicit,
        completedExplicit,
        isDone,
      });
    }

    const openCount = tasks.filter((t) => !t.isDone).length;
    const finishedCount = tasks.filter((t) => t.isDone).length;
    const durations = tasks
      .filter((t) => t.isDone && t.createdExplicit !== null && t.completedExplicit !== null && t.completedExplicit >= t.createdExplicit)
      .map((t) => (t.completedExplicit - t.createdExplicit) / DAY_MS)
      .sort((a, b) => a - b);

    let medianText = "n/a";
    if (durations.length > 0) {
      const mid = Math.floor(durations.length / 2);
      const med = durations.length % 2 === 1 ? durations[mid] : (durations[mid - 1] + durations[mid]) / 2;
      const medStr = Number.isInteger(med) ? String(med) : med.toFixed(1);
      medianText = `${medStr}d`;
    }

    const byProject = new Map();
    for (const t of tasks) {
      if (!byProject.has(t.project)) byProject.set(t.project, []);
      byProject.get(t.project).push(t);
    }
    const projectNames = [...byProject.keys()].sort((a, b) => a.localeCompare(b));
    for (const list of byProject.values()) {
      list.sort((a, b) => a.status.order - b.status.order || a.startMs - b.startMs || a.title.localeCompare(b.title));
    }

    const open = (target) => app.workspace.openLinkText(target, "", false);

    const sig = [
      DAYS,
      PROJECT_FILTER,
      todayMs,
      medianText,
      tasks.map((t) => [t.file.path, t.title, t.project, t.status.key, t.blocker, t.startMs, t.endMs, t.isDone, t.completedExplicit !== null]),
      scope.unsupported,
    ];

    slot.commit(sig, () => {
      const card = W.card();
      card.style.gap = "8px";
      card.setAttribute("data-widget-count", String(tasks.length));
      W.map.warn(card);

      const header = W.el("div", "display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;");
      const headerLeft = W.el("div", "display: flex; align-items: baseline; gap: 8px;");
      headerLeft.appendChild(
        W.el(
          "span",
          "font-size: 0.88em; font-weight: 600; color: var(--text-normal);",
          PROJECT_FILTER ? `Task Timeline: ${input.project}` : "Task Timeline"
        )
      );
      headerLeft.appendChild(
        W.el(
          "span",
          "font-size: 0.75em; color: var(--text-muted); font-variant-numeric: tabular-nums;",
          `${formatShort(windowStart)} to ${formatShort(windowEnd)} (${DAYS}d back, ${AHEAD_DAYS}d ahead)`
        )
      );
      header.appendChild(headerLeft);

      const legend = W.el("div", "display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 0.72em; color: var(--text-muted);");
      for (const s of STATUS_LIST) {
        const item = W.el("span", "display: inline-flex; align-items: center; gap: 4px;");
        const swatchStyle =
          s.key === BLOCKED_KEY
            ? `width: 11px; height: 7px; border-radius: 2px; border: 1.5px solid ${s.color}; background: repeating-linear-gradient(-45deg, ${s.color}, ${s.color} 2px, transparent 2px, transparent 5px);`
            : `width: 11px; height: 7px; border-radius: 2px; background: ${s.color};`;
        item.appendChild(W.el("span", swatchStyle));
        item.appendChild(document.createTextNode(s.label));
        legend.appendChild(item);
      }
      header.appendChild(legend);
      card.appendChild(header);

      card.appendChild(
        W.el(
          "div",
          "font-size: 0.76em; color: var(--text-muted); font-variant-numeric: tabular-nums;",
          `${openCount} open, ${finishedCount} finished in last ${DAYS}d (${tasks.length} shown) · Median created to done: ${medianText} · Click any bar to open`
        )
      );

      if (tasks.length === 0) {
        card.appendChild(W.message("No open or recently finished tasks in this window."));
        return card;
      }

      const pct = (ms) => Math.max(0, Math.min(100, ((ms - windowStart) / totalSpan) * 100));
      const todayPct = pct(todayMs);

      const grid = W.el("div", "display: flex; flex-direction: column; gap: 1px; overflow-x: auto;");

      const axisRow = W.el(
        "div",
        "display: grid; grid-template-columns: minmax(140px, 210px) 1fr; gap: 8px; align-items: end; padding-bottom: 3px; border-bottom: 1px solid var(--background-modifier-border);"
      );
      axisRow.appendChild(W.el("div", "font-size: 0.72em; color: var(--text-faint); font-weight: 600;", "Project / Task"));
      const axisTrack = W.el("div", "position: relative; height: 16px; min-width: 280px;");

      const tickStep = DAYS <= 14 ? 3 : DAYS <= 35 ? 7 : Math.ceil(DAYS / 5);
      const tickDays = [];
      for (let d = -DAYS; d < 0; d += tickStep) tickDays.push(d);
      tickDays.push(0);
      tickDays.push(AHEAD_DAYS);

      for (const d of tickDays) {
        const ms = todayMs + d * DAY_MS;
        const x = pct(ms);
        const isToday = d === 0;
        const label = isToday ? "Today" : formatShort(ms);
        const translate = x > 92 ? "-100%" : x < 6 ? "0%" : "-50%";
        axisTrack.appendChild(
          W.el(
            "span",
            `position: absolute; left: ${x}%; bottom: 0; transform: translateX(${translate}); font-size: 0.7em; white-space: nowrap; font-variant-numeric: tabular-nums; color: ${
              isToday ? "var(--interactive-accent)" : "var(--text-faint)"
            }; font-weight: ${isToday ? "600" : "400"};`,
            label
          )
        );
      }
      axisRow.appendChild(axisTrack);
      grid.appendChild(axisRow);

      const cockpitBySlug = new Map();
      for (const f of projectsKind.files()) {
        const key = f.basename.toLowerCase();
        if (!cockpitBySlug.has(key)) cockpitBySlug.set(key, f.path);
      }
      const findCockpit = (proj) => cockpitBySlug.get(String(proj || "").toLowerCase()) || null;

      for (const proj of projectNames) {
        const groupTasks = byProject.get(proj);
        const groupHead = W.el("div", "display: flex; align-items: baseline; justify-content: space-between; padding: 5px 2px 1px; margin-top: 2px;");
        const cockpitPath = findCockpit(proj);
        if (cockpitPath) {
          const pLink = W.link(cockpitPath, proj);
          pLink.style.cssText = "font-size: 0.76em; font-weight: 600; color: var(--text-normal); cursor: pointer; text-decoration: none;";
          groupHead.appendChild(pLink);
        } else {
          groupHead.appendChild(W.el("span", "font-size: 0.76em; font-weight: 600; color: var(--text-normal);", proj));
        }
        groupHead.appendChild(W.el("span", "font-size: 0.72em; color: var(--text-faint); font-variant-numeric: tabular-nums;", String(groupTasks.length)));
        grid.appendChild(groupHead);

        for (const t of groupTasks) {
          const row = W.el("div", "display: grid; grid-template-columns: minmax(140px, 210px) 1fr; gap: 8px; align-items: center; padding: 1px 0;");
          row.setAttribute("data-widget-row", "1");

          const labelLink = W.link(t.file, t.title);
          labelLink.style.cssText = "font-size: 0.76em; color: var(--text-normal); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; cursor: pointer; text-decoration: none;";
          labelLink.title = t.title;
          row.appendChild(labelLink);

          const track = W.el(
            "div",
            "position: relative; height: 15px; min-width: 280px; background: var(--background-primary); border-radius: 3px; overflow: hidden;"
          );

          track.appendChild(
            W.el(
              "div",
              `position: absolute; top: 0; bottom: 0; left: ${todayPct}%; width: ${100 - todayPct}%; background: var(--background-modifier-hover); opacity: 0.45; pointer-events: none;`
            )
          );
          track.appendChild(
            W.el(
              "div",
              `position: absolute; top: 0; bottom: 0; left: ${todayPct}%; width: 2px; background: var(--interactive-accent); opacity: 0.8; z-index: 2; pointer-events: none;`
            )
          );

          const clippedLeft = t.startMs < windowStart;
          const x1 = Math.min(98.5, pct(Math.max(t.startMs, windowStart)));
          const x2 = pct(Math.min(t.endMs + DAY_MS, windowEnd));
          const w = Math.max(1.2, Math.min(100 - x1, x2 - x1));
          const isBlocked = t.status.key === BLOCKED_KEY;

          const barBg = isBlocked
            ? `repeating-linear-gradient(-45deg, ${t.status.color}, ${t.status.color} 4px, transparent 4px, transparent 8px)`
            : t.status.color;
          const barBorder = isBlocked ? `1.5px solid ${t.status.color}` : "1px solid transparent";
          const radius = clippedLeft ? "0 4px 4px 0" : "4px";

          const bar = W.el(
            "div",
            `position: absolute; top: 2px; height: 11px; left: ${x1}%; width: ${w}%; min-width: 8px; background: ${barBg}; border: ${barBorder}; border-radius: ${radius}; box-sizing: border-box; cursor: pointer; z-index: 1; transition: filter 80ms;`
          );
          const endLabel = t.isDone ? formatIso(t.endMs) + (t.completedExplicit === null ? " (mtime)" : "") : "today";
          const tipLines = [t.title, `Status: ${t.status.label}`, `Span: ${formatIso(t.startMs)} to ${endLabel}`];
          if (isBlocked && t.blocker) tipLines.push(`Blocker: ${t.blocker}`);
          bar.title = tipLines.join("\n");
          bar.setAttribute("role", "button");
          bar.setAttribute("aria-label", tipLines.join(". "));
          bar.addEventListener("mouseenter", () => (bar.style.filter = "brightness(1.12)"));
          bar.addEventListener("mouseleave", () => (bar.style.filter = "none"));
          bar.addEventListener("click", () => open(t.file.path));
          track.appendChild(bar);

          row.appendChild(track);
          grid.appendChild(row);
        }
      }

      card.appendChild(grid);

      if (scope.unsupported.length) {
        card.appendChild(W.message(`Base filter lines not parsed (treated as true): ${scope.unsupported.join(" ; ")}`, "error"));
      }

      return card;
    });
  },
};
