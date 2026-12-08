"use strict";

// Person card: tasks waiting on this person, open tasks mentioning them,
// unchecked daily todos, recent backlinks, and reference pages.
module.exports = {
  id: "person-card",
  title: "Person Card",
  options: ["person", "recentLimit", "base"],
  sample: {
    kind: "people",
    input: {},
  },

  async render(ctx) {
    const { app, W, dv, input } = ctx;
    const slot = W.stable(dv, "person-card", input);

    const RECENT_LIMIT = Math.max(1, Number(input?.recentLimit ?? 5) || 5);
    const here = dv.current()?.file?.path ?? "";

    const peopleKind = W.kind("people");
    const refPagesKind = W.refs.pages();
    const hasRefPages = W.refs.available() && Boolean(refPagesKind?.ok);
    const refNoun = W.refs.noun;
    const peopleDir = peopleKind.folder();
    const skipFolders = W.map.skipFolders();
    const skipRecentNotes = new Set([W.map.note("wiki_index"), W.map.note("wiki_log")].filter(Boolean));
    const statuses = W.map.value("statuses");
    const waitingHeading = W.map.value("task_headings").waitingOn;
    const fmAliases = W.map.value("fm_aliases");
    const fmUpdated = W.map.value("fm_updated");

    const escRe = W.escRe;

    const normalizeHandle = (raw) => {
      if (!raw) return null;
      let s = String(raw).trim();
      s = s.replace(/^\[\[/, "").replace(/\]\]$/, "").split("|")[0].trim();
      if (peopleDir) {
        const dirPrefix = new RegExp(`^${escRe(peopleDir)}/`, "i");
        s = s.replace(dirPrefix, "");
      }
      if (s.includes("/")) s = s.split("/").pop();
      s = s.replace(/\.md$/i, "").replace(/@$/, "").trim();
      return s ? s.toLowerCase() : null;
    };

    const defaultPerson = peopleDir && here.startsWith(`${peopleDir}/`) ? here : null;
    const handle = normalizeHandle(input?.person ?? defaultPerson);

    if (!handle) {
      slot.commit(["empty", peopleDir], () => {
        const box = W.card("Person Card");
        W.map.warn(box);
        box.appendChild(W.message(`Pass { person: "handle" } or embed this widget on a page under ${peopleDir}/.`, "muted"));
        return box;
      });
      return;
    }

    const mdFiles = app.vault.getMarkdownFiles();
    const fileByPath = new Map(mdFiles.map((f) => [f.path, f]));

    // 1. Resolve the person page and display name from the people kind.
    const personFiles = peopleKind.files();
    const personFile =
      personFiles.find((f) => f.basename.toLowerCase() === handle) ??
      personFiles.find((f) => f.basename.replace(/@$/, "").toLowerCase() === handle) ??
      null;

    const personPaths = new Set();
    if (personFile) personPaths.add(personFile.path);
    for (const f of personFiles) {
      if (f.basename.replace(/@$/, "").toLowerCase() === handle) personPaths.add(f.path);
    }

    let displayName = handle;
    if (personFile) {
      const fm = app.metadataCache.getFileCache(personFile)?.frontmatter ?? {};
      const aliases = fm[fmAliases];
      if (Array.isArray(aliases) && aliases.length && String(aliases[0]).trim()) {
        displayName = String(aliases[0]).trim();
      }
      try {
        const body = await app.vault.cachedRead(personFile);
        const noFm = body.replace(/^---[\s\S]*?---\s*/, "").replace(/```[\s\S]*?```/g, "");
        const firstLine = noFm
          .split(/\r?\n/)
          .find((l) => l.trim() && !l.trim().startsWith("#"));
        if (firstLine) {
          const m = firstLine.trim().match(/^([A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+){0,3})\s*\(/);
          if (m) displayName = m[1].trim();
        }
      } catch {
        // Keep fallback displayName.
      }
    }

    const mentionsPerson = (text) => W.personRefs(text).includes(handle);

    const unresolvedTargetMatches = (tgt) => {
      const clean = String(tgt || "").trim().replace(/\.md$/i, "");
      if (W.personRefs(`[[${clean}]]`).includes(handle)) return true;
      const lower = clean.toLowerCase();
      return Boolean(peopleDir) && (lower === `${peopleDir.toLowerCase()}/${handle}` || lower === `${peopleDir.toLowerCase()}/${handle}@`);
    };

    const ageLabel = (dateVal, fallbackMs) => {
      let ms = null;
      if (dateVal) {
        const raw = String(dateVal).trim();
        const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
        if (iso) {
          ms = new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3])).getTime();
        } else {
          const parsed = Date.parse(raw);
          if (!Number.isNaN(parsed)) ms = parsed;
        }
      }
      if (ms == null && fallbackMs) ms = fallbackMs;
      if (ms == null) return "";
      const days = Math.max(0, Math.floor((Date.now() - ms) / 86400000));
      if (days === 0) return "today";
      if (days === 1) return "1d";
      return `${days}d`;
    };

    const extractWaitingOn = (body) => {
      if (!waitingHeading) return "";
      const target = waitingHeading.trim().toLowerCase();
      const out = [];
      let inSection = false;
      let inFence = false;
      for (const line of String(body || "").split(/\r?\n/)) {
        if (/^\s*(```|~~~)/.test(line)) {
          inFence = !inFence;
          if (inSection) out.push(line);
          continue;
        }
        if (!inFence) {
          const hm = line.match(/^#{1,2}\s+(.+?)\s*$/);
          if (hm) {
            if (inSection) break;
            if (hm[1].trim().toLowerCase() === target) inSection = true;
            continue;
          }
        }
        if (inSection) out.push(line);
      }
      return out.join("\n").trim();
    };

    const inSkippedFolder = (filePath) =>
      skipFolders.some((dir) => filePath === dir || filePath.startsWith(`${dir}/`));

    // 2. Collect backlinks via metadataCache (resolvedLinks + unresolvedLinks).
    const resolvedLinks = app.metadataCache.resolvedLinks ?? {};
    const unresolvedLinks = app.metadataCache.unresolvedLinks ?? {};
    const backlinkPaths = new Set();

    for (const [src, targets] of Object.entries(resolvedLinks)) {
      for (const tgt of Object.keys(targets)) {
        if (personPaths.has(tgt)) {
          backlinkPaths.add(src);
          break;
        }
      }
    }
    for (const [src, targets] of Object.entries(unresolvedLinks)) {
      if (backlinkPaths.has(src)) continue;
      for (const tgt of Object.keys(targets)) {
        if (unresolvedTargetMatches(tgt)) {
          backlinkPaths.add(src);
          break;
        }
      }
    }

    // 3. Open tasks in scope: split into waiting on vs mentions.
    const openRes = await W.openTasks({ base: input?.base });
    const waitingTasks = [];
    const mentionedTasks = [];

    if (openRes.ok) {
      for (const info of openRes.tasks) {
        let body = "";
        try {
          body = await app.vault.cachedRead(info.file);
        } catch {
          body = "";
        }
        const waitingSection = extractWaitingOn(body);
        const inBlocker = info.waitsOn.people.includes(handle);
        const inWaiting = Boolean(waitingSection && mentionsPerson(waitingSection));
        if (inBlocker || inWaiting) {
          const firstWaitingLine = waitingSection
            .split(/\r?\n/)
            .map((l) => l.trim())
            .find(Boolean);
          const reason = inBlocker
            ? info.blocker
            : W.plain((firstWaitingLine || "").replace(/^\s*(?:\d+\.|-|\*)\s*/, ""));
          waitingTasks.push({
            file: info.file,
            title: info.title,
            status: info.status || "Open",
            statusKey: info.statusKey,
            blocker: reason,
            age: ageLabel(info.created, info.file.stat?.ctime),
            mtime: info.file.stat?.mtime ?? 0,
          });
        } else if (backlinkPaths.has(info.path) || mentionsPerson(body)) {
          mentionedTasks.push({
            file: info.file,
            title: info.title,
            status: info.status || "Open",
            statusKey: info.statusKey,
            age: ageLabel(info.created, info.file.stat?.ctime),
            mtime: info.file.stat?.mtime ?? 0,
          });
        }
      }
    }
    waitingTasks.sort((a, b) => b.mtime - a.mtime);
    mentionedTasks.sort((a, b) => b.mtime - a.mtime);

    // 4. Unchecked todos in daily notes that mention the person, newest first.
    const dailyFiles = W.dailyNotes()
      .map((e) => e.file)
      .filter((f) => backlinkPaths.has(f.path) || !personFile)
      .sort((a, b) => b.basename.localeCompare(a.basename));

    const dailyTodos = [];
    for (const f of dailyFiles) {
      const todos = await W.todosOf(f);
      for (const t of todos) {
        if (!t.open) continue;
        if (mentionsPerson(t.text)) {
          dailyTodos.push({ file: f, date: f.basename, text: t.cleanText || W.plain(t.text) });
        }
      }
    }

    // 5. Recent notes mentioning them, newest modified first.
    const recentNotes = [...backlinkPaths]
      .filter((p) => !personPaths.has(p) && !skipRecentNotes.has(p) && !inSkippedFolder(p))
      .map((p) => fileByPath.get(p))
      .filter(Boolean)
      .sort((a, b) => (b.stat?.mtime ?? 0) - (a.stat?.mtime ?? 0))
      .slice(0, RECENT_LIMIT);

    // 6. Reference pages mentioning them (hidden when no refs provider is active).
    const refFiles = hasRefPages ? refPagesKind.files() : [];
    const refMatches = [];
    for (const f of refFiles) {
      let hit = backlinkPaths.has(f.path);
      if (!hit) {
        try {
          const text = await app.vault.cachedRead(f);
          hit = mentionsPerson(text);
        } catch {
          hit = false;
        }
      }
      if (hit) {
        const fm = app.metadataCache.getFileCache(f)?.frontmatter ?? {};
        refMatches.push({
          file: f,
          updated: fm[fmUpdated] ? String(fm[fmUpdated]) : ageLabel(null, f.stat?.mtime),
          mtime: f.stat?.mtime ?? 0,
        });
      }
    }
    refMatches.sort((a, b) => b.mtime - a.mtime);

    // 7. Render compact card.
    const STATUS_PALETTE = [
      "var(--color-yellow, #e0af68)",
      "var(--color-blue, #7aa2f7)",
      "var(--color-orange, #ff9e64)",
      "var(--color-red, #f7768e)",
      "var(--color-green, #9ece6a)",
    ];
    const statusColorOf = (statusKey) => {
      const idx = statuses.findIndex((s) => String(s).toLowerCase() === statusKey);
      return idx >= 0 && STATUS_PALETTE[idx] ? STATUS_PALETTE[idx] : "var(--text-muted)";
    };

    const sig = [
      handle,
      RECENT_LIMIT,
      personFile?.path || "",
      displayName,
      backlinkPaths.size,
      hasRefPages,
      openRes.ok ? "" : openRes.error,
      waitingTasks.map((t) => [t.file.path, t.title, t.status, t.statusKey, t.blocker, t.age]),
      mentionedTasks.map((t) => [t.file.path, t.title, t.status, t.statusKey, t.age]),
      dailyTodos.map((t) => [t.file.path, t.date, t.text]),
      recentNotes.map((f) => [f.path, f.basename, f.parent?.path || "", ageLabel(null, f.stat?.mtime)]),
      refMatches.map((c) => [c.file.path, c.file.basename, c.updated]),
    ];

    slot.commit(sig, () => {
      const card = W.card();
      W.map.warn(card);

      const header = W.el(
        "div",
        "display: flex; align-items: baseline; justify-content: space-between; gap: 8px; flex-wrap: wrap;"
      );
      const titleGroup = W.el("div", "display: flex; align-items: baseline; gap: 8px; min-width: 0;");
      if (personFile) {
        const nameLink = W.link(personFile, displayName);
        nameLink.style.cssText =
          "font-size: 0.95em; font-weight: 600; color: var(--text-normal); cursor: pointer; text-decoration: none;";
        titleGroup.appendChild(nameLink);
      } else {
        titleGroup.appendChild(W.el("span", "font-size: 0.95em; font-weight: 600; color: var(--text-normal);", displayName));
      }
      titleGroup.appendChild(W.el("span", "font-size: 0.8em; color: var(--text-muted);", `${handle}@`));
      header.appendChild(titleGroup);

      const counts = W.el(
        "div",
        "display: flex; align-items: center; gap: 8px; font-size: 0.78em; color: var(--text-muted); font-variant-numeric: tabular-nums; flex-wrap: wrap;"
      );
      if (waitingTasks.length > 0) {
        counts.appendChild(W.el("span", "color: var(--color-red, #f7768e); font-weight: 600;", `${waitingTasks.length} waiting`));
      }
      counts.appendChild(W.el("span", "", `${mentionedTasks.length} open task${mentionedTasks.length === 1 ? "" : "s"}`));
      counts.appendChild(W.el("span", "", `${dailyTodos.length} todo${dailyTodos.length === 1 ? "" : "s"}`));
      counts.appendChild(W.el("span", "", `${backlinkPaths.size} mention${backlinkPaths.size === 1 ? "" : "s"}`));
      if (hasRefPages) {
        counts.appendChild(W.el("span", "", `${refMatches.length} ${refMatches.length === 1 ? refNoun.singular : refNoun.plural}`));
      }
      header.appendChild(counts);
      card.appendChild(header);

      const makeCompactLink = (file, label) => {
        const a = W.link(file, label ?? file.basename);
        a.style.cssText =
          "cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; text-decoration: none; color: var(--text-normal);";
        a.title = file.path;
        return a;
      };

      const addSection = (title, itemCount, renderRows, accentColor) => {
        const sec = W.el(
          "div",
          "display: flex; flex-direction: column; gap: 4px; border-top: 1px solid var(--background-modifier-border); padding-top: 7px;"
        );
        const sh = W.el("div", "display: flex; align-items: baseline; justify-content: space-between; gap: 8px;");
        sh.appendChild(
          W.el(
            "span",
            `font-size: 0.76em; font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; color: ${accentColor ?? "var(--text-muted)"};`,
            title
          )
        );
        sh.appendChild(
          W.el(
            "span",
            "font-size: 0.75em; color: var(--text-faint); font-variant-numeric: tabular-nums;",
            itemCount === 0 ? "none" : String(itemCount)
          )
        );
        sec.appendChild(sh);
        if (itemCount > 0) renderRows(sec);
        card.appendChild(sec);
      };

      // Waiting on them
      addSection(
        "Waiting on them",
        waitingTasks.length,
        (sec) => {
          for (const t of waitingTasks) {
            const row = W.el(
              "div",
              "display: flex; flex-direction: column; gap: 2px; padding: 4px 6px; border-left: 2px solid var(--color-red, #f7768e); background: var(--background-primary-alt, transparent); border-radius: 0 4px 4px 0;"
            );
            row.setAttribute("data-widget-row", "1");
            const top = W.el("div", "display: flex; align-items: baseline; justify-content: space-between; gap: 8px; font-size: 0.85em;");
            top.appendChild(makeCompactLink(t.file, t.title));
            top.appendChild(
              W.el(
                "span",
                "font-size: 0.8em; color: var(--text-muted); flex-shrink: 0; font-variant-numeric: tabular-nums;",
                `${t.status} \u00B7 ${t.age}`
              )
            );
            row.appendChild(top);
            if (t.blocker) row.appendChild(W.el("div", "font-size: 0.8em; color: var(--text-muted);", t.blocker));
            sec.appendChild(row);
          }
        },
        waitingTasks.length > 0 ? "var(--color-red, #f7768e)" : undefined
      );

      // Open tasks
      addSection("Open tasks", mentionedTasks.length, (sec) => {
        for (const t of mentionedTasks) {
          const row = W.el(
            "div",
            "display: flex; align-items: baseline; justify-content: space-between; gap: 8px; font-size: 0.84em; min-width: 0;"
          );
          row.setAttribute("data-widget-row", "1");
          const left = W.el("div", "display: flex; align-items: center; gap: 6px; min-width: 0;");
          left.appendChild(
            W.el("span", `width: 7px; height: 7px; border-radius: 50%; background: ${statusColorOf(t.statusKey)}; flex-shrink: 0;`)
          );
          left.appendChild(makeCompactLink(t.file, t.title));
          row.appendChild(left);
          row.appendChild(W.el("span", "font-size: 0.8em; color: var(--text-muted); flex-shrink: 0;", `${t.status} \u00B7 ${t.age}`));
          sec.appendChild(row);
        }
      });

      // Unchecked daily todos
      addSection("Unchecked daily todos", dailyTodos.length, (sec) => {
        for (const todo of dailyTodos) {
          const row = W.el("div", "display: flex; align-items: baseline; gap: 8px; font-size: 0.84em; min-width: 0;");
          row.setAttribute("data-widget-row", "1");
          const dateLink = makeCompactLink(todo.file, todo.date);
          dateLink.style.flexShrink = "0";
          dateLink.style.fontVariantNumeric = "tabular-nums";
          dateLink.style.fontSize = "0.9em";
          row.appendChild(dateLink);
          row.appendChild(
            W.el("span", "color: var(--text-normal); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;", todo.text)
          );
          sec.appendChild(row);
        }
      });

      // Recent mentions
      addSection(`Recent mentions (last ${RECENT_LIMIT})`, recentNotes.length, (sec) => {
        for (const f of recentNotes) {
          const row = W.el(
            "div",
            "display: flex; align-items: baseline; justify-content: space-between; gap: 8px; font-size: 0.84em; min-width: 0;"
          );
          row.setAttribute("data-widget-row", "1");
          row.appendChild(makeCompactLink(f, f.basename));
          const folder = f.parent?.path ?? "";
          const meta = [folder, ageLabel(null, f.stat?.mtime)].filter(Boolean).join(" \u00B7 ");
          row.appendChild(
            W.el("span", "font-size: 0.78em; color: var(--text-muted); flex-shrink: 0; white-space: nowrap;", meta)
          );
          sec.appendChild(row);
        }
      });

      // Reference pages (hidden when no refs provider is active)
      if (hasRefPages) {
        addSection(refNoun.pageLabel, refMatches.length, (sec) => {
          for (const c of refMatches) {
            const row = W.el(
              "div",
              "display: flex; align-items: baseline; justify-content: space-between; gap: 8px; font-size: 0.84em; min-width: 0;"
            );
            row.setAttribute("data-widget-row", "1");
            row.appendChild(makeCompactLink(c.file, c.file.basename));
            row.appendChild(
              W.el("span", "font-size: 0.78em; color: var(--text-muted); flex-shrink: 0; font-variant-numeric: tabular-nums;", c.updated)
            );
            sec.appendChild(row);
          }
        });
      }

      if (!openRes.ok) {
        card.appendChild(W.message(openRes.error, "error"));
      }

      return card;
    });
  },
};
