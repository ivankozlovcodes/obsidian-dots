"use strict";

// Context panel for project and task notes: open comments, linked tasks, wiki pages, refs, mentions, daily notes.
module.exports = {
  id: "note-context",
  title: "Note Context",
  options: ["limit", "note", "base"],
  sample: {
    kind: "projects",
    input: {},
  },

  async render(ctx) {
    const { app, W, dv, input } = ctx;
    const slot = W.stable(dv, "note-context", input);

    const LIMIT = Number(input?.limit) > 0 ? Number(input.limit) : 5;
    const herePath = dv.current()?.file?.path ?? "";
    const requested = input?.note ? String(input.note).trim() : herePath;

    const resolveTarget = (p) => {
      if (!p) return null;
      const direct = app.vault.getAbstractFileByPath(p);
      if (direct && direct.extension) return direct;
      const withMd = p.endsWith(".md") ? p : `${p}.md`;
      const byMd = app.vault.getAbstractFileByPath(withMd);
      if (byMd && byMd.extension) return byMd;
      return app.metadataCache.getFirstLinkpathDest(p.replace(/\.md$/, ""), herePath);
    };

    const target = resolveTarget(requested);
    if (!target) {
      slot.commit(["err", "missing", requested], () => {
        const box = W.card("Context");
        W.map.warn(box);
        if (!requested) {
          box.appendChild(W.message('Place this widget inside a note, or pass { note: "path/to/note.md" }.'));
        } else {
          box.appendChild(W.message(`Could not find note "${requested}".`, "error"));
        }
        return box;
      });
      return;
    }

    const scope = await W.tasksInScope({ base: input?.base });
    if (!scope.ok) {
      slot.commit(["err", "scope", scope.error], () => {
        const box = W.card("Context");
        W.map.warn(box);
        box.appendChild(W.message(scope.error, "error"));
        return box;
      });
      return;
    }

    const dailyKind = W.kind("daily");
    const wikiKind = W.kind("wiki");
    const hasRefs = W.refs.available();
    const refNoun = W.refs.noun;
    const dailyDir = dailyKind.folder();
    const wikiDir = wikiKind.folder();
    const wikiLog = W.map.note("wiki_log");
    const wikiIndex = W.map.note("wiki_index");
    const statuses = W.map.value("statuses");
    const fmSources = W.map.value("fm_sources");

    const escRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const dailyRe = new RegExp(`^${escRe(dailyDir)}/\\d{4}/\\d{4}-\\d{2}-\\d{2}\\.md$`);
    const wikiPrefix = wikiDir ? `${wikiDir}/` : "";

    const isDailyPath = (p) => dailyKind.has(p) && dailyRe.test(p);
    const isWikiPath = (p) => wikiKind.has(p);
    const taskPathSet = new Set(scope.files.map((f) => f.path));

    const STATUS_META = [
      { order: 3, color: "var(--color-yellow, #e0af68)" },
      { order: 2, color: "var(--color-blue, #7aa2f7)" },
      { order: 1, color: "var(--color-orange, #ff9e64)" },
      { order: 0, color: "var(--color-red, #f7768e)" },
      { order: 4, color: "var(--color-green, #9ece6a)" },
      { order: 5, color: "var(--text-faint)" },
    ];
    const STATUS_ORDER = {};
    const STATUS_COLOR = {};
    statuses.forEach((s, i) => {
      const k = String(s).toLowerCase();
      if (STATUS_META[i]) {
        STATUS_ORDER[k] = STATUS_META[i].order;
        STATUS_COLOR[k] = STATUS_META[i].color;
      }
    });

    const resolved = app.metadataCache.resolvedLinks || {};
    const outPaths = Object.keys(resolved[target.path] || {});
    const backlinkPaths = [];
    for (const [src, dstMap] of Object.entries(resolved)) {
      if (src !== target.path && dstMap && Object.prototype.hasOwnProperty.call(dstMap, target.path)) {
        backlinkPaths.push(src);
      }
    }

    const getFile = (p) => {
      const af = app.vault.getAbstractFileByPath(p);
      return af && af.extension === "md" ? af : null;
    };

    // Tasks linking to or linked from this note.
    const taskMap = new Map();
    for (const p of [...outPaths, ...backlinkPaths]) {
      if (p === target.path || taskMap.has(p) || !taskPathSet.has(p)) continue;
      const f = getFile(p);
      if (!f) continue;
      taskMap.set(p, W.taskInfo(f));
    }
    const tasks = [...taskMap.values()].sort((a, b) => {
      const oa = STATUS_ORDER[a.statusKey] ?? 9;
      const ob = STATUS_ORDER[b.statusKey] ?? 9;
      if (oa !== ob) return oa - ob;
      return (b.file.stat?.mtime ?? 0) - (a.file.stat?.mtime ?? 0);
    });

    // Wiki pages linked from this note + wiki pages whose frontmatter sources cite this note.
    const wikiMap = new Map();
    for (const p of outPaths) {
      if (p === target.path || !isWikiPath(p)) continue;
      const f = getFile(p);
      if (f) wikiMap.set(p, { file: f, linked: true, cites: false });
    }
    for (const f of wikiKind.files()) {
      if (f.path === target.path) continue;
      const fm = app.metadataCache.getFileCache(f)?.frontmatter;
      const rawSrcs = fm && fmSources ? fm[fmSources] : null;
      if (!rawSrcs) continue;
      const srcs = Array.isArray(rawSrcs) ? rawSrcs : [rawSrcs];
      let cites = false;
      for (const s of srcs) {
        for (const m of String(s).matchAll(/\[\[([^\]|#]+)/g)) {
          const dest = app.metadataCache.getFirstLinkpathDest(m[1].trim(), f.path);
          if (dest && dest.path === target.path) {
            cites = true;
            break;
          }
        }
        if (cites) break;
      }
      if (cites) {
        const existing = wikiMap.get(f.path);
        if (existing) existing.cites = true;
        else wikiMap.set(f.path, { file: f, linked: false, cites: true });
      }
    }
    const wikiPages = [...wikiMap.values()].sort((a, b) => {
      if (a.cites !== b.cites) return a.cites ? -1 : 1;
      return (b.file.stat?.mtime ?? 0) - (a.file.stat?.mtime ?? 0);
    });

    // Daily notes that mention this note, newest first.
    const dailyNotes = backlinkPaths
      .filter(isDailyPath)
      .map(getFile)
      .filter(Boolean)
      .sort((a, b) => b.basename.localeCompare(a.basename));

    // Notes that mention this note (backlinks, newest first, excluding wiki index/log and daily notes).
    const mentions = backlinkPaths
      .filter((p) => p !== wikiLog && p !== wikiIndex && !isDailyPath(p))
      .map(getFile)
      .filter(Boolean)
      .sort((a, b) => (b.stat?.mtime ?? 0) - (a.stat?.mtime ?? 0));

    const content = await app.vault.cachedRead(target);

    // Change references named in this note (hidden when no refs provider is active).
    const noteRefs = hasRefs ? W.refs.extractFromText(content) : [];

    // Open inline comments needing a reply (using W.openCommentThreads).
    const openComments = W.openCommentThreads(content)
      .filter((t) => t.needsReply)
      .map((t) => {
        const last = t.messages[t.messages.length - 1];
        const cleaned = String(last?.text || "")
          .replace(/\{quote\}[\s\S]*?\{\/quote\}/g, "")
          .replace(/<!--[\s\S]*?-->/g, "")
          .replace(/\s+/g, " ")
          .trim();
        return {
          line: t.line,
          author: t.lastAuthor,
          text: cleaned || "(no comment text)",
        };
      });

    const fmtDate = W.fmtDate;
    const plural = (n, one, many) => `${n} ${n === 1 ? one : many ?? one + "s"}`;
    const pill = (text, color, bg) =>
      W.el(
        "span",
        `font-size: 0.72em; font-weight: 500; color: ${color}; background: ${bg}; border-radius: 4px; padding: 1px 6px; white-space: nowrap; flex-shrink: 0;`,
        text
      );

    const sig = [
      LIMIT,
      target.path,
      target.basename,
      tasks.map((t) => [t.path, t.title, t.status, t.blocker]),
      wikiPages.map((w) => [w.file.path, w.linked, w.cites]),
      noteRefs.map((r) => [r.id, r.label, r.href, r.wikiFile?.path || ""]),
      mentions.map((f) => [f.path, fmtDate(f.stat?.mtime)]),
      dailyNotes.map((f) => f.path),
      openComments,
    ];

    slot.commit(sig, () => {
      const card = W.card();
      W.map.warn(card, { require: ["wiki_log", "wiki_index"] });

      const header = W.el("div", "display: flex; align-items: baseline; justify-content: space-between; gap: 10px; flex-wrap: wrap;");
      const leftHead = W.el("div", "display: flex; align-items: baseline; gap: 6px; min-width: 0;");
      leftHead.appendChild(
        W.el("span", "font-size: 0.76em; color: var(--text-faint); text-transform: uppercase; letter-spacing: 0.04em; flex-shrink: 0;", "Context")
      );
      const targetLink = W.link(target, target.basename.replace(/^\(T\)\s*/, ""));
      targetLink.style.cssText =
        "font-size: 0.88em; font-weight: 600; color: var(--text-normal); cursor: pointer; text-decoration: none; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;";
      targetLink.title = target.path;
      leftHead.appendChild(targetLink);
      header.appendChild(leftHead);

      const summaryParts = [];
      if (tasks.length) summaryParts.push(plural(tasks.length, "task"));
      if (wikiPages.length) summaryParts.push(plural(wikiPages.length, "wiki page"));
      if (mentions.length) summaryParts.push(plural(mentions.length, "mention"));
      if (dailyNotes.length) summaryParts.push(plural(dailyNotes.length, "daily note"));
      if (noteRefs.length) summaryParts.push(plural(noteRefs.length, refNoun.singular, refNoun.plural));
      if (openComments.length) summaryParts.push(plural(openComments.length, "open comment"));

      header.appendChild(
        W.el(
          "span",
          "font-size: 0.78em; color: var(--text-muted); font-variant-numeric: tabular-nums;",
          summaryParts.length ? summaryParts.join(", ") : "No linked context"
        )
      );
      card.appendChild(header);

      const addSection = (titleText, items, renderRow, accentColor) => {
        if (!items.length) return;
        const sec = W.el(
          "div",
          "display: flex; flex-direction: column; gap: 4px; border-top: 1px solid var(--background-modifier-border); padding-top: 8px;"
        );
        const head = W.el("div", "display: flex; align-items: center; justify-content: space-between; gap: 6px;");
        const hLeft = W.el("div", "display: flex; align-items: center; gap: 6px;");
        if (accentColor) {
          hLeft.appendChild(W.el("span", `width: 7px; height: 7px; border-radius: 50%; background: ${accentColor}; flex-shrink: 0;`));
        }
        hLeft.appendChild(
          W.el("span", "font-size: 0.78em; font-weight: 600; color: var(--text-muted); text-transform: uppercase; letter-spacing: 0.03em;", titleText)
        );
        hLeft.appendChild(
          W.el(
            "span",
            "font-size: 0.72em; color: var(--text-faint); background: var(--background-primary); border: 1px solid var(--background-modifier-border); border-radius: 999px; padding: 0 6px; font-variant-numeric: tabular-nums;",
            String(items.length)
          )
        );
        head.appendChild(hLeft);

        const list = W.el("div", "display: flex; flex-direction: column; gap: 4px;");
        let expanded = false;
        let toggleBtn = null;
        if (items.length > LIMIT) {
          toggleBtn = W.el(
            "a",
            "font-size: 0.76em; color: var(--text-accent); cursor: pointer; user-select: none;",
            `Show ${items.length - LIMIT} more`
          );
          toggleBtn.addEventListener("click", () => {
            expanded = !expanded;
            drawRows();
          });
          head.appendChild(toggleBtn);
        }

        const drawRows = () => {
          list.replaceChildren();
          const visible = expanded ? items : items.slice(0, LIMIT);
          for (const item of visible) {
            const r = renderRow(item);
            r.setAttribute("data-widget-row", "1");
            list.appendChild(r);
          }
          if (toggleBtn) {
            toggleBtn.textContent = expanded ? "Show less" : `Show ${items.length - LIMIT} more`;
          }
        };

        drawRows();
        sec.appendChild(head);
        sec.appendChild(list);
        card.appendChild(sec);
      };

      const rowLink = (file, label) => {
        const a = W.link(file, label ?? file.basename);
        a.style.cssText =
          "cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; text-decoration: none; color: var(--text-normal);";
        a.title = file.path;
        return a;
      };

      addSection(
        "Open inline comments",
        openComments,
        (c) => {
          const row = W.el("div", "display: flex; align-items: baseline; gap: 8px; font-size: 0.84em; min-width: 0;");
          row.appendChild(pill(c.author, "var(--color-red, #f7768e)", "color-mix(in srgb, var(--color-red, #f7768e) 14%, transparent)"));
          const excerpt = W.link(target, c.text);
          excerpt.style.cssText =
            "color: var(--text-normal); cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; text-decoration: none; flex: 1 1 auto;";
          excerpt.title = `Line ${c.line}: ${c.text}`;
          row.appendChild(excerpt);
          row.appendChild(W.el("span", "font-size: 0.78em; color: var(--text-faint); flex-shrink: 0; font-variant-numeric: tabular-nums;", `L${c.line}`));
          return row;
        },
        "var(--color-red, #f7768e)"
      );

      addSection(
        "Tasks",
        tasks,
        (t) => {
          const row = W.el("div", "display: flex; align-items: baseline; gap: 8px; font-size: 0.84em; min-width: 0;");
          const dotColor = STATUS_COLOR[t.statusKey] ?? "var(--text-faint)";
          row.appendChild(W.el("span", `width: 7px; height: 7px; border-radius: 50%; background: ${dotColor}; flex-shrink: 0;`));
          row.appendChild(rowLink(t.file, t.title));
          row.appendChild(pill(t.status || t.rawStatus || "Unknown", dotColor, "var(--background-primary)"));
          if (t.blocker) {
            row.appendChild(
              W.el(
                "span",
                "font-size: 0.85em; color: var(--color-red, #f7768e); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; flex-shrink: 2;",
                `waiting on: ${t.blocker}`
              )
            );
          }
          return row;
        },
        "var(--color-blue, #7aa2f7)"
      );

      addSection(
        "Wiki pages",
        wikiPages,
        (w) => {
          const row = W.el("div", "display: flex; align-items: baseline; gap: 8px; font-size: 0.84em; min-width: 0;");
          row.appendChild(rowLink(w.file, w.file.path.slice(wikiPrefix.length).replace(/\.md$/, "")));
          const role = w.cites && w.linked ? "linked, cites this" : w.cites ? "cites this" : "linked";
          row.appendChild(pill(role, w.cites ? "var(--color-green, #9ece6a)" : "var(--text-muted)", "var(--background-primary)"));
          return row;
        },
        "var(--color-green, #9ece6a)"
      );

      addSection(
        refNoun.plural,
        noteRefs,
        (r) => {
          const row = W.el("div", "display: flex; align-items: baseline; gap: 8px; font-size: 0.84em; min-width: 0;");
          const ext = W.el(
            "a",
            "font-variant-numeric: tabular-nums; font-weight: 500; color: var(--text-accent); text-decoration: none; flex-shrink: 0;",
            r.label
          );
          if (r.href) ext.href = r.href;
          ext.className = "external-link";
          row.appendChild(ext);
          if (r.wikiFile) {
            row.appendChild(pill("wiki", "var(--color-green, #9ece6a)", "color-mix(in srgb, var(--color-green, #9ece6a) 14%, transparent)"));
            row.appendChild(rowLink(r.wikiFile, r.wikiFile.basename));
          } else {
            row.appendChild(pill("no wiki", "var(--text-faint)", "var(--background-primary)"));
          }
          return row;
        },
        "var(--color-purple, #bb9af7)"
      );

      addSection("Mentioned in", mentions, (f) => {
        const row = W.el("div", "display: flex; align-items: baseline; justify-content: space-between; gap: 8px; font-size: 0.84em; min-width: 0;");
        const left = W.el("div", "display: flex; align-items: baseline; gap: 6px; min-width: 0;");
        left.appendChild(rowLink(f, f.basename.replace(/^\(T\)\s*/, "")));
        const folder = f.parent?.path ?? "";
        if (folder) {
          left.appendChild(
            W.el("span", "font-size: 0.82em; color: var(--text-faint); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;", folder)
          );
        }
        row.appendChild(left);
        row.appendChild(
          W.el("span", "font-size: 0.78em; color: var(--text-faint); flex-shrink: 0; font-variant-numeric: tabular-nums;", fmtDate(f.stat?.mtime))
        );
        return row;
      });

      addSection("Daily notes", dailyNotes, (f) => {
        const row = W.el("div", "display: flex; align-items: baseline; gap: 8px; font-size: 0.84em; min-width: 0;");
        row.appendChild(rowLink(f, f.basename));
        row.appendChild(W.el("span", "font-size: 0.8em; color: var(--text-faint);", f.parent?.path ?? ""));
        return row;
      });

      if (!summaryParts.length) {
        card.appendChild(
          W.message(
            hasRefs
              ? `No tasks, wiki pages, backlinks, daily notes, ${refNoun.plural}, or open comments found for this note.`
              : "No tasks, wiki pages, backlinks, daily notes, or open comments found for this note."
          )
        );
      }

      return card;
    });
  },
};
