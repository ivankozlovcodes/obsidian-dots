"use strict";

// Vault Activity Heatmap: compact calendar heatmap of vault activity across layers.
// Options:
//   layer: "all" | "tasks" | "wiki" | "inbox" (default "all")
//   weeks: number of weeks to show, 4..26 (default 12)
//   base: optional tasks base path override

module.exports = {
  id: "activity-heatmap",
  title: "Activity Heatmap",
  options: ["layer", "weeks", "base"],
  sample: {
    home: true,
    input: { layer: "all", weeks: 12 },
  },
  async render(ctx) {
    const { app, W, dv, input } = ctx;
    const slot = W.stable(dv, "activity-heatmap", input);

    const WEEKS = Math.max(4, Math.min(26, Number(input?.weeks) || 12));
    const INITIAL_LAYER = input?.layer ?? "all";
    const MAX_LIST = 15;

    const toDayKey = (d) => {
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, "0");
      const day = String(d.getDate()).padStart(2, "0");
      return `${y}-${m}-${day}`;
    };

    const parseIsoDate = (val) => {
      if (!val) return null;
      if (val instanceof Date && !Number.isNaN(val.getTime())) return toDayKey(val);
      const m = String(val).trim().match(/^(\d{4}-\d{2}-\d{2})/);
      return m ? m[1] : null;
    };

    const taskScope = await W.tasksInScope({ base: input?.base });
    const taskPathSet = new Set(taskScope.ok ? taskScope.files.map((f) => f.path) : []);
    const wikiDir = W.kind("wiki").folder();
    const inboxDir = W.kind("inbox").folder();
    const dailyNotesDir = W.kind("daily").folder();
    const completedAtKey = W.map.value("fm_completed_at");
    const completedKey = W.map.value("frontmatter_keys").completed;

    const LAYERS = [
      { id: "all", label: "All notes", noun: "note", match: () => true },
      { id: "tasks", label: "Tasks", noun: "task", match: (f) => taskPathSet.has(f.path) },
      { id: "wiki", label: "Wiki", noun: "wiki page", match: (f) => Boolean(wikiDir) && f.path.startsWith(wikiDir + "/") },
      {
        id: "inbox",
        label: "Daily & inbox",
        noun: "note",
        match: (f) =>
          (Boolean(inboxDir) && f.path.startsWith(inboxDir + "/")) ||
          (Boolean(dailyNotesDir) && f.path.startsWith(dailyNotesDir + "/")),
      },
    ];

    // Build calendar grid: WEEKS columns, Mon (row 0) through Sun (row 6).
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const todayKey = toDayKey(today);
    const mondayIndex = (today.getDay() + 6) % 7;
    const thisMonday = new Date(today);
    thisMonday.setDate(today.getDate() - mondayIndex);
    const startMonday = new Date(thisMonday);
    startMonday.setDate(thisMonday.getDate() - (WEEKS - 1) * 7);

    const columns = [];
    const allDayKeys = [];
    const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    let lastMonth = -1;
    for (let w = 0; w < WEEKS; w++) {
      const days = [];
      let monthLabel = "";
      for (let d = 0; d < 7; d++) {
        const dt = new Date(startMonday);
        dt.setDate(startMonday.getDate() + w * 7 + d);
        const key = toDayKey(dt);
        const isFuture = dt > today;
        if ((w === 0 && d === 0) || dt.getDate() === 1) {
          if (dt.getMonth() !== lastMonth) {
            monthLabel = MONTHS[dt.getMonth()];
            lastMonth = dt.getMonth();
          }
        }
        days.push({ date: dt, key, isFuture });
        if (!isFuture) allDayKeys.push(key);
      }
      columns.push({ monthLabel, days });
    }
    const windowSet = new Set(allDayKeys);
    const allFiles = app.vault.getMarkdownFiles();

    const layerDataCache = new Map();

    const computeLayerData = (layer) => {
      if (layerDataCache.has(layer.id)) return layerDataCache.get(layer.id);
      const modified = new Map();
      const completed = new Map();
      let totalInScope = 0;

      for (const f of allFiles) {
        if (!layer.match(f)) continue;
        totalInScope += 1;
        if (f.stat?.mtime) {
          const mKey = toDayKey(new Date(f.stat.mtime));
          if (windowSet.has(mKey)) {
            if (!modified.has(mKey)) modified.set(mKey, []);
            modified.get(mKey).push(f);
          }
        }
        if (layer.id === "tasks") {
          const fm = app.metadataCache.getFileCache(f)?.frontmatter;
          const cKey = parseIsoDate((completedAtKey && fm?.[completedAtKey]) || (completedKey && fm?.[completedKey]));
          if (cKey && windowSet.has(cKey)) {
            if (!completed.has(cKey)) completed.set(cKey, []);
            completed.get(cKey).push(f);
          }
        }
      }

      let maxCount = 0;
      let busiestDay = null;
      let busiestCount = 0;
      let totalWindowActivity = 0;
      for (const key of allDayKeys) {
        const cnt = modified.get(key)?.length ?? 0;
        totalWindowActivity += cnt;
        if (cnt > maxCount) maxCount = cnt;
        if (cnt > busiestCount || (cnt === busiestCount && cnt > 0 && key > (busiestDay ?? ""))) {
          busiestCount = cnt;
          busiestDay = key;
        }
      }

      const isActive = (key) => (modified.get(key)?.length ?? 0) > 0 || (completed.get(key)?.length ?? 0) > 0;
      let streak = 0;
      for (let i = allDayKeys.length - 1; i >= 0; i--) {
        if (isActive(allDayKeys[i])) streak += 1;
        else break;
      }

      const result = { modified, completed, totalInScope, maxCount, busiestDay, busiestCount, totalWindowActivity, streak };
      layerDataCache.set(layer.id, result);
      return result;
    };

    const LEVEL_COLORS = [
      "var(--background-primary-alt, var(--background-primary))",
      "color-mix(in srgb, var(--color-green, #9ece6a) 28%, var(--background-primary))",
      "color-mix(in srgb, var(--color-green, #9ece6a) 52%, var(--background-primary))",
      "color-mix(in srgb, var(--color-green, #9ece6a) 76%, var(--background-primary))",
      "var(--color-green, #9ece6a)",
    ];

    const levelFor = (count, maxCount) => {
      if (count <= 0) return 0;
      if (maxCount <= 1) return 4;
      const ratio = count / maxCount;
      if (ratio <= 0.25) return 1;
      if (ratio <= 0.5) return 2;
      if (ratio <= 0.75) return 3;
      return 4;
    };

    const initLayer = LAYERS.find((l) => l.id === INITIAL_LAYER) ?? LAYERS[0];
    const layerSigs = LAYERS.map((l) => {
      const d = computeLayerData(l);
      return [
        l.id,
        d.totalInScope,
        d.totalWindowActivity,
        d.maxCount,
        d.busiestDay,
        d.busiestCount,
        d.streak,
        allDayKeys.map((k) => [d.modified.get(k)?.length ?? 0, d.completed.get(k)?.length ?? 0]),
      ];
    });
    const sig = [
      WEEKS,
      todayKey,
      initLayer.id,
      layerSigs,
      taskScope.ok ? taskScope.unsupported : taskScope.error,
    ];

    slot.commit(sig, () => {
      const card = W.card();
      card.style.padding = "10px 12px";
      card.style.gap = "8px";
      W.map.warn(card);

      const header = W.el("div", "display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;");
      header.appendChild(W.el("span", "font-size: 0.86em; font-weight: 600; color: var(--text-normal);", `Vault Activity (${WEEKS}w)`));

      const selector = W.el(
        "div",
        "display: inline-flex; align-items: center; gap: 2px; background: var(--background-primary); border: 1px solid var(--background-modifier-border); border-radius: 6px; padding: 2px;"
      );
      header.appendChild(selector);
      card.appendChild(header);

      const gridWrap = W.el("div", "overflow-x: auto; padding-bottom: 1px;");
      card.appendChild(gridWrap);

      const footer = W.el(
        "div",
        "display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; font-size: 0.75em; color: var(--text-muted);"
      );
      const statsEl = W.el("div", "display: flex; align-items: center; gap: 10px; flex-wrap: wrap; font-variant-numeric: tabular-nums;");
      const legendEl = W.el("div", "display: flex; align-items: center; gap: 5px; flex-wrap: wrap;");
      footer.appendChild(statsEl);
      footer.appendChild(legendEl);
      card.appendChild(footer);

      const detail = W.el("div", "display: none; flex-direction: column; gap: 4px; border-top: 1px solid var(--background-modifier-border); padding-top: 8px;");
      card.appendChild(detail);

      if (!taskScope.ok) {
        card.appendChild(W.message(taskScope.error, "warn"));
      }

      let activeLayerId = LAYERS.some((l) => l.id === INITIAL_LAYER) ? INITIAL_LAYER : "all";
      let selectedDay = null;
      const tabButtons = new Map();

      const renderDetail = (layer, data) => {
        detail.replaceChildren();
        if (!selectedDay) {
          detail.style.display = "none";
          return;
        }
        detail.style.display = "flex";

        const modFiles = (data.modified.get(selectedDay) ?? []).slice().sort((a, b) => b.stat.mtime - a.stat.mtime);
        const compFiles = layer.id === "tasks" ? (data.completed.get(selectedDay) ?? []).slice() : [];
        const compPaths = new Set(compFiles.map((f) => f.path));

        const entries = [];
        for (const f of compFiles) entries.push({ file: f, completed: true });
        for (const f of modFiles) {
          if (!compPaths.has(f.path)) entries.push({ file: f, completed: false });
        }

        const head = W.el("div", "display: flex; align-items: baseline; justify-content: space-between; gap: 8px;");
        const summaryParts = [];
        if (modFiles.length) summaryParts.push(`${modFiles.length} modified`);
        if (compFiles.length) summaryParts.push(`${compFiles.length} completed`);
        head.appendChild(
          W.el("span", "font-size: 0.8em; font-weight: 600; color: var(--text-normal);", `${selectedDay} (${summaryParts.join(", ") || "no activity"})`)
        );
        const closeBtn = W.el("a", "font-size: 0.75em; color: var(--text-muted); cursor: pointer;", "Close");
        closeBtn.addEventListener("click", () => {
          selectedDay = null;
          render();
        });
        head.appendChild(closeBtn);
        detail.appendChild(head);

        if (entries.length === 0) {
          detail.appendChild(W.message(`No ${layer.label.toLowerCase()} activity recorded on ${selectedDay}.`));
          return;
        }

        for (const item of entries.slice(0, MAX_LIST)) {
          const row = W.el("div", "display: flex; align-items: baseline; gap: 8px; font-size: 0.82em; min-width: 0;");
          if (item.completed) {
            row.appendChild(
              W.el(
                "span",
                "font-size: 0.72em; font-weight: 600; color: var(--color-orange, #ff9e64); border: 1px solid var(--color-orange, #ff9e64); border-radius: 4px; padding: 0 4px; flex-shrink: 0;",
                "completed"
              )
            );
          }
          const label = layer.id === "tasks" ? item.file.basename.replace(/^\(T\)\s*/, "") : item.file.basename;
          const link = W.link(item.file, label);
          link.style.cssText = "cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;";
          row.appendChild(link);
          row.appendChild(
            W.el("span", "font-size: 0.86em; color: var(--text-faint); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; flex-shrink: 2;", item.file.parent?.path || "/")
          );
          detail.appendChild(row);
        }
        if (entries.length > MAX_LIST) {
          detail.appendChild(W.message(`and ${entries.length - MAX_LIST} more`));
        }
      };

      const render = () => {
        const layer = LAYERS.find((l) => l.id === activeLayerId) ?? LAYERS[0];
        const data = computeLayerData(layer);

        for (const [id, btn] of tabButtons) {
          const active = id === layer.id;
          btn.style.background = active ? "var(--interactive-accent)" : "transparent";
          btn.style.color = active ? "var(--text-on-accent)" : "var(--text-muted)";
        }

        const prevScrollLeft = gridWrap.scrollLeft;
        gridWrap.replaceChildren();
        const outer = W.el("div", "display: inline-grid; grid-template-columns: 24px auto; gap: 3px 5px; align-items: start;");
        outer.appendChild(W.el("div", ""));

        const monthRow = W.el("div", `display: grid; grid-template-columns: repeat(${WEEKS}, 12px); gap: 2px; font-size: 0.68em; color: var(--text-faint); height: 12px;`);
        for (const col of columns) {
          const mEl = W.el("div", "white-space: nowrap; overflow: visible;", col.monthLabel);
          mEl.setAttribute("data-widget-row", "1");
          monthRow.appendChild(mEl);
        }
        outer.appendChild(monthRow);

        const dayLabels = W.el("div", "display: grid; grid-template-rows: repeat(7, 12px); gap: 2px; font-size: 0.66em; color: var(--text-faint); line-height: 12px;");
        for (const name of ["Mon", "", "Wed", "", "Fri", "", ""]) dayLabels.appendChild(W.el("div", "", name));
        outer.appendChild(dayLabels);

        const squares = W.el("div", `display: grid; grid-template-columns: repeat(${WEEKS}, 12px); grid-template-rows: repeat(7, 12px); grid-auto-flow: column; gap: 2px;`);
        for (const col of columns) {
          for (const cell of col.days) {
            if (cell.isFuture) {
              squares.appendChild(W.el("div", "width: 12px; height: 12px;"));
              continue;
            }
            const modCount = data.modified.get(cell.key)?.length ?? 0;
            const compCount = layer.id === "tasks" ? data.completed.get(cell.key)?.length ?? 0 : 0;
            const lvl = levelFor(modCount, data.maxCount);
            const isSelected = selectedDay === cell.key;
            const isToday = cell.key === todayKey;

            const sq = W.el(
              "div",
              `width: 12px; height: 12px; border-radius: 2px; cursor: pointer; box-sizing: border-box; background: ${LEVEL_COLORS[lvl]}; border: 1px solid ${
                lvl === 0 ? "var(--background-modifier-border)" : "transparent"
              };`
            );
            if (compCount > 0) sq.style.boxShadow = "inset 0 0 0 2px var(--color-orange, #ff9e64)";
            if (isSelected) {
              sq.style.outline = "2px solid var(--interactive-accent)";
              sq.style.outlineOffset = "1px";
            } else if (isToday) {
              sq.style.outline = "1px solid var(--text-muted)";
              sq.style.outlineOffset = "1px";
            }

            const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
            let tip = `${cell.key}: ${plural(modCount, layer.noun)} modified`;
            if (layer.id === "tasks") tip += `, ${compCount} completed`;
            tip += " (click to list)";
            sq.title = tip;
            sq.setAttribute("data-day", cell.key);
            sq.addEventListener("click", () => {
              selectedDay = selectedDay === cell.key ? null : cell.key;
              render();
            });
            squares.appendChild(sq);
          }
        }
        outer.appendChild(squares);
        gridWrap.appendChild(outer);
        gridWrap.scrollLeft = prevScrollLeft;

        statsEl.replaceChildren();
        statsEl.appendChild(W.el("span", "", `${data.totalWindowActivity} modified (${data.totalInScope} total)`));
        statsEl.appendChild(
          W.el("span", "", data.busiestDay ? `Busiest: ${data.busiestDay} (${data.busiestCount})` : "Busiest: none")
        );
        statsEl.appendChild(W.el("span", "", `Streak: ${data.streak}d`));

        legendEl.replaceChildren();
        legendEl.appendChild(W.el("span", "color: var(--text-faint);", "Less"));
        for (let i = 0; i < LEVEL_COLORS.length; i++) {
          legendEl.appendChild(
            W.el(
              "span",
              `display: inline-block; width: 10px; height: 10px; border-radius: 2px; background: ${LEVEL_COLORS[i]}; border: 1px solid ${
                i === 0 ? "var(--background-modifier-border)" : "transparent"
              };`
            )
          );
        }
        legendEl.appendChild(W.el("span", "color: var(--text-faint);", "More"));
        if (layer.id === "tasks") {
          const marker = W.el("span", "display: inline-flex; align-items: center; gap: 3px; margin-left: 6px; color: var(--text-muted);");
          marker.appendChild(
            W.el("span", "display: inline-block; width: 10px; height: 10px; border-radius: 2px; background: var(--background-primary); box-shadow: inset 0 0 0 2px var(--color-orange, #ff9e64);")
          );
          marker.appendChild(W.el("span", "", "Completed"));
          legendEl.appendChild(marker);
        }

        renderDetail(layer, data);
      };

      for (const layer of LAYERS) {
        const btn = W.el(
          "div",
          "font-size: 0.74em; font-weight: 500; padding: 2px 7px; border-radius: 4px; cursor: pointer; white-space: nowrap; transition: background 80ms, color 80ms;",
          layer.label
        );
        btn.setAttribute("role", "button");
        btn.title = `Show ${layer.label.toLowerCase()} activity`;
        btn.addEventListener("click", () => {
          activeLayerId = layer.id;
          render();
        });
        tabButtons.set(layer.id, btn);
        selector.appendChild(btn);
      }

      render();

      if (taskScope.ok && taskScope.unsupported.length) {
        card.appendChild(W.message(`Base filter lines skipped (treated as true): ${taskScope.unsupported.join(" ; ")}`, "warn"));
      }

      return card;
    });
  },
};
