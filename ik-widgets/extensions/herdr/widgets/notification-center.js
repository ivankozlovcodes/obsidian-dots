"use strict";

// Notification Center: calm attention feed (at most 5 items by default, rest grouped behind toggle).
// Options:
//   limit: max visible items before overflow toggle (default 5)
//   dryRun: boolean, preview Focus clicks without calling W.agents.focus (default false)
//   maxComments: max agent comment replies to include (default 3)
//   today: optional YYYY-MM-DD override
//   base: optional tasks base path override

const fs = require("fs");
const fsp = fs.promises;
const path = require("path");

const MAX_AGENT_PROBES = 12;
const AGENT_CONCURRENCY = 4;

const localDateStr = (d = new Date()) => {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
};

const formatAge = (ms) => {
  if (!ms || !Number.isFinite(ms)) return "";
  const diff = Math.max(0, Date.now() - ms);
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h`;
  return `${Math.floor(hrs / 24)}d`;
};

const daysBetween = (aStr, bStr) => {
  const a = new Date(`${aStr}T00:00:00`);
  const b = new Date(`${bStr}T00:00:00`);
  return Math.round((b - a) / 86400000);
};

const truncate = (s, max = 100) => {
  const t = String(s ?? "").trim();
  return t.length > max ? t.slice(0, max - 3) + "..." : t;
};

const simpleHash = (str) => {
  let h = 0;
  for (let i = 0; i < str.length; i++) h = ((h << 5) - h + str.charCodeAt(i)) | 0;
  return (h >>> 0).toString(16);
};

const tomorrowMorningMs = () => {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(8, 0, 0, 0);
  return d.getTime();
};

const isHidden = (state, id, now = Date.now()) => {
  if (state.dismissed[id]) return true;
  const until = state.snoozed[id];
  if (until && until > now) return true;
  if (until && until <= now) delete state.snoozed[id];
  return false;
};

module.exports = {
  id: "notification-center",
  title: "Notification Center",
  options: ["limit", "dryRun", "maxComments", "today", "base"],
  sample: {
    home: true,
    input: { limit: 5, dryRun: true },
  },
  async render(ctx) {
    const { app, plugin, W, dv, input } = ctx;
    const NoticeCtor = plugin?.obsidian?.Notice || globalThis.Notice || function () {};
    const slot = W.stable(dv, "notification-center", input);

    const MAX_VISIBLE = Math.max(1, Number(input?.limit) || 5);
    const DRY_RUN = input?.dryRun === true;
    const MAX_COMMENTS = typeof input?.maxComments === "number" ? input.maxComments : 3;

    const widgetRel = W.widgetDir("notification-center");
    const resolvedDir = widgetRel ? W.resolveVaultAbs(widgetRel) : null;
    const WIDGET_DIR = resolvedDir ? resolvedDir.abs : "";
    const STATE_FILE = WIDGET_DIR ? path.join(WIDGET_DIR, "state.json") : "";

    const getToday = () => input?.today ?? localDateStr();
    let currentToday = getToday();

    const todoScanCache = W.cache("notif-todo-scan", 500);
    const commentScanCache = W.cache("notif-comment-scan", 500);
    const stateCache = W.cache("notif-state-by-path");

    // --- Snooze / dismiss state (stored in plugin state/notification-center/state.json; created only on click) ---

    const loadState = async () => {
      if (!STATE_FILE) return { snoozed: {}, dismissed: {} };
      if (stateCache.has(STATE_FILE)) return stateCache.get(STATE_FILE);
      let parsed = { snoozed: {}, dismissed: {} };
      try {
        const raw = JSON.parse(await fsp.readFile(STATE_FILE, "utf8"));
        parsed = {
          snoozed: raw?.snoozed && typeof raw.snoozed === "object" ? raw.snoozed : {},
          dismissed: raw?.dismissed && typeof raw.dismissed === "object" ? raw.dismissed : {},
        };
      } catch {
        // Missing or unreadable state starts clean.
      }
      stateCache.set(STATE_FILE, parsed);
      return parsed;
    };

    const saveState = async (state) => {
      if (!STATE_FILE || !WIDGET_DIR) return;
      stateCache.set(STATE_FILE, state);
      try {
        await fsp.mkdir(WIDGET_DIR, { recursive: true });
        await fsp.writeFile(STATE_FILE, JSON.stringify(state, null, 2), "utf8");
      } catch {
        // Keep in-memory state if disk write fails.
      }
    };

    // --- Data collectors ---

    const collectAgents = async (notes) => {
      if (!plugin?.settings?.agents?.enabled) return [];
      const res = await W.agents.sessions({ timeout: 4000 });
      if (!res.ok) {
        notes.push("Herdr sessions unavailable.");
        return [];
      }

      const liveAgents = res.terminals
        .filter((t) => t && t.address && t.state === "live" && W.agents.isLiveAgent(t))
        .slice(0, MAX_AGENT_PROBES);

      const details = [];
      let idx = 0;
      const worker = async () => {
        while (idx < liveAgents.length) {
          const term = liveAgents[idx++];
          const got = await W.agents.get(term.address, { timeout: 2500 });
          details.push({ term, info: got.ok ? got.terminal : null });
        }
      };
      await Promise.all(Array.from({ length: Math.min(AGENT_CONCURRENCY, liveAgents.length || 1) }, worker));

      const items = [];
      for (const { term, info } of details) {
        const status = String(term.status || info?.status?.state || "").toLowerCase();
        const note = String(info?.labels?.["status.note"] || "").trim();
        const needsYou = /^needs-you\b/i.test(note);
        if (status !== "idle" && !needsYou) continue;

        const where = term.where || info?.labels?.where || term.address;
        const summary = note ? `${where} - ${note}` : `${where} (idle)`;
        const ts = Number(info?.status_ms || info?.created_ms || 0);

        items.push({
          id: `agent:${term.address}`,
          kind: needsYou ? "needs-you" : "agent",
          chipColor: needsYou ? "var(--color-red, #f7768e)" : "var(--color-orange, #ff9e64)",
          urgency: needsYou ? 0 : 4,
          ts,
          age: formatAge(ts),
          text: truncate(summary, 100),
          actionLabel: "Focus",
          actionHint: `Focus ${where} (${term.address}) in Herdr`,
          action: async () => {
            if (DRY_RUN) {
              new NoticeCtor(`Dry run: would focus ${term.address}`, 3000);
              return;
            }
            const fRes = await W.agents.focus(term.address);
            if (!fRes.ok) new NoticeCtor(`Could not focus ${term.address}: ${fRes.reason}`, 4000);
          },
        });
      }
      return items;
    };

    const collectTasks = async (notes) => {
      const res = await W.openTasks({ base: input?.base });
      if (!res.ok) {
        notes.push(res.error);
        return [];
      }
      const statuses = W.map.value("statuses") ?? [];
      const blockedKey = String(statuses[3] || "").toLowerCase();
      const items = [];

      for (const t of res.tasks) {
        const waitingReview = Boolean(t.handedInBy) && !t.reviewedBy;
        const blockedOnMe = Boolean(blockedKey && t.statusKey === blockedKey && t.waitsOn.isOwner);

        if (waitingReview) {
          const detail = t.blocker ? `${t.title} - ${t.blocker}` : `${t.title} (handed in by ${t.handedInBy.slice(0, 8)})`;
          items.push({
            id: `review:${t.path}`,
            kind: "review",
            chipColor: "var(--color-purple, #bb9af7)",
            urgency: 3,
            ts: t.file.stat?.mtime || 0,
            age: formatAge(t.file.stat?.mtime),
            text: truncate(detail, 100),
            actionLabel: "Open",
            actionHint: `Open ${t.path}`,
            action: () => app.workspace.openLinkText(t.path, "", false),
          });
        } else if (blockedOnMe) {
          items.push({
            id: `blocked:${t.path}`,
            kind: "blocked",
            chipColor: "var(--color-red, #f7768e)",
            urgency: 2,
            ts: t.file.stat?.mtime || 0,
            age: formatAge(t.file.stat?.mtime),
            text: truncate(`${t.title} - ${t.blocker}`, 100),
            actionLabel: "Open",
            actionHint: `Open ${t.path}`,
            action: () => app.workspace.openLinkText(t.path, "", false),
          });
        }
      }
      return items;
    };

    const collectDueTodos = async (today) => {
      const dailyFiles = W.dailyNotes().map((entry) => entry.file);

      const items = [];
      for (const f of dailyFiles) {
        const mtime = f.stat?.mtime ?? 0;
        const cached = todoScanCache.get(f.path);
        let todos;
        if (cached && cached.mtime === mtime) {
          todos = cached.todos;
        } else {
          todos = await W.todosOf(f);
          todoScanCache.set(f.path, { mtime, todos });
        }
        for (const t of todos) {
          if (!t.open) continue;
          const dueDate = t.scheduled || t.due;
          if (!dueDate || dueDate > today) continue;
          const overdueDays = daysBetween(dueDate, today);
          const ageLabel = overdueDays === 0 ? "today" : `${overdueDays}d late`;
          const ts = new Date(`${dueDate}T00:00:00`).getTime();
          items.push({
            id: `todo:${f.path}:${dueDate}:${simpleHash(t.cleanText)}`,
            kind: overdueDays > 0 ? "overdue" : "due",
            chipColor: "var(--color-yellow, #e0af68)",
            urgency: 1,
            ts,
            age: ageLabel,
            text: truncate(`${t.cleanText} (${f.basename})`, 100),
            actionLabel: "Open",
            actionHint: `Open ${f.path}`,
            action: () => app.workspace.openLinkText(f.path, "", false),
          });
        }
      }
      return items;
    };

    const collectCommentThreads = async () => {
      const skipPrefixes = W.map.skipFolders().map((s) => s + "/");
      const threads = [];

      for (const f of app.vault.getMarkdownFiles()) {
        if (f.basename === "AGENTS" || skipPrefixes.some((p) => f.path.startsWith(p))) continue;
        const mtime = f.stat?.mtime ?? 0;
        const cached = commentScanCache.get(f.path);
        let fileThreads;
        if (cached && cached.mtime === mtime) {
          fileThreads = cached.threads;
        } else {
          fileThreads = [];
          const content = await app.vault.cachedRead(f);
          if (content.includes("%%")) {
            const parsed = W.openCommentThreads(content);
            for (let i = 0; i < parsed.length; i++) {
              const th = parsed[i];
              if (th.messages.length < 2) continue;
              const last = th.messages[th.messages.length - 1];
              const hasHuman = th.messages.some((m) => !m.isAgent);
              if (hasHuman && last.isAgent) {
                fileThreads.push({ threadIdx: i, reply: W.plain(last.text) });
              }
            }
          }
          commentScanCache.set(f.path, { mtime, threads: fileThreads });
        }
        for (const th of fileThreads) {
          threads.push({
            file: f,
            threadIdx: th.threadIdx,
            mtime,
            reply: th.reply,
          });
        }
      }

      threads.sort((a, b) => b.mtime - a.mtime);
      return threads.slice(0, MAX_COMMENTS).map((t) => {
        const label = t.file.basename.replace(/^\(T\)\s*/, "");
        return {
          id: `comment:${t.file.path}:${t.threadIdx}`,
          kind: "comment",
          chipColor: "var(--color-blue, #7aa2f7)",
          urgency: 5,
          ts: t.mtime,
          age: formatAge(t.mtime),
          text: truncate(`${label}: ${t.reply}`, 100),
          actionLabel: "Open",
          actionHint: `Open ${t.file.path}`,
          action: () => app.workspace.openLinkText(t.file.path, "", false),
        };
      });
    };

    // --- Data load + stable rendering ---

    const fetchAll = async () => {
      const today = getToday();
      const notes = [];
      const [loadedState, agents, tasks, todos, comments] = await Promise.all([
        loadState(),
        collectAgents(notes),
        collectTasks(notes),
        collectDueTodos(today),
        collectCommentThreads(),
      ]);
      const items = [...agents, ...tasks, ...todos, ...comments].sort((a, b) => {
        if (a.urgency !== b.urgency) return a.urgency - b.urgency;
        return (b.ts || 0) - (a.ts || 0);
      });
      return { today, state: loadedState, items, notes };
    };

    const initial = await fetchAll();
    const sigNow = Date.now();
    const activeSnoozed = Object.entries(initial.state.snoozed)
      .filter(([, until]) => until > sigNow)
      .map(([k]) => k)
      .sort();
    const sig = [
      initial.today,
      MAX_VISIBLE,
      DRY_RUN,
      MAX_COMMENTS,
      initial.items.map((it) => [it.id, it.kind, it.text, it.age]),
      activeSnoozed,
      Object.keys(initial.state.dismissed).sort(),
      initial.notes,
    ];

    slot.commit(sig, () => {
      currentToday = initial.today;
      const card = W.card();
      card.style.padding = "10px 12px";
      card.style.gap = "8px";

      let allItems = initial.items;
      let lastNotes = initial.notes;
      let state = initial.state;
      let showAll = false;

      const renderList = () => {
        card.replaceChildren();
        W.map.warn(card);

        const now = Date.now();
        const visible = [];
        let hiddenCount = 0;
        for (const item of allItems) {
          if (isHidden(state, item.id, now)) hiddenCount += 1;
          else visible.push(item);
        }

        const header = W.el("div", "display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;");
        const left = W.el("div", "display: flex; align-items: baseline; gap: 8px;");
        const countText = visible.length === 0 ? "All clear" : `${visible.length} need you`;
        const countColor = visible.length === 0 ? "var(--color-green, #9ece6a)" : "var(--text-normal)";
        left.appendChild(W.el("span", `font-size: 0.88em; font-weight: 600; color: ${countColor};`, countText));
        if (input?.today) {
          left.appendChild(W.el("span", "font-size: 0.74em; color: var(--text-faint);", `as of ${currentToday}`));
        }
        header.appendChild(left);

        const controls = W.el("div", "display: flex; align-items: center; gap: 6px;");
        if (hiddenCount > 0) {
          const resetBtn = W.el(
            "span",
            "font-size: 0.74em; color: var(--text-muted); cursor: pointer; padding: 2px 7px; border: 1px solid var(--background-modifier-border); border-radius: 4px;",
            `Restore ${hiddenCount}`
          );
          resetBtn.setAttribute("role", "button");
          resetBtn.title = "Clear snoozed and dismissed items";
          resetBtn.addEventListener("click", async () => {
            state = { snoozed: {}, dismissed: {} };
            await saveState(state);
            renderList();
          });
          controls.appendChild(resetBtn);
        }

        const refreshBtn = W.el(
          "span",
          "font-size: 0.74em; color: var(--text-faint); cursor: pointer; padding: 2px 7px; border: 1px solid var(--background-modifier-border); border-radius: 4px;",
          "Refresh"
        );
        refreshBtn.setAttribute("role", "button");
        refreshBtn.addEventListener("click", () => loadAndRender());
        controls.appendChild(refreshBtn);
        header.appendChild(controls);
        card.appendChild(header);

        if (visible.length === 0) {
          const empty = W.el(
            "div",
            "padding: 10px; border-radius: 6px; background: var(--background-primary); border: 1px dashed var(--background-modifier-border); font-size: 0.82em; color: var(--text-muted); text-align: center;",
            hiddenCount > 0
              ? `All clear. ${hiddenCount} item${hiddenCount === 1 ? "" : "s"} snoozed or dismissed.`
              : "All clear. No waiting agents, blockers, due todos, or unread replies."
          );
          empty.setAttribute("data-widget-row", "1");
          card.appendChild(empty);
        } else {
          const shown = showAll ? visible : visible.slice(0, MAX_VISIBLE);
          const overflow = visible.slice(MAX_VISIBLE);
          const list = W.el("div", "display: flex; flex-direction: column; gap: 4px;");

          for (const item of shown) {
            const row = W.el(
              "div",
              "display: flex; align-items: center; gap: 7px; padding: 5px 8px; border-radius: 6px; background: var(--background-primary); border: 1px solid var(--background-modifier-border); font-size: 0.82em; min-width: 0;"
            );
            row.setAttribute("data-widget-row", "1");

            row.appendChild(
              W.el(
                "span",
                `flex-shrink: 0; font-size: 0.76em; font-weight: 600; padding: 1px 6px; border-radius: 999px; border: 1px solid ${item.chipColor}; color: ${item.chipColor}; text-transform: lowercase;`,
                item.kind
              )
            );

            const textEl = W.el(
              "span",
              "flex: 1 1 auto; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: var(--text-normal);",
              item.text
            );
            textEl.title = item.text;
            row.appendChild(textEl);

            if (item.age) {
              row.appendChild(W.el("span", "flex-shrink: 0; font-size: 0.84em; color: var(--text-faint); font-variant-numeric: tabular-nums;", item.age));
            }

            const snoozeBtn = (label, titleText, fn) => {
              const b = W.el("span", "flex-shrink: 0; font-size: 0.76em; color: var(--text-faint); cursor: pointer; padding: 1px 4px; border-radius: 4px;", label);
              b.setAttribute("role", "button");
              b.title = titleText;
              b.addEventListener("mouseenter", () => (b.style.background = "var(--background-modifier-hover)"));
              b.addEventListener("mouseleave", () => (b.style.background = "transparent"));
              b.addEventListener("click", (ev) => {
                ev.stopPropagation();
                fn();
              });
              return b;
            };

            row.appendChild(
              snoozeBtn("1h", "Snooze for 1 hour", async () => {
                state.snoozed[item.id] = Date.now() + 3600000;
                await saveState(state);
                renderList();
              })
            );
            row.appendChild(
              snoozeBtn("tmrw", "Snooze until tomorrow morning", async () => {
                state.snoozed[item.id] = tomorrowMorningMs();
                await saveState(state);
                renderList();
              })
            );
            row.appendChild(
              snoozeBtn("x", "Dismiss", async () => {
                state.dismissed[item.id] = Date.now();
                await saveState(state);
                renderList();
              })
            );

            const actBtn = W.el(
              "span",
              "flex-shrink: 0; font-size: 0.8em; font-weight: 500; padding: 2px 8px; border-radius: 5px; cursor: pointer; background: var(--interactive-accent); color: var(--text-on-accent);",
              item.actionLabel
            );
            actBtn.setAttribute("role", "button");
            actBtn.title = item.actionHint;
            actBtn.addEventListener("mouseenter", () => (actBtn.style.background = "var(--interactive-accent-hover)"));
            actBtn.addEventListener("mouseleave", () => (actBtn.style.background = "var(--interactive-accent)"));
            actBtn.addEventListener("click", (ev) => {
              ev.stopPropagation();
              item.action();
            });
            row.appendChild(actBtn);
            list.appendChild(row);
          }
          card.appendChild(list);

          if (overflow.length > 0) {
            const counts = new Map();
            for (const item of overflow) counts.set(item.kind, (counts.get(item.kind) || 0) + 1);
            const summary = [...counts.entries()].map(([k, n]) => `${n} ${k}`).join(", ");
            const moreRow = W.el("div", "display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 0.76em; color: var(--text-muted); padding: 2px 2px 0;");
            moreRow.appendChild(
              W.el("span", "", showAll ? `Showing all ${visible.length} items.` : `${overflow.length} more: ${summary}`)
            );
            const toggle = W.el(
              "span",
              "color: var(--text-accent); cursor: pointer; user-select: none;",
              showAll ? "Show fewer" : `Show all (${visible.length})`
            );
            toggle.setAttribute("role", "button");
            toggle.addEventListener("click", () => {
              showAll = !showAll;
              renderList();
            });
            moreRow.appendChild(toggle);
            card.appendChild(moreRow);
          }
        }

        card.appendChild(
          W.el(
            "div",
            "font-size: 0.72em; color: var(--text-faint);",
            "Focus switches to Herdr. Open opens the note. Snooze and dismiss save to widget state."
          )
        );

        if (lastNotes.length) {
          card.appendChild(W.message(lastNotes.join(" "), "muted"));
        }
      };

      let loadSeq = 0;

      const loadAndRender = async () => {
        const seq = ++loadSeq;
        const data = await fetchAll();
        if (seq !== loadSeq) return;
        currentToday = data.today;
        state = data.state;
        allItems = data.items;
        lastNotes = data.notes;
        renderList();
      };

      renderList();
      return card;
    });
  },
};
