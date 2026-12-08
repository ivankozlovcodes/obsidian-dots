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

const emptyMap = (defs) => Object.fromEntries(defs.map((d) => [d.key, ""]));
const isSafeKey = (k) => k !== "__proto__" && k !== "constructor" && k !== "prototype";

function createEmptySettings() {
  return {
    kinds: emptyMap(KIND_DEFS),
    templates: emptyMap(TEMPLATE_DEFS),
    scratchpad: "",
    daily: { home: "", sections: emptyMap(DAILY_SECTION_DEFS) },
    wiki: { log: "", index: "" },
    taskSections: emptyMap(TASK_SECTION_DEFS),
    priorities: [],
    folders: { archive: [], skip: [] },
    owner: { username: "", words: [] },
    properties: emptyMap(PROPERTY_DEFS),
  };
}

const CORE_TOP_KEYS = new Set([
  "kinds", "templates", "scratchpad", "daily", "wiki",
  "taskSections", "priorities", "folders", "owner", "properties",
]);

function normStrList(arr, mapFn = (x) => x.trim()) {
  return Array.isArray(arr) ? arr.filter((x) => typeof x === "string").map(mapFn).filter(Boolean) : [];
}

function normalizeSettings(raw, extraSections = []) {
  const base = createEmptySettings();
  if (raw && typeof raw === "object") {
    for (const [k, v] of Object.entries(raw)) {
      if (!CORE_TOP_KEYS.has(k) && isSafeKey(k)) {
        try { base[k] = JSON.parse(JSON.stringify(v)); } catch { /* ignore */ }
      }
    }
    const copyObj = (src, dst, mapFn, keys) => {
      if (!src || typeof src !== "object") return;
      const list = keys || Object.keys(src);
      for (const k of list) {
        if (isSafeKey(k) && typeof src[k] === "string") dst[k] = mapFn(src[k]);
      }
    };
    copyObj(raw.kinds, base.kinds, normRel);
    copyObj(raw.templates, base.templates, normRel, TEMPLATE_DEFS.map((d) => d.key));
    if (typeof raw.scratchpad === "string") base.scratchpad = normRel(raw.scratchpad);
    if (raw.daily && typeof raw.daily === "object") {
      if (typeof raw.daily.home === "string") base.daily.home = normRel(raw.daily.home);
      copyObj(raw.daily.sections, base.daily.sections, (s) => s.trim(), DAILY_SECTION_DEFS.map((d) => d.key));
    }
    copyObj(raw.wiki, base.wiki, normRel, ["log", "index"]);
    copyObj(raw.taskSections, base.taskSections, (s) => s.trim(), TASK_SECTION_DEFS.map((d) => d.key));
    base.priorities = normStrList(raw.priorities);
    if (raw.folders && typeof raw.folders === "object") {
      base.folders.archive = normStrList(raw.folders.archive, normRel);
      base.folders.skip = normStrList(raw.folders.skip, normRel);
    }
    if (raw.owner && typeof raw.owner === "object") {
      if (typeof raw.owner.username === "string") base.owner.username = raw.owner.username.trim();
      base.owner.words = normStrList(raw.owner.words);
    }
    copyObj(raw.properties, base.properties, (s) => s.trim());
  }
  for (const sec of extraSections || []) {
    if (typeof sec?.normalize === "function") sec.normalize(raw || {}, base);
  }
  return base;
}

function rewritePath(stored, oldPath, newPath) {
  const clean = normRel(stored);
  const oldClean = normRel(oldPath);
  const newClean = normRel(newPath);
  if (!clean || !oldClean || !newClean || oldClean === newClean) return stored;
  if (clean === oldClean) return newClean;
  if (clean.startsWith(`${oldClean}/`)) return `${newClean}${clean.slice(oldClean.length)}`;
  return stored;
}

function applyRenameToSettings(settings, oldPath, newPath, extraSections = []) {
  let changed = false;
  const update = (cur) => {
    const next = rewritePath(cur, oldPath, newPath);
    if (next !== cur) changed = true;
    return next;
  };
  for (const key of Object.keys(settings.kinds || {})) settings.kinds[key] = update(settings.kinds[key]);
  for (const def of TEMPLATE_DEFS) settings.templates[def.key] = update(settings.templates[def.key]);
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
  return m ? { isLink: true, target: m[1].trim(), subpath: (m[2] || "").trim() } : { isLink: false, target: s, subpath: "" };
}

function parentDir(filePath) {
  const clean = normRel(filePath);
  const idx = clean.lastIndexOf("/");
  return idx > 0 ? clean.slice(0, idx) : "";
}

function resolveLinkPath(app, raw, sourcePath) {
  const target = normRel(parseWikilink(raw).target);
  if (!target) return "";
  for (const candidate of [target, `${target}.md`]) {
    const f = app.vault.getAbstractFileByPath(candidate);
    if (f && !Array.isArray(f.children)) return f.path;
  }
  return app.metadataCache.getFirstLinkpathDest(target, sourcePath)?.path || "";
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
    const lines = fs.readFileSync(path.join(base, clean), "utf8").split(/\r?\n/);
    const out = [];
    let start = 0;
    if (lines.length && /^---[ \t]*$/.test(lines[0])) {
      for (let i = 1; i < lines.length; i++) {
        if (/^---[ \t]*$/.test(lines[i])) { start = i + 1; break; }
      }
    }
    let inFence = false;
    for (let i = start; i < lines.length; i++) {
      if (/^\s*(?:>\s*)*(```+|~~~+)/.test(lines[i])) { inFence = !inFence; continue; }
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
  const cmp = (a, b) => { if (JSON.stringify(a) !== JSON.stringify(b)) changed += 1; };
  for (const k of new Set([...Object.keys(before.kinds || {}), ...Object.keys(after.kinds || {})])) {
    cmp(before.kinds?.[k], after.kinds?.[k]);
  }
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
  for (const k of new Set([...Object.keys(before.properties || {}), ...Object.keys(after.properties || {})])) {
    cmp(before.properties?.[k], after.properties?.[k]);
  }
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

  const importLink = (note, fmKey, targetObj, prop, tag) => {
    const raw = getCi(note.fm, fmKey);
    if (typeof raw !== "string" || !raw.trim() || !canWriteStr(targetObj[prop])) return;
    const resolved = resolveLinkPath(app, raw, note.path);
    if (resolved) { targetObj[prop] = resolved; importedFields.push(tag); }
  };

  const importStr = (note, fmKey, targetObj, prop, tag) => {
    const raw = getCi(note.fm, fmKey);
    if (typeof raw === "string" && raw.trim() && canWriteStr(targetObj[prop])) {
      targetObj[prop] = raw.trim();
      importedFields.push(tag);
    }
  };

  const importHeadings = (note, map, targetObj, headings, tagPrefix) => {
    for (const [key, fmKey] of map) {
      const raw = getCi(note.fm, fmKey);
      if (typeof raw !== "string" || !raw.trim() || !canWriteStr(targetObj[key])) continue;
      const wl = parseWikilink(raw);
      let heading = wl.isLink ? wl.subpath : raw.trim();
      if (heading && headings.length) {
        const hit = headings.find((h) => h.toLowerCase() === heading.toLowerCase());
        if (hit) heading = hit;
      }
      if (heading) { targetObj[key] = heading; importedFields.push(`${tagPrefix}:${key}`); }
    }
  };

  const kindsNote = readFm("_/settings/Kinds.md");
  if (kindsNote) {
    for (const def of KIND_DEFS) importLink(kindsNote, def.key, next.kinds, def.key, `kind:${def.key}`);
  }

  const tasksNote = readFm("_/settings/Tasks and projects.md");
  if (tasksNote) {
    if (!next.kinds.tasks) importLink(tasksNote, "tasks base", next.kinds, "tasks", "kind:tasks");
    for (const [k, fmK] of [["task", "task template"], ["project", "project template"], ["area", "area template"], ["resource", "resource template"], ["issue", "issue template"]]) {
      importLink(tasksNote, fmK, next.templates, k, `template:${k}`);
    }
    importHeadings(
      tasksNote,
      [["goal", "goal heading"], ["waitingOn", "waiting on heading"], ["nextSteps", "next steps heading"], ["result", "result heading"], ["context", "context heading"]],
      next.taskSections,
      getTemplateHeadings(app, next.templates.task),
      "section"
    );
    const rawPri = getCi(tasksNote.fm, "priority order");
    if (Array.isArray(rawPri) && rawPri.length && canWriteArr(next.priorities)) {
      next.priorities = rawPri.map((x) => String(x ?? "").trim()).filter(Boolean);
      importedFields.push("priorities");
    }
    const resolveFolders = (rawVal) => {
      const arr = Array.isArray(rawVal) ? rawVal : typeof rawVal === "string" && rawVal.trim() ? [rawVal] : [];
      const out = [];
      for (const item of arr) {
        const s = String(item ?? "").trim();
        if (!s) continue;
        const wl = parseWikilink(s);
        const dir = wl.isLink ? parentDir(resolveLinkPath(app, s, tasksNote.path) || wl.target) : normRel(s);
        if (dir && !out.includes(dir)) out.push(dir);
      }
      return out;
    };
    for (const [key, fmKey] of [["archive", "archive folders"], ["skip", "skip folders"]]) {
      const raw = getCi(tasksNote.fm, fmKey);
      if (raw !== undefined && canWriteArr(next.folders[key])) {
        next.folders[key] = resolveFolders(raw);
        importedFields.push(`folders:${key}`);
      }
    }
    for (const [k, fmK] of [
      ["status", "status key"], ["priority", "priority key"], ["blocker", "blocker key"], ["project", "project key"],
      ["created", "created key"], ["completed", "completed key"], ["completedAt", "completed at key"],
      ["handedInBy", "handed in by key"], ["reviewedBy", "reviewed by key"], ["area", "area key"],
      ["type", "type key"], ["description", "description key"], ["source", "source key"],
    ]) {
      importStr(tasksNote, fmK, next.properties, k, `property:${k}`);
    }
  }

  const dailyNote = readFm("_/settings/Daily and inbox.md");
  if (dailyNote) {
    importLink(dailyNote, "home note", next.daily, "home", "daily:home");
    importLink(dailyNote, "scratchpad note", next, "scratchpad", "scratchpad");
    const dailyHeadingMap = [["todo", "todo heading"], ["notes", "notes heading"], ["ai", "ai heading"]];
    if (canWriteStr(next.templates.daily)) {
      for (const [, fmKey] of dailyHeadingMap) {
        const raw = getCi(dailyNote.fm, fmKey);
        if (typeof raw === "string" && parseWikilink(raw).isLink) {
          const resolved = resolveLinkPath(app, raw, dailyNote.path);
          if (resolved) { next.templates.daily = resolved; importedFields.push("template:daily"); break; }
        }
      }
    }
    importHeadings(dailyNote, dailyHeadingMap, next.daily.sections, getTemplateHeadings(app, next.templates.daily), "dailySection");
    importStr(dailyNote, "aliases key", next.properties, "aliases", "property:aliases");
  }

  const wikiNote = readFm("_/settings/Wiki.md");
  if (wikiNote) {
    importLink(wikiNote, "log note", next.wiki, "log", "wiki:log");
    importLink(wikiNote, "index note", next.wiki, "index", "wiki:index");
    importStr(wikiNote, "updated key", next.properties, "updated", "property:updated");
    importStr(wikiNote, "sources key", next.properties, "sources", "property:sources");
  }

  const ownerNote = readFm("_/settings/Owner.md");
  if (ownerNote) {
    const rawUser = getCi(ownerNote.fm, "owner handle") ?? getCi(ownerNote.fm, "owner username");
    if (typeof rawUser === "string" && rawUser.trim() && canWriteStr(next.owner.username)) {
      next.owner.username = rawUser.trim();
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
      sec.importFromNotes({ app, next, readFm, getCi, resolveLinkPath, canWriteStr, canWriteArr, importedFields, kindsNote, tasksNote, ownerNote });
    }
  }

  return {
    settings: next,
    notesFound,
    importedCount: importedFields.length,
    changedCount: countChangedFields(before, next, extraSections),
    importedFields,
  };
}

function getAt(obj, keyPath) {
  let cur = obj;
  for (const part of keyPath.split(".")) {
    if (!cur || typeof cur !== "object") return undefined;
    cur = cur[part];
  }
  return cur;
}

function setAt(obj, keyPath, val) {
  const parts = keyPath.split(".");
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    if (!cur[parts[i]] || typeof cur[parts[i]] !== "object") cur[parts[i]] = {};
    cur = cur[parts[i]];
  }
  cur[parts[parts.length - 1]] = val;
}

function walkDefaultLeaves(defs, prefix, fn) {
  for (const [k, v] of Object.entries(defs || {})) {
    const p = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === "object" && !Array.isArray(v)) walkDefaultLeaves(v, p, fn);
    else fn(p, v);
  }
}

const GENERAL_KEY_NOTES = [
  { key: "daily.home", label: "Home note", desc: "Main dashboard note linked from daily headers." },
  { key: "scratchpad", label: "Scratchpad note", desc: "Quick-capture note scanned for open inline todos.", requiredChip: "muted" },
  { key: "wiki.log", label: "Wiki log", desc: "Log note that wiki updates are appended to." },
  { key: "wiki.index", label: "Wiki index", desc: "Topic index note of the wiki." },
];

function createSettingsModule(obsidian) {
  const { PluginSettingTab, Setting, AbstractInputSuggest, SearchComponent, Modal, TFolder, Notice, setIcon, setTooltip } =
    obsidian;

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

  class ConfirmResetModal extends Modal {
    constructor(app, count, onConfirm) {
      super(app);
      this.count = count;
      this.onConfirm = onConfirm;
    }

    onOpen() {
      const { contentEl } = this;
      contentEl.empty();
      contentEl.createEl("h3", { text: "Reset all to defaults?" });
      const n = this.count;
      contentEl.createEl("p", {
        text: `Restore ${n} changed ${n === 1 ? "setting" : "settings"} back to the shared defaults. Your vault-specific settings (handle, scratchpad, folders, extensions) stay unchanged.`,
      });
      const actions = contentEl.createDiv("ikw-modal-actions");
      const cancelBtn = actions.createEl("button", { text: "Cancel" });
      cancelBtn.addEventListener("click", () => this.close());
      const confirmBtn = actions.createEl("button", "mod-warning");
      confirmBtn.textContent = "Reset all";
      confirmBtn.addEventListener("click", async () => {
        this.close();
        await this.onConfirm();
      });
    }
  }

  class IkWidgetsSettingTab extends PluginSettingTab {
    constructor(app, plugin) {
      super(app, plugin);
      this.plugin = plugin;
      this.activeTab = "general";
      this.searchQuery = "";
      this.expanded = new Set();
      this.importFeedback = "";
      this.tabsEl = null;
      this.bodyEl = null;
      this.searchComp = null;
      this.resetAllWrap = null;
    }

    hide() {
      this.plugin.flushPendingSave();
    }

    defaultOf(pathStr) {
      return pathStr ? getAt(this.plugin.defaults || {}, pathStr) : undefined;
    }

    isOverridden(pathStr, curVal) {
      const dv = this.defaultOf(pathStr);
      return dv !== undefined && JSON.stringify(curVal) !== JSON.stringify(dv);
    }

    countOverrides() {
      let n = 0;
      walkDefaultLeaves(this.plugin.defaults || {}, "", (p, dv) => {
        if (JSON.stringify(getAt(this.plugin.settings, p)) !== JSON.stringify(dv)) n += 1;
      });
      return n;
    }

    async resetAllToDefaults() {
      walkDefaultLeaves(this.plugin.defaults || {}, "", (p, dv) => {
        setAt(this.plugin.settings, p, Array.isArray(dv) ? [...dv] : dv);
      });
      await this.plugin.saveSettings();
      new Notice("Restored all settings to shared defaults.");
      this.renderBody();
    }

    refreshResetAllRow() {
      if (!this.resetAllWrap) return;
      const count = this.countOverrides();
      this.resetAllWrap.style.display = count > 0 ? "" : "none";
    }

    listByExt(ext) {
      return this.app.vault.getFiles().filter((f) => f.extension === ext).map((f) => f.path).sort((a, b) => a.localeCompare(b));
    }

    listBasePaths() { return this.listByExt("base"); }
    listMarkdownPaths() { return this.app.vault.getMarkdownFiles().map((f) => f.path).sort((a, b) => a.localeCompare(b)); }
    listScriptPaths() { return this.listByExt("js"); }

    listFolderPaths() {
      const out = [];
      for (const f of this.app.vault.getAllLoadedFiles()) {
        if (f instanceof TFolder && f.path) out.push(f.path);
      }
      return out.sort((a, b) => a.localeCompare(b));
    }

    setRowWarning(warningEl, messageText) { if (warningEl) warningEl.textContent = messageText || ""; }
    createWarningEl(parentEl) { return parentEl.createDiv("ikw-warn-strip"); }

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
      return Boolean(clean && (clean === ".trash" || this.plugin.lib.dirExists(clean)));
    }

    attachDefaultControls(setting, defaultPath, getVal, onReset) {
      const dv = this.defaultOf(defaultPath);
      if (dv === undefined) return { refresh() {} };
      const chip = setting.controlEl.createSpan("ikw-chip is-changed");
      const btn = setting.controlEl.createEl("button", {
        attr: { class: "ikw-reset-btn is-hidden", type: "button", "aria-label": "Reset to default" },
      });
      setIcon(btn, "rotate-ccw");
      setTooltip(btn, `Reset to default (${Array.isArray(dv) ? dv.join(", ") : String(dv)})`);
      const refresh = () => {
        const changed = this.isOverridden(defaultPath, getVal());
        chip.textContent = changed ? "Changed" : "";
        btn.toggleClass("is-hidden", !changed);
        this.refreshResetAllRow();
      };
      btn.addEventListener("click", async () => {
        await onReset(Array.isArray(dv) ? [...dv] : dv);
        refresh();
      });
      refresh();
      return { refresh };
    }

    bindTextField(setting, { getVal, setVal, defaultPath, normalize, placeholder, wide, getSuggestions, onUpdate }) {
      const dv = this.defaultOf(defaultPath);
      let textComp = null;
      const defCtrl = this.attachDefaultControls(setting, defaultPath, getVal, async (defVal) => {
        setVal(defVal);
        if (textComp) textComp.setValue(defVal);
        await this.plugin.saveSettings();
        if (onUpdate) onUpdate(defVal);
      });
      setting.addText((text) => {
        textComp = text;
        text.setPlaceholder(placeholder || (dv !== undefined ? `Default: ${dv}` : "Not set")).setValue(getVal() || "");
        if (wide) text.inputEl.addClass("ikw-path-input");
        const apply = (val, immediate) => {
          const clean = normalize ? normalize(val) : val.trim();
          setVal(clean);
          if (immediate) this.plugin.saveSettings();
          else this.plugin.saveSettingsDebounced();
          defCtrl.refresh();
          if (onUpdate) onUpdate(clean);
        };
        text.onChange((val) => apply(val, false));
        text.inputEl.addEventListener("blur", async () => {
          const cur = normalize ? normalize(text.getValue()) : text.getValue().trim();
          if (dv !== undefined && cur === "") {
            setVal(dv);
            text.setValue(dv);
            await this.plugin.saveSettings();
            defCtrl.refresh();
            if (onUpdate) onUpdate(dv);
          }
        });
        if (getSuggestions) new PathSuggest(this.app, text.inputEl, getSuggestions, (val) => apply(val, true));
      });
    }

    renderBasePickerRow(parentEl, label, desc, getVal, setVal, opts = {}) {
      const setting = new Setting(parentEl).setName(label).setDesc(desc);
      if (opts.anchorId) setting.settingEl.dataset.ikwAnchor = opts.anchorId;
      const countEl = setting.controlEl.createSpan("ikw-chip");
      const warnEl = this.createWarningEl(parentEl);
      const refreshBase = (val) => {
        const clean = normRel(val);
        if (!clean) {
          countEl.textContent = "Not set";
          countEl.className = "ikw-chip is-muted";
          this.setRowWarning(warnEl, "");
          return;
        }
        const ev = this.plugin.lib.evalBase(clean);
        if (!ev.ok) {
          countEl.textContent = "Missing";
          countEl.className = "ikw-chip is-warn";
          this.setRowWarning(warnEl, ev.error);
        } else {
          const n = ev.files.length;
          countEl.textContent = `${n} ${n === 1 ? "note" : "notes"}`;
          countEl.className = "ikw-chip is-muted";
          this.setRowWarning(warnEl, "");
        }
      };
      this.bindTextField(setting, {
        getVal, setVal, defaultPath: opts.defaultPath, normalize: normRel, wide: true,
        getSuggestions: () => this.listBasePaths(),
        onUpdate: (v) => { refreshBase(v); if (opts.onAfterChange) opts.onAfterChange(v); },
      });
      refreshBase(getVal());
    }

    renderFilePickerRow(parentEl, label, desc, getVal, setVal, getSuggestions, onAfterChange, missingPrefix = "Note not found", opts = {}) {
      const setting = new Setting(parentEl).setName(label).setDesc(desc);
      if (opts.anchorId) setting.settingEl.dataset.ikwAnchor = opts.anchorId;
      const chip = setting.controlEl.createSpan("ikw-chip");
      const warnEl = this.createWarningEl(parentEl);
      const refreshFile = (val) => {
        const clean = normRel(val);
        const missing = Boolean(clean) && !this.fileExists(clean);
        chip.textContent = missing ? "Missing" : opts.requiredChip && !clean ? "Not set" : "";
        chip.className = `ikw-chip is-${missing ? "warn" : opts.requiredChip || "muted"}`;
        this.setRowWarning(warnEl, missing ? `${missingPrefix}: ${clean}.` : "");
      };
      this.bindTextField(setting, {
        getVal, setVal, defaultPath: opts.defaultPath, normalize: normRel, wide: true, getSuggestions,
        onUpdate: (v) => { refreshFile(v); if (onAfterChange) onAfterChange(v); },
      });
      refreshFile(getVal());
    }

    renderTextRow(parentEl, label, desc, getVal, setVal, opts = {}) {
      const setting = new Setting(parentEl).setName(label).setDesc(desc);
      if (opts.anchorId) setting.settingEl.dataset.ikwAnchor = opts.anchorId;
      const reqChip = opts.requiredChip ? setting.controlEl.createSpan(`ikw-chip is-${opts.requiredChip}`) : null;
      const refreshReq = (val) => { if (reqChip) reqChip.textContent = String(val || "").trim() ? "" : "Not set"; };
      this.bindTextField(setting, {
        getVal, setVal, defaultPath: opts.defaultPath, placeholder: opts.placeholder, wide: opts.wide,
        onUpdate: refreshReq,
      });
      refreshReq(getVal());
    }

    getTabs() {
      const tabs = [
        { id: "general", label: "General", icon: "settings" },
        { id: "kinds", label: "Note kinds", icon: "database" },
        { id: "templates", label: "Templates", icon: "file-text" },
      ];
      if ((this.plugin.extensionSettingsSections || []).length > 0) {
        tabs.push({ id: "extensions", label: "Extensions", icon: "puzzle" });
      }
      tabs.push({ id: "properties", label: "Properties", icon: "tags" });
      return tabs;
    }

    display() {
      const { containerEl } = this;
      containerEl.empty();
      containerEl.addClass("ikw-settings");
      this.expanded.clear();

      const tabs = this.getTabs();
      if (!tabs.some((t) => t.id === this.activeTab)) this.activeTab = "general";

      const searchWrap = containerEl.createDiv("ikw-search");
      this.searchComp = new SearchComponent(searchWrap)
        .setPlaceholder("Search settings…")
        .setValue(this.searchQuery)
        .onChange((val) => {
          this.searchQuery = val;
          if (this.tabsEl) this.tabsEl.toggleClass("is-hidden", Boolean(val.trim()));
          this.renderBody();
        });

      this.tabsEl = containerEl.createDiv("ikw-tabs");
      if (this.searchQuery.trim()) this.tabsEl.addClass("is-hidden");
      for (const tab of tabs) {
        const btn = this.tabsEl.createEl("button", {
          attr: { class: `ikw-tab${tab.id === this.activeTab ? " is-active" : ""}`, type: "button", "data-tab": tab.id, "aria-label": tab.label },
        });
        setTooltip(btn, tab.label);
        const iconEl = btn.createSpan("ikw-tab-icon");
        setIcon(iconEl, tab.icon);
        btn.createSpan("ikw-tab-label").textContent = tab.label;
        btn.addEventListener("click", () => {
          if (this.activeTab === tab.id) return;
          this.activeTab = tab.id;
          this.syncTabBar();
          this.renderBody();
        });
      }

      this.bodyEl = containerEl.createDiv("ikw-body");
      this.renderBody();
    }

    syncTabBar() {
      if (!this.tabsEl) return;
      for (const btn of this.tabsEl.querySelectorAll(".ikw-tab")) {
        btn.toggleClass("is-active", btn.dataset.tab === this.activeTab);
      }
    }

    renderBody() {
      if (!this.bodyEl) return;
      this.bodyEl.empty();
      this.resetAllWrap = null;
      if (this.searchQuery.trim()) {
        this.renderSearchResults(this.bodyEl, this.searchQuery.trim());
        return;
      }
      const tabHandlers = {
        general: () => this.renderGeneralTab(this.bodyEl),
        kinds: () => this.renderKindsTab(this.bodyEl),
        templates: () => this.renderTemplatesTab(this.bodyEl),
        extensions: () => this.renderExtensionsTab(this.bodyEl),
        properties: () => this.renderPropertiesTab(this.bodyEl),
      };
      if (tabHandlers[this.activeTab]) tabHandlers[this.activeTab]();
    }

    buildSearchIndex() {
      const s = this.plugin.settings;
      const items = [
        { id: "owner.username", tab: "general", label: "Your handle", desc: "Your username for matching your person page and blockers.", val: s.owner.username },
        { id: "owner.words", tab: "general", label: "Words that mean you", desc: "Words in a blocker that mean a task is waiting on you, separated by commas.", val: (s.owner.words || []).join(", ") },
        ...GENERAL_KEY_NOTES.map((n) => ({ id: n.key, tab: "general", label: n.label, desc: n.desc, val: getAt(s, n.key) })),
        { id: "priorities", tab: "general", label: "Priorities", desc: "Order task priorities from highest to lowest.", val: (s.priorities || []).join(", ") },
        { id: "folders.archive", tab: "general", label: "Archive folders", desc: "Folders of finished work skipped by active widgets.", val: (s.folders.archive || []).join(", ") },
        { id: "folders.skip", tab: "general", label: "Skip folders", desc: "Scratch, trash, or helper folders ignored by widgets.", val: (s.folders.skip || []).join(", ") },
        { id: "tools.import", tab: "general", label: "Import from settings notes", desc: "Copy values from legacy _/settings/ notes in this vault.", val: "" },
        ...KIND_DEFS.map((d) => ({ id: `kinds.${d.key}`, tab: "kinds", label: d.label, desc: d.desc, val: s.kinds[d.key] })),
        ...TEMPLATE_DEFS.map((d) => ({ id: `templates.${d.key}`, tab: "templates", label: d.label, desc: d.desc, val: s.templates[d.key] })),
        ...TASK_SECTION_DEFS.map((d) => ({ id: `taskSections.${d.key}`, tab: "templates", cardKey: "tpl:task", label: d.label, desc: d.desc, val: s.taskSections[d.key] })),
        ...DAILY_SECTION_DEFS.map((d) => ({ id: `daily.sections.${d.key}`, tab: "templates", cardKey: "tpl:daily", label: d.label, desc: d.desc, val: s.daily.sections[d.key] })),
        ...[...PROPERTY_DEFS, ...(this.plugin.extensionPropertyDefs || [])].map((d) => ({ id: `properties.${d.key}`, tab: "properties", label: d.label, desc: d.desc, val: s.properties[d.key] })),
      ];
      for (const sec of this.plugin.extensionSettingsSections || []) {
        const cardKey = `ext:${sec.id}`;
        items.push({ id: `ext.${sec.id}`, tab: "extensions", cardKey, label: sec.title || sec.id, desc: sec.desc || "", val: "" });
        for (const sub of sec.searchItems || []) {
          const v = sub.getValue ? sub.getValue(s) : getAt(s, sub.id);
          items.push({ id: sub.anchorId || sub.id, tab: "extensions", cardKey, label: sub.label, desc: sub.desc || "", val: v == null ? "" : typeof v === "string" ? v : JSON.stringify(v) });
        }
      }
      return items;
    }

    renderSearchResults(hostEl, query) {
      const q = query.toLowerCase();
      const tabLabels = Object.fromEntries(this.getTabs().map((t) => [t.id, t.label]));
      const hits = this.buildSearchIndex().filter((it) => `${it.label} ${it.desc} ${it.id} ${it.val || ""}`.toLowerCase().includes(q));
      if (!hits.length) {
        hostEl.createDiv("ikw-empty-hint").textContent = `No settings match "${query}".`;
        return;
      }
      const listEl = hostEl.createDiv("ikw-hits");
      for (const hit of hits) {
        const row = listEl.createEl("button", { attr: { class: "ikw-hit", type: "button" } });
        const main = row.createDiv("ikw-hit-main");
        main.createDiv("ikw-hit-name").textContent = hit.label;
        if (hit.desc) main.createDiv("ikw-hit-desc").textContent = hit.desc;
        row.createSpan("ikw-hit-tag").textContent = tabLabels[hit.tab] || hit.tab;
        setIcon(row.createSpan("ikw-hit-go"), "chevron-right");
        row.addEventListener("click", () => this.jumpToHit(hit));
      }
    }

    jumpToHit(hit) {
      this.searchQuery = "";
      if (this.searchComp) this.searchComp.setValue("");
      if (this.tabsEl) this.tabsEl.removeClass("is-hidden");
      this.activeTab = hit.tab;
      if (hit.cardKey) this.expanded.add(hit.cardKey);
      this.syncTabBar();
      this.renderBody();
      const target = this.bodyEl?.querySelector(`[data-ikw-anchor="${CSS.escape(hit.id)}"]`);
      if (target) {
        target.scrollIntoView({ behavior: "smooth", block: "center" });
        target.addClass("ikw-flash");
        setTimeout(() => target.removeClass("ikw-flash"), 1850);
      }
    }

    renderGeneralTab(hostEl) {
      const s = this.plugin.settings;

      new Setting(hostEl).setName("Owner").setHeading();
      this.renderTextRow(hostEl, "Your handle", "Your username for matching your person page and blockers.", () => s.owner.username || "", (v) => { s.owner.username = v; }, { anchorId: "owner.username", requiredChip: "warn" });
      this.renderTextRow(hostEl, "Words that mean you", "Words in a blocker that mean a task is waiting on you, separated by commas.", () => (s.owner.words || []).join(", "), (v) => { s.owner.words = v.split(",").map((w) => w.trim()).filter(Boolean); }, { anchorId: "owner.words", wide: true });

      new Setting(hostEl).setName("Key notes").setHeading();
      for (const n of GENERAL_KEY_NOTES) {
        this.renderFilePickerRow(hostEl, n.label, n.desc, () => getAt(s, n.key) || "", (v) => setAt(s, n.key, v), () => this.listMarkdownPaths(), null, "Note not found", {
          defaultPath: this.defaultOf(n.key) !== undefined ? n.key : "", anchorId: n.key, requiredChip: n.requiredChip,
        });
      }

      const priHead = new Setting(hostEl).setName("Priorities").setDesc("Order task priorities from highest to lowest.").setHeading();
      priHead.settingEl.dataset.ikwAnchor = "priorities";
      const priListEl = hostEl.createDiv("ikw-list");
      const priWarnEl = this.createWarningEl(hostEl);
      let priDefCtrl = null;

      const movePriority = async (idx, delta) => {
        const next = idx + delta;
        if (next < 0 || next >= s.priorities.length) return;
        [s.priorities[idx], s.priorities[next]] = [s.priorities[next], s.priorities[idx]];
        await this.plugin.saveSettings();
        rebuildPriorities();
      };

      const rebuildPriorities = () => {
        priListEl.empty();
        this.setRowWarning(priWarnEl, s.priorities.length === 0 ? "Add at least one priority." : "");
        if (!s.priorities.length) {
          priListEl.createDiv("ikw-empty-hint").textContent = "Not set";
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
                if (priDefCtrl) priDefCtrl.refresh();
              });
            });
            row.addExtraButton((b) => b.setIcon("arrow-up").setTooltip("Move up").setDisabled(idx === 0).onClick(() => movePriority(idx, -1)));
            row.addExtraButton((b) => b.setIcon("arrow-down").setTooltip("Move down").setDisabled(idx === s.priorities.length - 1).onClick(() => movePriority(idx, 1)));
            row.addExtraButton((b) => b.setIcon("trash").setTooltip("Remove").onClick(async () => {
              s.priorities.splice(idx, 1);
              await this.plugin.saveSettings();
              rebuildPriorities();
            }));
          });
        }
        if (priDefCtrl) priDefCtrl.refresh();
      };

      priDefCtrl = this.attachDefaultControls(priHead, "priorities", () => s.priorities, async (dv) => {
        s.priorities = [...dv];
        await this.plugin.saveSettings();
        rebuildPriorities();
      });
      rebuildPriorities();

      new Setting(hostEl).setClass("ikw-list-add-row").addButton((btn) =>
        btn.setButtonText("Add priority").onClick(async () => {
          s.priorities.push("");
          rebuildPriorities();
        })
      );

      new Setting(hostEl).setName("Folders to leave out").setHeading();
      this.renderFolderList(hostEl, "folders.archive", "Archive folders", "Folders of finished work skipped by active widgets.", s.folders.archive, "Add archive folder");
      this.renderFolderList(hostEl, "folders.skip", "Skip folders", "Scratch, trash, or helper folders ignored by widgets.", s.folders.skip, "Add skip folder");

      new Setting(hostEl).setName("Vault tools").setHeading();
      const importRow = new Setting(hostEl)
        .setName("Import from settings notes")
        .setDesc("Copy values from legacy _/settings/ notes in this vault.");
      importRow.settingEl.dataset.ikwAnchor = "tools.import";
      const importStatusEl = hostEl.createDiv("ikw-status-strip");
      importStatusEl.textContent = this.importFeedback;
      importRow.addButton((btn) =>
        btn.setButtonText("Import from settings notes").onClick(async () => {
          const res = importFromSettingsNotes(this.app, this.plugin.settings, {
            extraSections: this.plugin.extensionSettingsSections || [],
          });
          if (res.notesFound.length === 0) {
            this.importFeedback = "No settings notes found under _/settings/.";
            importStatusEl.textContent = this.importFeedback;
            new Notice(this.importFeedback);
            return;
          }
          this.plugin.settings = res.settings;
          await this.plugin.saveSettings();
          const names = res.notesFound.map((p) => p.split("/").pop().replace(/\.md$/, "")).join(", ");
          this.importFeedback =
            res.changedCount === 0
              ? `No changes (${res.importedCount} settings already matched ${res.notesFound.length} notes: ${names}).`
              : `Updated ${res.changedCount} of ${res.importedCount} settings from ${res.notesFound.length} notes (${names}).`;
          new Notice(res.changedCount === 0 ? "No setting changes found." : `Updated ${res.changedCount} settings.`);
          this.renderBody();
        })
      );

      this.resetAllWrap = hostEl.createDiv();
      new Setting(this.resetAllWrap)
        .setName("Reset all to defaults")
        .setDesc("Restore every changed setting back to the shared defaults.")
        .addButton((btn) =>
          btn.setButtonText("Reset all to defaults").setWarning().onClick(() => {
            const count = this.countOverrides();
            if (count <= 0) return;
            new ConfirmResetModal(this.app, count, () => this.resetAllToDefaults()).open();
          })
        );
      this.refreshResetAllRow();
    }

    createCollapsibleCard(hostEl, { cardKey, anchorId, title, desc, drawerLabel, onFirstOpen }) {
      const wrap = hostEl.createDiv("ikw-card-wrap");
      const setting = new Setting(wrap);
      if (desc) setting.setDesc(desc);
      if (anchorId) setting.settingEl.dataset.ikwAnchor = anchorId;

      const headRow = setting.nameEl.createDiv({ attr: { class: "ikw-card-head-row", role: "button", tabindex: "0" } });
      const chev = headRow.createSpan("ikw-chevron");
      setIcon(chev, "chevron-right");
      headRow.createSpan({ text: title });

      const warnEl = setting.settingEl.createDiv("ikw-warn-strip");
      const drawerEl = setting.settingEl.createDiv("ikw-card-drawer");
      if (drawerLabel) drawerEl.createDiv("ikw-drawer-label").textContent = drawerLabel;
      const drawerBody = drawerEl.createDiv("ikw-drawer-body");
      let openedOnce = false;

      const syncOpen = () => {
        const open = this.expanded.has(cardKey);
        chev.toggleClass("is-open", open);
        headRow.setAttribute("aria-expanded", String(open));
        drawerEl.toggleClass("is-hidden", !open);
        if (open && !openedOnce && typeof onFirstOpen === "function") {
          openedOnce = true;
          onFirstOpen(drawerBody);
        }
      };
      const toggleOpen = () => {
        if (this.expanded.has(cardKey)) this.expanded.delete(cardKey);
        else this.expanded.add(cardKey);
        syncOpen();
      };
      headRow.addEventListener("click", toggleOpen);
      headRow.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggleOpen(); }
      });

      return { setting, warnEl, drawerEl, drawerBody, syncOpen };
    }

    renderKindsTab(hostEl) {
      const s = this.plugin.settings;
      for (const def of KIND_DEFS) {
        this.renderBasePickerRow(hostEl, def.label, def.desc, () => s.kinds[def.key], (v) => { s.kinds[def.key] = v; }, {
          defaultPath: `kinds.${def.key}`, anchorId: `kinds.${def.key}`,
        });
      }
    }

    renderTemplatesTab(hostEl) {
      const s = this.plugin.settings;
      const rank = (k) => (k === "task" ? 0 : k === "daily" ? 1 : 2);
      for (const def of [...TEMPLATE_DEFS].sort((a, b) => rank(a.key) - rank(b.key))) {
        if (def.key === "task") {
          this.renderTemplateCard(hostEl, def, "tpl:task", TASK_SECTION_DEFS, s.taskSections, "taskSections");
        } else if (def.key === "daily") {
          this.renderTemplateCard(hostEl, def, "tpl:daily", DAILY_SECTION_DEFS, s.daily.sections, "daily.sections");
        } else {
          this.renderFilePickerRow(
            hostEl, def.label, def.desc, () => s.templates[def.key], (v) => { s.templates[def.key] = v; },
            () => this.listMarkdownPaths(), null, "Note not found",
            { defaultPath: `templates.${def.key}`, anchorId: `templates.${def.key}` }
          );
        }
      }
    }

    renderTemplateCard(hostEl, def, cardKey, sectionDefs, valuesObj, sectionPrefix) {
      const s = this.plugin.settings;
      const { setting, warnEl, drawerBody, syncOpen } = this.createCollapsibleCard(hostEl, {
        cardKey, anchorId: `templates.${def.key}`, title: def.label, desc: def.desc, drawerLabel: "Headings in this template",
      });
      const summaryChip = setting.controlEl.createSpan("ikw-chip");

      const refreshSummary = () => {
        const clean = normRel(s.templates[def.key]);
        if (!clean || !this.fileExists(clean)) {
          summaryChip.textContent = clean ? "Missing" : "Not set";
          summaryChip.className = clean ? "ikw-chip is-warn" : "ikw-chip is-muted";
          return;
        }
        const headings = getTemplateHeadings(this.app, clean);
        const missing = sectionDefs.filter((sd) => valuesObj[sd.key] && !sd.allowCustom && !headings.includes(valuesObj[sd.key])).length;
        summaryChip.textContent = missing > 0 ? `${missing} missing` : `${sectionDefs.length} headings`;
        summaryChip.className = missing > 0 ? "ikw-chip is-warn" : "ikw-chip is-muted";
      };

      const refreshAll = () => {
        const clean = normRel(s.templates[def.key]);
        this.setRowWarning(warnEl, clean && !this.fileExists(clean) ? `Note not found: ${clean}.` : "");
        this.renderSectionDropdowns(drawerBody, clean, def.label, sectionDefs, valuesObj, sectionPrefix, refreshSummary);
        refreshSummary();
      };

      this.bindTextField(setting, {
        getVal: () => s.templates[def.key], setVal: (v) => { s.templates[def.key] = v; },
        defaultPath: `templates.${def.key}`, normalize: normRel, wide: true,
        getSuggestions: () => this.listMarkdownPaths(), onUpdate: refreshAll,
      });
      refreshAll();
      syncOpen();
    }

    renderExtensionsTab(hostEl) {
      const s = this.plugin.settings;
      for (const sec of this.plugin.extensionSettingsSections || []) {
        const cardKey = `ext:${sec.id}`;
        const hasToggle = typeof sec.isEnabled === "function" && typeof sec.setEnabled === "function";
        let statusChip = null;
        const refreshStatus = () => {
          if (!statusChip) return;
          if (typeof sec.status === "function") {
            const st = sec.status(s, this);
            statusChip.textContent = st?.label || "";
            statusChip.className = `ikw-chip is-${st?.tone || "muted"}`;
          } else if (hasToggle) {
            const on = Boolean(sec.isEnabled(s));
            statusChip.textContent = on ? "On" : "Off";
            statusChip.className = `ikw-chip is-${on ? "ok" : "muted"}`;
          }
        };
        const { setting, syncOpen } = this.createCollapsibleCard(hostEl, {
          cardKey, anchorId: `ext.${sec.id}`, title: sec.title || sec.id, desc: sec.desc || "",
          onFirstOpen: (body) => {
            if (typeof sec.render === "function") sec.render(body, this, { refreshStatus });
          },
        });
        statusChip = setting.controlEl.createSpan("ikw-chip");
        if (hasToggle) {
          setting.addToggle((toggle) => {
            toggle.setValue(Boolean(sec.isEnabled(s))).onChange(async (val) => {
              sec.setEnabled(s, Boolean(val));
              await this.plugin.saveSettings();
              if (val) this.expanded.add(cardKey);
              else this.expanded.delete(cardKey);
              syncOpen();
              refreshStatus();
            });
          });
        }
        refreshStatus();
        syncOpen();
      }
    }

    renderPropertiesTab(hostEl) {
      const s = this.plugin.settings;
      hostEl.createDiv("ikw-section-note").textContent =
        "Property names used on your notes. Change these only if your vault uses different names.";
      for (const def of [...PROPERTY_DEFS, ...(this.plugin.extensionPropertyDefs || [])]) {
        const keyPath = `properties.${def.key}`;
        this.renderTextRow(hostEl, def.label, def.desc, () => s.properties[def.key] || "", (v) => { s.properties[def.key] = v; }, {
          defaultPath: this.defaultOf(keyPath) !== undefined ? keyPath : "", anchorId: keyPath,
        });
      }
    }

    renderSectionDropdowns(hostEl, templatePath, templateLabel, defs, valuesObj, keyPrefix, onSummaryChange) {
      hostEl.empty();
      const cleanPath = normRel(templatePath);
      const templateOk = Boolean(cleanPath && this.fileExists(cleanPath));
      const templateHeadings = templateOk ? getTemplateHeadings(this.app, cleanPath) : [];

      for (const def of defs) {
        const keyPath = `${keyPrefix}.${def.key}`;
        const setting = new Setting(hostEl).setName(def.label).setDesc(def.desc);
        setting.settingEl.dataset.ikwAnchor = keyPath;
        const warnEl = this.createWarningEl(hostEl);
        const curVal = valuesObj[def.key] || "";
        let ddComp = null;

        const updateWarn = (val) => {
          if (!templateOk) {
            this.setRowWarning(warnEl, val && !def.allowCustom ? `Cannot check heading "${val}" because the ${templateLabel.toLowerCase()} is missing.` : "");
            return;
          }
          const ok = !val || templateHeadings.includes(val) || Boolean(def.allowCustom);
          this.setRowWarning(warnEl, ok ? "" : `Heading "${val}" was not found in ${cleanPath}.`);
        };

        const defCtrl = this.attachDefaultControls(setting, keyPath, () => valuesObj[def.key] || "", async (dv) => {
          valuesObj[def.key] = dv;
          await this.plugin.saveSettings();
          this.renderSectionDropdowns(hostEl, templatePath, templateLabel, defs, valuesObj, keyPrefix, onSummaryChange);
          if (typeof onSummaryChange === "function") onSummaryChange();
        });

        setting.addDropdown((dd) => {
          ddComp = dd;
          if (!templateOk) {
            dd.addOption("", cleanPath ? `${templateLabel} not found` : `Choose a ${templateLabel.toLowerCase()} first`);
            if (curVal) dd.addOption(curVal, def.allowCustom ? curVal : `${curVal} (template missing)`);
            dd.setValue(curVal || "").setDisabled(true);
            updateWarn(curVal);
            return;
          }
          dd.addOption("", "Not set");
          for (const h of templateHeadings) dd.addOption(h, h);
          if (curVal && !templateHeadings.includes(curVal)) dd.addOption(curVal, def.allowCustom ? curVal : `${curVal} (missing)`);
          dd.setValue(curVal);
          updateWarn(curVal);
          dd.onChange(async (val) => {
            const dv = this.defaultOf(keyPath);
            const nextVal = !val && dv !== undefined ? dv : val;
            valuesObj[def.key] = nextVal;
            if (nextVal !== val && ddComp) ddComp.setValue(nextVal);
            await this.plugin.saveSettings();
            updateWarn(nextVal);
            defCtrl.refresh();
            if (typeof onSummaryChange === "function") onSummaryChange();
          });
        });
      }
    }

    renderFolderList(containerEl, anchorId, label, desc, listArr, addLabel) {
      const head = new Setting(containerEl).setName(label).setDesc(desc).setClass("ikw-sublist-header");
      head.settingEl.dataset.ikwAnchor = anchorId;
      const listEl = containerEl.createDiv("ikw-list");

      const rebuild = () => {
        listEl.empty();
        if (listArr.length === 0) {
          listEl.createDiv("ikw-empty-hint").textContent = "Not set";
          return;
        }
        listArr.forEach((folderPath, idx) => {
          const row = new Setting(listEl).setClass("ikw-list-row");
          row.infoEl.remove();
          const warnEl = this.createWarningEl(listEl);
          const refreshFolder = (val) => {
            const clean = normRel(val);
            this.setRowWarning(warnEl, clean && !this.folderExists(clean) ? `Folder not found: ${clean}.` : "");
          };
          row.addText((text) => {
            text.setPlaceholder("Folder path").setValue(folderPath || "");
            text.inputEl.addClass("ikw-path-input");
            const apply = (val, immediate) => {
              listArr[idx] = normRel(val);
              if (immediate) this.plugin.saveSettings();
              else this.plugin.saveSettingsDebounced();
              refreshFolder(listArr[idx]);
            };
            text.onChange((val) => apply(val, false));
            new PathSuggest(this.app, text.inputEl, () => this.listFolderPaths(), (val) => apply(val, true));
          });
          row.addExtraButton((btn) =>
            btn.setIcon("trash").setTooltip("Remove").onClick(async () => {
              listArr.splice(idx, 1);
              await this.plugin.saveSettings();
              rebuild();
            })
          );
          refreshFolder(folderPath);
        });
      };

      rebuild();
      new Setting(containerEl).setClass("ikw-list-add-row").addButton((btn) =>
        btn.setButtonText(addLabel).onClick(async () => {
          listArr.push("");
          rebuild();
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
