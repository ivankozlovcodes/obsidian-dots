"use strict";

// Human inbox triage list for top-level notes in the inbox folder.
// Excludes notes named HUMAN by default.
module.exports = {
  id: "inbox-triage",
  title: "Inbox Triage",
  options: ["folder", "wikiLog", "exclude"],
  sample: {
    kind: "inbox",
    input: {},
  },

  async render(ctx) {
    const { app, plugin, W, dv, input } = ctx;
    const slot = W.stable(dv, "inbox-triage", input);
    const NoticeCtor = plugin.obsidian?.Notice || (typeof Notice !== "undefined" ? Notice : function () {});

    const inboxKind = W.kind("inbox");
    const INBOX_FOLDER = String(input?.folder ?? inboxKind.folder()).replace(/\/$/, "");
    const WIKI_LOG = String(input?.wikiLog ?? W.map.note("wiki_log"));
    const EXCLUDE_NAMES = new Set(
      (Array.isArray(input?.exclude) ? input.exclude : ["HUMAN"]).map((n) => String(n).trim().toLowerCase())
    );

    const formatAge = (ms) => {
      const diff = Math.max(0, Date.now() - Number(ms || Date.now()));
      const days = Math.floor(diff / 86400000);
      if (days === 0) {
        const hours = Math.floor(diff / 3600000);
        return hours <= 1 ? "today" : `${hours}h`;
      }
      return `${days}d`;
    };

    const formatDate = (ms) => {
      const d = new Date(Number(ms || 0));
      if (Number.isNaN(d.getTime())) return "unknown";
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, "0");
      const day = String(d.getDate()).padStart(2, "0");
      return `${y}-${m}-${day}`;
    };

    const formatSize = (bytes) => {
      const n = Number(bytes || 0);
      if (n < 1024) return `${n} B`;
      if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
      return `${(n / (1024 * 1024)).toFixed(1)} MB`;
    };

    // 1. Read wiki_log (cached by mtime/size) to find latest ingested date per source path.
    let ingestedMap = new Map();
    let logWarning = "";
    if (WIKI_LOG) {
      try {
        const logFile = app.vault.getAbstractFileByPath(WIKI_LOG);
        const logMtime = logFile?.stat?.mtime ?? 0;
        const logSize = logFile?.stat?.size ?? 0;
        const cached = globalThis.__wInboxTriageLogCache;
        if (cached && cached.path === WIKI_LOG && cached.mtime === logMtime && cached.size === logSize && logMtime > 0) {
          ingestedMap = cached.map;
        } else {
          const logText = logFile ? await app.vault.cachedRead(logFile) : await app.vault.adapter.read(WIKI_LOG);
          const parsed = new Map();
          for (const m of logText.matchAll(/^##\s+(\d{4}-\d{2}-\d{2})\s+ingest\s*\|\s*(.+)$/gm)) {
            const date = m[1];
            const basePath = m[2].trim().split("#")[0].trim();
            parsed.set(basePath, date);
          }
          ingestedMap = parsed;
          if (logMtime > 0) {
            globalThis.__wInboxTriageLogCache = { path: WIKI_LOG, mtime: logMtime, size: logSize, map: parsed };
          }
        }
      } catch (e) {
        logWarning = `Could not read ${WIKI_LOG}: ${e?.message || e}`;
      }
    }

    // 2. Collect top-level markdown notes from the inbox kind (or explicit input.folder override), excluding HUMAN.
    const topFiles = input?.folder
      ? app.vault
          .getMarkdownFiles()
          .filter(
            (f) =>
              f.parent &&
              f.parent.path === INBOX_FOLDER &&
              !EXCLUDE_NAMES.has(f.basename.toLowerCase())
          )
      : inboxKind.files().filter((f) => !EXCLUDE_NAMES.has(f.basename.toLowerCase()));
    const topPathSet = new Set(topFiles.map((f) => f.path));

    // 3. Build backlink index only for top-level inbox files from Obsidian's resolvedLinks.
    const backlinks = new Map();
    const resolved = app.metadataCache.resolvedLinks || {};
    for (const [src, targets] of Object.entries(resolved)) {
      for (const dst of Object.keys(targets || {})) {
        if (src === dst || !topPathSet.has(dst)) continue;
        if (!backlinks.has(dst)) backlinks.set(dst, []);
        backlinks.get(dst).push(src);
      }
    }

    const rows = [];
    for (const f of topFiles) {
      const todos = (await W.todosOf(f)).filter((t) => t.open).length;
      const ctime = f.stat?.ctime || f.stat?.mtime || 0;
      const mtime = f.stat?.mtime || ctime;
      const inlinks = backlinks.get(f.path) || [];
      const ingestedDate = ingestedMap.get(f.path) || null;
      rows.push({
        file: f,
        ctime,
        mtime,
        ageMs: ctime,
        size: f.stat?.size || 0,
        ingested: Boolean(ingestedDate),
        ingestedDate,
        todos,
        inlinks,
      });
    }

    // Sort: not ingested first, then oldest first.
    rows.sort((a, b) => {
      if (a.ingested !== b.ingested) return a.ingested ? 1 : -1;
      return a.ageMs - b.ageMs || a.file.basename.localeCompare(b.file.basename);
    });

    const notIngestedCount = rows.filter((r) => !r.ingested).length;
    const ingestedCount = rows.filter((r) => r.ingested).length;
    const openTodosNotesCount = rows.filter((r) => r.todos > 0).length;

    // 4. Dry-run agent routing once to explain what click actions will do (when an agent provider is active).
    const hasAgents = W.agents.available();
    const agentLabel = W.agents.label;
    let routeText = "";
    if (hasAgents) {
      if (rows.length) {
        try {
          const plan = await W.agents.launch({ filePath: rows[0].file.path, dryRun: true });
          routeText =
            !plan || plan.error
              ? `${agentLabel} unavailable: ${plan?.error || "launcher returned no plan"}`
              : `Click opens ${agentLabel} (${plan.text ?? "default space"}): Ingest keeps the note; Clean up migrates and retires it.`;
        } catch (e) {
          routeText = `${agentLabel} unavailable: ${e?.message || e}`;
        }
      } else {
        routeText = "No inbox notes to route.";
      }
    }

    // 5. Render UI.
    const sig = [
      INBOX_FOLDER,
      WIKI_LOG,
      formatDate(Date.now()),
      logWarning,
      hasAgents,
      routeText,
      rows.map((r) => [
        r.file.path,
        r.file.basename,
        formatAge(r.ageMs),
        formatDate(r.ctime),
        formatDate(r.mtime),
        r.size,
        r.ingested,
        r.ingestedDate || "",
        r.todos,
        r.inlinks,
      ]),
    ];

    slot.commit(sig, () => {
      const card = W.card();
      W.map.warn(card, { require: ["wiki_log"] });

      const header = W.el(
        "div",
        "display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;"
      );
      header.appendChild(
        W.el("div", "font-size: 0.9em; font-weight: 600; color: var(--text-normal);", `Inbox Triage (${rows.length})`)
      );

      const stats = W.el(
        "div",
        "display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-variant-numeric: tabular-nums;"
      );
      const statPill = (text, accent) =>
        W.el(
          "span",
          `font-size: 0.76em; padding: 2px 8px; border-radius: 999px; border: 1px solid ${accent}; color: ${accent};`,
          text
        );

      if (WIKI_LOG) {
        stats.appendChild(
          statPill(`${notIngestedCount} not ingested`, notIngestedCount ? "var(--color-orange, #ff9e64)" : "var(--text-muted)")
        );
        stats.appendChild(statPill(`${ingestedCount} ingested`, "var(--color-green, #9ece6a)"));
      }
      stats.appendChild(
        statPill(`${openTodosNotesCount} with open todos`, openTodosNotesCount ? "var(--color-red, #f7768e)" : "var(--text-muted)")
      );
      header.appendChild(stats);
      card.appendChild(header);

      if (logWarning) card.appendChild(W.message(logWarning, "error"));

      const routeCaption = hasAgents ? W.el("div", "font-size: 0.74em; color: var(--text-faint);", routeText) : null;
      if (routeCaption) card.appendChild(routeCaption);

      if (!rows.length) {
        card.appendChild(W.message(`No top-level notes in ${INBOX_FOLDER}/.`));
        return card;
      }

      const list = W.el(
        "div",
        "display: flex; flex-direction: column; gap: 8px; border-top: 1px solid var(--background-modifier-border); padding-top: 8px;"
      );

      const inFlight = new Set();
      const runAction = async (file, kind) => {
        const key = `${kind}:${file.path}`;
        if (inFlight.has(key)) return;
        inFlight.add(key);
        try {
          const prompt =
            kind === "ingest"
              ? `Ingest ${file.path} into the wiki using the wiki skill. Keep the original inbox note unchanged.`
              : `Migrate ${file.path} into the wiki and retire the original using the wiki-cleanup skill. Cancel any leftover unchecked todos first.`;
          const res = await W.agents.launch({ filePath: file.path, prompt });
          if (!res || res.error) {
            const msg = res?.error || `${agentLabel} launcher did not start`;
            if (routeCaption) routeCaption.textContent = `${agentLabel} unavailable: ${msg}`;
            new NoticeCtor(`${agentLabel} unavailable: ${msg}`, 4000);
          }
        } finally {
          inFlight.delete(key);
        }
      };

      for (const r of rows) {
        const rowWrap = W.el(
          "div",
          "display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; padding: 8px 10px; border-radius: 6px; background: var(--background-primary); border: 1px solid var(--background-modifier-border);"
        );
        rowWrap.setAttribute("data-widget-row", "1");

        const left = W.el("div", "display: flex; flex-direction: column; gap: 3px; min-width: 0; flex: 1 1 260px;");
        const titleLink = W.link(r.file, r.file.basename);
        titleLink.style.cssText =
          "font-size: 0.88em; font-weight: 600; color: var(--text-normal); cursor: pointer; text-decoration: none; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;";
        left.appendChild(titleLink);

        const meta = W.el(
          "div",
          "display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 0.76em; color: var(--text-muted); font-variant-numeric: tabular-nums;"
        );

        const ageEl = W.el("span", "", `age ${formatAge(r.ageMs)}`);
        ageEl.title = `Created ${formatDate(r.ctime)}, modified ${formatDate(r.mtime)}`;
        meta.appendChild(ageEl);
        meta.appendChild(W.el("span", "", formatSize(r.size)));

        if (WIKI_LOG) {
          const wikiAccent = r.ingested ? "var(--color-green, #9ece6a)" : "var(--color-orange, #ff9e64)";
          meta.appendChild(
            W.el(
              "span",
              `padding: 0 6px; border-radius: 999px; font-weight: 500; border: 1px solid ${wikiAccent}; color: ${wikiAccent};`,
              r.ingested ? `ingested ${r.ingestedDate}` : "not ingested"
            )
          );
        }

        meta.appendChild(
          W.el(
            "span",
            r.todos > 0 ? "color: var(--color-red, #f7768e); font-weight: 600;" : "color: var(--text-faint);",
            `${r.todos} open todo${r.todos === 1 ? "" : "s"}`
          )
        );

        const linkText = r.inlinks.length ? `${r.inlinks.length} link${r.inlinks.length === 1 ? "" : "s"} in` : "no links in";
        const linkEl = W.el(
          "span",
          r.inlinks.length ? "color: var(--color-blue, #7aa2f7);" : "color: var(--text-faint);",
          linkText
        );
        if (r.inlinks.length) linkEl.title = `Linked from:\n${r.inlinks.slice(0, 10).join("\n")}`;
        meta.appendChild(linkEl);

        left.appendChild(meta);
        rowWrap.appendChild(left);

        if (hasAgents) {
          const actions = W.el("div", "display: flex; align-items: center; gap: 6px; flex-shrink: 0;");
          actions.appendChild(
            W.button(
              "Ingest",
              "primary",
              () => runAction(r.file, "ingest"),
              `Open ${agentLabel} agent to ingest this note into the wiki (keeps original)`
            )
          );
          actions.appendChild(
            W.button(
              "Clean up",
              "plain",
              () => runAction(r.file, "cleanup"),
              `Open ${agentLabel} agent to migrate into the wiki, cancel leftover todos, and retire the original`
            )
          );
          rowWrap.appendChild(actions);
        }

        list.appendChild(rowWrap);
      }

      card.appendChild(list);
      return card;
    });
  },
};
