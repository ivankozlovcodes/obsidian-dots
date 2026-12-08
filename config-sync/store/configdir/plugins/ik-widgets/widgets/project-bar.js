"use strict";

// Project action bar: Open in agent, New Task, Archive Project.
module.exports = {
  id: "project-bar",
  title: "Project Bar",
  options: ["demo", "project", "file"],
  sample: {
    kind: "projects",
    input: { demo: true },
  },

  async render(ctx) {
    const { app, plugin, W, dv, input } = ctx;
    const Notice = plugin.obsidian?.Notice || (typeof globalThis.Notice === "function" ? globalThis.Notice : function () {});
    const slot = W.stable(dv, "project-bar", input);

    const projectsKind = W.kind("projects");
    const projectsDir = projectsKind.folder();
    const projectRoots = projectsKind.folders();

    const DEMO = input?.demo === true;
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
    const resolveCockpitPath = (s) => {
      const lower = String(s || "").toLowerCase();
      const hit = projectsKind.files().find((f) => f.basename.toLowerCase() === lower);
      if (hit) return hit.path;
      return `${projectsDir}/${s}/${s}.md`;
    };
    const targetFile = input?.file ?? (input?.project ? resolveCockpitPath(input.project) : here);

    const agentLabel = W.agents.label;

    const launch = (variables) =>
      W.agents.launch({
        filePath: targetFile,
        projectSlug: slug ?? undefined,
        ...variables,
      });

    const launchOnClick = async (variables) => {
      if (DEMO) {
        new Notice(`Demo: Open in ${agentLabel} is inert here.`);
        return;
      }
      const res = await launch(variables);
      if (res && res.ok === false && res.error) {
        new Notice(`Open in ${agentLabel}: ${res.error}`);
      }
    };

    const runCommand = (name) => {
      const cmds = app.commands?.commands || {};
      const id = Object.keys(cmds).find((c) => cmds[c].name === name);
      if (id) app.commands.executeCommandById(id);
      else new Notice(`Command not found: ${name}`);
    };

    // Build crisp 15x15 SVG icons via createElementNS (no innerHTML).
    const SVG_NS = "http://www.w3.org/2000/svg";
    const svgEl = (tag, attrs) => {
      const n = document.createElementNS(SVG_NS, tag);
      for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
      return n;
    };
    const makeIcon = (kind) => {
      const span = W.el("span", "display: inline-flex; flex-shrink: 0;");
      const svg = svgEl("svg", {
        width: 15,
        height: 15,
        viewBox: "0 0 24 24",
        fill: "none",
        stroke: "currentColor",
        "stroke-width": 2,
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
      });
      if (kind === "terminal") {
        svg.appendChild(svgEl("polyline", { points: "4 17 10 11 4 5" }));
        svg.appendChild(svgEl("line", { x1: 12, y1: 19, x2: 20, y2: 19 }));
      } else if (kind === "plus") {
        svg.appendChild(svgEl("line", { x1: 12, y1: 5, x2: 12, y2: 19 }));
        svg.appendChild(svgEl("line", { x1: 5, y1: 12, x2: 19, y2: 12 }));
      } else if (kind === "archive") {
        svg.appendChild(svgEl("rect", { x: 3, y: 4, width: 18, height: 4, rx: 1 }));
        svg.appendChild(svgEl("path", { d: "M5 8v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8" }));
        svg.appendChild(svgEl("line", { x1: 10, y1: 12, x2: 14, y2: 12 }));
      }
      span.appendChild(svg);
      return span;
    };

    const iconButton = (label, iconKind, styleKind, onClick, hint) => {
      const b = W.button("", styleKind, onClick, hint);
      b.replaceChildren(makeIcon(iconKind), document.createTextNode(label));
      return b;
    };

    // Report where the tab will open before clicking (dry run only), when an agent provider is active.
    const hasAgents = W.agents.available();
    let captionText = "";
    let openBtnTitle = `Open this note in ${agentLabel}`;
    if (hasAgents) {
      try {
        const plan = await launch({ dryRun: true });
        if (!plan || plan.error) {
          captionText = `${agentLabel} not reachable: ${plan?.error ?? "unavailable"}`;
        } else {
          captionText = `Open in ${agentLabel}: ${plan.text ?? "unknown"}`;
          if (plan.text) openBtnTitle = plan.text;
        }
      } catch (e) {
        captionText = `Open in ${agentLabel}: ${e.message}`;
      }
    }

    slot.commit([DEMO, slug, targetFile, hasAgents, captionText, openBtnTitle], () => {
      const wrap = W.el("div", "display: flex; flex-direction: column; gap: 4px; margin: 4px 0 10px;");
      W.map.warn(wrap);

      const row = W.el("div", "display: flex; align-items: center; gap: 8px; flex-wrap: wrap; position: relative;");
      row.setAttribute("data-widget-row", "1");

      if (hasAgents) {
        const openBtn = iconButton(`Open in ${agentLabel}`, "terminal", "primary", () => launchOnClick({}), openBtnTitle);
        row.appendChild(openBtn);
      }

      row.appendChild(
        iconButton(
          "New Task",
          "plus",
          "plain",
          () => (DEMO ? new Notice("Demo: New Task is inert here.") : runCommand("QuickAdd: New Task")),
          "Create a new task"
        )
      );

      const spacer = W.el("div", "flex: 1 1 auto;");
      row.appendChild(spacer);

      row.appendChild(
        iconButton(
          "Archive",
          "archive",
          "quiet",
          () => (DEMO ? new Notice("Demo: Archive Project is inert here.") : runCommand("QuickAdd: Archive Project")),
          "Archive this project"
        )
      );

      wrap.appendChild(row);
      if (hasAgents && captionText) {
        const caption = W.el("div", "font-size: 0.76em; color: var(--text-faint); padding-left: 2px;", captionText);
        wrap.appendChild(caption);
      }
      return wrap;
    });
  },
};
