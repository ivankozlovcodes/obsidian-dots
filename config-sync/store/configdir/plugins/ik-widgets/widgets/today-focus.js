"use strict";

// Today Focus: ranked "Do Now" card for HOME.
// Combines due/overdue daily todos (with live check-off), tasks waiting on you,
// high-priority in-progress tasks, and other todos from today's daily note.
// Options:
//   limit: max items shown before "+N more" toggle (default 5)
//   base: optional tasks base path override

module.exports = {
  id: "today-focus",
  title: "Today Focus",
  options: ["limit", "base"],
  sample: {
    home: true,
    input: { limit: 5 },
  },
  async render(ctx) {
    const { app, plugin, W, dv, input } = ctx;
    const NoticeCtor = plugin?.obsidian?.Notice || globalThis.Notice || function () {};
    const slot = W.stable(dv, "today-focus", input);

    const LIMIT = Number.isFinite(input?.limit) ? Math.max(1, input.limit) : 5;
    const pad2 = (n) => String(n).padStart(2, "0");
    const formatYMD = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
    const localToday = () => formatYMD(new Date());
    const now = new Date();
    const TODAY = formatYMD(now);
    const YEAR = TODAY.slice(0, 4);
    const sixtyDaysAgo = formatYMD(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 60, 12, 0, 0));
    const SCAN_FLOOR = sixtyDaysAgo < `${YEAR}-01-01` ? sixtyDaysAgo : `${YEAR}-01-01`;

    const scope = await W.tasksInScope({ base: input?.base });
    if (!scope.ok) {
      slot.commit(["err", scope.error], () => {
        const box = W.card("Do Now");
        W.map.warn(box);
        box.appendChild(W.message(scope.error, "error"));
        return box;
      });
      return;
    }

    const statuses = W.map.value("statuses") ?? [];
    const inProgressKey = String(statuses[2] || "").toLowerCase();
    const blockedKey = String(statuses[3] || "").toLowerCase();

    const todayFile = W.dailyNote(TODAY);
    const dailyEntries = W.dailyNotes()
      .filter((e) => (e.date >= SCAN_FLOOR && e.date <= TODAY) || (todayFile && e.file.path === todayFile.path))
      .reverse();

    const dueTodos = [];
    const todayOtherTodos = [];
    const seenTodoKeys = new Set();

    await Promise.all(
      dailyEntries.map(async ({ file }) => {
        const todos = await W.todosOf(file);
        const rawCounts = new Map();
        for (const t of todos) {
          if (t.open) rawCounts.set(t.text, (rawCounts.get(t.text) || 0) + 1);
        }
        for (const t of todos) {
          if (!t.open || !t.cleanText) continue;
          const dueDate = t.due || t.scheduled || "";
          const key = `${file.path}:${t.line}`;
          const duplicateCount = rawCounts.get(t.text) || 1;
          if (dueDate && dueDate <= TODAY) {
            seenTodoKeys.add(key);
            dueTodos.push({
              kind: "todo",
              rank: 1,
              title: t.cleanText,
              meta: dueDate < TODAY ? `overdue ${dueDate} (${file.basename})` : `due today (${file.basename})`,
              file,
              path: file.path,
              line: t.line,
              rawText: t.text,
              duplicateCount,
              isTodo: true,
            });
          } else if (todayFile && file.path === todayFile.path && !seenTodoKeys.has(key)) {
            todayOtherTodos.push({
              kind: "todo",
              rank: 4,
              title: t.cleanText,
              meta: dueDate ? `scheduled ${dueDate}` : `today (${file.basename})`,
              file,
              path: file.path,
              line: t.line,
              rawText: t.text,
              duplicateCount,
              isTodo: true,
            });
          }
        }
      })
    );

    dueTodos.sort((a, b) => b.file.basename.localeCompare(a.file.basename) || a.line - b.line);
    todayOtherTodos.sort((a, b) => a.line - b.line);

    const waitingTasks = [];
    const highInProgress = [];

    for (const f of scope.files) {
      const info = W.taskInfo(f);
      if (blockedKey && info.statusKey === blockedKey && info.waitsOn.isOwner) {
        waitingTasks.push({
          kind: "waiting on you",
          rank: 2,
          priority: info.priorityRank,
          title: info.title,
          meta: info.blocker,
          file: f,
          path: f.path,
          isTodo: false,
        });
      } else if (inProgressKey && info.statusKey === inProgressKey && info.priorityRank >= 3) {
        highInProgress.push({
          kind: "in progress",
          rank: 3,
          priority: info.priorityRank,
          title: info.title,
          meta: `${info.priority} priority${info.project ? ` in ${info.project}` : ""}`,
          file: f,
          path: f.path,
          isTodo: false,
        });
      }
    }

    waitingTasks.sort((a, b) => b.priority - a.priority || a.title.localeCompare(b.title));
    highInProgress.sort((a, b) => b.priority - a.priority || a.title.localeCompare(b.title));

    const items = [...dueTodos, ...waitingTasks, ...highInProgress, ...todayOtherTodos];

    // Check off a single todo line in its daily note with Tasks-plugin done mark.
    // Supports nested lists and callout-prefixed todos; refuses to guess when a line
    // moved or was edited and matching would be ambiguous.
    const checkOffTodo = async (item) => {
      let updated = false;
      const doneDate = localToday();
      await app.vault.process(item.file, (content) => {
        const eol = content.includes("\r\n") ? "\r\n" : "\n";
        const lines = content.split(/\r?\n/);
        const matchLine = (line) => {
          const m = line.match(/^(\s*(?:>\s*)*[-*]\s+)\[ \](\s+.*)$/);
          return m && m[2].trim() === item.rawText ? m : null;
        };

        const matches = [];
        let inFence = false;
        let fenceChar = "";
        for (let i = 0; i < lines.length; i++) {
          const fm = lines[i].match(/^\s*(?:>\s*)*(```+|~~~+)/);
          if (fm) {
            const ch = fm[1][0];
            if (!inFence) {
              inFence = true;
              fenceChar = ch;
            } else if (ch === fenceChar) {
              inFence = false;
            }
            continue;
          }
          if (inFence) continue;
          const m = matchLine(lines[i]);
          if (m) matches.push({ idx: i, m });
        }

        const expectedIdx = item.line - 1;
        let chosen = matches.find((entry) => entry.idx === expectedIdx) || null;
        if (!chosen && (item.duplicateCount || 1) === 1 && matches.length === 1) {
          chosen = matches[0];
        }
        if (!chosen) return content;

        const { idx, m } = chosen;
        const body = m[2].replace(/\s+$/, "");
        const hasDone = /\u2705\s*\d{4}-\d{2}-\d{2}/.test(body);
        lines[idx] = `${m[1]}[x]${body}${hasDone ? "" : ` \u2705 ${doneDate}`}`;
        updated = true;
        return lines.join(eol);
      });
      return updated;
    };

    // --- Render ---

    const sig = [
      TODAY,
      LIMIT,
      items.map((it) => [it.kind, it.path, it.line || 0, it.title, it.meta, it.rawText || "", it.duplicateCount || 0]),
      scope.unsupported,
    ];

    slot.commit(sig, () => {
      const KIND_STYLES = {
        todo: { bg: "var(--background-modifier-hover)", fg: "var(--color-blue, #7aa2f7)" },
        "waiting on you": { bg: "var(--background-modifier-hover)", fg: "var(--color-red, #f7768e)" },
        "in progress": { bg: "var(--background-modifier-hover)", fg: "var(--color-orange, #ff9e64)" },
      };

      const card = W.card();
      W.map.warn(card);

      const header = W.el("div", "display: flex; align-items: baseline; justify-content: space-between; gap: 8px;");
      header.appendChild(W.el("span", "font-size: 0.85em; font-weight: 600; color: var(--text-normal);", "Do Now"));
      header.appendChild(
        W.el(
          "span",
          "font-size: 0.78em; color: var(--text-muted); font-variant-numeric: tabular-nums;",
          `${TODAY} \u00b7 ${items.length} item${items.length === 1 ? "" : "s"}`
        )
      );
      card.appendChild(header);

      if (items.length === 0) {
        card.appendChild(W.message("Nothing due, waiting on you, or high-priority in progress."));
      } else {
        // Single "Next" line at the top.
        const first = items[0];
        const nextBox = W.el(
          "div",
          "display: flex; align-items: baseline; gap: 8px; padding: 7px 10px; border-radius: 6px; background: var(--background-primary); border-left: 3px solid var(--interactive-accent); min-width: 0;"
        );
        nextBox.appendChild(
          W.el(
            "span",
            "font-size: 0.76em; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; color: var(--interactive-accent); flex-shrink: 0;",
            "Next"
          )
        );
        const nextLink = W.link(first.file, first.title);
        nextLink.style.cssText =
          "font-size: 0.88em; font-weight: 600; color: var(--text-normal); cursor: pointer; text-decoration: none; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;";
        nextLink.title = `Open ${first.path}`;
        nextBox.appendChild(nextLink);
        if (first.meta) {
          nextBox.appendChild(
            W.el("span", "font-size: 0.78em; color: var(--text-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; flex-shrink: 2;", first.meta)
          );
        }
        card.appendChild(nextBox);

        // Ranked list.
        const list = W.el("div", "display: flex; flex-direction: column; gap: 6px;");
        let expanded = false;

        const renderRows = () => {
          list.replaceChildren();
          const visible = expanded ? items : items.slice(0, LIMIT);
          for (const item of visible) {
            const row = W.el("div", "display: flex; align-items: center; gap: 8px; font-size: 0.85em; min-width: 0;");
            row.setAttribute("data-widget-row", "1");

            let titleEl;
            if (item.isTodo) {
              const cb = document.createElement("input");
              cb.type = "checkbox";
              cb.checked = Boolean(item.checked);
              cb.disabled = Boolean(item.checked);
              cb.style.cssText = "margin: 0; cursor: pointer; flex-shrink: 0;";
              cb.title = `Check off in ${item.path} (marks done ${TODAY})`;
              cb.addEventListener("change", async () => {
                if (item.checked) return;
                cb.disabled = true;
                try {
                  const ok = await checkOffTodo(item);
                  if (ok) {
                    item.checked = true;
                    cb.checked = true;
                    if (titleEl) {
                      titleEl.style.textDecoration = "line-through";
                      titleEl.style.opacity = "0.55";
                    }
                    new NoticeCtor(`Checked off in ${item.path} (${localToday()}).`, 3500);
                  } else {
                    cb.checked = false;
                    cb.disabled = false;
                    new NoticeCtor(`Could not safely match that open todo line in ${item.path} (moved or edited); refresh and try again.`, 4500);
                  }
                } catch (e) {
                  cb.checked = false;
                  cb.disabled = false;
                  new NoticeCtor(`Failed to update ${item.path}: ${e.message}`, 5000);
                }
              });
              row.appendChild(cb);
            } else {
              const dotColor = KIND_STYLES[item.kind]?.fg ?? "var(--text-muted)";
              row.appendChild(W.el("span", `width: 7px; height: 7px; border-radius: 50%; background: ${dotColor}; flex-shrink: 0; margin: 0 3px;`));
            }

            const st = KIND_STYLES[item.kind] ?? { bg: "var(--background-modifier-hover)", fg: "var(--text-muted)" };
            row.appendChild(
              W.el(
                "span",
                `font-size: 0.74em; font-weight: 600; padding: 1px 6px; border-radius: 999px; background: ${st.bg}; color: ${st.fg}; white-space: nowrap; flex-shrink: 0;`,
                item.kind
              )
            );

            titleEl = W.link(item.file, item.title);
            titleEl.style.cssText =
              "cursor: pointer; text-decoration: none; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: var(--text-normal);";
            if (item.checked) {
              titleEl.style.textDecoration = "line-through";
              titleEl.style.opacity = "0.55";
            }
            titleEl.title = `Open ${item.path}`;
            row.appendChild(titleEl);

            if (item.meta) {
              row.appendChild(
                W.el("span", "font-size: 0.84em; color: var(--text-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; flex-shrink: 2;", item.meta)
              );
            }
            list.appendChild(row);
          }
        };

        renderRows();
        card.appendChild(list);

        // Footer: overflow toggle + caption stating which note(s) checkboxes edit.
        const footer = W.el("div", "display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; border-top: 1px solid var(--background-modifier-border); padding-top: 6px;");
        const hiddenCount = Math.max(0, items.length - LIMIT);
        if (hiddenCount > 0) {
          const toggle = W.el("a", "font-size: 0.78em; font-weight: 500; color: var(--interactive-accent); cursor: pointer;", `+${hiddenCount} more left out (show all)`);
          toggle.addEventListener("click", () => {
            expanded = !expanded;
            toggle.textContent = expanded ? `Show top ${LIMIT}` : `+${hiddenCount} more left out (show all)`;
            renderRows();
          });
          footer.appendChild(toggle);
        } else {
          footer.appendChild(W.el("span", "font-size: 0.76em; color: var(--text-faint);", `Showing all ${items.length} ranked item${items.length === 1 ? "" : "s"} (cap ${LIMIT}).`));
        }

        const todoPaths = [...new Set(items.filter((i) => i.isTodo).map((i) => i.path))];
        const captionText = todoPaths.length
          ? `Checking a box edits that line in ${todoPaths.join(", ")} (done ${TODAY}).`
          : "Click a line to open its note.";
        footer.appendChild(W.el("span", "font-size: 0.74em; color: var(--text-faint);", captionText));
        card.appendChild(footer);
      }

      if (scope.unsupported.length) {
        card.appendChild(W.message(`Base filter lines this card cannot read (treated as true): ${scope.unsupported.join(" ; ")}`, "error"));
      }

      return card;
    });
  },
};
