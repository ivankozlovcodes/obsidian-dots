"use strict";

// End-of-day wrap-up card (compact default): done today count, still open todos,
// running agents, and real carry-over to tomorrow's daily note.
module.exports = {
  id: "day-wrap-up",
  title: "Day Wrap-Up",
  options: ["date", "base"],
  sample: {
    home: true,
    input: {},
  },

  async render(ctx) {
    const { app, plugin, W, dv, input } = ctx;
    const Notice = plugin.obsidian?.Notice || (typeof globalThis.Notice === "function" ? globalThis.Notice : function () {});
    const slot = W.stable(dv, "day-wrap-up", input);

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
    const normYMD = (val) => {
      if (!val) return "";
      if (val instanceof Date) return toLocalYMD(val);
      const m = String(val).match(/(\d{4}-\d{2}-\d{2})/);
      return m ? m[1] : "";
    };

    const hasRefs = W.refs.available();
    const refNoun = W.refs.noun;
    const hasAgents = W.agents.available();
    const agentLabel = W.agents.label;
    const targetDate = parseYMD(input?.date) ? String(input.date).trim() : toLocalYMD(new Date());
    const tomorrowDate = addDays(targetDate, 1);

    const dailyRoot = W.kind("daily").folder();
    const dailyHeadings = W.map.value("daily_headings");
    const fmKeys = W.map.value("frontmatter_keys");
    const completedAtKey = W.map.value("fm_completed_at");
    const aliasesKey = W.map.value("fm_aliases");

    const dailyFile = W.dailyNote(targetDate);
    const dailyPath = dailyFile ? dailyFile.path : `${dailyRoot}/${targetDate.slice(0, 4)}/${targetDate}.md`;
    const tomorrowYearDir = `${dailyRoot}/${tomorrowDate.slice(0, 4)}`;
    const tomorrowPath = `${tomorrowYearDir}/${tomorrowDate}.md`;
    const existingTomorrow = () => app.vault.getAbstractFileByPath(tomorrowPath);

    // 1. Parse today's daily note for checked-off and still-open todos.
    const doneTodos = [];
    const openTodos = [];
    if (dailyFile) {
      const todos = await W.todosOf(dailyFile);
      for (const t of todos) {
        if (t.done && (!t.completed || t.completed === targetDate)) {
          doneTodos.push({ text: t.cleanText, raw: t.text, file: dailyFile });
        } else if (t.open && t.cleanText) {
          openTodos.push({
            text: t.cleanText,
            raw: t.text,
            due: t.due || t.scheduled || "",
            file: dailyFile,
          });
        }
      }
    }

    // 2. Tasks completed today and refs touched in tasks modified today.
    const completedTasks = [];
    const refMap = new Map();
    const scope = await W.tasksInScope({ base: input?.base });
    if (scope.ok) {
      await Promise.all(
        scope.files.map(async (f) => {
          const info = W.taskInfo(f);
          const compVal = (completedAtKey && info.fm[completedAtKey]) || info.completed;
          if (normYMD(compVal) === targetDate) {
            completedTasks.push({ title: info.title, file: f });
          }
          if (hasRefs) {
            const mtimeYMD = f.stat?.mtime ? toLocalYMD(new Date(f.stat.mtime)) : "";
            if (mtimeYMD === targetDate) {
              const items = await W.refs.forTask(f);
              for (const r of items) {
                if (!refMap.has(r.id)) refMap.set(r.id, { id: r.id, label: r.label, title: info.title, file: f });
              }
            }
          }
        })
      );
    }
    const touchedRefs = [...refMap.values()];
    const doneTotal = doneTodos.length + completedTasks.length + touchedRefs.length;

    // 3. Running agents (non-blocking timeout, degrades quietly; hidden when no agent provider is active) and summary text.
    const hcRes = hasAgents ? await W.agents.sessions({ timeout: 3000 }) : { ok: false, terminals: [], reason: "" };
    const hcState = hcRes.ok ? "ok" : "error";
    const runningAgents = hcRes.ok
      ? (hcRes.terminals || [])
          .filter(
            (t) =>
              t &&
              W.agents.isLiveAgent(t) &&
              t.state === "live" &&
              (t.status === "working" || t.status === "needs-you" || t.status === "waiting")
          )
          .sort((a, b) => (a.status === "needs-you" ? 0 : 1) - (b.status === "needs-you" ? 0 : 1))
      : [];
    const summaryText = [
      `Wrap-up ${targetDate}: ${doneTodos.length} todo(s) checked, ${completedTasks.length} task(s) done${hasRefs ? `, ${touchedRefs.length} ${refNoun.singular}(s) touched` : ""}.`,
      `Still open: ${openTodos.length} todo(s)${hasAgents && hcState === "ok" ? `; ${runningAgents.length} agent(s) running` : ""}.`,
    ].join("\n");

    // 4. Carry-over note builder and updater (real daily note, no Templater).
    const todoHeading = dailyHeadings.todo;
    const notesHeading = dailyHeadings.notes;
    const aiHeading = dailyHeadings.ai;
    const createdKey = fmKeys.created;

    const dailyLinkTarget = dailyPath.replace(/\.md$/, "");

    const carryOverLines = (list = openTodos) =>
      list.map((t) => `- [ ] ${t.raw} (from [[${dailyLinkTarget}|${targetDate}]])`);

    const normalizeCarryKey = (line) =>
      String(line || "")
        .trim()
        .replace(/^[-*]\s+\[[^\]]?\]\s+/, "- [ ] ")
        .replace(/\s*(?:\u2705|\u274C)\s*\d{4}-\d{2}-\d{2}/gu, "")
        .replace(/\.md(\|[^\]]*\]\])/g, "$1")
        .trim();

    const ensureFolder = async (folderPath) => {
      const parts = String(folderPath || "").split("/").filter(Boolean);
      let cur = "";
      for (const part of parts) {
        cur = cur ? `${cur}/${part}` : part;
        if (!app.vault.getAbstractFileByPath(cur)) {
          try {
            await app.vault.createFolder(cur);
          } catch (e) {
            if (!String(e?.message || "").toLowerCase().includes("already exists")) throw e;
          }
        }
      }
    };

    const buildTomorrowMarkdown = (lines) =>
      [
        "---",
        `${createdKey}: ${tomorrowDate}`,
        `${aliasesKey}:`,
        `  - ${tomorrowDate}`,
        "---",
        "",
        `# ${todoHeading}`,
        "",
        ...lines,
        "",
        `# ${notesHeading}`,
        "",
        `# ${aiHeading}`,
        "",
      ].join("\n");

    const carryOverToTomorrow = async () => {
      if (!dailyRoot || !todoHeading) {
        const msg = W.map.status().warning || "Missing daily folder or todo heading setting.";
        new Notice(msg, 6000);
        return { mode: "error", added: 0, path: "", error: msg };
      }
      // Re-read today's daily note right before writing so todos checked off since render are not carried over.
      let currentOpen = openTodos;
      if (dailyFile) {
        const fresh = await W.todosOf(dailyFile);
        currentOpen = fresh
          .filter((t) => t.open && t.cleanText)
          .map((t) => ({ text: t.cleanText, raw: t.text, due: t.due || t.scheduled || "", file: dailyFile }));
      }
      const newLines = carryOverLines(currentOpen);
      if (newLines.length === 0) {
        return { mode: "none", added: 0, path: tomorrowPath };
      }

      const target = existingTomorrow();
      if (target) {
        let added = 0;
        await app.vault.process(target, (content) => {
          const eol = content.includes("\r\n") ? "\r\n" : "\n";
          const hadTrailingNewline = /\r?\n$/.test(content);
          const lines = content.split(/\r?\n/);
          if (hadTrailingNewline && lines.length && lines[lines.length - 1] === "") lines.pop();

          const existingKeys = new Set(lines.map(normalizeCarryKey));
          const toInsert = [];
          for (const l of newLines) {
            const key = normalizeCarryKey(l);
            if (!existingKeys.has(key)) {
              existingKeys.add(key);
              toInsert.push(l);
            }
          }
          added = toInsert.length;
          if (added === 0) return content;

          const headingRe = new RegExp(`^#\\s+${todoHeading.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*$`, "i");
          let hIdx = -1;
          let inFence = false;
          let fenceChar = "";
          for (let i = 0; i < lines.length; i++) {
            const fm = lines[i].match(/^\s*(```+|~~~+)/);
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
            if (headingRe.test(lines[i].trim())) {
              hIdx = i;
              break;
            }
          }

          if (hIdx >= 0) {
            // Insert at the end of the # todo section (before the next heading), preserving blank lines.
            let endIdx = lines.length;
            inFence = false;
            fenceChar = "";
            for (let i = hIdx + 1; i < lines.length; i++) {
              const fm = lines[i].match(/^\s*(```+|~~~+)/);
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
              if (!inFence && /^#{1,6}\s+/.test(lines[i])) {
                endIdx = i;
                break;
              }
            }
            let insertAt = endIdx;
            while (insertAt > hIdx + 1 && lines[insertAt - 1].trim() === "") insertAt--;
            if (insertAt === hIdx + 1) {
              lines.splice(insertAt, 0, "", ...toInsert);
            } else {
              lines.splice(insertAt, 0, ...toInsert);
            }
          } else {
            if (lines.length && lines[lines.length - 1].trim() !== "") lines.push("");
            lines.push(`# ${todoHeading}`, "", ...toInsert);
          }
          return lines.join(eol) + (hadTrailingNewline ? eol : "");
        });
        return { mode: "appended", added, path: target.path };
      }

      if (!createdKey || !aliasesKey || !notesHeading || !aiHeading) {
        const msg = W.map.status().warning || "Missing daily note settings required to create tomorrow's note.";
        new Notice(msg, 6000);
        return { mode: "error", added: 0, path: "", error: msg };
      }
      await ensureFolder(tomorrowYearDir);
      await app.vault.create(tomorrowPath, buildTomorrowMarkdown(newLines));
      return { mode: "created", added: newLines.length, path: tomorrowPath };
    };

    // --- Render ---

    const sig = [
      targetDate,
      dailyFile?.path || "",
      Boolean(existingTomorrow()),
      doneTodos.map((t) => t.text),
      openTodos.map((t) => [t.text, t.due]),
      completedTasks.map((t) => [t.file.path, t.title]),
      touchedRefs.map((r) => [r.id, r.label, r.title, r.file.path]),
      hcRes.ok ? runningAgents.map((a) => [a.address, a.where || a.name || "", a.status]) : ["err", hcRes.reason],
      scope.ok ? "" : scope.error,
    ];

    slot.commit(sig, () => {
      const card = W.card();
      card.style.padding = "11px 14px";
      card.style.gap = "9px";
      card.setAttribute("data-wrap-up-date", targetDate);
      card.setAttribute("data-summary-text", summaryText);
      W.map.warn(card);

      // Header
      const header = W.el("div", "display: flex; align-items: baseline; justify-content: space-between; gap: 8px; flex-wrap: wrap;");
      const titleGroup = W.el("div", "display: flex; align-items: baseline; gap: 8px;");
      titleGroup.appendChild(W.el("span", "font-size: 0.88em; font-weight: 600; color: var(--text-normal);", `Day Wrap-Up (${targetDate})`));
      if (dailyFile) {
        const dLink = W.link(dailyFile, "daily note");
        dLink.style.fontSize = "0.78em";
        dLink.style.color = "var(--text-muted)";
        titleGroup.appendChild(dLink);
      } else {
        titleGroup.appendChild(W.el("span", "font-size: 0.78em; color: var(--text-faint);", "no daily note yet"));
      }
      header.appendChild(titleGroup);

      // Compact Done today count pill (click to expand details if > 0).
      let showDoneDetails = false;
      const doneBreakdown = hasRefs
        ? `${doneTodos.length} todo, ${completedTasks.length} task, ${touchedRefs.length} ${refNoun.singular}`
        : `${doneTodos.length} todo, ${completedTasks.length} task`;
      const doneToggle = W.el(
        "span",
        `font-size: 0.78em; color: var(--text-muted); font-variant-numeric: tabular-nums; ${doneTotal > 0 ? "cursor: pointer;" : ""}`,
        `Done today: ${doneTotal} (${doneBreakdown})`
      );
      doneToggle.setAttribute("data-widget-row", "1");
      if (doneTotal > 0) doneToggle.title = "Click to toggle done-today items";
      header.appendChild(doneToggle);
      card.appendChild(header);

      // Expandable done-today details (collapsed by default for compact home card).
      const doneDetails = W.el(
        "div",
        "display: none; flex-direction: column; gap: 4px; border-top: 1px solid var(--background-modifier-border); padding-top: 7px;"
      );
      const addRow = (parent, dotColor, label, file, metaText, metaColor, onClick) => {
        const row = W.el("div", "display: flex; align-items: baseline; gap: 8px; font-size: 0.83em; min-width: 0;");
        row.setAttribute("data-widget-row", "1");
        row.appendChild(
          W.el("span", `width: 7px; height: 7px; border-radius: 50%; background: ${dotColor}; flex-shrink: 0; transform: translateY(-1px);`)
        );
        if (file) {
          const a = W.link(file, label);
          a.style.cssText =
            "cursor: pointer; text-decoration: none; color: var(--text-normal); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;";
          row.appendChild(a);
        } else if (onClick) {
          const a = W.el(
            "a",
            "cursor: pointer; text-decoration: none; color: var(--text-normal); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;",
            label
          );
          a.addEventListener("click", onClick);
          row.appendChild(a);
        } else {
          row.appendChild(
            W.el("span", "color: var(--text-normal); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;", label)
          );
        }
        if (metaText) {
          row.appendChild(
            W.el("span", `font-size: 0.84em; color: ${metaColor || "var(--text-muted)"}; white-space: nowrap; flex-shrink: 0;`, metaText)
          );
        }
        parent.appendChild(row);
      };

      for (const t of completedTasks) {
        addRow(doneDetails, "var(--color-green, #9ece6a)", t.title, t.file, "task done", "var(--color-green, #9ece6a)");
      }
      for (const todo of doneTodos) addRow(doneDetails, "var(--color-green, #9ece6a)", todo.text, todo.file, "daily todo");
      for (const r of touchedRefs) addRow(doneDetails, "var(--color-blue, #7aa2f7)", `${r.label} - ${r.title}`, r.file, refNoun.touchedLabel);
      card.appendChild(doneDetails);

      if (doneTotal > 0) {
        doneToggle.addEventListener("click", () => {
          showDoneDetails = !showDoneDetails;
          doneDetails.style.display = showDoneDetails ? "flex" : "none";
        });
      }

      const section = (heading, countText) => {
        const box = W.el(
          "div",
          "display: flex; flex-direction: column; gap: 4px; border-top: 1px solid var(--background-modifier-border); padding-top: 7px;"
        );
        const sh = W.el("div", "display: flex; align-items: baseline; justify-content: space-between; gap: 6px;");
        sh.appendChild(
          W.el(
            "span",
            "font-size: 0.75em; font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; color: var(--text-muted);",
            heading
          )
        );
        if (countText !== undefined) {
          sh.appendChild(W.el("span", "font-size: 0.74em; color: var(--text-faint); font-variant-numeric: tabular-nums;", countText));
        }
        box.appendChild(sh);
        return box;
      };

      // Still open list
      const openSec = section("Still open", String(openTodos.length));
      if (openTodos.length === 0) {
        openSec.appendChild(
          W.message(dailyFile ? "All todos in today's daily note are checked off." : `No daily note at ${dailyPath}.`)
        );
      } else {
        for (const todo of openTodos) {
          const dueLabel = todo.due ? `due ${todo.due}` : "undated";
          const dueColor = todo.due && todo.due <= targetDate ? "var(--color-orange, #ff9e64)" : "var(--text-muted)";
          addRow(openSec, "var(--color-orange, #ff9e64)", todo.text, todo.file, dueLabel, dueColor);
        }
      }
      card.appendChild(openSec);

      // Agents still running (hidden when no agent provider is active).
      if (hasAgents) {
        const agentMount = W.el(
          "div",
          "display: flex; flex-direction: column; gap: 4px; border-top: 1px solid var(--background-modifier-border); padding-top: 7px;"
        );
        const agentSh = W.el("div", "display: flex; align-items: baseline; justify-content: space-between; gap: 6px;");
        agentSh.appendChild(
          W.el(
            "span",
            "font-size: 0.75em; font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; color: var(--text-muted);",
            "Agents still running"
          )
        );
        if (!hcRes.ok) {
          agentMount.appendChild(agentSh);
          agentMount.appendChild(W.message(`${agentLabel} unavailable: ${hcRes.reason}`));
        } else {
          agentSh.appendChild(
            W.el("span", "font-size: 0.74em; color: var(--text-faint); font-variant-numeric: tabular-nums;", String(runningAgents.length))
          );
          agentMount.appendChild(agentSh);
          if (runningAgents.length === 0) {
            agentMount.appendChild(W.message(W.agents.emptyMessage));
          } else {
            for (const a of runningAgents) {
              const isNeeds = a.status === "needs-you" || a.status === "waiting";
              const dot = isNeeds ? "var(--color-red, #f7768e)" : "var(--color-yellow, #e0af68)";
              addRow(
                agentMount,
                dot,
                a.where || a.name || a.address,
                null,
                a.status,
                isNeeds ? "var(--color-red, #f7768e)" : "var(--text-muted)",
                () => W.agents.focus(a.address)
              );
            }
          }
        }
        card.appendChild(agentMount);
      }

      // Actions + explicit target caption
      const actionsWrap = W.el(
        "div",
        "display: flex; flex-direction: column; gap: 5px; border-top: 1px solid var(--background-modifier-border); padding-top: 8px;"
      );
      const btnRow = W.el("div", "display: flex; align-items: center; gap: 8px; flex-wrap: wrap;");

      const describeCarryOverTarget = () => {
        if (openTodos.length === 0) return `No open todos to carry over to ${tomorrowPath}.`;
        const exists = Boolean(existingTomorrow());
        const verb = exists
          ? `appends ${openTodos.length} open todo${openTodos.length === 1 ? "" : "s"} under #${todoHeading} in`
          : `creates`;
        const tail = exists ? "" : ` with ${openTodos.length} open todo${openTodos.length === 1 ? "" : "s"} under #${todoHeading}`;
        return `Carry over ${verb} ${tomorrowPath}${tail} (linking back to ${targetDate}).`;
      };

      const caption = W.el("div", "font-size: 0.75em; color: var(--text-faint); line-height: 1.4;", describeCarryOverTarget());

      let carrying = false;
      btnRow.appendChild(
        W.button("Carry over to tomorrow", "primary", async () => {
          if (carrying) return;
          if (openTodos.length === 0) {
            new Notice("No open todos to carry over.", 3000);
            return;
          }
          carrying = true;
          try {
            const res = await carryOverToTomorrow();
            if (res.mode === "none") {
              new Notice("No open todos left to carry over.", 3500);
              return;
            }
            if (res.mode === "error") return;
            const msg =
              res.mode === "created"
                ? `Created ${res.path} with ${res.added} carried-over todo${res.added === 1 ? "" : "s"}.`
                : res.added > 0
                  ? `Appended ${res.added} todo${res.added === 1 ? "" : "s"} to ${res.path}.`
                  : `All open todos are already in ${res.path}.`;
            new Notice(msg, 4500);
            caption.replaceChildren();
            caption.appendChild(document.createTextNode(`${res.mode === "created" ? "Created" : "Updated"} `));
            const linkEl = W.link(res.path, res.path);
            linkEl.style.color = "var(--text-accent)";
            caption.appendChild(linkEl);
            caption.appendChild(document.createTextNode(` (${res.added} added).`));
          } catch (e) {
            new Notice(`Carry over failed: ${e.message}`, 6000);
          } finally {
            carrying = false;
          }
        })
      );

      btnRow.appendChild(
        W.button("Copy summary", "plain", async () => {
          try {
            await navigator.clipboard.writeText(summaryText);
            new Notice("Copied wrap-up summary to clipboard.", 3000);
          } catch (e) {
            new Notice(`Copy failed: ${e.message}`, 5000);
          }
        })
      );

      actionsWrap.appendChild(btnRow);
      actionsWrap.appendChild(caption);
      card.appendChild(actionsWrap);

      if (!scope.ok) card.appendChild(W.message(scope.error, "warn"));

      return card;
    });
  },
};
