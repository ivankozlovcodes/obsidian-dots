"use strict";

// Status chart scoped to the tasks Base file.
// mode "link": clicking a bucket opens the matching view of the tasks base.
// mode "drill": clicking a bucket lists its tasks under the chart.
module.exports = {
  id: "status-chart",
  title: "Status Chart",
  options: ["mode", "base"],
  sample: {
    home: true,
    input: { mode: "drill" },
  },

  async render(ctx) {
    const { app, W, dv, input } = ctx;
    const slot = W.stable(dv, "status-chart", input);

    const MODE = input?.mode === "drill" ? "drill" : "link";
    const scope = await W.tasksInScope({ base: input?.base });

    if (!scope.ok) {
      slot.commit(["err", scope.error], () => {
        const box = W.card("Task Status");
        W.map.warn(box);
        box.appendChild(W.message(scope.error, "error"));
        return box;
      });
      return;
    }

    const statuses = W.map.value("statuses");
    if (!Array.isArray(statuses) || statuses.length < 5) {
      slot.commit(["no-statuses", scope.base], () => {
        const box = W.card("Task Status");
        if (!W.map.warn(box)) box.appendChild(W.message("Task statuses unavailable.", "warn"));
        return box;
      });
      return;
    }
    const BUCKET_META = [
      { color: "var(--color-yellow, #e0af68)", view: statuses[0] || "" },
      { color: "var(--color-blue, #7aa2f7)", view: "In Flight" },
      { color: "var(--color-orange, #ff9e64)", view: "In Flight" },
      { color: "var(--color-red, #f7768e)", view: "Waiting on Me" },
      { color: "var(--color-green, #9ece6a)", view: statuses[4] || "" },
    ];
    const BUCKETS = BUCKET_META.map((meta, i) => ({
      label: statuses[i] || "",
      key: String(statuses[i] || "").toLowerCase(),
      ...meta,
    }));

    const groups = new Map(BUCKETS.map((b) => [b.key, []]));
    let other = 0;
    for (const f of scope.files) {
      const info = W.taskInfo(f);
      if (groups.has(info.statusKey)) groups.get(info.statusKey).push(info);
      else other += 1;
    }
    const count = (b) => groups.get(b.key).length;
    const total = BUCKETS.reduce((sum, b) => sum + count(b), 0);

    const open = (target) => app.workspace.openLinkText(target, "", false);

    const sig = [
      MODE,
      scope.base,
      other,
      BUCKETS.map((b) => [b.label, groups.get(b.key).map((t) => [t.path, t.title, t.blocker])]),
      scope.unsupported,
    ];

    slot.commit(sig, () => {
      const card = W.card();
      card.setAttribute("data-widget-count", String(total));
      W.map.warn(card);

      const header = W.el("div", "display: flex; align-items: baseline; justify-content: space-between; gap: 8px;");
      const title = W.el(
        "a",
        "font-size: 0.85em; font-weight: 600; color: var(--text-normal); cursor: pointer; text-decoration: none;",
        "Task Status"
      );
      title.title = `Scope: ${scope.base}`;
      title.addEventListener("click", () => open(scope.base));
      header.appendChild(title);
      header.appendChild(
        W.el(
          "span",
          "font-size: 0.78em; color: var(--text-muted); font-variant-numeric: tabular-nums;",
          `${total} task${total === 1 ? "" : "s"}` + (other ? `, ${other} with another status` : "")
        )
      );
      card.appendChild(header);

      const bar = W.el(
        "div",
        "display: flex; width: 100%; height: 10px; border-radius: 999px; overflow: hidden; background: var(--background-modifier-border); gap: 2px;"
      );
      for (const b of BUCKETS) {
        if (count(b) === 0) continue;
        const seg = W.el("div", `flex: ${count(b)} 1 0%; min-width: 4px; height: 100%; background: ${b.color};`);
        seg.title = `${b.label}: ${count(b)}`;
        bar.appendChild(seg);
      }
      card.appendChild(bar);

      const grid = W.el("div", `display: grid; grid-template-columns: repeat(${BUCKETS.length}, minmax(0, 1fr)); gap: 10px;`);
      const detail = W.el(
        "div",
        "display: none; flex-direction: column; gap: 4px; border-top: 1px solid var(--background-modifier-border); padding-top: 8px;"
      );
      let selected = null;
      const cols = new Map();

      const showDetail = (b) => {
        detail.replaceChildren();
        for (const [label, col] of cols) col.style.background = label === b?.label ? "var(--background-modifier-hover)" : "transparent";
        if (!b) {
          detail.style.display = "none";
          return;
        }
        detail.style.display = "flex";
        const rows = groups.get(b.key);
        if (rows.length === 0) detail.appendChild(W.message(`No ${b.label} tasks.`));
        for (const info of rows) {
          const row = W.el("div", "display: flex; gap: 8px; align-items: baseline; font-size: 0.85em; min-width: 0;");
          row.setAttribute("data-widget-row", "1");
          row.appendChild(W.el("span", `width: 8px; height: 8px; border-radius: 50%; background: ${b.color}; flex-shrink: 0;`));
          const taskLink = W.link(info.file, info.title);
          taskLink.style.cssText = "cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;";
          row.appendChild(taskLink);
          const note = info.blocker ? `waiting on: ${info.blocker}` : info.file.path.split("/").slice(0, 2).join("/");
          row.appendChild(
            W.el(
              "span",
              "color: var(--text-muted); font-size: 0.9em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; flex-shrink: 2;",
              note
            )
          );
          detail.appendChild(row);
        }
        const more = W.el(
          "a",
          "font-size: 0.8em; color: var(--text-muted); cursor: pointer; margin-top: 2px;",
          `Open "${b.view}" in the tasks base`
        );
        more.addEventListener("click", () => open(`${scope.base}#${b.view}`));
        detail.appendChild(more);
      };

      for (const b of BUCKETS) {
        const pct = total ? Math.round((count(b) / total) * 100) : 0;
        const col = W.el("div", "display: flex; flex-direction: column; gap: 5px; min-width: 0; cursor: pointer; border-radius: 6px; padding: 4px;");
        col.setAttribute("data-widget-row", "1");
        col.title = MODE === "drill" ? `Show ${b.label} tasks` : `Open "${b.view}" in the tasks base`;
        cols.set(b.label, col);

        const meta = W.el("div", "display: flex; align-items: center; justify-content: space-between; gap: 6px;");
        const left = W.el("div", "display: flex; align-items: center; gap: 6px; min-width: 0;");
        left.appendChild(W.el("span", `width: 8px; height: 8px; border-radius: 50%; background: ${b.color}; flex-shrink: 0;`));
        left.appendChild(
          W.el("span", "font-size: 0.8em; color: var(--text-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;", b.label)
        );
        const right = W.el("div", "display: flex; align-items: baseline; gap: 4px; flex-shrink: 0; font-variant-numeric: tabular-nums;");
        right.appendChild(W.el("span", "font-size: 0.85em; font-weight: 600; color: var(--text-normal);", String(count(b))));
        right.appendChild(W.el("span", "font-size: 0.76em; color: var(--text-muted);", `${pct}%`));
        meta.appendChild(left);
        meta.appendChild(right);
        col.appendChild(meta);

        const track = W.el("div", "width: 100%; height: 4px; border-radius: 999px; background: var(--background-modifier-border); overflow: hidden;");
        track.appendChild(W.el("div", `width: ${total ? (count(b) / total) * 100 : 0}%; height: 100%; border-radius: 999px; background: ${b.color};`));
        col.appendChild(track);

        col.addEventListener("click", () => {
          if (MODE === "drill") {
            selected = selected === b ? null : b;
            showDetail(selected);
          } else {
            open(`${scope.base}#${b.view}`);
          }
        });
        grid.appendChild(col);
      }
      card.appendChild(grid);
      if (MODE === "drill") card.appendChild(detail);

      if (scope.unsupported.length) {
        card.appendChild(
          W.message(`Base filter lines this chart cannot read (treated as true): ${scope.unsupported.join(" ; ")}`, "error")
        );
      }

      return card;
    });
  },
};
