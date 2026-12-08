"use strict";

const fs = require("fs");
const path = require("path");
const { normRel } = require("./lib.js");

const KIND_DEFS = [
  { key: "tasks", label: "Tasks", desc: "Base that lists active task notes." },
  { key: "projects", label: "Projects", desc: "Base that lists project notes." },
  { key: "people", label: "People", desc: "Base that lists person pages." },
  { key: "areas", label: "Areas", desc: "Base that lists area notes." },
  { key: "daily", label: "Daily notes", desc: "Base that lists dated daily notes." },
  { key: "meetings", label: "Meetings", desc: "Base that lists meeting summary pages." },
  { key: "chats", label: "Chats", desc: "Base that lists chat thread summaries." },
  { key: "issues", label: "Issues", desc: "Base that lists tracked issue notes." },
  { key: "wiki", label: "Wiki pages", desc: "Base that lists compiled wiki pages." },
  { key: "skills", label: "Skills", desc: "Base that lists vault skill notes." },
  { key: "inbox", label: "Inbox notes", desc: "Base that lists inbox notes waiting for triage." },
  { key: "resources", label: "Resources", desc: "Base that lists reference and source notes." },
];

const TEMPLATE_DEFS = [
  { key: "task", label: "Task template", desc: "Template used when creating a new task note." },
  { key: "project", label: "Project template", desc: "Template used when creating a new project note." },
  { key: "area", label: "Area template", desc: "Template used when creating a new area note." },
  { key: "resource", label: "Resource template", desc: "Template used when creating a new resource note." },
  { key: "issue", label: "Issue template", desc: "Template used when creating a new issue note." },
  { key: "daily", label: "Daily template", desc: "Template used for daily notes and daily section headings." },
];

const DAILY_SECTION_DEFS = [
  { key: "todo", label: "Todo heading", desc: "Heading in the daily template for today's checklist." },
  {
    key: "notes",
    label: "Notes heading",
    desc: "Heading in the daily note where wrap-up notes are written.",
    allowCustom: true,
  },
  { key: "ai", label: "AI heading", desc: "Heading in the daily template for messages from agents." },
];

const TASK_SECTION_DEFS = [
  { key: "goal", label: "Goal", desc: "Heading in the task template for the task goal." },
  { key: "waitingOn", label: "Waiting on", desc: "Heading in the task template for blockers and waiting details." },
  { key: "nextSteps", label: "Next steps", desc: "Heading in the task template for upcoming actions." },
  { key: "result", label: "Result", desc: "Heading in the task template for outcomes and proof links." },
  { key: "context", label: "Context", desc: "Heading in the task template for background links." },
];

const PROPERTY_DEFS = [
  { key: "status", label: "Status", desc: "Property holding a task or project status." },
  { key: "priority", label: "Priority", desc: "Property holding a task priority." },
  { key: "blocker", label: "Blocker", desc: "Property saying who or what blocks a task." },
  { key: "project", label: "Project", desc: "Property linking a task or issue to its project." },
  { key: "created", label: "Created", desc: "Property recording when a note was created." },
  { key: "completed", label: "Completed", desc: "Property marking a task completion date." },
  { key: "completedAt", label: "Completed at", desc: "Property recording a task completion timestamp." },
  { key: "handedInBy", label: "Handed in by", desc: "Property recording who submitted a task for review." },
  { key: "reviewedBy", label: "Reviewed by", desc: "Property recording who reviewed a task." },
  { key: "area", label: "Area", desc: "Property linking a project to its parent area." },
  { key: "type", label: "Type", desc: "Property identifying what kind of note a file is." },
  { key: "description", label: "Description", desc: "Property holding a one-line summary of a note." },
  { key: "source", label: "Source", desc: "Property recording where an issue came from." },
  { key: "sources", label: "Sources", desc: "Property listing source notes or links backing a wiki page." },
  { key: "aliases", label: "Aliases", desc: "Property holding alternate names on a note." },
  { key: "updated", label: "Updated", desc: "Property recording when a wiki page was last refreshed." },
];

function createEmptySettings() {
  return {
    kinds: {
      tasks: "",
      projects: "",
      people: "",
      areas: "",
      daily: "",
      meetings: "",
      chats: "",
      issues: "",
      wiki: "",
      skills: "",
      inbox: "",
      resources: "",
    },
    templates: {
      task: "",
      project: "",
      area: "",
      resource: "",
      issue: "",
      daily: "",
    },
    scratchpad: "",
    daily: {
      home: "",
      sections: {
        todo: "",
        notes: "",
        ai: "",
      },
    },
    wiki: {
      log: "",
      index: "",
    },
    taskSections: {
      goal: "",
      waitingOn: "",
      nextSteps: "",
      result: "",
      context: "",
    },
    priorities: [],
    folders: {
      archive: [],
      skip: [],
    },
    owner: {
      username: "",
      words: [],
    },
    properties: {
      status: "",
      priority: "",
      blocker: "",
      project: "",
      created: "",
      completed: "",
      completedAt: "",
      handedInBy: "",
      reviewedBy: "",
      area: "",
      type: "",
      description: "",
      source: "",
      sources: "",
      aliases: "",
      updated: "",
    },
  };
}

const CORE_TOP_KEYS = new Set([
  "kinds",
  "templates",
  "scratchpad",
  "daily",
  "wiki",
  "taskSections",
  "priorities",
  "folders",
  "owner",
  "properties",
]);

function normalizeSettings(raw, extraSections = []) {
  const base = createEmptySettings();
  if (raw && typeof raw === "object") {
    for (const [k, v] of Object.entries(raw)) {
      if (!CORE_TOP_KEYS.has(k) && k !== "__proto__" && k !== "constructor" && k !== "prototype") {
        try {
          base[k] = JSON.parse(JSON.stringify(v));
        } catch {
          // Ignore non-serializable values.
        }
      }
    }
    if (raw.kinds && typeof raw.kinds === "object") {
      for (const [k, v] of Object.entries(raw.kinds)) {
        if (k === "__proto__" || k === "constructor" || k === "prototype") continue;
        if (typeof v === "string") base.kinds[k] = normRel(v);
      }
    }
    if (raw.templates && typeof raw.templates === "object") {
      for (const def of TEMPLATE_DEFS) {
        if (typeof raw.templates[def.key] === "string") base.templates[def.key] = normRel(raw.templates[def.key]);
      }
    }
    if (typeof raw.scratchpad === "string") base.scratchpad = normRel(raw.scratchpad);
    if (raw.daily && typeof raw.daily === "object") {
      if (typeof raw.daily.home === "string") base.daily.home = normRel(raw.daily.home);
      if (raw.daily.sections && typeof raw.daily.sections === "object") {
        for (const def of DAILY_SECTION_DEFS) {
          if (typeof raw.daily.sections[def.key] === "string") {
            base.daily.sections[def.key] = raw.daily.sections[def.key].trim();
          }
        }
      }
    }
    if (raw.wiki && typeof raw.wiki === "object") {
      if (typeof raw.wiki.log === "string") base.wiki.log = normRel(raw.wiki.log);
      if (typeof raw.wiki.index === "string") base.wiki.index = normRel(raw.wiki.index);
    }
    if (raw.taskSections && typeof raw.taskSections === "object") {
      for (const def of TASK_SECTION_DEFS) {
        if (typeof raw.taskSections[def.key] === "string") base.taskSections[def.key] = raw.taskSections[def.key].trim();
      }
    }
    if (Array.isArray(raw.priorities)) {
      base.priorities = raw.priorities.filter((x) => typeof x === "string").map((x) => x.trim()).filter(Boolean);
    }
    if (raw.folders && typeof raw.folders === "object") {
      if (Array.isArray(raw.folders.archive)) {
        base.folders.archive = raw.folders.archive.filter((x) => typeof x === "string").map((x) => normRel(x)).filter(Boolean);
      }
      if (Array.isArray(raw.folders.skip)) {
        base.folders.skip = raw.folders.skip.filter((x) => typeof x === "string").map((x) => normRel(x)).filter(Boolean);
      }
    }
    if (raw.owner && typeof raw.owner === "object") {
      if (typeof raw.owner.username === "string") base.owner.username = raw.owner.username.trim();
      if (Array.isArray(raw.owner.words)) {
        base.owner.words = raw.owner.words.filter((x) => typeof x === "string").map((x) => x.trim()).filter(Boolean);
      }
    }
    if (raw.properties && typeof raw.properties === "object") {
      for (const [k, v] of Object.entries(raw.properties)) {
        if (k === "__proto__" || k === "constructor" || k === "prototype") continue;
        if (typeof v === "string") base.properties[k] = v.trim();
      }
    }
  }
  for (const sec of extraSections || []) {
    if (typeof sec?.normalize === "function") {
      sec.normalize(raw || {}, base);
    }
  }
  return base;
}

function rewritePath(stored, oldPath, newPath) {
  const clean = normRel(stored);
  const oldClean = normRel(oldPath);
  const newClean = normRel(newPath);
  if (!clean || !oldClean || !newClean || oldClean === newClean) return stored;
  if (clean === oldClean) return newClean;
  if (clean.startsWith(`${oldClean}/`)) {
    return `${newClean}${clean.slice(oldClean.length)}`;
  }
  return stored;
}

function applyRenameToSettings(settings, oldPath, newPath, extraSections = []) {
  let changed = false;
  const update = (cur) => {
    const next = rewritePath(cur, oldPath, newPath);
    if (next !== cur) changed = true;
    return next;
  };
  for (const key of Object.keys(settings.kinds || {})) {
    settings.kinds[key] = update(settings.kinds[key]);
  }
  for (const def of TEMPLATE_DEFS) {
    settings.templates[def.key] = update(settings.templates[def.key]);
  }
  settings.scratchpad = update(settings.scratchpad);
  if (settings.daily) settings.daily.home = update(settings.daily.home);
  if (settings.wiki) {
    settings.wiki.log = update(settings.wiki.log);
    settings.wiki.index = update(settings.wiki.index);
  }
  settings.folders.archive = settings.folders.archive.map(update);
  settings.folders.skip = settings.folders.skip.map(update);
  for (const sec of extraSections || []) {
    if (typeof sec?.applyRename === "function" && sec.applyRename(settings, oldPath, newPath, rewritePath)) {
      changed = true;
    }
  }
  return changed;
}

function parseWikilink(raw) {
  const s = String(raw ?? "").trim();
  const m = s.match(/^\[\[([^\]|#]+)(?:#([^\]|]*))?(?:\|[^\]]*)?\]\]$/);
  if (!m) return { isLink: false, target: s, subpath: "" };
  return { isLink: true, target: m[1].trim(), subpath: (m[2] || "").trim() };
}

function parentDir(filePath) {
  const clean = normRel(filePath);
  const idx = clean.lastIndexOf("/");
  return idx > 0 ? clean.slice(0, idx) : "";
}

function resolveLinkPath(app, raw, sourcePath) {
  const wl = parseWikilink(raw);
  const target = normRel(wl.target);
  if (!target) return "";
  const direct = app.vault.getAbstractFileByPath(target);
  if (direct && !Array.isArray(direct.children)) return direct.path;
  const withMd = app.vault.getAbstractFileByPath(`${target}.md`);
  if (withMd && !Array.isArray(withMd.children)) return withMd.path;
  const dest = app.metadataCache.getFirstLinkpathDest(target, sourcePath);
  if (dest) return dest.path;
  return "";
}

function getTemplateHeadings(app, templatePath) {
  const clean = normRel(templatePath);
  if (!clean) return [];
  const file = app.vault.getAbstractFileByPath(clean);
  if (!file || Array.isArray(file.children)) return [];
  const cached = app.metadataCache.getFileCache(file)?.headings;
  if (Array.isArray(cached) && cached.length) {
    return cached.map((h) => String(h.heading || "").trim()).filter(Boolean);
  }
  const base = app.vault.adapter?.basePath;
  if (!base) return [];
  try {
    const text = fs.readFileSync(path.join(base, clean), "utf8");
    const lines = text.split(/\r?\n/);
    const out = [];
    let start = 0;
    if (lines.length && /^---[ \t]*$/.test(lines[0])) {
      for (let i = 1; i < lines.length; i++) {
        if (/^---[ \t]*$/.test(lines[i])) {
          start = i + 1;
          break;
        }
      }
    }
    let inFence = false;
    for (let i = start; i < lines.length; i++) {
      if (/^\s*(?:>\s*)*(```+|~~~+)/.test(lines[i])) {
        inFence = !inFence;
        continue;
      }
      if (inFence) continue;
      const hm = lines[i].match(/^#{1,6}\s+(.+?)(?:\s+#+)?\s*$/);
      if (hm) out.push(hm[1].trim());
    }
    return out;
  } catch {
    return [];
  }
}

function countChangedFields(before, after, extraSections = []) {
  let changed = 0;
  const cmp = (a, b) => {
    if (JSON.stringify(a) !== JSON.stringify(b)) changed += 1;
  };
  const kindKeys = new Set([...Object.keys(before.kinds || {}), ...Object.keys(after.kinds || {})]);
  for (const k of kindKeys) cmp(before.kinds?.[k], after.kinds?.[k]);
  for (const def of TEMPLATE_DEFS) cmp(before.templates[def.key], after.templates[def.key]);
  cmp(before.scratchpad, after.scratchpad);
  cmp(before.daily.home, after.daily.home);
  for (const def of DAILY_SECTION_DEFS) cmp(before.daily.sections[def.key], after.daily.sections[def.key]);
  cmp(before.wiki.log, after.wiki.log);
  cmp(before.wiki.index, after.wiki.index);
  for (const def of TASK_SECTION_DEFS) cmp(before.taskSections[def.key], after.taskSections[def.key]);
  cmp(before.priorities, after.priorities);
  cmp(before.folders.archive, after.folders.archive);
  cmp(before.folders.skip, after.folders.skip);
  cmp(before.owner.username, after.owner.username);
  cmp(before.owner.words, after.owner.words);
  const propKeys = new Set([...Object.keys(before.properties || {}), ...Object.keys(after.properties || {})]);
  for (const k of propKeys) cmp(before.properties?.[k], after.properties?.[k]);
  for (const sec of extraSections || []) {
    if (typeof sec?.countChanged === "function") sec.countChanged(before, after, cmp);
  }
  return changed;
}

function importFromSettingsNotes(app, currentSettings, opts = {}) {
  const onlyEmpty = Boolean(opts.onlyEmpty);
  const extraSections = Array.isArray(opts.extraSections) ? opts.extraSections : [];
  const before = normalizeSettings(JSON.parse(JSON.stringify(currentSettings || createEmptySettings())), extraSections);
  const next = normalizeSettings(JSON.parse(JSON.stringify(before)), extraSections);
  const notesFound = [];
  const importedFields = [];

  const canWriteStr = (cur) => !onlyEmpty || !String(cur || "").trim();
  const canWriteArr = (cur) => !onlyEmpty || !Array.isArray(cur) || cur.length === 0;

  const readFm = (relPath) => {
    const file = app.vault.getAbstractFileByPath(relPath);
    if (!file || Array.isArray(file.children)) return null;
    const fm = app.metadataCache.getFileCache(file)?.frontmatter;
    if (!fm || typeof fm !== "object") return null;
    notesFound.push(relPath);
    return { path: file.path, fm };
  };

  const getCi = (fm, key) => {
    const lower = key.toLowerCase();
    for (const [k, v] of Object.entries(fm)) {
      if (k.toLowerCase() === lower) return v;
    }
    return undefined;
  };

  const kindsNote = readFm("_/settings/Kinds.md");
  if (kindsNote) {
    for (const def of KIND_DEFS) {
      const raw = getCi(kindsNote.fm, def.key);
      if (typeof raw === "string" && raw.trim() && canWriteStr(next.kinds[def.key])) {
        const resolved = resolveLinkPath(app, raw, kindsNote.path);
        if (resolved) {
          next.kinds[def.key] = resolved;
          importedFields.push(`kind:${def.key}`);
        }
      }
    }
  }

  const tasksNote = readFm("_/settings/Tasks and projects.md");
  if (tasksNote) {
    if (!next.kinds.tasks) {
      const rawTasksBase = getCi(tasksNote.fm, "tasks base");
      if (typeof rawTasksBase === "string" && rawTasksBase.trim()) {
        const resolved = resolveLinkPath(app, rawTasksBase, tasksNote.path);
        if (resolved) {
          next.kinds.tasks = resolved;
          importedFields.push("kind:tasks");
        }
      }
    }

    const templateMap = [
      ["task", "task template"],
      ["project", "project template"],
      ["area", "area template"],
      ["resource", "resource template"],
      ["issue", "issue template"],
    ];
    for (const [key, fmKey] of templateMap) {
      const raw = getCi(tasksNote.fm, fmKey);
      if (typeof raw === "string" && raw.trim() && canWriteStr(next.templates[key])) {
        const resolved = resolveLinkPath(app, raw, tasksNote.path);
        if (resolved) {
          next.templates[key] = resolved;
          importedFields.push(`template:${key}`);
        }
      }
    }

    const headingMap = [
      ["goal", "goal heading"],
      ["waitingOn", "waiting on heading"],
      ["nextSteps", "next steps heading"],
      ["result", "result heading"],
      ["context", "context heading"],
    ];
    const templateHeadings = getTemplateHeadings(app, next.templates.task);
    for (const [key, fmKey] of headingMap) {
      const raw = getCi(tasksNote.fm, fmKey);
      if (typeof raw === "string" && raw.trim() && canWriteStr(next.taskSections[key])) {
        const wl = parseWikilink(raw);
        let heading = wl.isLink ? wl.subpath : raw.trim();
        if (heading && templateHeadings.length) {
          const hit = templateHeadings.find((h) => h.toLowerCase() === heading.toLowerCase());
          if (hit) heading = hit;
        }
        if (heading) {
          next.taskSections[key] = heading;
          importedFields.push(`section:${key}`);
        }
      }
    }

    const rawPri = getCi(tasksNote.fm, "priority order");
    if (Array.isArray(rawPri) && rawPri.length && canWriteArr(next.priorities)) {
      next.priorities = rawPri.map((x) => String(x ?? "").trim()).filter(Boolean);
      importedFields.push("priorities");
    }

    const resolveFolderList = (rawVal) => {
      const arr = Array.isArray(rawVal) ? rawVal : typeof rawVal === "string" && rawVal.trim() ? [rawVal] : [];
      const out = [];
      for (const item of arr) {
        const s = String(item ?? "").trim();
        if (!s) continue;
        const wl = parseWikilink(s);
        let dir = "";
        if (wl.isLink) {
          const resolved = resolveLinkPath(app, s, tasksNote.path);
          dir = resolved ? parentDir(resolved) : parentDir(wl.target);
        } else {
          dir = normRel(s);
        }
        if (dir && !out.includes(dir)) out.push(dir);
      }
      return out;
    };

    const rawArchive = getCi(tasksNote.fm, "archive folders");
    if (rawArchive !== undefined && canWriteArr(next.folders.archive)) {
      next.folders.archive = resolveFolderList(rawArchive);
      importedFields.push("folders:archive");
    }
    const rawSkip = getCi(tasksNote.fm, "skip folders");
    if (rawSkip !== undefined && canWriteArr(next.folders.skip)) {
      next.folders.skip = resolveFolderList(rawSkip);
      importedFields.push("folders:skip");
    }

    const taskPropMap = [
      ["status", "status key"],
      ["priority", "priority key"],
      ["blocker", "blocker key"],
      ["project", "project key"],
      ["created", "created key"],
      ["completed", "completed key"],
      ["completedAt", "completed at key"],
      ["handedInBy", "handed in by key"],
      ["reviewedBy", "reviewed by key"],
      ["area", "area key"],
      ["type", "type key"],
      ["description", "description key"],
      ["source", "source key"],
    ];
    for (const [key, fmKey] of taskPropMap) {
      const raw = getCi(tasksNote.fm, fmKey);
      if (typeof raw === "string" && raw.trim() && canWriteStr(next.properties[key])) {
        next.properties[key] = raw.trim();
        importedFields.push(`property:${key}`);
      }
    }
  }

  const dailyNote = readFm("_/settings/Daily and inbox.md");
  if (dailyNote) {
    const rawHome = getCi(dailyNote.fm, "home note");
    if (typeof rawHome === "string" && rawHome.trim() && canWriteStr(next.daily.home)) {
      const resolved = resolveLinkPath(app, rawHome, dailyNote.path);
      if (resolved) {
        next.daily.home = resolved;
        importedFields.push("daily:home");
      }
    }
    const rawScratch = getCi(dailyNote.fm, "scratchpad note");
    if (typeof rawScratch === "string" && rawScratch.trim() && canWriteStr(next.scratchpad)) {
      const resolved = resolveLinkPath(app, rawScratch, dailyNote.path);
      if (resolved) {
        next.scratchpad = resolved;
        importedFields.push("scratchpad");
      }
    }

    const dailyHeadingMap = [
      ["todo", "todo heading"],
      ["notes", "notes heading"],
      ["ai", "ai heading"],
    ];
    // Infer daily template path from any wikilinked heading if daily template is not yet set.
    if (canWriteStr(next.templates.daily)) {
      for (const [, fmKey] of dailyHeadingMap) {
        const raw = getCi(dailyNote.fm, fmKey);
        if (typeof raw === "string" && raw.trim()) {
          const wl = parseWikilink(raw);
          if (wl.isLink) {
            const resolved = resolveLinkPath(app, raw, dailyNote.path);
            if (resolved) {
              next.templates.daily = resolved;
              importedFields.push("template:daily");
              break;
            }
          }
        }
      }
    }
    const dailyTemplateHeadings = getTemplateHeadings(app, next.templates.daily);
    for (const [key, fmKey] of dailyHeadingMap) {
      const raw = getCi(dailyNote.fm, fmKey);
      if (typeof raw === "string" && raw.trim() && canWriteStr(next.daily.sections[key])) {
        const wl = parseWikilink(raw);
        let heading = wl.isLink ? wl.subpath : raw.trim();
        if (heading && dailyTemplateHeadings.length) {
          const hit = dailyTemplateHeadings.find((h) => h.toLowerCase() === heading.toLowerCase());
          if (hit) heading = hit;
        }
        if (heading) {
          next.daily.sections[key] = heading;
          importedFields.push(`dailySection:${key}`);
        }
      }
    }

    const rawAliases = getCi(dailyNote.fm, "aliases key");
    if (typeof rawAliases === "string" && rawAliases.trim() && canWriteStr(next.properties.aliases)) {
      next.properties.aliases = rawAliases.trim();
      importedFields.push("property:aliases");
    }
  }

  const wikiNote = readFm("_/settings/Wiki.md");
  if (wikiNote) {
    const rawLog = getCi(wikiNote.fm, "log note");
    if (typeof rawLog === "string" && rawLog.trim() && canWriteStr(next.wiki.log)) {
      const resolved = resolveLinkPath(app, rawLog, wikiNote.path);
      if (resolved) {
        next.wiki.log = resolved;
        importedFields.push("wiki:log");
      }
    }
    const rawIndex = getCi(wikiNote.fm, "index note");
    if (typeof rawIndex === "string" && rawIndex.trim() && canWriteStr(next.wiki.index)) {
      const resolved = resolveLinkPath(app, rawIndex, wikiNote.path);
      if (resolved) {
        next.wiki.index = resolved;
        importedFields.push("wiki:index");
      }
    }
    const rawUpdated = getCi(wikiNote.fm, "updated key");
    if (typeof rawUpdated === "string" && rawUpdated.trim() && canWriteStr(next.properties.updated)) {
      next.properties.updated = rawUpdated.trim();
      importedFields.push("property:updated");
    }
    const rawSources = getCi(wikiNote.fm, "sources key");
    if (typeof rawSources === "string" && rawSources.trim() && canWriteStr(next.properties.sources)) {
      next.properties.sources = rawSources.trim();
      importedFields.push("property:sources");
    }
  }

  const ownerNote = readFm("_/settings/Owner.md");
  if (ownerNote) {
    const rawUsername = getCi(ownerNote.fm, "owner handle") ?? getCi(ownerNote.fm, "owner username");
    if (typeof rawUsername === "string" && rawUsername.trim() && canWriteStr(next.owner.username)) {
      next.owner.username = rawUsername.trim();
      importedFields.push("owner:username");
    }
    const rawWords = getCi(ownerNote.fm, "owner words");
    if (Array.isArray(rawWords) && rawWords.length && canWriteArr(next.owner.words)) {
      next.owner.words = rawWords.map((x) => String(x ?? "").trim()).filter(Boolean);
      importedFields.push("owner:words");
    }
  }

  for (const sec of extraSections) {
    if (typeof sec?.importFromNotes === "function") {
      sec.importFromNotes({
        app,
        next,
        readFm,
        getCi,
        resolveLinkPath,
        canWriteStr,
        canWriteArr,
        importedFields,
        kindsNote,
        tasksNote,
        ownerNote,
      });
    }
  }

  const changedCount = countChangedFields(before, next, extraSections);
  return {
    settings: next,
    notesFound,
    importedCount: importedFields.length,
    changedCount,
    importedFields,
  };
}

function createSettingsModule(obsidian) {
  const { PluginSettingTab, Setting, AbstractInputSuggest, TFolder, Notice } = obsidian;

  class PathSuggest extends AbstractInputSuggest {
    constructor(app, inputEl, getItems, onPick) {
      super(app, inputEl);
      this.getItems = getItems;
      this.onPick = onPick;
    }

    getSuggestions(query) {
      const q = String(query || "").trim().toLowerCase();
      const items = this.getItems();
      const matched = q ? items.filter((p) => p.toLowerCase().includes(q)) : items;
      return matched.slice(0, 40);
    }

    renderSuggestion(value, el) {
      el.textContent = value;
    }

    selectSuggestion(value) {
      this.setValue(value);
      if (typeof this.onPick === "function") this.onPick(value);
      this.close();
    }
  }

  class IkWidgetsSettingTab extends PluginSettingTab {
    constructor(app, plugin) {
      super(app, plugin);
      this.plugin = plugin;
      this.importFeedback = "";
      this.propertiesExpanded = false;
      this.taskSectionsEl = null;
      this.dailySectionsEl = null;
    }

    hide() {
      this.plugin.flushPendingSave();
    }

    listBasePaths() {
      return this.app.vault
        .getFiles()
        .filter((f) => f.extension === "base")
        .map((f) => f.path)
        .sort((a, b) => a.localeCompare(b));
    }

    listMarkdownPaths() {
      return this.app.vault
        .getMarkdownFiles()
        .map((f) => f.path)
        .sort((a, b) => a.localeCompare(b));
    }

    listScriptPaths() {
      return this.app.vault
        .getFiles()
        .filter((f) => f.extension === "js")
        .map((f) => f.path)
        .sort((a, b) => a.localeCompare(b));
    }

    listFolderPaths() {
      const out = [];
      for (const f of this.app.vault.getAllLoadedFiles()) {
        if (f instanceof TFolder && f.path) out.push(f.path);
      }
      out.sort((a, b) => a.localeCompare(b));
      return out;
    }

    setRowWarning(warningEl, messageText) {
      if (!warningEl) return;
      if (messageText) {
        warningEl.textContent = messageText;
        warningEl.style.display = "";
      } else {
        warningEl.textContent = "";
        warningEl.style.display = "none";
      }
    }

    createWarningEl(parentEl) {
      const w = parentEl.createDiv("ikw-setting-warning");
      w.style.display = "none";
      return w;
    }

    fileExists(relPath) {
      const clean = normRel(relPath);
      if (!clean) return false;
      const f = this.app.vault.getAbstractFileByPath(clean);
      if (f && !Array.isArray(f.children)) return true;
      const st = this.plugin.lib.statRel(clean);
      return Boolean(st && !st.isDir);
    }

    folderExists(relPath) {
      const clean = normRel(relPath);
      if (!clean) return false;
      if (clean === ".trash") return true;
      return this.plugin.lib.dirExists(clean);
    }

    renderBasePickerRow(parentEl, label, desc, getVal, setVal) {
      const setting = new Setting(parentEl).setName(label).setDesc(desc);
      const countEl = setting.controlEl.createSpan("ikw-count-pill");
      const warnEl = this.createWarningEl(parentEl);

      const refreshBaseState = (val) => {
        const clean = normRel(val);
        if (!clean) {
          countEl.textContent = "not set";
          countEl.className = "ikw-count-pill ikw-count-empty";
          this.setRowWarning(warnEl, "");
          return;
        }
        const ev = this.plugin.lib.evalBase(clean);
        if (!ev.ok) {
          countEl.textContent = "missing";
          countEl.className = "ikw-count-pill ikw-count-warn";
          this.setRowWarning(warnEl, ev.error);
        } else {
          const n = ev.files.length;
          countEl.textContent = `${n} ${n === 1 ? "note" : "notes"}`;
          countEl.className = "ikw-count-pill";
          this.setRowWarning(warnEl, "");
        }
      };

      setting.addText((text) => {
        text.setPlaceholder("Not set").setValue(getVal() || "");
        text.inputEl.addClass("ikw-path-input");
        const onInput = (val) => {
          const clean = normRel(val);
          setVal(clean);
          this.plugin.saveSettingsDebounced();
          refreshBaseState(clean);
        };
        const onPick = async (val) => {
          const clean = normRel(val);
          setVal(clean);
          await this.plugin.saveSettings();
          refreshBaseState(clean);
        };
        text.onChange(onInput);
        new PathSuggest(this.app, text.inputEl, () => this.listBasePaths(), onPick);
      });

      refreshBaseState(getVal());
    }

    renderFilePickerRow(parentEl, label, desc, getVal, setVal, getSuggestions, onAfterChange, missingPrefix = "Note not found") {
      const setting = new Setting(parentEl).setName(label).setDesc(desc);
      const warnEl = this.createWarningEl(parentEl);

      const refreshState = (val) => {
        const clean = normRel(val);
        if (!clean) this.setRowWarning(warnEl, "");
        else if (!this.fileExists(clean)) this.setRowWarning(warnEl, `${missingPrefix}: ${clean}`);
        else this.setRowWarning(warnEl, "");
      };

      setting.addText((text) => {
        text.setPlaceholder("Not set").setValue(getVal() || "");
        text.inputEl.addClass("ikw-path-input");
        const onInput = (val) => {
          const clean = normRel(val);
          setVal(clean);
          this.plugin.saveSettingsDebounced();
          refreshState(clean);
          if (typeof onAfterChange === "function") onAfterChange(clean);
        };
        const onPick = async (val) => {
          const clean = normRel(val);
          setVal(clean);
          await this.plugin.saveSettings();
          refreshState(clean);
          if (typeof onAfterChange === "function") onAfterChange(clean);
        };
        text.onChange(onInput);
        new PathSuggest(this.app, text.inputEl, getSuggestions, onPick);
      });

      refreshState(getVal());
    }

    display() {
      const { containerEl } = this;
      containerEl.empty();
      containerEl.addClass("ikw-settings");

      const s = this.plugin.settings;

      // Import banner / first-use action
      const importSetting = new Setting(containerEl)
        .setName("Import from settings notes")
        .setDesc("Fill fields from the existing settings notes in this vault.")
        .addButton((btn) =>
          btn.setButtonText("Import from settings notes").onClick(async () => {
            const res = importFromSettingsNotes(this.app, this.plugin.settings, {
              extraSections: this.plugin.extensionSettingsSections || [],
            });
            if (res.notesFound.length === 0) {
              this.importFeedback = "No settings notes found under _/settings/.";
              new Notice(this.importFeedback);
              this.display();
              return;
            }
            this.plugin.settings = res.settings;
            await this.plugin.saveSettings();
            const noteNames = res.notesFound
              .map((p) => p.split("/").pop().replace(/\.md$/, ""))
              .join(", ");
            if (res.changedCount === 0) {
              this.importFeedback = `No changes (${res.importedCount} settings already matched ${res.notesFound.length} notes: ${noteNames}).`;
              new Notice("No setting changes found.");
            } else {
              this.importFeedback = `Updated ${res.changedCount} of ${res.importedCount} settings from ${res.notesFound.length} notes (${noteNames}).`;
              new Notice(`Updated ${res.changedCount} settings.`);
            }
            this.display();
          })
        );
      if (this.importFeedback) {
        const fbEl = containerEl.createDiv("ikw-import-status");
        fbEl.textContent = this.importFeedback;
        importSetting.settingEl.insertAdjacentElement("afterend", fbEl);
      }

      // 1. Kinds
      new Setting(containerEl).setName("Kinds").setHeading();
      for (const def of KIND_DEFS) {
        this.renderBasePickerRow(
          containerEl,
          def.label,
          def.desc,
          () => s.kinds[def.key],
          (val) => {
            s.kinds[def.key] = val;
          }
        );
      }

      // 2. Templates
      new Setting(containerEl).setName("Templates").setHeading();
      for (const def of TEMPLATE_DEFS) {
        this.renderFilePickerRow(
          containerEl,
          def.label,
          def.desc,
          () => s.templates[def.key],
          (val) => {
            s.templates[def.key] = val;
          },
          () => this.listMarkdownPaths(),
          () => {
            if (def.key === "task" && this.taskSectionsEl) this.renderTaskSections(this.taskSectionsEl);
            if (def.key === "daily" && this.dailySectionsEl) this.renderDailySections(this.dailySectionsEl);
          }
        );
      }

      // 3. Daily and inbox
      new Setting(containerEl).setName("Daily and inbox").setHeading();
      this.renderFilePickerRow(
        containerEl,
        "Home note",
        "Main dashboard note linked from daily headers.",
        () => s.daily.home,
        (val) => {
          s.daily.home = val;
        },
        () => this.listMarkdownPaths()
      );
      this.renderFilePickerRow(
        containerEl,
        "Scratchpad note",
        "Quick-capture note scanned for open inline todos.",
        () => s.scratchpad,
        (val) => {
          s.scratchpad = val;
        },
        () => this.listMarkdownPaths()
      );
      this.dailySectionsEl = containerEl.createDiv();
      this.renderDailySections(this.dailySectionsEl);

      // 4. Task sections
      new Setting(containerEl).setName("Task sections").setHeading();
      this.taskSectionsEl = containerEl.createDiv();
      this.renderTaskSections(this.taskSectionsEl);

      // 5. Wiki
      new Setting(containerEl).setName("Wiki").setHeading();
      this.renderFilePickerRow(
        containerEl,
        "Log note",
        "Optional wiki log note; leave empty if you do not use a wiki.",
        () => s.wiki.log,
        (val) => {
          s.wiki.log = val;
        },
        () => this.listMarkdownPaths()
      );
      this.renderFilePickerRow(
        containerEl,
        "Index note",
        "Optional wiki topic index note; leave empty if you do not use a wiki.",
        () => s.wiki.index,
        (val) => {
          s.wiki.index = val;
        },
        () => this.listMarkdownPaths()
      );

      // 6. Priorities
      new Setting(containerEl)
        .setName("Priorities")
        .setDesc("Order task priorities from highest to lowest.")
        .setHeading();

      const priListEl = containerEl.createDiv("ikw-list");
      if (s.priorities.length === 0) {
        const emptyEl = priListEl.createDiv("ikw-empty-hint");
        emptyEl.textContent = "Not set";
      } else {
        s.priorities.forEach((pri, idx) => {
          const row = new Setting(priListEl).setClass("ikw-list-row");
          row.infoEl.remove();
          row.addText((text) => {
            text.setPlaceholder("Priority name").setValue(pri);
            text.inputEl.addClass("ikw-list-input");
            text.onChange((val) => {
              s.priorities[idx] = val.trim();
              this.plugin.saveSettingsDebounced();
            });
          });
          row.addExtraButton((btn) =>
            btn
              .setIcon("arrow-up")
              .setTooltip("Move up")
              .setDisabled(idx === 0)
              .onClick(async () => {
                if (idx <= 0) return;
                [s.priorities[idx - 1], s.priorities[idx]] = [s.priorities[idx], s.priorities[idx - 1]];
                await this.plugin.saveSettings();
                this.display();
              })
          );
          row.addExtraButton((btn) =>
            btn
              .setIcon("arrow-down")
              .setTooltip("Move down")
              .setDisabled(idx === s.priorities.length - 1)
              .onClick(async () => {
                if (idx >= s.priorities.length - 1) return;
                [s.priorities[idx + 1], s.priorities[idx]] = [s.priorities[idx], s.priorities[idx + 1]];
                await this.plugin.saveSettings();
                this.display();
              })
          );
          row.addExtraButton((btn) =>
            btn
              .setIcon("trash")
              .setTooltip("Remove")
              .onClick(async () => {
                s.priorities.splice(idx, 1);
                await this.plugin.saveSettings();
                this.display();
              })
          );
        });
      }
      new Setting(containerEl).setClass("ikw-list-add-row").addButton((btn) =>
        btn.setButtonText("Add priority").onClick(async () => {
          s.priorities.push("");
          await this.plugin.saveSettings();
          this.display();
        })
      );

      // 7. Folders to leave out
      new Setting(containerEl).setName("Folders to leave out").setHeading();
      this.renderFolderList(
        containerEl,
        "Archive folders",
        "Folders of archived work skipped by active views.",
        s.folders.archive,
        "Add archive folder"
      );
      this.renderFolderList(
        containerEl,
        "Skip folders",
        "Scratch, trash, or helper folders ignored by widgets.",
        s.folders.skip,
        "Add skip folder"
      );

      // 8. Owner
      new Setting(containerEl).setName("Owner").setHeading();
      new Setting(containerEl)
        .setName("Owner username")
        .setDesc("Your username for matching people pages and blockers.")
        .addText((text) => {
          text.setPlaceholder("Not set").setValue(s.owner.username || "");
          text.onChange((val) => {
            s.owner.username = val.trim();
            this.plugin.saveSettingsDebounced();
          });
        });

      new Setting(containerEl)
        .setName("Words that mean you")
        .setDesc("Words in a blocker field that mean the task is waiting on you, separated by commas.")
        .addText((text) => {
          text.setPlaceholder("Not set").setValue((s.owner.words || []).join(", "));
          text.inputEl.addClass("ikw-path-input");
          text.onChange((val) => {
            s.owner.words = val
              .split(",")
              .map((w) => w.trim())
              .filter(Boolean);
            this.plugin.saveSettingsDebounced();
          });
        });

      // Extension settings sections (if any extensions are installed)
      for (const sec of this.plugin.extensionSettingsSections || []) {
        if (typeof sec?.render === "function") {
          sec.render(containerEl, this);
        }
      }

      // 9. Note properties (collapsed by default)
      const details = containerEl.createEl("details", "ikw-details");
      if (this.propertiesExpanded) details.open = true;
      details.addEventListener("toggle", () => {
        this.propertiesExpanded = details.open;
      });
      const summaryEl = details.createEl("summary", "ikw-details-summary");
      summaryEl.textContent = "Note properties";
      const noteEl = details.createDiv("ikw-section-note");
      noteEl.textContent = "Property names used on your notes. Change these only if your vault uses different names.";

      const allPropDefs = [...PROPERTY_DEFS, ...(this.plugin.extensionPropertyDefs || [])];
      for (const def of allPropDefs) {
        new Setting(details)
          .setName(def.label)
          .setDesc(def.desc)
          .addText((text) => {
            text.setPlaceholder("Not set").setValue(s.properties[def.key] || "");
            text.onChange((val) => {
              s.properties[def.key] = val.trim();
              this.plugin.saveSettingsDebounced();
            });
          });
      }
    }

    renderSectionDropdowns(hostEl, templatePath, templateLabel, defs, valuesObj) {
      hostEl.empty();
      const cleanPath = normRel(templatePath);
      const templateOk = Boolean(cleanPath && this.fileExists(cleanPath));
      const templateHeadings = templateOk ? getTemplateHeadings(this.app, cleanPath) : [];

      for (const def of defs) {
        const setting = new Setting(hostEl).setName(def.label).setDesc(def.desc);
        const warnEl = this.createWarningEl(hostEl);
        const curVal = valuesObj[def.key] || "";

        setting.addDropdown((dd) => {
          if (!templateOk) {
            dd.addOption("", cleanPath ? `${templateLabel} not found` : `Choose a ${templateLabel.toLowerCase()} first`);
            if (curVal) {
              dd.addOption(curVal, def.allowCustom ? curVal : `${curVal} (template missing)`);
              dd.setValue(curVal);
              if (!def.allowCustom) {
                this.setRowWarning(
                  warnEl,
                  `Cannot check heading "${curVal}" because the ${templateLabel.toLowerCase()} is missing.`
                );
              }
            } else {
              dd.setValue("");
            }
            dd.setDisabled(true);
            return;
          }

          dd.addOption("", "Not set");
          for (const h of templateHeadings) {
            dd.addOption(h, h);
          }
          const matched = curVal && templateHeadings.some((h) => h === curVal);
          if (curVal && !matched) {
            dd.addOption(curVal, def.allowCustom ? curVal : `${curVal} (missing)`);
            this.setRowWarning(warnEl, def.allowCustom ? "" : `Heading "${curVal}" was not found in ${cleanPath}.`);
          } else {
            this.setRowWarning(warnEl, "");
          }
          dd.setValue(curVal);
          dd.onChange(async (val) => {
            valuesObj[def.key] = val;
            await this.plugin.saveSettings();
            const existsNow = !val || templateHeadings.includes(val) || Boolean(def.allowCustom);
            this.setRowWarning(warnEl, existsNow ? "" : `Heading "${val}" was not found in ${cleanPath}.`);
          });
        });
      }
    }

    renderTaskSections(hostEl) {
      const s = this.plugin.settings;
      this.renderSectionDropdowns(hostEl, s.templates.task, "Task template", TASK_SECTION_DEFS, s.taskSections);
    }

    renderDailySections(hostEl) {
      const s = this.plugin.settings;
      this.renderSectionDropdowns(hostEl, s.templates.daily, "Daily template", DAILY_SECTION_DEFS, s.daily.sections);
    }

    renderFolderList(containerEl, label, desc, listArr, addLabel) {
      new Setting(containerEl).setName(label).setDesc(desc).setClass("ikw-sublist-header");
      const listEl = containerEl.createDiv("ikw-list");
      if (listArr.length === 0) {
        const emptyEl = listEl.createDiv("ikw-empty-hint");
        emptyEl.textContent = "Not set";
      } else {
        listArr.forEach((folderPath, idx) => {
          const row = new Setting(listEl).setClass("ikw-list-row");
          row.infoEl.remove();
          const warnEl = this.createWarningEl(listEl);

          const refreshFolder = (val) => {
            const clean = normRel(val);
            if (!clean) this.setRowWarning(warnEl, "");
            else if (!this.folderExists(clean)) this.setRowWarning(warnEl, `Folder not found: ${clean}`);
            else this.setRowWarning(warnEl, "");
          };

          row.addText((text) => {
            text.setPlaceholder("Folder path").setValue(folderPath || "");
            text.inputEl.addClass("ikw-path-input");
            const onInput = (val) => {
              listArr[idx] = normRel(val);
              this.plugin.saveSettingsDebounced();
              refreshFolder(listArr[idx]);
            };
            const onPick = async (val) => {
              listArr[idx] = normRel(val);
              await this.plugin.saveSettings();
              refreshFolder(listArr[idx]);
            };
            text.onChange(onInput);
            new PathSuggest(this.app, text.inputEl, () => this.listFolderPaths(), onPick);
          });

          row.addExtraButton((btn) =>
            btn
              .setIcon("trash")
              .setTooltip("Remove")
              .onClick(async () => {
                listArr.splice(idx, 1);
                await this.plugin.saveSettings();
                this.display();
              })
          );

          refreshFolder(folderPath);
        });
      }

      new Setting(containerEl).setClass("ikw-list-add-row").addButton((btn) =>
        btn.setButtonText(addLabel).onClick(async () => {
          listArr.push("");
          await this.plugin.saveSettings();
          this.display();
        })
      );
    }
  }

  return {
    KIND_DEFS,
    TEMPLATE_DEFS,
    DAILY_SECTION_DEFS,
    TASK_SECTION_DEFS,
    PROPERTY_DEFS,
    createEmptySettings,
    normalizeSettings,
    applyRenameToSettings,
    importFromSettingsNotes,
    IkWidgetsSettingTab,
  };
}

module.exports = {
  createSettingsModule,
  createEmptySettings,
  normalizeSettings,
  applyRenameToSettings,
  importFromSettingsNotes,
};
