"use strict";

// Stale Radar: flags tasks in the tasks base scope with hygiene issues.
module.exports = {
  id: "stale-radar",
  title: "Stale Radar",
  options: ["inProgressDays", "backlogDays", "showEmpty", "base"],
  sample: {
    home: true,
    input: { inProgressDays: 3, backlogDays: 30 },
  },

  async render(ctx) {
    const { app, W, dv, input } = ctx;
    const slot = W.stable(dv, "stale-radar", input);

    const IN_PROGRESS_DAYS = Number.isFinite(Number(input?.inProgressDays)) ? Number(input.inProgressDays) : 3;
    const BACKLOG_DAYS = Number.isFinite(Number(input?.backlogDays)) ? Number(input.backlogDays) : 30;
    const SHOW_EMPTY = input?.showEmpty === true;

    const scope = await W.tasksInScope({ base: input?.base });
    if (!scope.ok) {
      slot.commit(["err", scope.error], () => {
        const box = W.card("Stale Radar");
        W.map.warn(box);
        box.appendChild(W.message(scope.error, "error"));
        return box;
      });
      return;
    }

    const statuses = W.map.value("statuses");
    const fk = W.map.value("frontmatter_keys");
    const BACKLOG = statuses[0];
    const IN_PROGRESS = statuses[2];
    const BLOCKED = statuses[3];
    const DONE = statuses[4];
    const VALID_STATUSES = new Set(statuses);

    const CHECKS = [
      { id: "invalid-status", label: "Invalid status", color: "var(--color-red, #f7768e)", items: [] },
      { id: "blocked-no-blocker", label: `${BLOCKED} without a blocker`, color: "var(--color-red, #f7768e)", items: [] },
      {
        id: "stale-in-progress",
        label: `${IN_PROGRESS} older than ${IN_PROGRESS_DAYS}d`,
        color: "var(--color-orange, #ff9e64)",
        items: [],
      },
      {
        id: "stray-blocker",
        label: `Blocker set on non-${BLOCKED} task`,
        color: "var(--color-orange, #ff9e64)",
        items: [],
      },
      { id: "done-no-review", label: `${DONE} without review`, color: "var(--color-yellow, #e0af68)", items: [] },
      { id: "missing-project", label: "Missing project", color: "var(--color-yellow, #e0af68)", items: [] },
      {
        id: "old-backlog",
        label: `${BACKLOG} older than ${BACKLOG_DAYS}d`,
        color: "var(--color-blue, #7aa2f7)",
        items: [],
      },
    ];
    const byId = new Map(CHECKS.map((c) => [c.id, c]));

    const isEmptyField = (v) => {
      if (v == null) return true;
      if (Array.isArray(v)) return v.length === 0 || v.every((x) => String(x ?? "").trim() === "");
      return String(v).trim() === "";
    };

    const now = Date.now();
    const DAY_MS = 86400000;
    const totalTasks = scope.files.length;
    let flaggedTasks = 0;
    let totalFindings = 0;

    for (const f of scope.files) {
      const info = W.taskInfo(f);
      const fm = info.fm;
      const rawStatus = fk.status ? fm[fk.status] : undefined;
      const statusIsList = Array.isArray(rawStatus);
      const statusStr = statusIsList ? String(rawStatus[0] ?? "").trim() : String(rawStatus ?? "").trim();

      let hit = false;
      const add = (id, reason, sortKey) => {
        byId.get(id).items.push({
          file: f,
          title: info.title,
          project: info.project || "no project",
          reason,
          sortKey,
        });
        hit = true;
        totalFindings += 1;
      };

      if (fk.status && VALID_STATUSES.size > 0) {
        if (statusIsList) {
          const shown = rawStatus.map((v) => String(v ?? "").trim()).join(", ");
          add("invalid-status", `Status is stored as a list (${shown || "empty"}) instead of plain text.`, 0);
        } else if (!VALID_STATUSES.has(statusStr)) {
          const msg = statusStr
            ? `Status "${statusStr}" is outside the ${statuses.length} allowed values.`
            : "Status is empty.";
          add("invalid-status", msg, 1);
        }
      }

      const blockerEmpty = fk.blocker ? isEmptyField(fm[fk.blocker]) : true;
      if (fk.blocker && BLOCKED && statusStr === BLOCKED && blockerEmpty) {
        add("blocked-no-blocker", `Marked ${BLOCKED}, but the blocker field is empty.`, f.stat.mtime);
      }

      if (IN_PROGRESS && statusStr === IN_PROGRESS && f.stat?.mtime) {
        const ageDays = (now - f.stat.mtime) / DAY_MS;
        if (ageDays > IN_PROGRESS_DAYS) {
          const rounded = ageDays < 10 ? ageDays.toFixed(1) : String(Math.floor(ageDays));
          add("stale-in-progress", `Last modified ${rounded} days ago; no session seems to be on it.`, -ageDays);
        }
      }

      if (fk.blocker && BLOCKED && statusStr !== BLOCKED && !blockerEmpty) {
        const rawB = Array.isArray(fm[fk.blocker]) ? fm[fk.blocker].join(", ") : fm[fk.blocker];
        const b = W.plain(rawB);
        const shortB = b.length > 90 ? b.slice(0, 87) + "..." : b;
        add("stray-blocker", `Status is ${statusStr || "missing"}, but blocker still reads: ${shortB}`, f.stat.mtime);
      }

      if (fk.reviewedBy && DONE && statusStr === DONE && isEmptyField(fm[fk.reviewedBy])) {
        add("done-no-review", `Marked ${DONE} without a ${fk.reviewedBy} session.`, f.stat.mtime);
      }

      if (fk.project && isEmptyField(fm[fk.project])) {
        add("missing-project", "No project link in frontmatter.", f.stat.mtime);
      }

      if (fk.created && BACKLOG && statusStr === BACKLOG && !isEmptyField(fm[fk.created])) {
        const rawCreated = fm[fk.created];
        let createdMs = NaN;
        let createdStr = "";
        if (rawCreated instanceof Date && !Number.isNaN(rawCreated.getTime())) {
          createdMs = rawCreated.getTime();
          const y = rawCreated.getFullYear();
          const m = String(rawCreated.getMonth() + 1).padStart(2, "0");
          const day = String(rawCreated.getDate()).padStart(2, "0");
          createdStr = `${y}-${m}-${day}`;
        } else {
          createdStr = String(rawCreated).trim();
          createdMs = /^\d{4}-\d{2}-\d{2}$/.test(createdStr)
            ? new Date(`${createdStr}T00:00:00`).getTime()
            : Date.parse(createdStr);
        }
        if (!Number.isNaN(createdMs)) {
          const ageDays = (now - createdMs) / DAY_MS;
          if (ageDays > BACKLOG_DAYS) {
            add("old-backlog", `In ${BACKLOG} for ${Math.floor(ageDays)} days (created ${createdStr}).`, -ageDays);
          }
        }
      }

      if (hit) flaggedTasks += 1;
    }

    for (const check of CHECKS) {
      check.items.sort((a, b) => a.sortKey - b.sortKey || a.title.localeCompare(b.title));
    }

    const cleanTasks = totalTasks - flaggedTasks;
    const open = (target) => app.workspace.openLinkText(target, "", false);

    const sig = [
      IN_PROGRESS_DAYS,
      BACKLOG_DAYS,
      SHOW_EMPTY,
      scope.base,
      totalTasks,
      flaggedTasks,
      totalFindings,
      CHECKS.map((c) => [c.id, c.label, c.items.map((it) => [it.file.path, it.title, it.project, it.reason])]),
      scope.unsupported,
    ];

    slot.commit(sig, () => {
      const card = W.card();
      card.setAttribute("data-widget-count", String(totalTasks));
      W.map.warn(card);

      const header = W.el(
        "div",
        "display: flex; align-items: baseline; justify-content: space-between; gap: 8px; flex-wrap: wrap;"
      );
      const title = W.el(
        "a",
        "font-size: 0.9em; font-weight: 600; color: var(--text-normal); cursor: pointer; text-decoration: none;",
        "Stale Radar"
      );
      title.title = `Open ${scope.base}`;
      title.addEventListener("click", () => open(scope.base));
      header.appendChild(title);

      const summaryColor = flaggedTasks === 0 ? "var(--color-green, #9ece6a)" : "var(--text-muted)";
      const summaryText =
        flaggedTasks === 0
          ? `${cleanTasks} clean, 0 flagged (${totalTasks} tasks)`
          : `${cleanTasks} clean, ${flaggedTasks} flagged` +
            (totalFindings > flaggedTasks ? ` (${totalFindings} findings)` : "") +
            ` of ${totalTasks} tasks`;
      header.appendChild(
        W.el("span", `font-size: 0.78em; color: ${summaryColor}; font-variant-numeric: tabular-nums;`, summaryText)
      );
      card.appendChild(header);

      card.appendChild(
        W.el(
          "div",
          "font-size: 0.76em; color: var(--text-faint); margin-top: -4px;",
          `Click a group to fold or expand it; click a row to open the task. Thresholds: ${IN_PROGRESS} > ${IN_PROGRESS_DAYS}d, ${BACKLOG} > ${BACKLOG_DAYS}d.`
        )
      );

      const makeChevron = (expanded) => {
        const span = W.el(
          "span",
          `display: inline-flex; flex-shrink: 0; color: var(--text-muted); transition: transform 100ms; transform: rotate(${expanded ? 90 : 0}deg);`
        );
        const svgNS = "http://www.w3.org/2000/svg";
        const svg = document.createElementNS(svgNS, "svg");
        svg.setAttribute("width", "13");
        svg.setAttribute("height", "13");
        svg.setAttribute("viewBox", "0 0 24 24");
        svg.setAttribute("fill", "none");
        svg.setAttribute("stroke", "currentColor");
        svg.setAttribute("stroke-width", "2");
        svg.setAttribute("stroke-linecap", "round");
        svg.setAttribute("stroke-linejoin", "round");
        const poly = document.createElementNS(svgNS, "polyline");
        poly.setAttribute("points", "9 18 15 12 9 6");
        svg.appendChild(poly);
        span.appendChild(svg);
        return span;
      };

      const groupsWrap = W.el("div", "display: flex; flex-direction: column; gap: 6px;");
      const clearChecks = [];

      for (const check of CHECKS) {
        if (check.items.length === 0 && !SHOW_EMPTY) {
          clearChecks.push(check.label);
          continue;
        }

        let expanded = check.items.length > 0;
        const section = W.el(
          "div",
          "border: 1px solid var(--background-modifier-border); border-radius: 6px; background: var(--background-primary); overflow: hidden;"
        );

        const gHead = W.el(
          "div",
          "display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 7px 10px; cursor: pointer; user-select: none;"
        );
        gHead.setAttribute("role", "button");
        gHead.title = "Fold or expand this check";

        const left = W.el("div", "display: flex; align-items: center; gap: 7px; min-width: 0;");
        const chev = makeChevron(expanded);
        left.appendChild(chev);
        left.appendChild(W.el("span", `width: 8px; height: 8px; border-radius: 50%; background: ${check.color}; flex-shrink: 0;`));
        left.appendChild(W.el("span", "font-size: 0.84em; font-weight: 600; color: var(--text-normal);", check.label));
        gHead.appendChild(left);

        gHead.appendChild(
          W.el(
            "span",
            "font-size: 0.76em; font-weight: 600; color: var(--text-muted); background: var(--background-secondary); border-radius: 999px; padding: 1px 8px; font-variant-numeric: tabular-nums;",
            String(check.items.length)
          )
        );
        section.appendChild(gHead);

        const body = W.el(
          "div",
          `display: ${expanded ? "flex" : "none"}; flex-direction: column; border-top: 1px solid var(--background-modifier-border);`
        );

        if (check.items.length === 0) {
          body.appendChild(W.el("div", "padding: 8px 12px; font-size: 0.8em; color: var(--text-muted);", "No tasks flagged."));
        } else {
          for (let i = 0; i < check.items.length; i++) {
            const item = check.items[i];
            const row = W.el(
              "div",
              `display: flex; flex-direction: column; gap: 2px; padding: 7px 12px; cursor: pointer;${
                i > 0 ? " border-top: 1px solid var(--background-modifier-border);" : ""
              }`
            );
            row.setAttribute("data-widget-row", "1");
            row.title = `Open ${item.file.path}`;
            row.addEventListener("mouseenter", () => (row.style.background = "var(--background-modifier-hover)"));
            row.addEventListener("mouseleave", () => (row.style.background = "transparent"));
            row.addEventListener("click", (ev) => {
              if (ev.target?.closest?.("a.internal-link")) return;
              open(item.file.path);
            });

            const top = W.el("div", "display: flex; align-items: baseline; justify-content: space-between; gap: 8px; min-width: 0;");
            const taskLink = W.link(item.file, item.title);
            taskLink.style.cssText =
              "font-size: 0.84em; font-weight: 500; color: var(--text-normal); text-decoration: none; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;";
            top.appendChild(taskLink);
            top.appendChild(W.el("span", "font-size: 0.74em; color: var(--text-faint); flex-shrink: 0;", item.project));
            row.appendChild(top);
            row.appendChild(W.el("div", "font-size: 0.78em; color: var(--text-muted);", item.reason));
            body.appendChild(row);
          }
        }

        gHead.addEventListener("click", () => {
          expanded = !expanded;
          body.style.display = expanded ? "flex" : "none";
          chev.style.transform = `rotate(${expanded ? 90 : 0}deg)`;
        });

        section.appendChild(body);
        groupsWrap.appendChild(section);
      }

      if (flaggedTasks === 0 && !SHOW_EMPTY) {
        const okRow = W.el(
          "div",
          "font-size: 0.84em; color: var(--color-green, #9ece6a); padding: 4px 2px;",
          "All tasks in scope pass every hygiene check."
        );
        okRow.setAttribute("data-widget-row", "1");
        groupsWrap.appendChild(okRow);
      }
      card.appendChild(groupsWrap);

      if (clearChecks.length > 0) {
        card.appendChild(W.el("div", "font-size: 0.74em; color: var(--text-faint);", `Clear checks (0): ${clearChecks.join(", ")}.`));
      }

      if (scope.unsupported.length) {
        card.appendChild(
          W.message(`Base filter lines this widget cannot read (treated as true): ${scope.unsupported.join(" ; ")}`, "error")
        );
      }

      return card;
    });
  },
};
