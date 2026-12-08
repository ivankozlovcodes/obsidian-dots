"use strict";

// Inline SVG task relationship graph: People, Tasks, Refs, Wiki pages.
// Defaults to the hosting note's project; outside a project, shows all tasks in scope (capped).
module.exports = {
  id: "task-graph",
  title: "Task Graph",
  options: ["project", "base", "maxTasks"],
  sample: {
    kind: "projects",
    input: {},
  },

  async render(ctx) {
    const { app, plugin, W, dv, input } = ctx;
    const Notice = plugin.obsidian?.Notice || (typeof globalThis.Notice === "function" ? globalThis.Notice : function () {});
    const slot = W.stable(dv, "task-graph", input);

    const MAX_TASKS = Number(input?.maxTasks) > 0 ? Number(input.maxTasks) : 40;
    const scope = await W.tasksInScope({ base: input?.base });

    if (!scope.ok) {
      slot.commit(["err", scope.error], () => {
        const box = W.card("Task Graph");
        W.map.warn(box);
        box.appendChild(W.message(scope.error, "error"));
        return box;
      });
      return;
    }

    const here = dv.current()?.file?.path ?? "";
    const projectRoots = W.kind("projects").folders();
    const slugFromPath = (p) => {
      for (const root of projectRoots) {
        const prefix = root + "/";
        if (p.startsWith(prefix)) {
          const slug = p.slice(prefix.length).split("/")[0];
          if (slug) return slug;
        }
      }
      return null;
    };

    const hostProject = slugFromPath(here);
    const projectSlug = input && "project" in input ? input.project : hostProject;

    const canonical = W.map.value("statuses") ?? [];
    const STATUS_PALETTE = [
      { idx: 3, color: "var(--color-red, #f7768e)", rank: 0 },
      { idx: 2, color: "var(--color-orange, #ff9e64)", rank: 1 },
      { idx: 1, color: "var(--color-blue, #7aa2f7)", rank: 2 },
      { idx: 0, color: "var(--color-yellow, #e0af68)", rank: 3 },
      { idx: 4, color: "var(--color-green, #9ece6a)", rank: 4 },
      { idx: 5, color: "var(--text-faint, #888)", rank: 5 },
    ];
    const statusByKey = new Map();
    for (const entry of STATUS_PALETTE) {
      const label = canonical[entry.idx];
      if (label) {
        statusByKey.set(String(label).toLowerCase(), {
          label: String(label),
          color: entry.color,
          rank: entry.rank,
        });
      }
    }
    const fallbackStyle = (raw) => ({
      label: raw || "Other",
      color: "var(--text-muted, #888)",
      rank: 6,
    });

    const allMatching = [];
    const projectSlugLower = projectSlug ? String(projectSlug).toLowerCase() : "";
    for (const f of scope.files) {
      const info = W.taskInfo(f);
      if (projectSlugLower && info.project.toLowerCase() !== projectSlugLower) continue;
      const st = statusByKey.get(info.statusKey) ?? fallbackStyle(info.rawStatus);
      allMatching.push({ info, st });
    }

    allMatching.sort((a, b) => a.st.rank - b.st.rank || a.info.title.localeCompare(b.info.title));

    const totalInScope = allMatching.length;
    const capped = !projectSlug && totalInScope > MAX_TASKS;
    const tasks = capped ? allMatching.slice(0, MAX_TASKS) : allMatching;
    const remainder = totalInScope - tasks.length;

    const peopleKind = W.kind("people");
    const wikiKind = W.kind("wiki");
    const peopleByHandle = new Map();
    for (const f of peopleKind.files()) {
      const key = f.basename.replace(/@$/, "").toLowerCase();
      if (!peopleByHandle.has(key)) peopleByHandle.set(key, f.path);
    }
    const ownerUsername = String(W.map.value("owner_username") ?? "").toLowerCase();

    const peopleMap = new Map();
    const taskNodes = [];
    const taskIdByPath = new Map();
    const refMap = new Map();
    const wikiMap = new Map();
    const edges = [];
    const edgeKeys = new Set();

    const addEdge = (from, to, kind, label) => {
      const key = `${from}->${to}:${kind}`;
      if (edgeKeys.has(key) || from === to) return;
      edgeKeys.add(key);
      edges.push({ id: `e${edges.length}`, from, to, kind, label: label || "" });
    };

    for (const { info, st } of tasks) {
      const id = `task:${info.path}`;
      taskNodes.push({
        id,
        kind: "task",
        label: info.title,
        path: info.path,
        status: st.label,
        color: st.color,
        blocker: info.blocker,
      });
      taskIdByPath.set(info.path, id);
    }

    const hasRefs = W.refs.available();
    const refNoun = W.refs.noun;
    const taskRefsList = hasRefs ? await Promise.all(tasks.map(({ info }) => W.refs.forTask(info.file))) : [];

    const resolvePersonPath = (handle, sourcePath) => {
      const fromKind = peopleByHandle.get(String(handle || "").toLowerCase());
      if (fromKind) return fromKind;
      const byLink = app.metadataCache.getFirstLinkpathDest(handle, sourcePath);
      if (byLink) return byLink.path;
      const byAt = app.metadataCache.getFirstLinkpathDest(`${handle}@`, sourcePath);
      if (byAt) return byAt.path;
      return null;
    };

    tasks.forEach(({ info }, idx) => {
      const taskId = taskNodes[idx].id;

      // People from blocker via W.taskInfo().waitsOn
      const handles = [...info.waitsOn.people];
      if (handles.length === 0 && info.waitsOn.isOwner && ownerUsername) {
        handles.push(ownerUsername);
      }
      for (const handle of handles) {
        const pid = `person:${handle}`;
        if (!peopleMap.has(pid)) {
          peopleMap.set(pid, {
            id: pid,
            kind: "person",
            label: handle,
            path: resolvePersonPath(handle, info.path),
            color: "var(--color-red, #f7768e)",
          });
        }
        addEdge(taskId, pid, "waits", "waits on");
      }

      // Change references via W.refs.forTask()
      for (const r of taskRefsList[idx] || []) {
        const rid = `ref:${r.id}`;
        if (!refMap.has(rid)) {
          refMap.set(rid, {
            id: rid,
            kind: "ref",
            label: r.label,
            refId: r.id,
            href: r.href || "",
            title: r.title || "",
            state: r.state || "",
            color: "var(--color-purple, #bb9af7)",
          });
        }
        addEdge(taskId, rid, "ref", "");
      }

      // Wiki pages and task-to-task links via Obsidian metadataCache (survives renames)
      const cache = app.metadataCache.getFileCache(info.file);
      const allLinks = [...(cache?.links ?? []), ...(cache?.frontmatterLinks ?? [])];
      for (const ref of allLinks) {
        const dest = app.metadataCache.getFirstLinkpathDest(ref.link, info.path);
        if (!dest) continue;
        const targetTaskId = taskIdByPath.get(dest.path);
        if (targetTaskId && targetTaskId !== taskId) {
          addEdge(taskId, targetTaskId, "task", "");
          continue;
        }
        if (wikiKind.has(dest) && !peopleKind.has(dest)) {
          const wid = `wiki:${dest.path}`;
          if (!wikiMap.has(wid)) {
            wikiMap.set(wid, {
              id: wid,
              kind: "wiki",
              label: dest.basename,
              path: dest.path,
              color: "var(--color-cyan, #7dcfff)",
            });
          }
          addEdge(taskId, wid, "wiki", "");
        }
      }
    });

    const peopleNodes = [...peopleMap.values()].sort((a, b) => a.label.localeCompare(b.label));
    const refNodes = [...refMap.values()].sort((a, b) => String(a.refId).localeCompare(String(b.refId), undefined, { numeric: true }));
    const wikiNodes = [...wikiMap.values()].sort((a, b) => a.label.localeCompare(b.label));

    const allColumns = [
      { key: "person", title: "People", nodes: peopleNodes, w: 132 },
      { key: "task", title: "Tasks", nodes: taskNodes, w: 260 },
      { key: "ref", title: refNoun.plural, nodes: refNodes, w: 126 },
      { key: "wiki", title: "Wiki", nodes: wikiNodes, w: 196 },
    ];
    const columns = allColumns.filter((c) => c.key === "task" || c.nodes.length > 0);

    const hasTaskEdges = edges.some((e) => e.kind === "task");
    const PAD_X = 20;
    const PAD_LEFT = peopleNodes.length === 0 && hasTaskEdges ? 54 : PAD_X;
    const PAD_TOP = 36;
    const PAD_BOTTOM = 16;
    const COL_GAP = 64;
    const NODE_H = 28;
    const NODE_GAP_Y = 9;

    const maxRows = Math.max(1, ...columns.map((c) => c.nodes.length));
    const contentH = maxRows * NODE_H + (maxRows - 1) * NODE_GAP_Y;
    const svgH = PAD_TOP + contentH + PAD_BOTTOM;

    let curX = PAD_LEFT;
    const colPositions = [];
    const nodeById = new Map();

    for (const col of columns) {
      const colW = col.w;
      const colH = col.nodes.length > 0 ? col.nodes.length * NODE_H + (col.nodes.length - 1) * NODE_GAP_Y : 0;
      const startY = PAD_TOP + Math.max(0, Math.floor((contentH - colH) / 2));
      colPositions.push({ ...col, x: curX, w: colW });
      col.nodes.forEach((n, i) => {
        n.x = curX;
        n.y = startY + i * (NODE_H + NODE_GAP_Y);
        n.w = colW;
        n.h = NODE_H;
        nodeById.set(n.id, n);
      });
      curX += colW + COL_GAP;
    }
    const svgW = curX - COL_GAP + PAD_X;

    const SVG_NS = "http://www.w3.org/2000/svg";
    const svgEl = (tag, attrs, text) => {
      const node = document.createElementNS(SVG_NS, tag);
      for (const [k, v] of Object.entries(attrs || {})) node.setAttribute(k, String(v));
      if (text !== undefined) node.textContent = String(text);
      return node;
    };
    const truncate = (s, maxChars) => (s.length > maxChars ? s.slice(0, maxChars - 1) + "\u2026" : s);

    const sig = [
      projectSlug || "",
      MAX_TASKS,
      totalInScope,
      taskNodes.map((n) => [n.id, n.label, n.status, n.blocker]),
      peopleNodes.map((n) => [n.id, n.path || ""]),
      refNodes.map((n) => [n.id, n.title, n.state]),
      wikiNodes.map((n) => [n.id, n.label]),
      edges.map((e) => [e.from, e.to, e.kind]),
      scope.unsupported,
    ];

    slot.commit(sig, () => {
      const card = W.card();
      card.setAttribute("data-widget-count", String(tasks.length));
      W.map.warn(card);

      const header = W.el("div", "display: flex; align-items: baseline; justify-content: space-between; gap: 10px; flex-wrap: wrap;");
      const titleText = projectSlug ? `Task Graph: ${projectSlug}` : "Task Graph: All Projects";
      header.appendChild(W.el("span", "font-size: 0.9em; font-weight: 600; color: var(--text-normal);", titleText));
      const summaryParts = [
        capped
          ? `${tasks.length} of ${totalInScope} tasks (+${remainder} more)`
          : `${tasks.length} task${tasks.length === 1 ? "" : "s"}`,
        `${peopleNodes.length} ${peopleNodes.length === 1 ? "person" : "people"}`,
        ...(hasRefs ? [`${refNodes.length} ${refNodes.length === 1 ? refNoun.singular : refNoun.plural}`] : []),
        `${wikiNodes.length} wiki`,
        `${edges.length} link${edges.length === 1 ? "" : "s"}`,
      ];
      header.appendChild(
        W.el("span", "font-size: 0.78em; color: var(--text-muted); font-variant-numeric: tabular-nums;", summaryParts.join(" \u00b7 "))
      );
      card.appendChild(header);

      if (tasks.length === 0) {
        card.appendChild(
          W.message(projectSlug ? `No tasks in ${scope.base} scope for project ${projectSlug}.` : `No tasks in ${scope.base} scope.`)
        );
        return card;
      }

      const legend = W.el("div", "display: flex; align-items: center; gap: 12px; flex-wrap: wrap; font-size: 0.75em; color: var(--text-muted);");
      for (const entry of STATUS_PALETTE.slice(0, 5)) {
        const label = canonical[entry.idx];
        if (!label) continue;
        const item = W.el("span", "display: inline-flex; align-items: center; gap: 4px;");
        item.appendChild(W.el("span", `width: 7px; height: 7px; border-radius: 50%; background: ${entry.color}; flex-shrink: 0;`));
        item.appendChild(W.el("span", "", label));
        legend.appendChild(item);
      }
      card.appendChild(legend);

      const svgWrap = W.el("div", "width: 100%; overflow-x: auto;");
      const svg = svgEl("svg", {
        viewBox: `0 0 ${svgW} ${svgH}`,
        width: "100%",
        style: `display: block; min-width: ${Math.min(svgW, 620)}px; height: auto; font-family: var(--font-interface, sans-serif);`,
      });

      for (const col of colPositions) {
        svg.appendChild(
          svgEl(
            "text",
            {
              x: col.x + col.w / 2,
              y: 18,
              "text-anchor": "middle",
              "font-size": 11,
              "font-weight": 600,
              fill: "var(--text-muted, #888)",
            },
            `${col.title} (${col.nodes.length})`
          )
        );
      }

      const edgeLayer = svgEl("g", { class: "tg-edges" });
      const nodeLayer = svgEl("g", { class: "tg-nodes" });
      svg.appendChild(edgeLayer);
      svg.appendChild(nodeLayer);

      const neighbors = new Map();
      for (const id of nodeById.keys()) neighbors.set(id, new Set([id]));
      for (const e of edges) {
        neighbors.get(e.from)?.add(e.to);
        neighbors.get(e.to)?.add(e.from);
      }

      const EDGE_COLOR = {
        waits: "var(--color-red, #f7768e)",
        ref: "var(--color-purple, #bb9af7)",
        wiki: "var(--color-cyan, #7dcfff)",
        task: "var(--color-orange, #ff9e64)",
      };

      const edgeEls = [];
      for (const e of edges) {
        const a = nodeById.get(e.from);
        const b = nodeById.get(e.to);
        if (!a || !b) continue;

        let d;
        let labelX = 0;
        let labelY = 0;
        if (e.kind === "task") {
          const x1 = a.x;
          const y1 = a.y + a.h / 2;
          const x2 = b.x;
          const y2 = b.y + b.h / 2;
          const bow = Math.min(48, 18 + Math.abs(y2 - y1) * 0.18);
          d = `M ${x1} ${y1} C ${x1 - bow} ${y1}, ${x2 - bow} ${y2}, ${x2} ${y2}`;
        } else if (e.kind === "waits") {
          const x1 = a.x;
          const y1 = a.y + a.h / 2;
          const x2 = b.x + b.w;
          const y2 = b.y + b.h / 2;
          const mx = (x1 + x2) / 2;
          d = `M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`;
          labelX = mx;
          labelY = (y1 + y2) / 2 - 4;
        } else {
          const x1 = a.x + a.w;
          const y1 = a.y + a.h / 2;
          const x2 = b.x;
          const y2 = b.y + b.h / 2;
          const dx = Math.max(32, (x2 - x1) * 0.45);
          d = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
        }

        const g = svgEl("g", { style: "transition: opacity 100ms;" });
        const pathAttrs = {
          d,
          fill: "none",
          stroke: EDGE_COLOR[e.kind] || "var(--text-faint, #888)",
          "stroke-width": e.kind === "waits" ? 1.8 : 1.3,
          "stroke-opacity": e.kind === "waits" ? 0.85 : 0.48,
        };
        if (e.kind === "waits") pathAttrs["stroke-dasharray"] = "4 3";
        const p = svgEl("path", pathAttrs);
        g.appendChild(p);
        if (e.label) {
          g.appendChild(
            svgEl(
              "text",
              {
                x: labelX,
                y: labelY,
                "text-anchor": "middle",
                "font-size": 9.5,
                fill: "var(--color-red, #f7768e)",
              },
              e.label
            )
          );
        }
        edgeLayer.appendChild(g);
        edgeEls.push({ edge: e, g, p });
      }

      const defaultHint = hasRefs
        ? `Hover a node to trace links. Click a task, wiki, or person to open the note; ${refNoun.hint}.`
        : "Hover a node to trace links. Click a task, wiki, or person to open the note.";
      const caption = W.el(
        "div",
        "font-size: 0.78em; color: var(--text-muted); min-height: 1.2em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;",
        defaultHint
      );

      const actionHintFor = (n) => {
        if (n.kind === "task") {
          const extra = n.blocker ? ` \u00b7 blocker: ${n.blocker}` : "";
          return `Click to open ${n.path} (${n.status}${extra})`;
        }
        if (n.kind === "wiki") return `Click to open ${n.path}`;
        if (n.kind === "ref") {
          const meta = [n.title, n.state].filter(Boolean).join(" \u00b7 ");
          return `Click to open ${n.href || n.label}` + (meta ? ` (${meta})` : "");
        }
        if (n.kind === "person") return n.path ? `Click to open ${n.path}` : `Blocker person: ${n.label}`;
        return defaultHint;
      };

      const nodeEls = [];
      const setFocus = (focusId) => {
        if (!focusId) {
          for (const { g } of nodeEls) g.style.opacity = "1";
          for (const { edge, g, p } of edgeEls) {
            g.style.opacity = "1";
            p.setAttribute("stroke-width", edge.kind === "waits" ? "1.8" : "1.3");
            p.setAttribute("stroke-opacity", edge.kind === "waits" ? "0.85" : "0.48");
          }
          caption.textContent = defaultHint;
          return;
        }
        const lit = neighbors.get(focusId) || new Set([focusId]);
        for (const { node, g } of nodeEls) g.style.opacity = lit.has(node.id) ? "1" : "0.18";
        for (const { edge, g, p } of edgeEls) {
          const active = edge.from === focusId || edge.to === focusId;
          g.style.opacity = active ? "1" : "0.1";
          p.setAttribute("stroke-width", active ? "2.4" : "1.2");
          p.setAttribute("stroke-opacity", active ? "1" : "0.35");
        }
        const focused = nodeById.get(focusId);
        if (focused) caption.textContent = actionHintFor(focused);
      };

      for (const col of colPositions) {
        for (const n of col.nodes) {
          const gAttrs = { style: "cursor: pointer; transition: opacity 100ms;" };
          if (n.kind === "task") gAttrs["data-widget-row"] = "1";
          const g = svgEl("g", gAttrs);
          const rx = n.kind === "ref" || n.kind === "person" ? 14 : 6;
          g.appendChild(
            svgEl("rect", {
              x: n.x,
              y: n.y,
              width: n.w,
              height: n.h,
              rx,
              fill: "var(--background-primary, #1e1e2e)",
              stroke: n.color,
              "stroke-width": n.kind === "task" ? 1.8 : 1.3,
            })
          );
          if (n.kind === "task") {
            g.appendChild(svgEl("circle", { cx: n.x + 11, cy: n.y + n.h / 2, r: 4, fill: n.color }));
          }
          const maxChars = Math.max(10, Math.floor((n.w - (n.kind === "task" ? 28 : 16)) / 6.2));
          const textX = n.kind === "task" ? n.x + 21 : n.x + n.w / 2;
          const anchor = n.kind === "task" ? "start" : "middle";
          g.appendChild(
            svgEl(
              "text",
              {
                x: textX,
                y: n.y + n.h / 2 + 3.5,
                "text-anchor": anchor,
                "font-size": 11,
                fill: "var(--text-normal, #ddd)",
              },
              truncate(n.label, maxChars)
            )
          );
          g.appendChild(svgEl("title", {}, actionHintFor(n)));

          g.addEventListener("mouseenter", () => setFocus(n.id));
          g.addEventListener("mouseleave", () => setFocus(null));
          g.addEventListener("click", () => {
            if (n.kind === "task" || n.kind === "wiki") {
              app.workspace.openLinkText(n.path, here, false);
            } else if (n.kind === "ref" && n.href) {
              window.open(n.href, "_blank");
            } else if (n.kind === "person") {
              if (n.path) app.workspace.openLinkText(n.path, here, false);
              else new Notice(`Blocker person: ${n.label} (no person note in vault)`);
            }
          });
          nodeLayer.appendChild(g);
          nodeEls.push({ node: n, g });
        }
      }

      svgWrap.appendChild(svg);
      card.appendChild(svgWrap);
      card.appendChild(caption);

      if (scope.unsupported.length) {
        card.appendChild(
          W.message(`Base filter lines this graph cannot read (treated as true): ${scope.unsupported.join(" ; ")}`, "error")
        );
      }

      return card;
    });
  },
};
