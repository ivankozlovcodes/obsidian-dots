"use strict";

// Searchable single-select context browser for wiki pages (for WIKI.md).
module.exports = {
  id: "wiki-context",
  title: "Wiki Context",
  options: ["page", "limit", "base"],
  sample(W, app) {
    const wikiFiles = W.kind("wiki").files();
    if (!wikiFiles.length) return null;
    const host = W.map.note("home") || app.vault.getMarkdownFiles()[0]?.path || wikiFiles[0].path;
    return { host, input: { page: wikiFiles[0].path } };
  },

  async render(ctx) {
    const { app, W, dv, input } = ctx;
    const slot = W.stable(dv, "wiki-context", input);

    const LIMIT = Number(input?.limit) > 0 ? Number(input.limit) : 5;
    const MAX_RESULTS = 40;

    const wikiKind = W.kind("wiki");
    const dailyKind = W.kind("daily");
    const wikiDir = wikiKind.folder();
    const wikiIndexPath = W.map.note("wiki_index");
    const wikiLogPath = W.map.note("wiki_log");
    const dailyDir = dailyKind.folder();
    const statuses = W.map.value("statuses");
    const fmSources = W.map.value("fm_sources");
    const fmUpdated = W.map.value("fm_updated");

    const scope = await W.tasksInScope({ base: input?.base });
    if (!scope.ok) {
      slot.commit(["err", scope.error], () => {
        const box = W.card("Wiki Context");
        W.map.warn(box);
        box.appendChild(W.message(scope.error, "error"));
        return box;
      });
      return;
    }

    const wikiPrefix = wikiDir ? `${wikiDir}/` : "";
    const escRe = W.escRe;
    const dailyRe = dailyDir ? new RegExp(`^${escRe(dailyDir)}/\\d{4}/\\d{4}-\\d{2}-\\d{2}\\.md$`) : null;
    const isDailyPath = (p) => Boolean(dailyRe && dailyKind.has(p) && dailyRe.test(p));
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

    // Parse wiki index table for page summaries and updated dates.
    const indexMeta = new Map();
    const indexFile = wikiIndexPath ? app.vault.getAbstractFileByPath(wikiIndexPath) : null;
    if (indexFile && !Array.isArray(indexFile.children)) {
      try {
        const rawIndex = await app.vault.cachedRead(indexFile);
        for (const line of rawIndex.split(/\r?\n/)) {
          if (!line.startsWith("|")) continue;
          const cells = line.split("|").slice(1, -1).map((c) => c.trim());
          if (cells.length < 2) continue;
          const m = cells[0].match(/\[\[([^\]|#]+)/);
          if (!m) continue;
          const dest = app.metadataCache.getFirstLinkpathDest(m[1].trim(), wikiIndexPath);
          const key = dest ? dest.path : m[1].trim().endsWith(".md") ? m[1].trim() : `${m[1].trim()}.md`;
          const summary = W.plain(cells[1]);
          const updated = cells[2] ? cells[2].trim() : "";
          if (key) indexMeta.set(key, { summary, updated });
        }
      } catch {
        // Index unreadable; degrade quietly.
      }
    }

    // Gather all wiki pages from the wiki kind.
    const pages = wikiKind
      .files()
      .map((f) => {
        const rel =
          wikiPrefix && f.path.startsWith(wikiPrefix)
            ? f.path.slice(wikiPrefix.length).replace(/\.md$/, "")
            : f.path.replace(/\.md$/, "");
        const meta = indexMeta.get(f.path) || { summary: "", updated: "" };
        return {
          file: f,
          path: f.path,
          title: f.basename,
          rel,
          summary: meta.summary,
          updated: meta.updated,
          searchKey: `${rel} ${f.basename}`.toLowerCase(),
        };
      })
      .sort((a, b) => a.rel.localeCompare(b.rel));

    const resolved = app.metadataCache.resolvedLinks || {};
    const getFile = (p) => {
      const af = app.vault.getAbstractFileByPath(p);
      return af && af.extension === "md" ? af : null;
    };
    const fmtDate = W.fmtDate;
    const plural = (n, one, many) => `${n} ${n === 1 ? one : many ?? one + "s"}`;
    const pill = (text, color, bg) =>
      W.el(
        "span",
        `font-size: 0.72em; font-weight: 500; color: ${color}; background: ${bg}; border-radius: 4px; padding: 1px 6px; white-space: nowrap; flex-shrink: 0;`,
        text
      );

    if (!pages.length) {
      slot.commit(["empty", wikiDir], () => {
        const card = W.card("Wiki Context");
        W.map.warn(card, { require: ["wiki_index"] });
        card.appendChild(W.message(`No wiki pages found under ${wikiDir}/.`));
        return card;
      });
      return;
    }

    const inLinks = new Map();
    for (const [src, dstMap] of Object.entries(resolved)) {
      for (const dst of Object.keys(dstMap || {})) {
        if (src === dst || !dst.startsWith(wikiPrefix)) continue;
        if (!inLinks.has(dst)) inLinks.set(dst, []);
        inLinks.get(dst).push([src, fmtDate(getFile(src)?.stat?.mtime)]);
      }
    }
    for (const arr of inLinks.values()) arr.sort((a, b) => a[0].localeCompare(b[0]));
    const sig = [
      LIMIT,
      input?.page || "",
      wikiDir,
      pages.map((p) => {
        const fm = app.metadataCache.getFileCache(p.file)?.frontmatter ?? {};
        const outPaths = Object.keys(resolved[p.path] || {}).sort();
        const inEntries = inLinks.get(p.path) || [];
        const upd = p.updated || (fmUpdated ? String(fm[fmUpdated] ?? "").trim() : "") || fmtDate(p.file.stat?.mtime);
        const srcs = fmSources ? fm[fmSources] : null;
        const normSrcs = Array.isArray(srcs)
          ? srcs.map((x) => String(x ?? "").trim())
          : srcs
          ? [String(srcs).trim()]
          : [];
        return [p.path, p.rel, p.summary, upd, outPaths, inEntries, normSrcs];
      }),
      scope.files.map((f) => {
        const info = W.taskInfo(f);
        return [f.path, info.title, info.statusKey, info.blocker];
      }),
    ];

    slot.commit(sig, () => {
      const card = W.card("Wiki Context");
      W.map.warn(card, { require: ["wiki_index"] });

      const countBadge = W.el(
        "span",
        "font-size: 0.78em; color: var(--text-muted); font-variant-numeric: tabular-nums;",
        `${pages.length} pages`
      );
      card.header.appendChild(countBadge);

      // Search bar + clear button.
      const searchRow = W.el("div", "display: flex; align-items: center; gap: 6px;");
      const searchInput = W.el(
        "input",
        "flex: 1 1 auto; height: 30px; padding: 0 10px; border-radius: 6px; border: 1px solid var(--background-modifier-border); background: var(--background-primary); color: var(--text-normal); font-size: 0.85em;"
      );
      searchInput.type = "text";
      searchInput.placeholder = "Search wiki pages by title or path...";
      searchInput.setAttribute("aria-label", "Search wiki pages");
      searchRow.appendChild(searchInput);

      const clearBtn = W.button("Clear", "quiet", () => {
        searchInput.value = "";
        renderList();
        searchInput.focus();
      });
      clearBtn.style.display = "none";
      searchRow.appendChild(clearBtn);
      card.appendChild(searchRow);

      // Single-select list container.
      const listBox = W.el(
        "div",
        "display: flex; flex-direction: column; gap: 2px; max-height: 170px; overflow-y: auto; border: 1px solid var(--background-modifier-border); border-radius: 6px; background: var(--background-primary); padding: 4px;"
      );
      listBox.setAttribute("role", "listbox");
      card.appendChild(listBox);

      // Context detail container.
      const detailBox = W.el("div", "display: flex; flex-direction: column; gap: 8px;");
      card.appendChild(detailBox);

      let selectedPath = "";
      let filteredPages = pages;
      let shownRows = [];
      let activeIndex = -1;
      let isComposing = false;
      let filterTimer = null;

      const rowLink = (file, label) => {
        const a = W.link(file, label ?? file.basename);
        a.style.cssText =
          "cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; text-decoration: none; color: var(--text-normal);";
        a.title = file.path;
        return a;
      };

      const addSection = (parent, titleText, items, renderRow, accentColor) => {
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
          W.el(
            "span",
            "font-size: 0.78em; font-weight: 600; color: var(--text-muted); text-transform: uppercase; letter-spacing: 0.03em;",
            titleText
          )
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
            draw();
          });
          head.appendChild(toggleBtn);
        }

        const draw = () => {
          list.replaceChildren();
          const visible = expanded ? items : items.slice(0, LIMIT);
          for (const item of visible) list.appendChild(renderRow(item));
          if (toggleBtn) toggleBtn.textContent = expanded ? "Show less" : `Show ${items.length - LIMIT} more`;
        };

        draw();
        sec.appendChild(head);
        sec.appendChild(list);
        parent.appendChild(sec);
      };

      const renderContext = (page) => {
        detailBox.replaceChildren();
        if (!page) {
          detailBox.appendChild(W.message("Select a wiki page above to view its summary, links, tasks, and sources."));
          return;
        }

        const target = page.file;
        const fm = app.metadataCache.getFileCache(target)?.frontmatter ?? {};
        const updated =
          page.updated || (fmUpdated ? String(fm[fmUpdated] ?? "").trim() : "") || fmtDate(target.stat?.mtime);

        const outPaths = Object.keys(resolved[target.path] || {});
        const backlinkPaths = [];
        for (const [src, dstMap] of Object.entries(resolved)) {
          if (src !== target.path && dstMap && Object.prototype.hasOwnProperty.call(dstMap, target.path)) {
            backlinkPaths.push(src);
          }
        }

        // Tasks linking to or from this wiki page.
        const taskMap = new Map();
        for (const p of [...outPaths, ...backlinkPaths]) {
          if (p === target.path || taskMap.has(p) || !taskPathSet.has(p)) continue;
          const f = getFile(p);
          if (f) taskMap.set(p, W.taskInfo(f));
        }
        const tasks = [...taskMap.values()].sort((a, b) => {
          const oa = STATUS_ORDER[a.statusKey] ?? 9;
          const ob = STATUS_ORDER[b.statusKey] ?? 9;
          if (oa !== ob) return oa - ob;
          return (b.file.stat?.mtime ?? 0) - (a.file.stat?.mtime ?? 0);
        });

        // Daily notes linking to this wiki page.
        const dailyNotes = backlinkPaths
          .filter(isDailyPath)
          .map(getFile)
          .filter(Boolean)
          .sort((a, b) => b.basename.localeCompare(a.basename));

        // Other notes linking to this wiki page (excluding tasks, daily notes, wiki index/log).
        const linkingNotes = backlinkPaths
          .filter((p) => p !== wikiLogPath && p !== wikiIndexPath && !isDailyPath(p) && !taskPathSet.has(p))
          .map(getFile)
          .filter(Boolean)
          .sort((a, b) => (b.stat?.mtime ?? 0) - (a.stat?.mtime ?? 0));

        // Pages this wiki page links to.
        const outgoingPages = outPaths
          .filter((p) => p !== target.path && p !== wikiLogPath && p !== wikiIndexPath && !taskPathSet.has(p))
          .map(getFile)
          .filter(Boolean)
          .sort((a, b) => a.path.localeCompare(b.path));

        // Sources from frontmatter.
        const rawSources = fmSources ? fm[fmSources] : null;
        const sourceList = Array.isArray(rawSources) ? rawSources : rawSources ? [rawSources] : [];
        const sources = sourceList
          .map((raw) => {
            const s = String(raw ?? "").trim();
            const wl = s.match(/^\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]+))?\]\]$/);
            if (wl) {
              const dest = app.metadataCache.getFirstLinkpathDest(wl[1].trim(), target.path);
              return { kind: "wikilink", target: dest || wl[1].trim(), label: (wl[2] || wl[1]).trim() };
            }
            if (/^https?:\/\//i.test(s)) {
              return { kind: "url", href: s, label: s };
            }
            return { kind: "text", label: s };
          })
          .filter((x) => x.label);

        // Page header bar.
        const head = W.el(
          "div",
          "display: flex; align-items: baseline; justify-content: space-between; gap: 8px; flex-wrap: wrap; border-top: 1px solid var(--background-modifier-border); padding-top: 8px;"
        );
        const headLeft = W.el("div", "display: flex; align-items: baseline; gap: 8px; min-width: 0;");
        const pLink = W.link(target, page.rel);
        pLink.style.cssText = "font-size: 0.92em; font-weight: 600; color: var(--text-normal); cursor: pointer; text-decoration: none;";
        headLeft.appendChild(pLink);
        if (updated) {
          headLeft.appendChild(
            W.el("span", "font-size: 0.74em; color: var(--text-faint); font-variant-numeric: tabular-nums;", `updated ${updated}`)
          );
        }
        head.appendChild(headLeft);

        const parts = [];
        if (tasks.length) parts.push(plural(tasks.length, "task"));
        if (linkingNotes.length) parts.push(plural(linkingNotes.length, "note"));
        if (dailyNotes.length) parts.push(plural(dailyNotes.length, "daily note"));
        if (outgoingPages.length) parts.push(plural(outgoingPages.length, "outgoing link"));
        if (sources.length) parts.push(plural(sources.length, "source"));
        head.appendChild(
          W.el(
            "span",
            "font-size: 0.76em; color: var(--text-muted); font-variant-numeric: tabular-nums;",
            parts.length ? parts.join(", ") : "No linked context"
          )
        );
        detailBox.appendChild(head);

        // Index summary line.
        if (page.summary) {
          const sumBox = W.el(
            "div",
            "font-size: 0.83em; color: var(--text-normal); background: var(--background-primary); border: 1px solid var(--background-modifier-border); border-radius: 6px; padding: 8px 10px; line-height: 1.45;",
            page.summary
          );
          detailBox.appendChild(sumBox);
        } else {
          detailBox.appendChild(W.message("Not listed in wiki index."));
        }

        addSection(
          detailBox,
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
                  "font-size: 0.84em; color: var(--color-red, #f7768e); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; flex-shrink: 2;",
                  `waiting on: ${t.blocker}`
                )
              );
            }
            return row;
          },
          "var(--color-blue, #7aa2f7)"
        );

        addSection(detailBox, "Notes linking here", linkingNotes, (f) => {
          const row = W.el(
            "div",
            "display: flex; align-items: baseline; justify-content: space-between; gap: 8px; font-size: 0.84em; min-width: 0;"
          );
          const left = W.el("div", "display: flex; align-items: baseline; gap: 6px; min-width: 0;");
          left.appendChild(rowLink(f, f.basename));
          const folder = f.parent?.path ?? "";
          if (folder) {
            left.appendChild(
              W.el(
                "span",
                "font-size: 0.8em; color: var(--text-faint); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;",
                folder
              )
            );
          }
          row.appendChild(left);
          row.appendChild(
            W.el("span", "font-size: 0.76em; color: var(--text-faint); flex-shrink: 0; font-variant-numeric: tabular-nums;", fmtDate(f.stat?.mtime))
          );
          return row;
        });

        addSection(detailBox, "Daily notes", dailyNotes, (f) => {
          const row = W.el("div", "display: flex; align-items: baseline; gap: 8px; font-size: 0.84em; min-width: 0;");
          row.appendChild(rowLink(f, f.basename));
          row.appendChild(W.el("span", "font-size: 0.78em; color: var(--text-faint);", f.parent?.path ?? ""));
          return row;
        });

        addSection(
          detailBox,
          "Links to",
          outgoingPages,
          (f) => {
            const row = W.el("div", "display: flex; align-items: baseline; gap: 8px; font-size: 0.84em; min-width: 0;");
            const label = f.path.startsWith(wikiPrefix) ? f.path.slice(wikiPrefix.length).replace(/\.md$/, "") : f.basename;
            row.appendChild(rowLink(f, label));
            if (!f.path.startsWith(wikiPrefix) && f.parent?.path) {
              row.appendChild(W.el("span", "font-size: 0.78em; color: var(--text-faint);", f.parent.path));
            }
            return row;
          },
          "var(--color-green, #9ece6a)"
        );

        addSection(
          detailBox,
          "Sources",
          sources,
          (s) => {
            const row = W.el("div", "display: flex; align-items: baseline; gap: 8px; font-size: 0.84em; min-width: 0;");
            if (s.kind === "wikilink") {
              const a = W.link(s.target, s.label);
              a.style.cssText =
                "cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; text-decoration: none; color: var(--text-normal);";
              row.appendChild(a);
            } else if (s.kind === "url") {
              const a = W.el(
                "a",
                "color: var(--text-accent); text-decoration: none; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;",
                s.label
              );
              a.href = s.href;
              a.className = "external-link";
              row.appendChild(a);
            } else {
              row.appendChild(
                W.el("span", "color: var(--text-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;", s.label)
              );
            }
            return row;
          },
          "var(--color-purple, #bb9af7)"
        );
      };

      const syncRowStyles = () => {
        for (let i = 0; i < shownRows.length; i++) {
          const { page, item, label } = shownRows[i];
          const isSel = page.path === selectedPath;
          const isAct = i === activeIndex;
          item.style.background = isSel
            ? "var(--background-modifier-active-hover, var(--background-modifier-hover))"
            : isAct
            ? "var(--background-modifier-hover)"
            : "transparent";
          item.setAttribute("aria-selected", isSel ? "true" : "false");
          label.style.fontWeight = isSel ? "600" : "400";
        }
      };

      const selectPage = (page) => {
        if (!page) return;
        selectedPath = page.path;
        syncRowStyles();
        renderContext(page);
      };

      const renderList = () => {
        const q = searchInput.value.trim().toLowerCase();
        clearBtn.style.display = q ? "inline-flex" : "none";
        filteredPages = q ? pages.filter((p) => p.searchKey.includes(q)) : pages;
        countBadge.textContent = q ? `${filteredPages.length} of ${pages.length} pages` : `${pages.length} pages`;

        shownRows = [];
        activeIndex = -1;
        listBox.replaceChildren();
        if (!filteredPages.length) {
          listBox.appendChild(W.message(`No wiki pages match "${searchInput.value.trim()}".`));
          return;
        }

        const frag = document.createDocumentFragment();
        const shown = filteredPages.slice(0, MAX_RESULTS);
        for (let i = 0; i < shown.length; i++) {
          const p = shown[i];
          const isSel = p.path === selectedPath;
          const item = W.el(
            "div",
            `display: flex; align-items: baseline; justify-content: space-between; gap: 8px; padding: 4px 8px; border-radius: 4px; cursor: pointer; font-size: 0.83em; background: ${
              isSel ? "var(--background-modifier-active-hover, var(--background-modifier-hover))" : "transparent"
            }; color: var(--text-normal);`
          );
          item.setAttribute("role", "option");
          item.setAttribute("aria-selected", isSel ? "true" : "false");
          item.setAttribute("data-widget-row", "1");
          const label = W.el(
            "span",
            `font-weight: ${isSel ? "600" : "400"}; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;`,
            p.rel
          );
          item.appendChild(label);
          if (p.updated) {
            item.appendChild(
              W.el("span", "font-size: 0.78em; color: var(--text-faint); flex-shrink: 0; font-variant-numeric: tabular-nums;", p.updated)
            );
          }
          item.addEventListener("mouseenter", () => {
            if (p.path !== selectedPath) item.style.background = "var(--background-modifier-hover)";
          });
          item.addEventListener("mouseleave", () => {
            if (p.path !== selectedPath) {
              item.style.background = i === activeIndex ? "var(--background-modifier-hover)" : "transparent";
            }
          });
          item.addEventListener("click", () => {
            activeIndex = i;
            selectPage(p);
          });
          shownRows.push({ page: p, item, label });
          frag.appendChild(item);
        }
        if (filteredPages.length > MAX_RESULTS) {
          frag.appendChild(W.message(`Showing first ${MAX_RESULTS} of ${filteredPages.length} matches. Type to narrow.`));
        }
        listBox.appendChild(frag);
      };

      const scheduleRenderList = () => {
        if (filterTimer) clearTimeout(filterTimer);
        filterTimer = setTimeout(() => {
          filterTimer = null;
          if (card.isConnected) renderList();
        }, 60);
      };

      if (dv?.component?.register) {
        dv.component.register(() => {
          if (filterTimer) {
            clearTimeout(filterTimer);
            filterTimer = null;
          }
        });
      }

      searchInput.addEventListener("compositionstart", () => {
        isComposing = true;
      });
      searchInput.addEventListener("compositionend", () => {
        isComposing = false;
        scheduleRenderList();
      });
      searchInput.addEventListener("input", () => {
        if (!isComposing) scheduleRenderList();
      });
      searchInput.addEventListener("keydown", (e) => {
        if (e.isComposing || e.keyCode === 229 || isComposing) return;
        if (e.key === "ArrowDown" && shownRows.length > 0) {
          e.preventDefault();
          e.stopPropagation();
          activeIndex = (activeIndex + 1) % shownRows.length;
          syncRowStyles();
          shownRows[activeIndex].item.scrollIntoView({ block: "nearest" });
        } else if (e.key === "ArrowUp" && shownRows.length > 0) {
          e.preventDefault();
          e.stopPropagation();
          activeIndex = activeIndex <= 0 ? shownRows.length - 1 : activeIndex - 1;
          syncRowStyles();
          shownRows[activeIndex].item.scrollIntoView({ block: "nearest" });
        } else if (e.key === "Enter") {
          if (filterTimer) {
            clearTimeout(filterTimer);
            filterTimer = null;
            renderList();
          }
          if (filteredPages.length > 0) {
            e.preventDefault();
            e.stopPropagation();
            const targetPage = activeIndex >= 0 && shownRows[activeIndex] ? shownRows[activeIndex].page : filteredPages[0];
            selectPage(targetPage);
          }
        } else if (e.key === "Escape" && searchInput.value) {
          e.preventDefault();
          e.stopPropagation();
          searchInput.value = "";
          renderList();
        }
      });

      // Pre-select page when provided in input.
      let initialPage = null;
      if (input?.page) {
        const req = String(input.page).trim();
        initialPage =
          pages.find(
            (p) => p.path === req || p.rel === req || p.path === `${wikiPrefix}${req}` || p.path === `${wikiPrefix}${req}.md`
          ) || null;
        if (initialPage) selectedPath = initialPage.path;
      }

      renderList();
      renderContext(initialPage);
      return card;
    });
  },
};
