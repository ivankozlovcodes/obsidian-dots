"use strict";

// Area rollup dashboard: one card per area of responsibility, ordered most active first.
// Excludes notes named HUMAN and AGENTS from areas.
module.exports = {
  id: "area-rollup",
  title: "Area Rollup",
  options: ["days", "exclude", "base"],
  sample: {
    kind: "areas",
    input: { days: 7 },
  },

  async render(ctx) {
    const { app, W, dv, input } = ctx;
    const slot = W.stable(dv, "area-rollup", input);

    const DAYS = Number(input?.days ?? 7);
    const EXCLUDE_NAMES = new Set(
      ["AGENTS", ...(Array.isArray(input?.exclude) ? input.exclude : ["HUMAN"])].map((n) =>
        String(n).trim().toLowerCase()
      )
    );

    const areasKind = W.kind("areas");
    const projectsKind = W.kind("projects");
    const statuses = W.map.value("statuses");
    const fmKeys = W.map.value("frontmatter_keys");
    const fmArea = W.map.value("fm_area");
    const fmAliases = W.map.value("fm_aliases");
    const fmDescription = W.map.value("fm_description");
    const fmCompletedAt = W.map.value("fm_completed_at");

    const BUCKET_COLORS = [
      "var(--color-yellow, #e0af68)",
      "var(--color-blue, #7aa2f7)",
      "var(--color-orange, #ff9e64)",
      "var(--color-red, #f7768e)",
      "var(--color-green, #9ece6a)",
    ];
    const BUCKETS = BUCKET_COLORS.map((color, i) => ({
      label: statuses[i] || "",
      key: String(statuses[i] || "").toLowerCase(),
      color,
    }));
    const inProgKey = BUCKETS[2].key;
    const blockedKey = BUCKETS[3].key;
    const doneKey = BUCKETS[4].key;

    // 1. Read tasks in scope via W.tasksInScope.
    const scope = await W.tasksInScope({ base: input?.base });
    if (!scope.ok) {
      slot.commit(["err", scope.error], () => {
        const box = W.card("Area Rollup");
        W.map.warn(box);
        box.appendChild(W.message(scope.error, "error"));
        return box;
      });
      return;
    }

    // 2. Discover areas from the areas kind, excluding AGENTS and HUMAN.
    const areaMap = new Map();

    const normLinkTarget = (raw) => {
      const s = String(raw || "").trim();
      const m = s.match(/\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|[^\]]+)?\]\]/);
      return (m ? m[1] : s).replace(/\.md$/i, "").trim().toLowerCase();
    };

    for (const f of areasKind.files()) {
      if (EXCLUDE_NAMES.has(f.basename.toLowerCase())) continue;
      const fm = app.metadataCache.getFileCache(f)?.frontmatter ?? {};
      const key = f.path.replace(/\.md$/i, "").toLowerCase();
      areaMap.set(key, {
        key,
        name: f.basename,
        file: f,
        description: String(fm[fmDescription] || "").trim(),
        projects: [],
      });
    }

    const findAreaForLink = (raw) => {
      const norm = normLinkTarget(raw);
      if (!norm) return null;
      if (areaMap.has(norm)) return areaMap.get(norm);
      for (const area of areaMap.values()) {
        if (area.name.toLowerCase() === norm || area.key.endsWith(`/${norm}`)) return area;
      }
      return null;
    };

    // 3. Discover active project cockpits from the projects kind.
    const projectMap = new Map();
    const unassignedProjects = [];

    for (const f of projectsKind.files()) {
      const fm = app.metadataCache.getFileCache(f)?.frontmatter ?? {};
      const slug = f.basename;
      const aliases = fm[fmAliases];
      const proj = {
        slug,
        name: Array.isArray(aliases) && aliases.length ? String(aliases[0]) : slug,
        file: f,
        status: String(fm[fmKeys.status] || "Active"),
        counts: Object.fromEntries(BUCKETS.map((b) => [b.key, 0])),
        total: 0,
        open: 0,
        blocked: [],
        moved: [],
      };
      projectMap.set(slug.toLowerCase(), proj);

      const areaRaw = fm[fmArea];
      const areaLinks = Array.isArray(areaRaw) ? areaRaw : areaRaw ? [areaRaw] : [];
      let matchedAny = false;
      for (const raw of areaLinks) {
        const area = findAreaForLink(raw);
        if (area) {
          area.projects.push(proj);
          matchedAny = true;
        }
      }
      if (!matchedAny) unassignedProjects.push(proj);
    }

    // 4. Attribute tasks in scope to projects via W.taskInfo.
    const formatLocalDate = (ms) => {
      const d = new Date(Number(ms));
      if (Number.isNaN(d.getTime())) return "";
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, "0");
      const day = String(d.getDate()).padStart(2, "0");
      return `${y}-${m}-${day}`;
    };
    const cutoffMs = Date.now() - DAYS * 86400 * 1000;
    const parseDateMs = (val) => {
      if (!val) return null;
      const m = String(val).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
      if (!m) return null;
      const ms = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0).getTime();
      return Number.isNaN(ms) ? null : ms;
    };

    const totalTasksInScope = scope.files.length;
    for (const f of scope.files) {
      const info = W.taskInfo(f);
      const slug = info.project.toLowerCase();
      const proj = projectMap.get(slug);
      if (!proj) continue;

      if (info.statusKey && info.statusKey in proj.counts) {
        proj.counts[info.statusKey] += 1;
        proj.total += 1;
        if (doneKey && info.statusKey !== doneKey) proj.open += 1;
      }

      if (info.isOpen && ((blockedKey && info.statusKey === blockedKey) || info.blocker)) {
        proj.blocked.push({
          file: info.file,
          title: info.title,
          blocker: info.blocker || "no blocker specified",
          project: proj,
        });
      }

      if (doneKey && info.statusKey === doneKey) {
        const rawComp = info.completed || (fmCompletedAt ? info.fm[fmCompletedAt] : "");
        const compMs = parseDateMs(rawComp);
        const useMs = compMs ?? info.file.stat.mtime;
        if (useMs >= cutoffMs) {
          const dateStr = compMs
            ? String(rawComp).trim().slice(0, 10)
            : formatLocalDate(info.file.stat.mtime);
          proj.moved.push({
            file: info.file,
            title: info.title,
            date: dateStr,
            inferred: !compMs,
            project: proj,
            ts: useMs,
          });
        }
      }
    }

    // 5. Compute area rollup metrics and sort most active first.
    const summarizeGroup = (group) => {
      let open = 0;
      let inProgress = 0;
      const blocked = [];
      const moved = [];
      for (const p of group.projects) {
        open += p.open;
        inProgress += p.counts[inProgKey];
        blocked.push(...p.blocked);
        moved.push(...p.moved);
      }
      moved.sort((a, b) => b.ts - a.ts);
      group.projects.sort((a, b) => b.open - a.open || b.moved.length - a.moved.length || a.slug.localeCompare(b.slug));
      const activityScore = moved.length * 10 + blocked.length * 4 + inProgress * 3 + open + group.projects.length;
      return { ...group, open, inProgress, blocked, moved, activityScore };
    };

    const areaCards = [...areaMap.values()].map(summarizeGroup);
    areaCards.sort((a, b) => b.activityScore - a.activityScore || a.name.localeCompare(b.name));

    const noAreaCard = unassignedProjects.length
      ? summarizeGroup({
          key: "__none__",
          name: "Projects with no area",
          file: null,
          description: `Missing ${fmArea} frontmatter on cockpit.`,
          projects: unassignedProjects,
        })
      : null;

    // 6. Render cards.
    const sigGroup = (g) =>
      g
        ? [
            g.key,
            g.name,
            g.file?.path || "",
            g.open,
            g.projects.map((p) => [p.slug, p.name, p.file.path, p.total, p.open, BUCKETS.map((b) => p.counts[b.key])]),
            g.blocked.map((b) => [b.file.path, b.title, b.blocker]),
            g.moved.map((m) => [m.file.path, m.title, m.date, m.inferred, m.project.slug]),
          ]
        : null;
    const sig = [
      DAYS,
      formatLocalDate(Date.now()),
      scope.base,
      totalTasksInScope,
      projectMap.size,
      areaCards.map(sigGroup),
      sigGroup(noAreaCard),
      scope.unsupported,
    ];

    slot.commit(sig, () => {
      const root = W.el("div", "display: flex; flex-direction: column; gap: 12px;");
      root.setAttribute("data-widget-count", String(totalTasksInScope));
      W.map.warn(root);

      const topMeta = W.el(
        "div",
        "display: flex; align-items: baseline; justify-content: space-between; gap: 8px; flex-wrap: wrap; font-size: 0.78em; color: var(--text-muted);"
      );
      topMeta.appendChild(
        W.el(
          "span",
          "",
          `${areaCards.length} areas \u00B7 ${projectMap.size} projects \u00B7 ${totalTasksInScope} tasks in scope (last ${DAYS} days)`
        )
      );
      const baseLink = W.link(scope.base, `Scope: ${scope.base}`);
      baseLink.style.cssText = "color: var(--text-muted); cursor: pointer; text-decoration: none;";
      topMeta.appendChild(baseLink);
      root.appendChild(topMeta);

      const renderMiniBar = (proj) => {
        const bar = W.el(
          "div",
          "display: flex; width: 110px; height: 7px; border-radius: 999px; overflow: hidden; background: var(--background-modifier-border); gap: 1px; flex-shrink: 0;"
        );
        if (proj.total === 0) {
          bar.title = "No tasks in scope";
          return bar;
        }
        const tip = [];
        for (const b of BUCKETS) {
          const n = proj.counts[b.key];
          if (n === 0) continue;
          tip.push(`${b.label}: ${n}`);
          bar.appendChild(W.el("div", `flex: ${n} 1 0%; min-width: 3px; height: 100%; background: ${b.color};`));
        }
        bar.title = tip.join(" \u00B7 ");
        return bar;
      };

      const renderCard = (group, isUnassigned = false) => {
        const card = W.el(
          "div",
          `background: var(--background-secondary); border: 1px ${isUnassigned ? "dashed" : "solid"} var(--background-modifier-border); border-radius: var(--radius-m, 8px); padding: 12px 14px; display: flex; flex-direction: column; gap: 9px;`
        );
        card.setAttribute("data-widget-row", "1");

        const head = W.el(
          "div",
          "display: flex; align-items: baseline; justify-content: space-between; gap: 8px; flex-wrap: wrap;"
        );
        if (group.file) {
          const titleEl = W.link(group.file, group.name);
          titleEl.style.cssText =
            "font-size: 0.98em; font-weight: 600; color: var(--text-normal); text-decoration: none; cursor: pointer;";
          head.appendChild(titleEl);
        } else {
          head.appendChild(W.el("span", "font-size: 0.98em; font-weight: 600; color: var(--text-muted);", group.name));
        }

        const badges = W.el(
          "div",
          "display: flex; align-items: center; gap: 8px; font-size: 0.78em; font-variant-numeric: tabular-nums;"
        );
        badges.appendChild(
          W.el("span", "color: var(--text-muted);", `${group.projects.length} project${group.projects.length === 1 ? "" : "s"}`)
        );
        badges.appendChild(W.el("span", "color: var(--text-muted);", `${group.open} open`));
        if (group.blocked.length) {
          badges.appendChild(
            W.el("span", "color: var(--color-red, #f7768e); font-weight: 600;", `${group.blocked.length} blocked`)
          );
        }
        if (group.moved.length) {
          badges.appendChild(
            W.el("span", "color: var(--color-green, #9ece6a); font-weight: 600;", `${group.moved.length} done (${DAYS}d)`)
          );
        }
        head.appendChild(badges);
        card.appendChild(head);

        if (group.projects.length === 0) {
          card.appendChild(W.message("No project cockpits link to this area."));
        } else {
          const projList = W.el("div", "display: flex; flex-direction: column; gap: 5px;");
          for (const p of group.projects) {
            const row = W.el(
              "div",
              "display: flex; align-items: center; justify-content: space-between; gap: 10px; font-size: 0.86em;"
            );
            const pLink = W.link(p.file, p.slug);
            pLink.style.cssText =
              "cursor: pointer; color: var(--text-normal); font-weight: 500; text-decoration: none; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;";
            pLink.title = `${p.name} (${p.file.path})`;
            row.appendChild(pLink);

            const right = W.el("div", "display: flex; align-items: center; gap: 8px; flex-shrink: 0;");
            right.appendChild(renderMiniBar(p));
            const countText = p.total === 0 ? "0 tasks" : `${p.open} open \u00B7 ${p.counts[doneKey]} done`;
            right.appendChild(
              W.el(
                "span",
                "font-size: 0.8em; color: var(--text-muted); width: 92px; text-align: right; font-variant-numeric: tabular-nums;",
                countText
              )
            );
            row.appendChild(right);
            projList.appendChild(row);
          }
          card.appendChild(projList);
        }

        if (group.blocked.length) {
          const blkBox = W.el(
            "div",
            "display: flex; flex-direction: column; gap: 3px; border-top: 1px solid var(--background-modifier-border); padding-top: 7px;"
          );
          blkBox.appendChild(
            W.el(
              "div",
              "font-size: 0.72em; font-weight: 600; text-transform: uppercase; letter-spacing: 0.05em; color: var(--color-red, #f7768e);",
              BUCKETS[3].label
            )
          );
          for (const b of group.blocked) {
            const row = W.el("div", "display: flex; align-items: baseline; gap: 6px; font-size: 0.83em; flex-wrap: wrap;");
            const bLink = W.link(b.file, b.title);
            bLink.style.cssText = "cursor: pointer; color: var(--text-normal); text-decoration: none; font-weight: 500;";
            row.appendChild(bLink);
            row.appendChild(W.el("span", "color: var(--color-red, #f7768e);", `waiting on: ${b.blocker}`));
            blkBox.appendChild(row);
          }
          card.appendChild(blkBox);
        }

        if (group.moved.length) {
          const mvBox = W.el(
            "div",
            "display: flex; flex-direction: column; gap: 3px; border-top: 1px solid var(--background-modifier-border); padding-top: 7px;"
          );
          mvBox.appendChild(
            W.el(
              "div",
              "font-size: 0.72em; font-weight: 600; text-transform: uppercase; letter-spacing: 0.05em; color: var(--color-green, #9ece6a);",
              `Moved to ${BUCKETS[4].label} (last ${DAYS}d)`
            )
          );
          for (const m of group.moved) {
            const row = W.el(
              "div",
              "display: flex; align-items: baseline; justify-content: space-between; gap: 8px; font-size: 0.83em;"
            );
            const left = W.el("div", "display: flex; align-items: baseline; gap: 6px; min-width: 0;");
            left.appendChild(W.el("span", "font-size: 0.82em; color: var(--text-muted); flex-shrink: 0;", m.project.slug));
            const mLink = W.link(m.file, m.title);
            mLink.style.cssText =
              "cursor: pointer; color: var(--text-normal); text-decoration: none; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;";
            left.appendChild(mLink);
            row.appendChild(left);
            row.appendChild(
              W.el(
                "span",
                "font-size: 0.8em; color: var(--text-muted); font-variant-numeric: tabular-nums; flex-shrink: 0;",
                m.date + (m.inferred ? " (mod)" : "")
              )
            );
            mvBox.appendChild(row);
          }
          card.appendChild(mvBox);
        }

        return card;
      };

      for (const area of areaCards) root.appendChild(renderCard(area, false));
      if (noAreaCard) root.appendChild(renderCard(noAreaCard, true));
      if (!areaCards.length && !noAreaCard) {
        root.appendChild(W.message("No areas or projects yet."));
      }

      if (scope.unsupported.length) {
        root.appendChild(
          W.message(`Base filter lines this rollup cannot read (treated as true): ${scope.unsupported.join(" ; ")}`, "error")
        );
      }

      return root;
    });
  },
};
