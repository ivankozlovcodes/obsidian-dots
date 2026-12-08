"use strict";

const VIEW_TYPE_MEETING_PREP = "ik-widgets-meeting-prep";

const STATUS_PALETTE = [
  "var(--color-yellow, #e0af68)",
  "var(--color-blue, #7aa2f7)",
  "var(--color-orange, #ff9e64)",
  "var(--color-red, #f7768e)",
  "var(--color-green, #9ece6a)",
];

function normalizePerson(raw, peopleDir, escRe) {
  if (!raw) return null;
  let s = String(raw).trim();
  s = s.replace(/^\[\[/, "").replace(/\]\]$/, "").split("|")[0].trim();
  if (peopleDir) s = s.replace(new RegExp(`^${escRe(peopleDir)}/`, "i"), "");
  if (s.includes("/")) s = s.split("/").pop();
  s = s.replace(/\.md$/i, "").replace(/^@|@$/g, "").trim();
  return s ? s.toLowerCase() : null;
}

function inferTargetFromPath(plugin, hostPath) {
  if (!hostPath) return { person: null, project: null };
  const { lib } = plugin;
  const peopleKind = lib.kind("people");
  const projectsKind = lib.kind("projects");
  const peopleDir = peopleKind.folder();
  const projectRoots = projectsKind.folders();

  if (peopleKind.ok && peopleKind.has(hostPath)) {
    return { person: normalizePerson(hostPath, peopleDir, lib.escRe), project: null };
  }
  if (peopleDir && hostPath.startsWith(`${peopleDir}/`)) {
    return { person: normalizePerson(hostPath, peopleDir, lib.escRe), project: null };
  }
  for (const root of projectRoots) {
    const prefix = `${root}/`;
    if (hostPath.startsWith(prefix)) {
      const slug = hostPath.slice(prefix.length).split("/")[0];
      if (slug) return { person: null, project: slug };
    }
  }
  return { person: null, project: null };
}

function checkMissingSettings(plugin) {
  const s = plugin.settings;
  const missing = [];
  const requiredKinds = [
    ["tasks", "Tasks base"],
    ["projects", "Projects base"],
    ["people", "People base"],
    ["areas", "Areas base"],
    ["daily", "Daily notes base"],
    ["meetings", "Meetings base"],
    ["chats", "Chats base"],
  ];
  for (const [k, label] of requiredKinds) {
    if (!s.kinds?.[k]) missing.push(label);
  }
  return missing;
}

async function computeMeetingPrep(plugin, opts = {}) {
  const { app, lib, settings } = plugin;
  const maxMeetings = Math.max(1, Number(opts.maxMeetings ?? 3) || 3);
  const hostPath = opts.hostPath || "";

  const missingSettings = checkMissingSettings(plugin);
  const peopleKind = lib.kind("people");
  const projectsKind = lib.kind("projects");
  const meetingsKind = lib.kind("meetings");
  const chatsKind = lib.kind("chats");
  const dailyKind = lib.kind("daily");
  const areasKind = lib.kind("areas");

  const kindErrors = [peopleKind, projectsKind, meetingsKind, chatsKind, dailyKind, areasKind]
    .filter((k) => !k.ok && !k.missing && k.error)
    .map((k) => k.error);

  const peopleDir = peopleKind.folder();
  const projectsDir = projectsKind.folder();
  const projectRoots = projectsKind.folders();
  const dailyDir = dailyKind.folder();
  const areasDir = areasKind.folder();
  const scratchpadPath = settings.scratchpad || "";
  const skipFolders = lib.skipFolders();
  const statuses = lib.statuses();
  const fmAliases = settings.properties?.aliases || "";
  const fmUpdated = settings.properties?.updated || "";

  let PERSON = opts.person ? normalizePerson(opts.person, peopleDir, lib.escRe) : null;
  let PROJECT = opts.project ? String(opts.project).trim() : null;

  if (!PERSON && !PROJECT && hostPath) {
    const inferred = inferTargetFromPath(plugin, hostPath);
    PERSON = inferred.person;
    PROJECT = inferred.project;
  }

  if (!PERSON && !PROJECT) {
    if (missingSettings.length > 0) {
      return {
        mode: "missing-settings",
        missingSettings,
        signature: lib.stableJson(["missing-settings", missingSettings]),
      };
    }
    return {
      mode: "empty",
      peopleDir,
      projectsDir,
      isSidebar: Boolean(opts.isSidebar),
      signature: lib.stableJson(["empty", peopleDir, projectsDir, Boolean(opts.isSidebar)]),
    };
  }

  if (missingSettings.length > 0 && !peopleKind.ok && !projectsKind.ok) {
    return {
      mode: "missing-settings",
      missingSettings,
      signature: lib.stableJson(["missing-settings", missingSettings, PERSON || "", PROJECT || ""]),
    };
  }

  const allFiles = app.vault.getMarkdownFiles();
  let targetTitle = PERSON ? `${PERSON}@` : PROJECT;
  let targetFile = null;
  const matchTokens = new Set();

  if (PERSON) {
    matchTokens.add(PERSON);
    const personFiles = peopleKind.files();
    const personFile =
      personFiles.find((f) => f.basename.toLowerCase() === PERSON) ||
      personFiles.find((f) => f.basename.replace(/@$/, "").toLowerCase() === PERSON) ||
      null;
    if (personFile) {
      targetFile = personFile;
      const fm = app.metadataCache.getFileCache(personFile)?.frontmatter ?? {};
      const rawAliases = fmAliases ? fm[fmAliases] : undefined;
      const aliases = Array.isArray(rawAliases) ? rawAliases : rawAliases ? [rawAliases] : [];
      for (const a of aliases) {
        if (String(a).trim().length >= 3) matchTokens.add(String(a).trim().toLowerCase());
      }
      try {
        const body = await app.vault.cachedRead(personFile);
        const stripped = body.replace(/^---[\s\S]*?---\s*/, "").replace(/```[\s\S]*?```/g, "").trim();
        const firstLine =
          stripped
            .split(/\r?\n/)
            .find((l) => l.trim() && !l.trim().startsWith("#")) || "";
        const nameMatch = firstLine.trim().match(/^([A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+)+)\s*\(/);
        if (nameMatch) {
          targetTitle = `${nameMatch[1]} (${PERSON}@)`;
          matchTokens.add(nameMatch[1].toLowerCase());
        }
      } catch {
        // Keep fallback targetTitle.
      }
    }
  } else if (PROJECT) {
    matchTokens.add(PROJECT.toLowerCase());
    const pLower = PROJECT.toLowerCase();
    const cockpit = projectsKind.files().find((f) => f.basename.toLowerCase() === pLower) || null;
    if (cockpit) {
      targetFile = cockpit;
      const fm = app.metadataCache.getFileCache(cockpit)?.frontmatter ?? {};
      const rawAliases = fmAliases ? fm[fmAliases] : undefined;
      const aliases = Array.isArray(rawAliases) ? rawAliases : rawAliases ? [rawAliases] : [];
      if (aliases.length) targetTitle = String(aliases[0]);
      for (const a of aliases) {
        if (String(a).trim().length >= 3) matchTokens.add(String(a).trim().toLowerCase());
      }
    }
  }

  const tokenRegexes = [...matchTokens].map(
    (t) => new RegExp(`(^|[^a-z0-9_])${lib.escRe(t)}([^a-z0-9_]|$)`, "i")
  );
  const textMentionsTarget = (str) => {
    if (!str) return false;
    const s = String(str);
    if (PERSON && lib.personRefs(s).includes(PERSON)) return true;
    return tokenRegexes.some((re) => re.test(s));
  };

  const linksMentionTarget = (file) => {
    const links = app.metadataCache.getFileCache(file)?.links ?? [];
    for (const l of links) {
      const raw = (l.link || "").toLowerCase();
      const disp = (l.displayText || "").toLowerCase();
      if (PERSON) {
        if (
          lib.personRefs(`[[${l.link}]]`).includes(PERSON) ||
          (peopleDir && (raw === `${peopleDir.toLowerCase()}/${PERSON}` || raw === `${peopleDir.toLowerCase()}/${PERSON}@`)) ||
          raw === PERSON ||
          raw === `${PERSON}@`
        ) {
          return true;
        }
      }
      if (PROJECT) {
        const pLower = PROJECT.toLowerCase();
        if (raw.endsWith(`/${pLower}`) || raw.includes(`/${pLower}/`) || raw === pLower || disp === pLower) return true;
      }
    }
    return false;
  };

  // 1. Tasks in scope
  const statusKeyAt = (idx) => String(statuses[idx] || "").toLowerCase();
  const blockedKey = statusKeyAt(3);
  const inProgKey = statusKeyAt(2);
  const todoKey = statusKeyAt(1);
  const backlogKey = statusKeyAt(0);
  const statusOrder = { [blockedKey]: 0, [inProgKey]: 1, [todoKey]: 2, [backlogKey]: 3 };
  const statusColorOf = (statusKey) => {
    const idx = statuses.findIndex((s) => String(s).toLowerCase() === statusKey);
    return idx >= 0 && STATUS_PALETTE[idx] ? STATUS_PALETTE[idx] : "var(--text-muted)";
  };

  const scope = await lib.tasksInScope({ base: opts.base });
  const relevantTasks = [];
  const scopeTaskPaths = new Set();
  const closedTaskPaths = new Set();

  if (scope.ok) {
    for (const f of scope.files) {
      scopeTaskPaths.add(f.path);
      const info = lib.taskInfo(f);
      if (!info.isOpen) {
        closedTaskPaths.add(info.path);
        continue;
      }
      if (PROJECT) {
        const pLower = PROJECT.toLowerCase();
        if (info.project.toLowerCase() === pLower) {
          relevantTasks.push({ info, waitingOn: Boolean(info.blocker) });
        }
      } else if (PERSON) {
        const waitingOn = info.waitsOn.people.includes(PERSON) || textMentionsTarget(info.rawBlocker);
        const bodyMatch = !waitingOn && linksMentionTarget(info.file);
        if (waitingOn || bodyMatch) {
          relevantTasks.push({ info, waitingOn });
        }
      }
    }
  }

  relevantTasks.sort((a, b) => {
    if (Boolean(b.waitingOn) !== Boolean(a.waitingOn)) return b.waitingOn ? 1 : -1;
    const sa = statusOrder[a.info.statusKey] ?? 9;
    const sb = statusOrder[b.info.statusKey] ?? 9;
    if (sa !== sb) return sa - sb;
    return a.info.title.localeCompare(b.info.title);
  });

  // 2. Open inline todos
  const inSkippedFolder = (filePath) =>
    skipFolders.some((dir) => filePath === dir || filePath.startsWith(`${dir}/`));

  const activeRoots = [dailyDir, areasDir, ...projectRoots].filter(Boolean);
  const todoCandidateFiles = allFiles.filter((f) => {
    if (closedTaskPaths.has(f.path) || inSkippedFolder(f.path)) return false;
    if (!(scratchpadPath && f.path === scratchpadPath) && !activeRoots.some((r) => f.path.startsWith(`${r}/`))) {
      return false;
    }
    const cache = app.metadataCache.getFileCache(f);
    if (cache && (!Array.isArray(cache.listItems) || !cache.listItems.some((li) => li.task === " "))) {
      return false;
    }
    return true;
  });

  const openTodos = [];
  await Promise.all(
    todoCandidateFiles.map(async (f) => {
      const fileInProject =
        Boolean(PROJECT) && projectRoots.some((r) => f.path.startsWith(`${r}/${PROJECT}/`));
      const dateMatch = f.basename.match(/^(\d{4}-\d{2}-\d{2})$/);
      const todos = await lib.todosOf(f);
      for (const t of todos) {
        if (!t.open) continue;
        const raw = t.text.trim();
        if (!raw) continue;
        if (textMentionsTarget(raw) || (fileInProject && !scopeTaskPaths.has(f.path))) {
          openTodos.push({
            file: f,
            date: dateMatch ? dateMatch[1] : "",
            text: t.cleanText || lib.plain(raw),
          });
        }
      }
    })
  );
  openTodos.sort(
    (a, b) =>
      (b.date || "0000").localeCompare(a.date || "0000") ||
      a.file.path.localeCompare(b.file.path) ||
      a.text.localeCompare(b.text)
  );

  // 3. Recent meetings, chats, and daily-note mentions
  const meetingEntries = [];
  const firstSummaryLine = (markdown) => {
    const body = String(markdown || "")
      .replace(/^---[\s\S]*?---\s*/, "")
      .replace(/```[\s\S]*?```/g, "");
    for (const raw of body.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith("#") || line.startsWith("|")) continue;
      const cleaned = lib.plain(line.replace(/^[-*]\s+/, ""));
      if (cleaned.length >= 12) return cleaned.length > 150 ? cleaned.slice(0, 147) + "..." : cleaned;
    }
    return "";
  };

  const meetingCandidates = [...meetingsKind.files(), ...chatsKind.files()].filter(
    (f) => linksMentionTarget(f) || textMentionsTarget(f.basename)
  );

  const dailyAll = lib
    .dailyNotes()
    .map((e) => e.file)
    .sort((a, b) => b.basename.localeCompare(a.basename));
  const dailyLinked = new Set(dailyAll.filter((f) => linksMentionTarget(f)));
  const dailyCandidates = dailyAll.filter((f, idx) => dailyLinked.has(f) || idx < 10);

  await Promise.all([
    ...meetingCandidates.map(async (f) => {
      let content = "";
      try {
        content = await app.vault.cachedRead(f);
      } catch {
        content = "";
      }
      const dm = f.basename.match(/^(\d{4}-\d{2}-\d{2})/);
      const fm = app.metadataCache.getFileCache(f)?.frontmatter ?? {};
      const date = dm ? dm[1] : fmUpdated ? String(fm[fmUpdated] ?? "") : "";
      meetingEntries.push({
        date,
        kind: chatsKind.has(f) ? "chat" : "meeting",
        file: f,
        title: f.basename.replace(/^\d{4}-\d{2}-\d{2}-/, "").replace(/-/g, " "),
        summary: firstSummaryLine(content),
      });
    }),
    ...dailyCandidates.map(async (f) => {
      let content = "";
      try {
        content = await app.vault.cachedRead(f);
      } catch {
        content = "";
      }
      for (const raw of content.split(/\r?\n/)) {
        const line = raw.trim();
        if (!line || line.startsWith("#") || line.startsWith("```")) continue;
        if (!textMentionsTarget(line)) continue;
        if (/^-\s*\[\s\]\s+/.test(line)) continue;
        const cleaned = lib.plain(line.replace(/^-\s*\[[xX\-]\]\s+/, "").replace(/^[-*]\s+/, ""));
        if (cleaned.length < 8) continue;
        meetingEntries.push({
          date: f.basename,
          kind: "daily",
          file: f,
          title: f.basename,
          summary: cleaned.length > 150 ? cleaned.slice(0, 147) + "..." : cleaned,
        });
        break;
      }
    }),
  ]);

  meetingEntries.sort(
    (a, b) =>
      (b.date || "").localeCompare(a.date || "") ||
      a.file.path.localeCompare(b.file.path) ||
      a.kind.localeCompare(b.kind)
  );
  const recentMeetings = meetingEntries.slice(0, maxMeetings);

  // 4. Talking points
  const talkingPoints = [];
  for (const { info } of relevantTasks) {
    if (info.blocker) {
      talkingPoints.push({
        tag: "Blocker",
        color: "var(--color-red, #f7768e)",
        text: `${info.title} \u2014 ${info.blocker}`,
        file: info.file,
      });
    }
  }
  for (const td of openTodos.slice(0, 3)) {
    talkingPoints.push({
      tag: "Todo",
      color: "var(--color-blue, #7aa2f7)",
      text: td.text,
      file: td.file,
    });
  }
  for (const { info } of relevantTasks
    .filter(
      ({ info: x }) =>
        !x.blocker && ((inProgKey && x.statusKey === inProgKey) || (todoKey && x.statusKey === todoKey))
    )
    .slice(0, 2)) {
    talkingPoints.push({
      tag: info.status,
      color: statusColorOf(info.statusKey),
      text: `Check status on ${info.title}`,
      file: info.file,
    });
  }
  if (recentMeetings.length && talkingPoints.length < 5) {
    const m = recentMeetings[0];
    talkingPoints.push({
      tag: "Follow-up",
      color: "var(--text-muted)",
      text: `From ${m.date}: ${m.summary || m.title}`,
      file: m.file,
    });
  }

  const signature = lib.stableJson([
    "ready",
    PERSON || "",
    PROJECT || "",
    maxMeetings,
    targetTitle,
    targetFile?.path || "",
    missingSettings,
    kindErrors,
    scope.ok ? "" : scope.error,
    relevantTasks.map(({ info, waitingOn }) => [
      info.path,
      info.title,
      info.status,
      info.statusKey,
      info.blocker,
      waitingOn,
    ]),
    openTodos.map((td) => [td.file.path, td.date, td.text]),
    recentMeetings.map((m) => [m.date, m.kind, m.file.path, m.title, m.summary]),
    talkingPoints.map((tp) => [tp.tag, tp.text, tp.file.path]),
  ]);

  return {
    mode: "ready",
    person: PERSON,
    project: PROJECT,
    maxMeetings,
    targetTitle,
    targetFile,
    missingSettings,
    kindErrors,
    scope,
    relevantTasks,
    openTodos,
    recentMeetings,
    talkingPoints,
    statusColorOf,
    signature,
  };
}

function renderMeetingPrep(plugin, data) {
  const { lib } = plugin;

  if (data.mode === "missing-settings") {
    const box = lib.card("Meeting Prep");
    const label = data.missingSettings.length === 1 ? "Missing setting" : "Missing settings";
    box.appendChild(
      lib.message(`${label}: ${data.missingSettings.join(", ")}. Set it in Settings -> ik/widgets.`, "warn")
    );
    return box;
  }

  if (data.mode === "empty") {
    const box = lib.card("Meeting Prep");
    if (data.isSidebar) {
      box.appendChild(
        lib.message("Open a person or project note to see meeting prep, or run the Meeting prep command to pick one.")
      );
    } else {
      const hint =
        data.peopleDir && data.projectsDir
          ? `Add person: <handle> or project: <slug>, or place this block on a page under ${data.peopleDir}/ or ${data.projectsDir}/.`
          : "Add person: <handle> or project: <slug>, or place this block on a person or project page.";
      box.appendChild(lib.message(hint));
    }
    return box;
  }

  const card = lib.card();

  if (data.missingSettings.length > 0) {
    const label = data.missingSettings.length === 1 ? "Missing setting" : "Missing settings";
    card.appendChild(
      lib.message(`${label}: ${data.missingSettings.join(", ")}. Set it in Settings -> ik/widgets.`, "warn")
    );
  }
  if (Array.isArray(data.kindErrors) && data.kindErrors.length > 0) {
    for (const err of data.kindErrors) {
      card.appendChild(lib.message(err, "warn"));
    }
  }

  const header = lib.el("div", "ikw-mp-header");
  const leftHead = lib.el("div", "ikw-mp-head-left");
  leftHead.appendChild(lib.el("span", "ikw-mp-eyebrow", data.person ? "Meeting Prep" : "Project Prep"));
  if (data.targetFile) {
    leftHead.appendChild(lib.link(data.targetFile, data.targetTitle, "ikw-mp-title"));
  } else {
    leftHead.appendChild(lib.el("span", "ikw-mp-title", data.targetTitle));
  }
  header.appendChild(leftHead);

  const blockedCount = data.relevantTasks.filter(({ info }) => Boolean(info.blocker)).length;
  const statsText = [
    `${data.talkingPoints.length} talking point${data.talkingPoints.length === 1 ? "" : "s"}`,
    blockedCount ? `${blockedCount} blocked` : null,
    `${data.openTodos.length} todo${data.openTodos.length === 1 ? "" : "s"}`,
    `${data.recentMeetings.length} recent`,
  ]
    .filter(Boolean)
    .join(" \u00B7 ");
  header.appendChild(lib.el("span", "ikw-mp-stats", statsText));
  card.appendChild(header);

  const section = (label) => {
    const box = lib.el("div", "ikw-mp-section");
    box.appendChild(lib.el("div", "ikw-mp-section-label", label));
    return box;
  };

  const makeSourceLink = (file, labelText) => {
    const a = lib.link(file, labelText || file.basename.replace(/^\(T\)\s*/, ""), "ikw-mp-source");
    a.title = file.path;
    return a;
  };

  // Talking points
  const tpSec = section("Talking points");
  if (data.talkingPoints.length === 0) {
    tpSec.appendChild(lib.message("No blockers, open todos, or recent notes found."));
  } else {
    for (const tp of data.talkingPoints) {
      const row = lib.el("div", "ikw-mp-row");
      row.setAttribute("data-widget-row", "1");
      const left = lib.el("div", "ikw-mp-row-left");
      const tag = lib.el("span", "ikw-mp-tag", tp.tag);
      tag.style.color = tp.color;
      left.appendChild(tag);
      left.appendChild(lib.el("span", "ikw-mp-text", tp.text));
      row.appendChild(left);
      row.appendChild(makeSourceLink(tp.file, "source"));
      tpSec.appendChild(row);
    }
  }
  card.appendChild(tpSec);

  // Tasks and blockers
  const taskSec = section(data.person ? "Tasks waiting on or mentioning them" : "Project tasks and blockers");
  if (!data.scope.ok) {
    taskSec.appendChild(lib.message(data.scope.error, "warn"));
  } else if (data.relevantTasks.length === 0) {
    taskSec.appendChild(lib.message("No open tasks in scope."));
  } else {
    for (const { info } of data.relevantTasks) {
      const row = lib.el("div", "ikw-mp-task-row");
      row.setAttribute("data-widget-row", "1");
      const top = lib.el("div", "ikw-mp-task-top");
      const dot = lib.el("span", "ikw-mp-dot");
      dot.style.background = data.statusColorOf(info.statusKey);
      top.appendChild(dot);
      top.appendChild(lib.link(info.file, info.title, "ikw-mp-task-link"));
      top.appendChild(lib.el("span", "ikw-mp-muted", info.status || "Open"));
      row.appendChild(top);
      if (info.blocker) {
        row.appendChild(lib.el("div", "ikw-mp-blocker", `Waiting on: ${info.blocker}`));
      }
      taskSec.appendChild(row);
    }
  }
  card.appendChild(taskSec);

  // Open todos
  const todoSec = section("Open todos");
  if (data.openTodos.length === 0) {
    todoSec.appendChild(lib.message("No open inline todos mentioning this target."));
  } else {
    for (const td of data.openTodos.slice(0, 6)) {
      const row = lib.el("div", "ikw-mp-row");
      row.setAttribute("data-widget-row", "1");
      const left = lib.el("div", "ikw-mp-row-left");
      if (td.date) {
        left.appendChild(lib.el("span", "ikw-mp-date", td.date));
      }
      left.appendChild(lib.el("span", "ikw-mp-text", td.text));
      row.appendChild(left);
      row.appendChild(makeSourceLink(td.file, td.date || td.file.basename.replace(/^\(T\)\s*/, "").slice(0, 24)));
      todoSec.appendChild(row);
    }
  }
  card.appendChild(todoSec);

  // Recent meetings and daily mentions
  const meetSec = section(`Last ${data.maxMeetings} meetings and daily mentions`);
  if (data.recentMeetings.length === 0) {
    meetSec.appendChild(lib.message("No meeting notes or daily-note mentions found."));
  } else {
    for (const m of data.recentMeetings) {
      const row = lib.el("div", "ikw-mp-meet-row");
      row.setAttribute("data-widget-row", "1");
      row.appendChild(lib.el("span", "ikw-mp-date", m.date || "undated"));
      row.appendChild(lib.link(m.file, m.kind === "daily" ? "daily note" : m.title, "ikw-mp-meet-link"));
      if (m.summary) {
        row.appendChild(lib.el("span", "ikw-mp-summary", m.summary));
      }
      meetSec.appendChild(row);
    }
  }
  card.appendChild(meetSec);

  return card;
}

function createMeetingPrepExtras(obsidian) {
  const { ItemView, FuzzySuggestModal, Notice } = obsidian;

  class TargetPickerModal extends FuzzySuggestModal {
    constructor(app, plugin, onChoose) {
      super(app);
      this.plugin = plugin;
      this.onChoose = onChoose;
      this.setPlaceholder("Pick a person or project for meeting prep...");
    }

    getItems() {
      const items = [];
      const peopleKind = this.plugin.lib.kind("people");
      const projectsKind = this.plugin.lib.kind("projects");
      const peopleDir = peopleKind.folder();
      const fmAliases = this.plugin.settings.properties?.aliases || "";

      if (peopleKind.ok) {
        for (const f of peopleKind.files()) {
          const handle = normalizePerson(f.path, peopleDir, this.plugin.lib.escRe);
          if (!handle) continue;
          const fm = this.app.metadataCache.getFileCache(f)?.frontmatter ?? {};
          const rawAliases = fmAliases ? fm[fmAliases] : undefined;
          const aliases = Array.isArray(rawAliases) ? rawAliases : rawAliases ? [rawAliases] : [];
          items.push({
            kind: "person",
            label: `${handle}@`,
            sublabel: aliases.length ? aliases.join(", ") : f.path,
            searchText: `${handle} ${aliases.join(" ")} ${f.basename}`,
            target: { person: handle, project: null },
          });
        }
      }
      if (projectsKind.ok) {
        for (const f of projectsKind.files()) {
          const slug = f.basename;
          const fm = this.app.metadataCache.getFileCache(f)?.frontmatter ?? {};
          const rawAliases = fmAliases ? fm[fmAliases] : undefined;
          const aliases = Array.isArray(rawAliases) ? rawAliases : rawAliases ? [rawAliases] : [];
          items.push({
            kind: "project",
            label: aliases.length ? String(aliases[0]) : slug,
            sublabel: slug,
            searchText: `${slug} ${aliases.join(" ")}`,
            target: { person: null, project: slug },
          });
        }
      }
      items.sort((a, b) => a.label.localeCompare(b.label));
      return items;
    }

    getItemText(item) {
      return `${item.label} ${item.searchText}`;
    }

    renderSuggestion(match, el) {
      const item = match.item;
      const row = el.createDiv("ikw-picker-row");
      const badge = row.createSpan("ikw-picker-badge");
      badge.textContent = item.kind === "person" ? "Person" : "Project";
      const labelEl = row.createSpan("ikw-picker-label");
      labelEl.textContent = item.label;
      if (item.sublabel && item.sublabel !== item.label) {
        const subEl = row.createSpan("ikw-picker-sub");
        subEl.textContent = item.sublabel;
      }
    }

    onChooseItem(item) {
      if (typeof this.onChoose === "function") this.onChoose(item.target);
    }
  }

  class MeetingPrepView extends ItemView {
    constructor(leaf, plugin) {
      super(leaf);
      this.plugin = plugin;
      this.pinnedTarget = null;
      this.lastSignature = null;
      this.renderSeq = 0;
      this.unsubscribe = null;
    }

    getViewType() {
      return VIEW_TYPE_MEETING_PREP;
    }

    getDisplayText() {
      return "Meeting prep";
    }

    getIcon() {
      return "users";
    }

    async onOpen() {
      this.contentEl.empty();
      this.contentEl.addClass("ikw-sidebar-root");
      this.unsubscribe = this.plugin.onRefresh(() => this.refresh());
      this.registerEvent(
        this.app.workspace.on("file-open", (file) => {
          if (file) this.pinnedTarget = null;
          this.refresh();
        })
      );
      this.registerEvent(
        this.app.workspace.on("active-leaf-change", (leaf) => {
          if (leaf?.view === this) return;
          const activeFile = this.app.workspace.getActiveFile();
          if (activeFile) {
            const inferred = inferTargetFromPath(this.plugin, activeFile.path);
            if (inferred.person || inferred.project) {
              this.pinnedTarget = null;
            }
          }
          this.refresh();
        })
      );
      await this.refresh();
    }

    async onClose() {
      if (this.unsubscribe) {
        this.unsubscribe();
        this.unsubscribe = null;
      }
      this.lastSignature = null;
      this.contentEl.empty();
    }

    async setPinnedTarget(target) {
      this.pinnedTarget = target;
      await this.refresh(true);
    }

    async refresh(force = false) {
      const seq = ++this.renderSeq;
      const activeFile = this.app.workspace.getActiveFile();
      const opts = this.pinnedTarget
        ? { person: this.pinnedTarget.person, project: this.pinnedTarget.project, isSidebar: true }
        : { hostPath: activeFile?.path || "", isSidebar: true };

      const data = await computeMeetingPrep(this.plugin, opts);
      if (seq !== this.renderSeq) return;
      if (!force && data.signature === this.lastSignature) return;
      this.lastSignature = data.signature;
      const node = renderMeetingPrep(this.plugin, data);
      this.contentEl.replaceChildren(node);
    }
  }

  async function revealMeetingPrepView(plugin, target) {
    const { workspace } = plugin.app;
    let leaf = workspace.getLeavesOfType(VIEW_TYPE_MEETING_PREP)[0];
    if (!leaf) {
      leaf = workspace.getRightLeaf(false);
      await leaf.setViewState({ type: VIEW_TYPE_MEETING_PREP, active: true });
    }
    workspace.revealLeaf(leaf);
    if (leaf.view instanceof MeetingPrepView) {
      if (target) await leaf.view.setPinnedTarget(target);
      else await leaf.view.refresh(true);
    }
    return leaf;
  }

  async function runMeetingPrepCommand(plugin) {
    const activeFile = plugin.app.workspace.getActiveFile();
    if (activeFile) {
      const inferred = inferTargetFromPath(plugin, activeFile.path);
      if (inferred.person || inferred.project) {
        await revealMeetingPrepView(plugin, null);
        return;
      }
    }
    const peopleKind = plugin.lib.kind("people");
    const projectsKind = plugin.lib.kind("projects");
    if (!peopleKind.ok && !projectsKind.ok) {
      new Notice("Set People base or Projects base in Settings -> ik/widgets first.");
      await revealMeetingPrepView(plugin, null);
      return;
    }
    new TargetPickerModal(plugin.app, plugin, (target) => {
      revealMeetingPrepView(plugin, target);
    }).open();
  }

  return {
    VIEW_TYPE_MEETING_PREP,
    TargetPickerModal,
    MeetingPrepView,
    revealMeetingPrepView,
    runMeetingPrepCommand,
  };
}

module.exports = {
  id: "meeting-prep",
  title: "Meeting Prep",
  options: ["person", "project", "maxMeetings", "base"],
  sample: {
    kind: "people",
    input: {},
  },
  async render(ctx) {
    const { plugin, W, dv, input, sourcePath } = ctx;
    const slot = W.stable(dv, "meeting-prep", input);
    const data = await computeMeetingPrep(plugin, {
      person: input.person,
      project: input.project,
      maxMeetings: input.maxMeetings,
      base: input.base,
      hostPath: sourcePath,
      isSidebar: false,
    });
    slot.commit(data.signature, () => renderMeetingPrep(plugin, data));
  },
  createMeetingPrepExtras,
};
