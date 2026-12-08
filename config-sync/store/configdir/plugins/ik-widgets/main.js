"use strict";

const fs = require("fs");
const path = require("path");
const obsidian = require("obsidian");

const BLOCKED_OPTION_KEYS = new Set(["__proto__", "constructor", "prototype"]);

// Shared defaults ship with the plugin in defaults.json. A vault's data.json
// keeps only the values that differ, so a blank field means "use the default".
function isPlainObject(v) {
  return Boolean(v) && typeof v === "object" && !Array.isArray(v);
}

function isBlankSetting(v) {
  return v === "" || v === null || v === undefined || (Array.isArray(v) && v.length === 0);
}

function readDefaults(pluginDir) {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(pluginDir, "defaults.json"), "utf8"));
    return isPlainObject(raw) ? raw : {};
  } catch {
    return {};
  }
}

// Fills the blank fields of `settings` from `defaults`, in place.
function fillFromDefaults(settings, defaults) {
  for (const [k, dv] of Object.entries(defaults)) {
    if (BLOCKED_OPTION_KEYS.has(k)) continue;
    if (isPlainObject(dv)) {
      if (isPlainObject(settings[k])) fillFromDefaults(settings[k], dv);
      else if (isBlankSetting(settings[k])) settings[k] = JSON.parse(JSON.stringify(dv));
    } else if (isBlankSetting(settings[k])) {
      settings[k] = Array.isArray(dv) ? [...dv] : dv;
    }
  }
  return settings;
}

// Returns a copy of `settings` without the values that equal their default.
function withoutDefaults(settings, defaults) {
  const out = JSON.parse(JSON.stringify(settings));
  const strip = (node, defs) => {
    for (const [k, dv] of Object.entries(defs)) {
      if (BLOCKED_OPTION_KEYS.has(k) || !(k in node)) continue;
      if (isPlainObject(dv)) {
        if (!isPlainObject(node[k])) continue;
        strip(node[k], dv);
        if (Object.keys(node[k]).length === 0) delete node[k];
      } else if (JSON.stringify(node[k]) === JSON.stringify(dv)) {
        delete node[k];
      }
    }
  };
  strip(out, defaults);
  return out;
}

function sanitizeJsonValue(val, depth = 0) {
  if (val === null || val === undefined) return val;
  if (typeof val !== "object") return val;
  if (depth >= 8) return null;
  if (Array.isArray(val)) return val.map((v) => sanitizeJsonValue(v, depth + 1));
  const out = Object.create(null);
  for (const [k, v] of Object.entries(val)) {
    if (BLOCKED_OPTION_KEYS.has(k)) continue;
    out[k] = sanitizeJsonValue(v, depth + 1);
  }
  return out;
}

function coerceOptionValue(raw) {
  const s = String(raw ?? "").trim();
  if (s === "true") return true;
  if (s === "false") return false;
  if (/^-?\d+(?:\.\d+)?$/.test(s)) {
    const n = Number(s);
    if (Number.isFinite(n)) return n;
  }
  if ((s.startsWith("{") && s.endsWith("}")) || (s.startsWith("[") && s.endsWith("]"))) {
    try {
      return sanitizeJsonValue(JSON.parse(s));
    } catch {
      return s;
    }
  }
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    if (s.length >= 2) return s.slice(1, -1);
  }
  return s;
}

function parseCodeBlockHeader(source) {
  const lines = String(source || "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return { id: "", optionLines: [] };
  return { id: lines[0].toLowerCase(), optionLines: lines.slice(1) };
}

function parseCodeBlockOptions(optionLines, allowedKeys) {
  const options = Object.create(null);
  const allow = Array.isArray(allowedKeys) && allowedKeys.length > 0 ? new Set(allowedKeys.map(String)) : new Set();
  for (const line of optionLines) {
    const idx = line.indexOf(":");
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim();
    const rawVal = line.slice(idx + 1).trim();
    if (!key || BLOCKED_OPTION_KEYS.has(key) || !allow.has(key)) continue;
    options[key] = coerceOptionValue(rawVal);
  }
  return options;
}

function sanitizeInputObject(rawInput, allowedKeys) {
  const out = Object.create(null);
  if (!rawInput || typeof rawInput !== "object") return out;
  const allow = Array.isArray(allowedKeys) && allowedKeys.length > 0 ? new Set(allowedKeys.map(String)) : new Set();
  for (const [k, v] of Object.entries(rawInput)) {
    if (!k || BLOCKED_OPTION_KEYS.has(k) || !allow.has(k)) continue;
    out[k] = sanitizeJsonValue(v);
  }
  return out;
}

class WidgetCodeBlock extends obsidian.MarkdownRenderChild {
  constructor(containerEl, plugin, widget, input, sourcePath) {
    super(containerEl);
    this.plugin = plugin;
    this.widget = widget;
    this.input = input;
    this.sourcePath = sourcePath;
    this.renderSeq = 0;
    this.unsubscribe = null;
    this.hasRendered = false;
    this.usedStable = false;
    this.lastError = "";
    this.pendingRefresh = null;
  }

  onload() {
    this.plugin.activeBlocks.add(this);
    this.plugin.blockByEl.set(this.containerEl, this);
    this.unsubscribe = this.plugin.onRefresh(() => {
      if (this.widget.noAutoRefresh) return;
      this.refresh();
    });
    this.refresh();
  }

  onunload() {
    this.renderSeq += 1;
    this.pendingRefresh = null;
    this.plugin.activeBlocks.delete(this);
    this.plugin.blockByEl.delete(this.containerEl);
    if (this.unsubscribe) {
      this.unsubscribe();
      this.unsubscribe = null;
    }
    if (this.plugin.lib) {
      this.plugin.lib.clearStableContainer(this.containerEl);
    }
  }

  refresh() {
    const seq = ++this.renderSeq;
    const p = this._runRefresh(seq).finally(() => {
      if (seq === this.renderSeq && this.pendingRefresh === p) {
        this.pendingRefresh = null;
      }
    });
    this.pendingRefresh = p;
    return p;
  }

  async _runRefresh(seq) {
    const W = this.plugin.lib;
    const app = this.plugin.app;

    if (this.hasRendered && !this.usedStable) {
      this.containerEl.replaceChildren();
    }

    const dv = this.plugin.createDvStandIn(app, this.containerEl, this.sourcePath, this);
    const ctx = {
      app,
      plugin: this.plugin,
      W,
      dv,
      input: this.input,
      container: this.containerEl,
      sourcePath: this.sourcePath,
    };

    try {
      await this.widget.render(ctx);
      if (seq !== this.renderSeq) return;
      this.hasRendered = true;
      this.usedStable = Boolean(dv._usedStable);
      this.lastError = "";
    } catch (err) {
      if (seq !== this.renderSeq) return;
      W.clearStableContainer(this.containerEl);
      this.usedStable = false;
      this.hasRendered = true;
      const msg = err?.message || String(err);
      this.lastError = msg;
      this.containerEl.replaceChildren(W.message(`Widget "${this.widget.id}" error: ${msg}`, "error"));
    }
  }
}

class IkWidgetsPlugin extends obsidian.Plugin {
  async onload() {
    this.obsidian = obsidian;
    this.vaultVersion = 1;
    this.refreshListeners = new Set();
    this.refreshTimer = null;
    this.saveTimer = null;
    this.savePending = false;
    this.loadedSiblingPaths = [];
    this.widgets = new Map();
    this.widgetLoadErrors = new Map();
    this.extensionLoadErrors = new Map();
    this.extensionSettingsSections = [];
    this.extensionPropertyDefs = [];
    this.extensionRelevantFileChecks = [];
    this.extensionCleanups = [];
    this.activeBlocks = new Set();
    this.blockByEl = new WeakMap();
    this.meetingPrepExtras = null;

    const basePath = this.app?.vault?.adapter?.basePath;
    if (!basePath || !this.manifest?.dir) {
      new obsidian.Notice("ik/widgets: desktop filesystem adapter is unavailable; plugin disabled.", 8000);
      throw new Error("ik/widgets requires a desktop filesystem adapter.");
    }

    const nodeRequire = (typeof window !== "undefined" && typeof window.require === "function" && window.require) || require;
    const pluginDir = path.join(basePath, this.manifest.dir);
    this.pluginDir = pluginDir;
    const realPluginDir = fs.realpathSync(pluginDir);

    // Only code that really lives inside the plugin folder is loaded: a
    // symlink or a ".." segment that points elsewhere is refused.
    const loadSibling = (relPath) => {
      const full = path.join(pluginDir, relPath);
      const real = fs.realpathSync(full);
      if (!real.startsWith(realPluginDir + path.sep)) {
        throw new Error(`refusing to load code outside the plugin folder: ${relPath}`);
      }
      if (nodeRequire.cache && typeof nodeRequire.resolve === "function") {
        try {
          delete nodeRequire.cache[nodeRequire.resolve(full)];
        } catch {
          // Not yet in cache.
        }
      }
      const mod = nodeRequire(full);
      this.loadedSiblingPaths.push(full);
      return mod;
    };

    let createLib;
    let createDvStandIn;
    let createSettingsModule;
    let loadingFile = "";
    try {
      loadingFile = "lib.js";
      ({ createLib, createDvStandIn } = loadSibling(loadingFile));
      loadingFile = "settings.js";
      ({ createSettingsModule } = loadSibling(loadingFile));
    } catch (err) {
      this.clearSiblingCache();
      const msg = err?.message || String(err);
      new obsidian.Notice(`ik/widgets: failed to load ${loadingFile} (${msg}).`, 8000);
      throw err;
    }

    this.createDvStandIn = createDvStandIn;
    this.settingsMod = createSettingsModule(obsidian);

    let saved = null;
    try {
      saved = await this.loadData();
    } catch {
      new obsidian.Notice("ik/widgets: settings file could not be read; starting with empty settings.", 8000);
      saved = null;
    }
    this.defaults = readDefaults(pluginDir);
    this.settings = fillFromDefaults(this.settingsMod.normalizeSettings(saved), this.defaults);
    this.lib = createLib(this);

    this.loadWidgets(pluginDir, loadSibling);
    this.loadExtensions(pluginDir, loadSibling);
    if (this.extensionSettingsSections.length > 0) {
      this.settings = fillFromDefaults(
        this.settingsMod.normalizeSettings(saved, this.extensionSettingsSections),
        this.defaults
      );
    }

    this.addSettingTab(new this.settingsMod.IkWidgetsSettingTab(this.app, this));
    loadSibling("insert.js").registerInsertCommand(this, obsidian);

    const mpWidget = this.widgets.get("meeting-prep");
    if (mpWidget && typeof mpWidget.createMeetingPrepExtras === "function") {
      this.meetingPrepExtras = mpWidget.createMeetingPrepExtras(obsidian);
      this.registerView(
        this.meetingPrepExtras.VIEW_TYPE_MEETING_PREP,
        (leaf) => new this.meetingPrepExtras.MeetingPrepView(leaf, this)
      );
      this.addCommand({
        id: "meeting-prep",
        name: "Meeting prep",
        callback: () => this.meetingPrepExtras.runMeetingPrepCommand(this),
      });
    }

    this.registerMarkdownCodeBlockProcessor("ik-widgets", (source, el, ctx) => {
      const { id, optionLines } = parseCodeBlockHeader(source);
      el.dataset.ikwBlock = "1";
      el.dataset.ikwWidget = id || "";
      el.dataset.ikwError = "";
      if (!id) {
        const msg = "Specify a widget name on the first line (for example: meeting-prep).";
        el.dataset.ikwError = "empty widget id";
        el.appendChild(this.lib.message(msg));
        return;
      }
      const widget = this.widgets.get(id);
      if (!widget) {
        if (this.widgetLoadErrors.has(id)) {
          const msg = this.widgetLoadErrors.get(id);
          el.dataset.ikwError = msg;
          el.appendChild(this.lib.message(`Widget "${id}" failed to load: ${msg}`, "error"));
        } else {
          const msg = `Unknown widget: ${id}`;
          el.appendChild(this.lib.message(msg));
        }
        return;
      }
      const input = parseCodeBlockOptions(optionLines, widget.options);
      const child = new WidgetCodeBlock(el, this, widget, input, ctx.sourcePath);
      ctx.addChild(child);
    });

    const isRelevantVaultFile = (file) => {
      const p = String(file?.path || "");
      if (!p || p.startsWith(".obsidian/") || p === ".obsidian" || p.startsWith(".trash/") || p === ".trash") {
        return false;
      }
      if (Array.isArray(file?.children)) return true;
      const ext = String(file?.extension || "").toLowerCase();
      if (ext === "md" || ext === "base") return true;
      for (const checkFn of this.extensionRelevantFileChecks) {
        try {
          if (checkFn(file, this.settings)) return true;
        } catch {
          // Keep check isolated per extension.
        }
      }
      return false;
    };

    this.registerEvent(
      this.app.vault.on("rename", async (file, oldPath) => {
        let blockPathUpdated = false;
        const oldPrefix = oldPath ? `${oldPath}/` : "";
        for (const block of this.activeBlocks) {
          if (block.sourcePath === oldPath) {
            block.sourcePath = file.path;
            blockPathUpdated = true;
          } else if (oldPrefix && block.sourcePath.startsWith(oldPrefix)) {
            block.sourcePath = `${file.path}/${block.sourcePath.slice(oldPrefix.length)}`;
            blockPathUpdated = true;
          }
        }
        if (this.settingsMod.applyRenameToSettings(this.settings, oldPath, file.path, this.extensionSettingsSections)) {
          await this.saveSettings();
        } else if (blockPathUpdated || isRelevantVaultFile(file)) {
          this.scheduleRefresh();
        }
      })
    );
    this.registerEvent(this.app.vault.on("create", (file) => { if (isRelevantVaultFile(file)) this.scheduleRefresh(); }));
    this.registerEvent(this.app.vault.on("delete", (file) => { if (isRelevantVaultFile(file)) this.scheduleRefresh(); }));
    this.registerEvent(this.app.vault.on("modify", (file) => { if (isRelevantVaultFile(file)) this.scheduleRefresh(); }));
    this.registerEvent(this.app.metadataCache.on("changed", (file) => { if (isRelevantVaultFile(file)) this.scheduleRefresh(); }));

    this.app.workspace.onLayoutReady(() => {
      this.rerenderOpenMarkdownLeaves();
    });
  }

  registerWidgetModule(mod, fallbackStem = "") {
    if (!mod || typeof mod !== "object") {
      throw new Error("widget module must export an object");
    }
    const id = String(mod.id || "").trim().toLowerCase();
    if (!id) throw new Error("widget module is missing string id");
    if (typeof mod.render !== "function") throw new Error(`widget "${id}" is missing render(ctx) function`);
    this.widgets.set(id, {
      ...mod,
      id,
      title: String(mod.title || id),
      options: Array.isArray(mod.options) ? mod.options.map(String) : [],
    });
    if (fallbackStem) this.widgetLoadErrors.delete(fallbackStem);
    this.widgetLoadErrors.delete(id);
  }

  loadWidgetsFromDir(dirAbs, relDir, loadSibling, wrapWidget = null) {
    let entries = [];
    try {
      entries = fs
        .readdirSync(dirAbs)
        .filter((name) => name.endsWith(".js") && !name.startsWith("."))
        .sort((a, b) => a.localeCompare(b));
    } catch {
      return;
    }

    for (const filename of entries) {
      const stem = filename.replace(/\.js$/i, "").toLowerCase();
      try {
        let mod = loadSibling(path.join(relDir, filename));
        if (typeof wrapWidget === "function") mod = wrapWidget(mod, stem);
        this.registerWidgetModule(mod, stem);
      } catch (err) {
        const msg = err?.message || String(err);
        this.widgetLoadErrors.set(stem, msg);
      }
    }
  }

  loadWidgets(pluginDir, loadSibling) {
    this.widgets.clear();
    this.widgetLoadErrors.clear();
    this.loadWidgetsFromDir(path.join(pluginDir, "widgets"), "widgets", loadSibling);
  }

  loadExtensions(pluginDir, loadSibling) {
    this.extensionLoadErrors.clear();
    const extRoot = path.join(pluginDir, "extensions");
    let entries = [];
    try {
      entries = fs
        .readdirSync(extRoot, { withFileTypes: true })
        .filter((d) => d.isDirectory() && !d.name.startsWith("."))
        .map((d) => d.name)
        .sort((a, b) => a.localeCompare(b));
    } catch {
      return;
    }

    for (const extName of entries) {
      const extRel = path.join("extensions", extName);
      const indexAbs = path.join(pluginDir, extRel, "index.js");
      if (!fs.existsSync(indexAbs)) continue;

      // Paths an extension passes in must stay inside its own folder.
      const insideExt = (relPath) => {
        const rel = path.normalize(String(relPath || ""));
        if (!rel || path.isAbsolute(rel) || rel === ".." || rel.startsWith(".." + path.sep)) {
          throw new Error(`extension ${extName}: path leaves the extension folder: ${relPath}`);
        }
        return rel;
      };

      const api = {
        plugin: this,
        app: this.app,
        obsidian,
        W: this.lib,
        loadFile: (relPath) => loadSibling(path.join(extRel, insideExt(relPath))),
        registerWidget: (mod) => this.registerWidgetModule(mod),
        loadWidgetsDir: (subDir = "widgets", wrapWidget = null) =>
          this.loadWidgetsFromDir(
            path.join(pluginDir, extRel, insideExt(subDir)),
            path.join(extRel, insideExt(subDir)),
            loadSibling,
            wrapWidget
          ),
        registerCommand: (cmd) => this.addCommand(cmd),
        registerKind: (def) => this.lib.registerKind(def),
        registerProperty: (def) => {
          this.lib.registerProperty(def);
          if (def && def.key && def.label) this.extensionPropertyDefs.push(def);
        },
        registerMapNote: (key, getter) => this.lib.registerMapNote(key, getter),
        registerStatusCheck: (fn) => this.lib.registerStatusCheck(fn),
        registerRefsProvider: (provider) => this.lib.setRefsProvider(provider),
        registerAgentsProvider: (provider) => this.lib.setAgentsProvider(provider),
        registerSettingsSection: (section) => {
          if (section && typeof section === "object") this.extensionSettingsSections.push(section);
        },
        registerRelevantFileCheck: (fn) => {
          if (typeof fn === "function") this.extensionRelevantFileChecks.push(fn);
        },
        registerCleanup: (fn) => {
          if (typeof fn === "function") this.extensionCleanups.push(fn);
        },
      };

      try {
        const mod = loadSibling(path.join(extRel, "index.js"));
        if (typeof mod === "function") mod(api);
        else if (mod && typeof mod.register === "function") mod.register(api);
        else throw new Error("extension index.js must export a function or { register(api) }");
      } catch (err) {
        const msg = err?.message || String(err);
        this.extensionLoadErrors.set(extName, msg);
      }
    }
  }

  async renderForTest(id, hostPath = "", input = {}) {
    const cleanId = String(id || "").trim().toLowerCase();
    if (!cleanId) {
      return { text: "Specify a widget name on the first line (for example: meeting-prep).", elements: 0, error: "empty widget id" };
    }
    const widget = this.widgets.get(cleanId);
    if (!widget) {
      if (this.widgetLoadErrors.has(cleanId)) {
        const msg = this.widgetLoadErrors.get(cleanId);
        return { text: `Widget "${cleanId}" failed to load: ${msg}`, elements: 0, error: msg };
      }
      const msg = `Unknown widget: ${cleanId}`;
      return { text: msg, elements: 0, error: msg };
    }

    const div = document.createElement("div");
    div.style.cssText = "position:fixed;left:-9999px;top:0;width:900px;";
    document.body.appendChild(div);

    const cleanups = [];
    const comp = {
      register(fn) {
        if (typeof fn === "function") cleanups.push(fn);
      },
      unload() {
        for (const fn of cleanups.splice(0)) {
          try {
            fn();
          } catch {
            // Ignore cleanup errors.
          }
        }
      },
    };

    let error = "";
    try {
      const safeInput = sanitizeInputObject(input, widget.options);
      const dv = this.createDvStandIn(this.app, div, hostPath, comp);
      await widget.render({
        app: this.app,
        plugin: this,
        W: this.lib,
        dv,
        input: safeInput,
        container: div,
        sourcePath: hostPath,
      });
      const text = (div.innerText || div.textContent || "").replace(/\n+/g, " | ").trim();
      const elements = div.querySelectorAll("*").length;
      return { text, elements, error };
    } catch (err) {
      error = err?.message || String(err);
      div.replaceChildren(this.lib.message(`Widget "${cleanId}" error: ${error}`, "error"));
      const text = (div.innerText || div.textContent || "").replace(/\n+/g, " | ").trim();
      const elements = div.querySelectorAll("*").length;
      return { text, elements, error };
    } finally {
      comp.unload();
      if (this.lib) this.lib.clearStableContainer(div);
      div.remove();
    }
  }

  rerenderOpenMarkdownLeaves() {
    const leaves = this.app?.workspace?.getLeavesOfType?.("markdown") || [];
    for (const leaf of leaves) {
      const view = leaf?.view;
      if (!view) continue;
      const container = view.containerEl;
      if (!container) continue;
      const data = typeof view.data === "string" ? view.data : "";
      const hasIkw = data.includes("ik-widgets") || Boolean(container.querySelector(".language-ik-widgets, [data-ikw-block]"));
      if (!hasIkw) continue;
      let hasMounted = false;
      for (const block of this.activeBlocks) {
        if (block.containerEl && container.contains(block.containerEl)) {
          hasMounted = true;
          break;
        }
      }
      if (hasMounted) continue;
      const mode = typeof view.getMode === "function" ? view.getMode() : "";
      if (mode === "preview" && typeof view.previewMode?.rerender === "function") {
        view.previewMode.rerender(true);
      } else if (typeof leaf.rebuildView === "function") {
        leaf.rebuildView();
      }
    }
  }

  async liveBlocksForTest(notePath, opts = {}) {
    const cleanPath = this.lib.normRel(notePath);
    const file = this.app.vault.getAbstractFileByPath(cleanPath);
    if (!file || Array.isArray(file.children)) {
      throw new Error(`Note not found: ${cleanPath}`);
    }

    const content = await this.app.vault.cachedRead(file);
    const expectedCount = this.lib
      .findFencedBlocks(content)
      .filter((b) => b.lang === "ik-widgets").length;

    let leaf = this.app.workspace
      .getLeavesOfType("markdown")
      .find((l) => l.view?.file?.path === cleanPath && l.view?.getMode?.() === "preview");

    if (!leaf) {
      leaf = this.app.workspace.getLeaf(false);
      await leaf.openFile(file, { state: { mode: "preview" } });
    } else if (typeof this.app.workspace.setActiveLeaf === "function") {
      this.app.workspace.setActiveLeaf(leaf, { focus: false });
    }

    const timeoutMs = Math.max(500, Number(opts?.timeoutMs) || 12000);
    const deadline = Date.now() + timeoutMs;

    const getRoot = () => leaf.view?.previewMode?.containerEl || leaf.view?.containerEl;
    const getScroller = () => {
      const root = getRoot();
      return root?.querySelector?.(".markdown-preview-view") || root;
    };
    const getOwnEls = () => {
      const root = getRoot();
      if (!root) return [];
      return Array.from(root.querySelectorAll("[data-ikw-block]")).filter((el) => !el.closest(".markdown-embed"));
    };

    const collected = new Map();
    const recordVisible = async () => {
      const els = getOwnEls();
      for (const el of els) {
        const block = this.blockByEl.get(el);
        if (block?.pendingRefresh) {
          await Promise.race([
            block.pendingRefresh.catch(() => {}),
            new Promise((r) => setTimeout(r, Math.max(50, deadline - Date.now()))),
          ]);
        }
        if (block && !block.hasRendered) continue;
        const id = el.dataset.ikwWidget || block?.widget?.id || "";
        const text = (el.innerText || el.textContent || "").replace(/\n+/g, " | ").trim();
        const elements = el.querySelectorAll("*").length;
        const error = block ? (block.lastError || "") : (el.dataset.ikwError || "");
        collected.set(el, { id, text, elements, error });
      }
    };

    const scroller = getScroller();
    if (scroller) scroller.scrollTop = 0;

    // First wait briefly at top of document for initial mount.
    const topDeadline = Math.min(deadline, Date.now() + 2500);
    while (Date.now() < topDeadline) {
      await recordVisible();
      if (collected.size >= expectedCount) break;
      if (collected.size > 0 && scroller && scroller.scrollHeight > (scroller.clientHeight || 600) + 100) {
        break;
      }
      await new Promise((r) => setTimeout(r, 60));
    }

    // If virtualized preview hides lower blocks, sweep downward collecting each block.
    if (collected.size < expectedCount && scroller) {
      const step = Math.max(300, Math.floor((scroller.clientHeight || 600) * 0.7));
      for (let y = 0; y <= scroller.scrollHeight + step && Date.now() < deadline; y += step) {
        scroller.scrollTop = y;
        await new Promise((r) => setTimeout(r, 150));
        await recordVisible();
        if (collected.size >= expectedCount) break;
        if (y >= scroller.scrollHeight) break;
      }
      scroller.scrollTop = 0;
    }

    return [...collected.values()];
  }

  onunload() {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    if (this.savePending && this.settings) {
      this.savePending = false;
      this.saveData(this.settingsToSave()).catch(() => {});
    }
    if (this.refreshTimer) {
      clearTimeout(this.refreshTimer);
      this.refreshTimer = null;
    }
    for (const fn of (this.extensionCleanups || []).splice(0)) {
      try {
        fn();
      } catch {
        // Ignore extension cleanup errors.
      }
    }
    if (this.extensionSettingsSections) this.extensionSettingsSections = [];
    if (this.extensionPropertyDefs) this.extensionPropertyDefs = [];
    if (this.extensionRelevantFileChecks) this.extensionRelevantFileChecks = [];
    if (this.extensionLoadErrors) this.extensionLoadErrors.clear();
    if (this.refreshListeners) this.refreshListeners.clear();
    if (this.activeBlocks) this.activeBlocks.clear();
    if (this.widgets) this.widgets.clear();
    if (this.widgetLoadErrors) this.widgetLoadErrors.clear();
    if (this.lib) this.lib.clearCaches();
    this.clearSiblingCache();
  }

  clearSiblingCache() {
    if (!Array.isArray(this.loadedSiblingPaths)) return;
    const nodeRequire = (typeof window !== "undefined" && typeof window.require === "function" && window.require) || require;
    if (!nodeRequire.cache || typeof nodeRequire.resolve !== "function") {
      this.loadedSiblingPaths = [];
      return;
    }
    for (const full of this.loadedSiblingPaths) {
      try {
        delete nodeRequire.cache[nodeRequire.resolve(full)];
      } catch {
        // Ignore if not resolved.
      }
    }
    this.loadedSiblingPaths = [];
  }

  settingsToSave() {
    return withoutDefaults(this.settings, this.defaults || {});
  }

  async saveSettings() {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    this.savePending = false;
    await this.saveData(this.settingsToSave());
    if (this.lib) this.lib.clearCaches();
    this.scheduleRefresh(true);
  }

  saveSettingsDebounced(delayMs = 350) {
    this.savePending = true;
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      if (!this.savePending) return;
      this.savePending = false;
      this.saveData(this.settingsToSave())
        .then(() => {
          if (this.lib) this.lib.clearCaches();
          this.scheduleRefresh(false);
        })
        .catch(() => {});
    }, delayMs);
  }

  async flushPendingSave() {
    if (!this.savePending) return;
    await this.saveSettings();
  }

  onRefresh(fn) {
    this.refreshListeners.add(fn);
    return () => {
      this.refreshListeners.delete(fn);
    };
  }

  scheduleRefresh(immediate = false) {
    this.vaultVersion += 1;
    if (this.refreshTimer) {
      clearTimeout(this.refreshTimer);
      this.refreshTimer = null;
    }
    const run = () => {
      this.refreshTimer = null;
      for (const fn of [...this.refreshListeners]) {
        try {
          fn();
        } catch {
          // Keep refresh loop isolated per consumer.
        }
      }
    };
    if (immediate) run();
    else this.refreshTimer = setTimeout(run, 500);
  }
}

module.exports = IkWidgetsPlugin;
