"use strict";

// Project cockpit health strip and project switcher grid.
module.exports = {
  id: "cockpit-header",
  title: "Cockpit Header",
  options: ["mode", "project", "base", "blockers"],
  sample: {
    kind: "projects",
    input: {},
  },

  async render(ctx) {
    const { app, W, dv, input } = ctx;
    const slot = W.stable(dv, "cockpit-header", input);

    const MODE = input?.mode === "grid" ? "grid" : "header";
    const hasRefs = W.refs.available();
    const refNoun = W.refs.noun;
    const hasAgents = W.agents.available();
    const agentLabel = W.agents.label;
    const scope = await W.tasksInScope({ base: input?.base });

    if (!scope.ok) {
      slot.commit(["err", scope.error], () => {
        const box = W.card("Cockpit Header");
        W.map.warn(box);
        box.appendChild(W.message(scope.error, "error"));
        return box;
      });
      return;
    }

    const projectsKind = W.kind("projects");
    const projectsDir = projectsKind.folder();
    const projectRoots = projectsKind.folders();
    const statuses = W.map.value("statuses");
    const fmKeys = W.map.value("frontmatter_keys");
    const fmArea = W.map.value("fm_area");
    const fmAliases = W.map.value("fm_aliases");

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
    const TODO_KEY = BUCKETS[1].key;
    const IN_PROGRESS_KEY = BUCKETS[2].key;
    const BLOCKED_KEY = BUCKETS[3].key;
    const CANCEL_KEY = String(statuses[5] || "").toLowerCase();

    const open = (target) => app.workspace.openLinkText(target, "", false);

    const extractWikilinkTarget = (v) => {
      const m = String(v ?? "").match(/\[\[([^\]|#]+)/);
      return m ? m[1].trim() : "";
    };

    const formatAgents = (counts) => {
      if (!counts || counts.total === 0) return "Agents: none live";
      const parts = [];
      if (counts.working) parts.push(`${counts.working} working`);
      if (counts.idle) parts.push(`${counts.idle} idle`);
      if (counts.done) parts.push(`${counts.done} done`);
      if (!parts.length) parts.push(`${counts.total} live`);
      return `Agents: ${parts.join(", ")}`;
    };

    const formatDaysAgo = (mtime) => {
      if (!mtime) return "no files";
      const now = new Date();
      const edited = new Date(mtime);
      const todayUtc = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
      const editedUtc = Date.UTC(edited.getFullYear(), edited.getMonth(), edited.getDate());
      const days = Math.max(0, Math.round((todayUtc - editedUtc) / 86400000));
      if (days === 0) return "updated today";
      if (days === 1) return "updated 1d ago";
      return `updated ${days}d ago`;
    };

    const allVaultFiles = app.vault.getFiles();
    const allTaskInfos = scope.files.map((f) => W.taskInfo(f));

    const latestMtimeBySlug = new Map();
    for (const root of projectRoots) {
      const prefix = `${root}/`;
      for (const f of allVaultFiles) {
        if (!f.path.startsWith(prefix)) continue;
        const slug = f.path.slice(prefix.length).split("/")[0];
        if (!slug) continue;
        const mtime = f.stat?.mtime ?? 0;
        if (mtime > (latestMtimeBySlug.get(slug) ?? 0)) latestMtimeBySlug.set(slug, mtime);
      }
    }

    const projectCockpits = projectsKind.files();
    const listProjectSlugs = () => {
      const prefix = projectsDir ? `${projectsDir}/` : "";
      const slugs = new Set();
      for (const f of projectCockpits) {
        if (prefix && !f.path.startsWith(prefix)) continue;
        slugs.add(f.basename);
      }
      return Array.from(slugs).sort((a, b) => a.localeCompare(b));
    };

    const belongsToProject = (info, slug, cockpitPath) => {
      if (info.project === slug) return true;
      const fmProj = extractWikilinkTarget(info.fm[fmKeys.project]);
      return fmProj === cockpitPath.replace(/\.md$/, "") || fmProj === slug;
    };

    const resolveCockpitFile = (slug) => {
      const lower = String(slug || "").toLowerCase();
      const hit = projectCockpits.find((f) => f.basename.toLowerCase() === lower);
      if (hit) return { path: hit.path, file: hit };
      return { path: `${projectsDir}/${slug}/${slug}.md`, file: null };
    };

    const collectProjectData = async (slug) => {
      const { path: cockpitPath, file: cockpitFile } = resolveCockpitFile(slug);
      const cockpitFm = cockpitFile ? app.metadataCache.getFileCache(cockpitFile)?.frontmatter ?? {} : {};

      const rawAliases = fmAliases ? cockpitFm[fmAliases] : null;
      const aliases = Array.isArray(rawAliases) ? rawAliases : rawAliases != null ? [rawAliases] : [];
      const norm = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
      const name = (
        aliases.find((a) => a != null && norm(a) === norm(slug)) ??
        aliases.find((a) => a != null && String(a).trim()) ??
        slug
      )
        .toString()
        .trim();
      const rawArea = fmArea ? cockpitFm[fmArea] : "";
      const areaTarget = extractWikilinkTarget(rawArea);
      const areaLabel = rawArea ? W.plain(rawArea) : "";

      const groups = new Map(BUCKETS.map((b) => [b.key, []]));
      const openTasks = [];
      let cancelledCount = 0;

      for (const info of allTaskInfos) {
        if (!belongsToProject(info, slug, cockpitPath)) continue;
        if (info.statusKey && groups.has(info.statusKey)) groups.get(info.statusKey).push(info);
        else if (CANCEL_KEY && info.statusKey === CANCEL_KEY) cancelledCount += 1;
        if (info.isOpen) openTasks.push(info);
      }

      const byRecencyAndPriority = (a, b) =>
        b.priorityRank - a.priorityRank || b.created.localeCompare(a.created) || a.title.localeCompare(b.title);

      const blockers = openTasks
        .filter((t) => (BLOCKED_KEY && t.statusKey === BLOCKED_KEY) || t.blocker.length > 0)
        .sort(byRecencyAndPriority);
      const waitsOnOwner = blockers.filter((t) => t.waitsOn.isOwner);
      const inProgress = IN_PROGRESS_KEY ? [...(groups.get(IN_PROGRESS_KEY) || [])].sort(byRecencyAndPriority) : [];
      const todos = TODO_KEY
        ? [...(groups.get(TODO_KEY) || [])].sort((a, b) => b.created.localeCompare(a.created) || byRecencyAndPriority(a, b))
        : [];

      let nextItem = null;
      if (waitsOnOwner.length) nextItem = { task: waitsOnOwner[0], tag: "waiting on you", color: "var(--color-red, #f7768e)" };
      else if (blockers.length) nextItem = { task: blockers[0], tag: "blocked", color: "var(--color-red, #f7768e)" };
      else if (inProgress.length) nextItem = { task: inProgress[0], tag: "in progress", color: "var(--color-orange, #ff9e64)" };
      else if (todos.length) nextItem = { task: todos[0], tag: "todo", color: "var(--color-blue, #7aa2f7)" };

      const refSet = new Set();
      if (hasRefs) {
        const refLists = await Promise.all(openTasks.map((t) => W.refs.forTask(t.file)));
        openTasks.forEach((t, idx) => {
          for (const r of refLists[idx] || []) refSet.add(r.id);
          for (const r of W.refs.extractFromText(t.rawBlocker || "")) refSet.add(r.id);
        });
      }

      const latestMtime = latestMtimeBySlug.get(slug) ?? 0;

      const total = BUCKETS.reduce((sum, b) => sum + groups.get(b.key).length, 0);

      return {
        slug,
        name,
        cockpitPath,
        cockpitExists: Boolean(cockpitFile),
        areaTarget,
        areaLabel,
        groups,
        total,
        cancelledCount,
        nextItem,
        blockers,
        refCount: refSet.size,
        latestMtime,
      };
    };

    const buildStackedBar = (data, heightPx = 7) => {
      const bar = W.el(
        "div",
        `display: flex; width: 100%; height: ${heightPx}px; border-radius: 999px; overflow: hidden; background: var(--background-modifier-border); gap: 2px;`
      );
      for (const b of BUCKETS) {
        const n = data.groups.get(b.key).length;
        if (n === 0) continue;
        const seg = W.el("div", `flex: ${n} 1 0%; min-width: 4px; height: 100%; background: ${b.color};`);
        seg.title = `${b.label}: ${n}`;
        bar.appendChild(seg);
      }
      return bar;
    };

    const renderHeaderCard = (data, agentState) => {
      const card = W.card();
      card.style.padding = "10px 14px";
      card.style.gap = "7px";
      card.setAttribute("data-widget-count", String(data.total));
      W.map.warn(card);

      // Line 1: Project name, area pill, total task count.
      const line1 = W.el("div", "display: flex; align-items: baseline; justify-content: space-between; gap: 8px; flex-wrap: wrap;");
      line1.setAttribute("data-widget-row", "1");
      const left = W.el("div", "display: flex; align-items: baseline; gap: 8px; min-width: 0;");
      const titleLink = W.link(data.cockpitPath, data.name);
      titleLink.style.cssText = "font-size: 0.98em; font-weight: 600; color: var(--text-normal); cursor: pointer; text-decoration: none;";
      titleLink.title = `Open cockpit: ${data.cockpitPath}`;
      left.appendChild(titleLink);

      if (data.areaLabel) {
        const areaPill = W.link(data.areaTarget || data.areaLabel, data.areaLabel);
        areaPill.style.cssText =
          "font-size: 0.76em; color: var(--text-muted); background: var(--background-primary); border: 1px solid var(--background-modifier-border); border-radius: 999px; padding: 1px 8px; cursor: pointer; text-decoration: none;";
        areaPill.title = `Open area: ${data.areaTarget}`;
        left.appendChild(areaPill);
      }
      line1.appendChild(left);

      const countText =
        `${data.total} task${data.total === 1 ? "" : "s"}` + (data.cancelledCount ? `, ${data.cancelledCount} cancelled` : "");
      line1.appendChild(W.el("span", "font-size: 0.78em; color: var(--text-muted); font-variant-numeric: tabular-nums;", countText));
      card.appendChild(line1);

      // Line 2: Thin stacked status bar.
      card.appendChild(buildStackedBar(data, 7));

      // Line 3: Compact status counts.
      const line3 = W.el(
        "div",
        "display: flex; align-items: center; gap: 12px; flex-wrap: wrap; font-size: 0.78em; font-variant-numeric: tabular-nums;"
      );
      for (const b of BUCKETS) {
        const n = data.groups.get(b.key).length;
        const item = W.el(
          "a",
          `display: inline-flex; align-items: center; gap: 5px; cursor: pointer; text-decoration: none; color: ${n ? "var(--text-normal)" : "var(--text-faint)"};`
        );
        item.title = `Open "${b.view}" in the tasks base`;
        item.addEventListener("click", (e) => {
          e.preventDefault();
          open(`${scope.base}#${b.view}`);
        });
        item.appendChild(W.el("span", `width: 7px; height: 7px; border-radius: 50%; background: ${b.color}; opacity: ${n ? 1 : 0.4}; flex-shrink: 0;`));
        item.appendChild(W.el("span", "", `${b.label} ${n}`));
        line3.appendChild(item);
      }
      card.appendChild(line3);

      // Line 4: Next task.
      const line4 = W.el("div", "display: flex; align-items: baseline; gap: 7px; font-size: 0.85em; min-width: 0;");
      line4.appendChild(W.el("span", "font-weight: 600; color: var(--text-muted); flex-shrink: 0;", "Next:"));
      if (data.nextItem) {
        const { task, tag, color } = data.nextItem;
        const badge = W.el(
          "span",
          `font-size: 0.8em; padding: 0px 6px; border-radius: 4px; background: var(--background-primary); border: 1px solid ${color}; color: ${color}; flex-shrink: 0;`,
          tag
        );
        line4.appendChild(badge);
        const taskLink = W.link(task.file, task.title);
        taskLink.style.cssText =
          "cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: var(--text-normal); text-decoration: none;";
        taskLink.title = `Open task: ${task.title}`;
        line4.appendChild(taskLink);
      } else {
        line4.appendChild(W.el("span", "color: var(--text-muted);", "No open tasks."));
      }
      card.appendChild(line4);

      // Line 5: Blockers in plain words (shown only when enabled and present).
      if (input?.blockers === true && data.blockers.length > 0) {
        const line5 = W.el("div", "display: flex; align-items: baseline; gap: 6px; font-size: 0.82em; min-width: 0; overflow: hidden;");
        line5.appendChild(W.el("span", "font-weight: 600; color: var(--color-red, #f7768e); flex-shrink: 0;", "Waiting on:"));
        const shown = data.blockers.slice(0, 2);
        const summary = W.el("div", "white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: var(--text-normal); min-width: 0;");
        shown.forEach((b, idx) => {
          if (idx > 0) summary.appendChild(document.createTextNode("  |  "));
          const bLink = W.link(b.file, b.title);
          bLink.style.cssText = "cursor: pointer; color: var(--text-normal); font-weight: 500; text-decoration: none;";
          summary.appendChild(bLink);
          if (b.blocker) {
            summary.appendChild(W.el("span", "color: var(--text-muted);", ` - ${b.blocker}`));
          }
        });
        if (data.blockers.length > 2) {
          summary.appendChild(W.el("span", "color: var(--text-muted);", ` (+${data.blockers.length - 2} more)`));
        }
        line5.appendChild(summary);
        card.appendChild(line5);
      }

      // Line 6: Meta footer (open refs, last modified, live agent tabs).
      const metaParts = [];
      if (hasRefs) metaParts.push(`${refNoun.openLabel}: ${data.refCount}`);
      metaParts.push(formatDaysAgo(data.latestMtime));
      if (hasAgents) {
        if (agentState.ok) {
          metaParts.push(formatAgents(agentState.bySpace.get(data.slug.toLowerCase())));
        } else {
          metaParts.push(`Agents: ${agentLabel} unavailable`);
        }
      }
      const line6 = W.el(
        "div",
        "display: flex; align-items: center; gap: 10px; flex-wrap: wrap; font-size: 0.76em; color: var(--text-muted); border-top: 1px solid var(--background-modifier-border); padding-top: 6px; font-variant-numeric: tabular-nums;",
        metaParts.join("  \u00b7  ")
      );
      card.appendChild(line6);

      if (scope.unsupported.length) {
        card.appendChild(W.message(`Base filter lines not parsed (treated as true): ${scope.unsupported.join(" ; ")}`, "error"));
      }

      return card;
    };

    const renderGridCard = (data, agentState) => {
      const card = W.el(
        "div",
        "background: var(--background-secondary); border: 1px solid var(--background-modifier-border); border-radius: var(--radius-m, 8px); padding: 10px 12px; display: flex; flex-direction: column; gap: 6px; cursor: pointer; transition: border-color 100ms, background 100ms; min-width: 0;"
      );
      card.setAttribute("data-widget-row", "1");
      card.title = `Open project cockpit: ${data.cockpitPath}`;
      card.addEventListener("mouseenter", () => {
        card.style.borderColor = "var(--interactive-accent)";
        card.style.background = "var(--background-modifier-hover)";
      });
      card.addEventListener("mouseleave", () => {
        card.style.borderColor = "var(--background-modifier-border)";
        card.style.background = "var(--background-secondary)";
      });
      card.addEventListener("click", () => open(data.cockpitPath));

      const top = W.el("div", "display: flex; align-items: baseline; justify-content: space-between; gap: 6px; min-width: 0;");
      top.appendChild(
        W.el("div", "font-size: 0.92em; font-weight: 600; color: var(--text-normal); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;", data.name)
      );
      if (data.areaLabel) {
        top.appendChild(W.el("span", "font-size: 0.72em; color: var(--text-muted); flex-shrink: 0;", data.areaLabel));
      }
      card.appendChild(top);

      card.appendChild(buildStackedBar(data, 6));

      const nextLine = W.el("div", "font-size: 0.8em; color: var(--text-normal); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;");
      if (data.nextItem) {
        nextLine.appendChild(W.el("span", `color: ${data.nextItem.color}; font-weight: 600;`, `${data.nextItem.tag}: `));
        nextLine.appendChild(document.createTextNode(data.nextItem.task.title));
      } else {
        nextLine.style.color = "var(--text-muted)";
        nextLine.textContent = "No open tasks";
      }
      card.appendChild(nextLine);

      const stats = [];
      if (data.blockers.length) stats.push(`${data.blockers.length} blocked`);
      stats.push(`${data.total} task${data.total === 1 ? "" : "s"}`);
      if (data.refCount) stats.push(`${data.refCount} ${data.refCount === 1 ? refNoun.singular : refNoun.plural}`);
      stats.push(formatDaysAgo(data.latestMtime).replace("updated ", ""));
      if (agentState.ok) {
        const a = agentState.bySpace.get(data.slug.toLowerCase());
        if (a && a.total > 0) stats.push(`${a.total} agent${a.total === 1 ? "" : "s"}`);
      }
      card.appendChild(
        W.el(
          "div",
          "font-size: 0.74em; color: var(--text-muted); font-variant-numeric: tabular-nums; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;",
          stats.join(" \u00b7 ")
        )
      );

      return card;
    };

    // Query live agent sessions quietly when an agent provider is active; never throws when offline.
    const sessionsRes = hasAgents ? await W.agents.sessions() : { ok: false, terminals: [] };
    const bySpace = new Map();
    if (sessionsRes.ok) {
      for (const t of sessionsRes.terminals) {
        if (t.state !== "live") continue;
        const space = String(t.where || "").split(" / ")[0].trim().toLowerCase();
        if (!space) continue;
        if (!bySpace.has(space)) bySpace.set(space, { working: 0, idle: 0, done: 0, total: 0 });
        const counts = bySpace.get(space);
        counts.total += 1;
        const st = String(t.status || "").toLowerCase();
        if (st === "working") counts.working += 1;
        else if (st === "idle") counts.idle += 1;
        else if (st === "done") counts.done += 1;
      }
    }
    const agentState = { ok: sessionsRes.ok, bySpace };

    if (MODE === "grid") {
      const slugs = listProjectSlugs();
      if (!slugs.length) {
        slot.commit(["grid", "empty", projectsDir], () => {
          const wrap = W.el("div", "display: flex; flex-direction: column; gap: 6px;");
          wrap.setAttribute("data-widget-count", "0");
          W.map.warn(wrap);
          wrap.appendChild(W.message(`No projects found under ${projectsDir}/.`));
          return wrap;
        });
        return;
      }
      const allData = await Promise.all(slugs.map((slug) => collectProjectData(slug)));
      const sig = [
        "grid",
        allData.map((d) => [
          d.slug,
          d.cockpitPath,
          d.name,
          d.areaLabel,
          d.total,
          d.cancelledCount,
          BUCKETS.map((b) => d.groups.get(b.key).length),
          d.nextItem ? [d.nextItem.task.path, d.nextItem.task.title, d.nextItem.tag] : null,
          d.blockers.length,
          d.refCount,
          formatDaysAgo(d.latestMtime),
        ]),
        agentState.ok,
        [...agentState.bySpace.entries()].sort((a, b) => a[0].localeCompare(b[0])),
      ];
      slot.commit(sig, () => {
        const wrap = W.el("div", "display: flex; flex-direction: column; gap: 6px;");
        wrap.setAttribute("data-widget-count", String(slugs.length));
        W.map.warn(wrap);
        const grid = W.el("div", "display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 10px;");
        for (const data of allData) {
          grid.appendChild(renderGridCard(data, agentState));
        }
        wrap.appendChild(grid);
        wrap.appendChild(
          W.el("div", "font-size: 0.76em; color: var(--text-faint); padding-left: 2px;", "Click any card to open its project cockpit.")
        );
        return wrap;
      });
    } else {
      const here = dv.current()?.file?.path ?? "";
      let slug = input?.project ?? null;
      if (!slug) {
        for (const root of projectRoots) {
          const prefix = `${root}/`;
          if (here.startsWith(prefix)) {
            slug = here.slice(prefix.length).split("/")[0] || null;
            if (slug) break;
          }
        }
      }
      if (!slug) {
        slot.commit(["header", "noslug"], () => {
          const box = W.card("Cockpit Header");
          W.map.warn(box);
          box.appendChild(W.message("Pass a project slug or place this block inside a project note."));
          return box;
        });
        return;
      }
      const data = await collectProjectData(slug);
      const sig = [
        "header",
        data.slug,
        data.name,
        data.areaTarget,
        data.areaLabel,
        data.total,
        data.cancelledCount,
        BUCKETS.map((b) => data.groups.get(b.key).length),
        data.nextItem ? [data.nextItem.task.path, data.nextItem.task.title, data.nextItem.tag] : null,
        data.blockers.map((b) => [b.path, b.title, b.blocker]),
        data.refCount,
        formatDaysAgo(data.latestMtime),
        agentState.ok ? agentState.bySpace.get(data.slug.toLowerCase()) || null : "err",
        scope.unsupported,
      ];
      slot.commit(sig, () => renderHeaderCard(data, agentState));
    }
  },
};
