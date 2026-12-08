"use strict";

const fs = require("fs");

// Project scaffolding wizard widget: live preview, validation, and project creation.
// Options (input):
//   tempNote: vault path of the temporary note under tmp/ to delete on Create or Cancel.
//   defaultArea: optional vault path of an area note to pre-select (preserves active-area behavior).
//   targetRoot: optional override root folder for testing (e.g. "tmp/wizard-test"); defaults to W.kind("projects").folder().
//   skipOpen: when true, do not open the created cockpit (used by automated tests).
module.exports = {
  id: "project-wizard",
  title: "New Project",
  options: ["tempNote", "defaultArea", "targetRoot", "skipOpen"],
  noAutoRefresh: true,
  sample: {
    home: true,
    input: { targetRoot: "tmp/wizard-test", skipOpen: true },
  },

  async render(ctx) {
    const { app, plugin, W, dv, input } = ctx;
    const NoticeCtor = plugin.obsidian?.Notice || (typeof Notice !== "undefined" ? Notice : function () {});

    const projectsKind = W.kind("projects");
    const PROJECTS_ROOT = projectsKind.folder();
    const areasKind = W.kind("areas");
    const AREAS_ROOT = areasKind.folder();
    const PROJECT_TEMPLATE_PATH = W.map.note("project_template");
    const TASK_TEMPLATE_PATH = W.map.note("task_template");
    const FM_KEYS = W.map.value("frontmatter_keys");
    const SKIP_FOLDERS = W.map.value("skip_folders") || [];
    const TMP_FOLDER = SKIP_FOLDERS.find((f) => String(f).toLowerCase() === "tmp") || "";

    const rawTargetRoot = (input?.targetRoot ? String(input.targetRoot) : PROJECTS_ROOT).replace(/\/+$/, "");
    const hasUnsafeSegments = (p) =>
      !p || p.startsWith("/") || p.includes("\\") || p.split("/").some((seg) => !seg || seg === "." || seg === "..");
    const TARGET_ROOT = hasUnsafeSegments(rawTargetRoot) ? PROJECTS_ROOT : rawTargetRoot;
    const IS_REDIRECTED = Boolean(input?.targetRoot && TARGET_ROOT !== PROJECTS_ROOT);
    const TEMP_NOTE_PATH = typeof input?.tempNote === "string" ? input.tempNote.trim() : "";
    const DEFAULT_AREA_PATH = typeof input?.defaultArea === "string" ? input.defaultArea.trim() : "";
    const MAX_SLUG_LEN = 64;
    const MAX_TASK_LEN = 120;
    const escRe = W.escRe;

    const localDate = () => {
      const d = new Date();
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    };

    const toSlug = (name) =>
      String(name || "")
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "");

    const sanitizeTaskTitle = (title) =>
      String(title || "")
        .trim()
        .replace(/^\(T\)\s*/i, "")
        .replace(/\.md$/i, "")
        .replace(/[\\/:*?"<>|#^\[\]]/g, " ")
        .replace(/\s+/g, " ")
        .trim();

    const yamlQuote = (s) => `"${String(s || "").replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

    // 1. Discover real area notes from the areas kind.
    const getRealAreas = () => {
      const seen = new Map();
      for (const f of areasKind.files()) {
        if (f.basename === "AGENTS" || f.basename === "HUMAN") continue;
        seen.set(f.path, { label: f.basename, path: f.path });
      }
      return [...seen.values()].sort((a, b) => a.label.localeCompare(b.label));
    };

    const getExistingSlugs = (rootDir) => {
      const slugs = new Set();
      if (!rootDir) return slugs;
      const folder = app.vault.getAbstractFileByPath(rootDir);
      if (folder && Array.isArray(folder.children)) {
        for (const c of folder.children) {
          if (Array.isArray(c.children)) slugs.add(c.name.toLowerCase());
        }
      }
      const prefix = `${rootDir}/`;
      for (const f of app.vault.getMarkdownFiles()) {
        if (f.path.startsWith(prefix)) {
          const first = f.path.slice(prefix.length).split("/")[0];
          if (first) slugs.add(first.toLowerCase());
        }
      }
      return slugs;
    };

    // 2. Content builders rendered directly from the mapped project and task templates.
    const readTemplate = (relPath) => {
      if (!relPath) return "";
      const resolved = W.resolveVaultAbs(relPath);
      if (!resolved) return "";
      try {
        return fs.readFileSync(resolved.abs, "utf8");
      } catch {
        return "";
      }
    };
    const PROJECT_TEMPLATE_TEXT = readTemplate(PROJECT_TEMPLATE_PATH);
    const TASK_TEMPLATE_TEXT = readTemplate(TASK_TEMPLATE_PATH);

    const setFrontmatterProp = (text, key, formattedValue) => {
      if (!key) return text;
      const lines = text.split(/\r?\n/);
      if (!lines.length || !/^---[ \t]*$/.test(lines[0])) return text;
      let end = -1;
      for (let i = 1; i < lines.length; i++) {
        if (/^---[ \t]*$/.test(lines[i])) {
          end = i;
          break;
        }
      }
      if (end < 0) return text;
      const keyRe = new RegExp(`^${escRe(key)}\\s*:`);
      let replaced = false;
      for (let i = 1; i < end; i++) {
        if (keyRe.test(lines[i])) {
          lines[i] = `${key}: ${formattedValue}`;
          replaced = true;
          break;
        }
      }
      if (!replaced) lines.splice(end, 0, `${key}: ${formattedValue}`);
      return lines.join("\n");
    };

    const renderTemplate = (tplText, { today, cursor, fmUpdates }) => {
      let out = String(tplText || "")
        .replace(/\r\n/g, "\n")
        .replace(/<%\s*tp\.date\.now\([^)]*\)\s*%>/g, () => today)
        .replace(/<%\s*["']([^"']*)["']\s*%>/g, "$1")
        .replace(/<%\s*tp\.file\.cursor\(\)\s*%>/g, () => cursor || "");
      for (const [k, v] of fmUpdates) {
        out = setFrontmatterProp(out, k, v);
      }
      return out.endsWith("\n") ? out : out + "\n";
    };

    const buildCockpitContent = ({ areaPath, goal, today }) => {
      const areaLink = areaPath ? `[[${areaPath.replace(/\.md$/, "")}]]` : "";
      return renderTemplate(PROJECT_TEMPLATE_TEXT, {
        today,
        cursor: goal,
        fmUpdates: [
          [FM_KEYS.area, yamlQuote(areaLink)],
          [FM_KEYS.description, yamlQuote(goal)],
        ],
      });
    };

    const buildTaskContent = ({ slug, title, today }) => {
      const projectLink = `[[${TARGET_ROOT}/${slug}/${slug}]]`;
      return renderTemplate(TASK_TEMPLATE_TEXT, {
        today,
        cursor: title,
        fmUpdates: [[FM_KEYS.project, yamlQuote(projectLink)]],
      });
    };

    // 3. Vault helpers.
    const ensureFolder = async (folderPath) => {
      const parts = folderPath.split("/").filter(Boolean);
      let cur = "";
      for (const part of parts) {
        cur = cur ? `${cur}/${part}` : part;
        if (!app.vault.getAbstractFileByPath(cur)) {
          try {
            await app.vault.createFolder(cur);
          } catch (e) {
            if (!String(e?.message || "").toLowerCase().includes("already exists")) throw e;
          }
        }
      }
    };

    const createVaultNote = async (notePath, content) => {
      const existing = app.vault.getAbstractFileByPath(notePath);
      if (existing) throw new Error(`Refusing to overwrite existing note: ${notePath}`);
      return await app.vault.create(notePath, content);
    };

    // Strictly bound deletion to temporary wizard notes created directly under TMP_FOLDER.
    const SAFE_TEMP_RE = TMP_FOLDER ? new RegExp(`^${escRe(TMP_FOLDER)}/new-project-\\d+(?:-\\d+)?\\.md$`) : null;
    const isSafeTempPath = (p) => Boolean(SAFE_TEMP_RE && typeof p === "string" && SAFE_TEMP_RE.test(p));

    const deleteTempNote = async (detachLeaf) => {
      if (!isSafeTempPath(TEMP_NOTE_PATH)) return false;
      const tempFile = app.vault.getAbstractFileByPath(TEMP_NOTE_PATH);
      if (!tempFile || Array.isArray(tempFile.children)) return false;
      let tempLeaf = null;
      if (detachLeaf && app.workspace?.iterateAllLeaves) {
        app.workspace.iterateAllLeaves((leaf) => {
          if (!tempLeaf && leaf.view?.file?.path === TEMP_NOTE_PATH) tempLeaf = leaf;
        });
      }
      await app.vault.delete(tempFile);
      if (tempLeaf && typeof tempLeaf.detach === "function") {
        try {
          tempLeaf.detach();
        } catch {
          // Ignore detach errors if leaf was already closed on delete.
        }
      }
      return true;
    };

    // 4. Build UI (untrusted text via textContent only).
    const areas = getRealAreas();

    const card = W.card("New Project");
    W.map.warn(card);
    if (card.header) {
      card.header.appendChild(
        W.el("span", "font-size: 0.75em; color: var(--text-faint);", `Writes to ${TARGET_ROOT}/<slug>/`)
      );
    }

    const inputStyle =
      "width: 100%; box-sizing: border-box; padding: 6px 9px; border-radius: 6px; border: 1px solid var(--background-modifier-border); background: var(--background-primary); color: var(--text-normal); font-size: 0.86em;";
    const labelStyle = "font-size: 0.78em; font-weight: 600; color: var(--text-muted); margin-bottom: 3px; display: block;";

    const formGrid = W.el("div", "display: grid; grid-template-columns: 1fr 1fr; gap: 10px;");

    // Project name + derived slug
    const nameWrap = W.el("div", "display: flex; flex-direction: column;");
    nameWrap.appendChild(W.el("label", labelStyle, "Project name"));
    const nameInput = W.el("input", inputStyle);
    nameInput.type = "text";
    nameInput.placeholder = "e.g. Morning Triage";
    nameWrap.appendChild(nameInput);
    const slugHint = W.el("span", "font-size: 0.74em; color: var(--text-faint); margin-top: 3px;", "Slug: (enter a name)");
    nameWrap.appendChild(slugHint);
    formGrid.appendChild(nameWrap);

    // Area picker (from real areas + None)
    const areaWrap = W.el("div", "display: flex; flex-direction: column;");
    areaWrap.appendChild(W.el("label", labelStyle, "Area"));
    const areaSelect = W.el("select", inputStyle + " height: 32px;");
    const noneOpt = document.createElement("option");
    noneOpt.value = "";
    noneOpt.textContent = "(None)";
    areaSelect.appendChild(noneOpt);
    for (const a of areas) {
      const opt = document.createElement("option");
      opt.value = a.path;
      opt.textContent = a.path === DEFAULT_AREA_PATH ? `${a.label} (current)` : a.label;
      areaSelect.appendChild(opt);
    }
    if (DEFAULT_AREA_PATH && areas.some((a) => a.path === DEFAULT_AREA_PATH)) {
      areaSelect.value = DEFAULT_AREA_PATH;
    } else if (areas.length > 0) {
      areaSelect.value = areas[0].path;
    }
    areaWrap.appendChild(areaSelect);
    areaWrap.appendChild(
      W.el("span", "font-size: 0.74em; color: var(--text-faint); margin-top: 3px;", `${areas.length} areas from ${AREAS_ROOT}/`)
    );
    formGrid.appendChild(areaWrap);
    card.appendChild(formGrid);

    // One-line goal
    const goalWrap = W.el("div", "display: flex; flex-direction: column;");
    goalWrap.appendChild(W.el("label", labelStyle, "One-line goal"));
    const goalInput = W.el("input", inputStyle);
    goalInput.type = "text";
    goalInput.placeholder = "What is the clear finish line for this project?";
    goalWrap.appendChild(goalInput);
    card.appendChild(goalWrap);

    // First tasks (up to 3, one per line)
    const tasksWrap = W.el("div", "display: flex; flex-direction: column;");
    tasksWrap.appendChild(W.el("label", labelStyle, "First tasks (up to 3, one per line)"));
    const tasksInput = W.el("textarea", inputStyle + " min-height: 68px; resize: vertical; font-family: inherit;");
    tasksInput.placeholder = "Draft initial plan\nReview with team";
    tasksWrap.appendChild(tasksInput);
    card.appendChild(tasksWrap);

    // Validation box
    const errorBox = W.el(
      "div",
      "display: none; flex-direction: column; gap: 3px; padding: 8px 10px; border-radius: 6px; background: var(--background-primary); border: 1px solid var(--text-error); font-size: 0.8em; color: var(--text-error);"
    );
    card.appendChild(errorBox);

    // Action bar
    const actionRow = W.el("div", "display: flex; align-items: center; gap: 10px; flex-wrap: wrap;");
    let busy = false;

    const createBtn = W.button(
      IS_REDIRECTED ? "Create in test folder" : "Create project",
      "primary",
      () => {
        if (busy || createBtn.getAttribute("aria-disabled") === "true") return;
        runCreate().catch((e) => {
          busy = false;
          new NoticeCtor(`New Project: ${e.message || e}`, 6000);
        });
      },
      "Write project folder, cockpit, and starter tasks"
    );

    const cancelBtn = W.button(
      "Cancel",
      "plain",
      () => {
        if (busy) return;
        runCancel().catch((e) => new NoticeCtor(`New Project: ${e.message || e}`, 6000));
      },
      "Discard and delete temporary wizard note"
    );

    const caption = W.el("span", "font-size: 0.78em; color: var(--text-muted);", "Enter a project name to preview files.");
    actionRow.appendChild(createBtn);
    actionRow.appendChild(cancelBtn);
    actionRow.appendChild(caption);
    card.appendChild(actionRow);

    // Live preview section
    const previewWrap = W.el(
      "div",
      "display: flex; flex-direction: column; gap: 8px; border-top: 1px solid var(--background-modifier-border); padding-top: 10px;"
    );
    const previewHeader = W.el("div", "display: flex; align-items: center; justify-content: space-between; gap: 8px;");
    previewHeader.appendChild(W.el("span", "font-size: 0.82em; font-weight: 600; color: var(--text-normal);", "Live preview"));
    const tabBar = W.el("div", "display: flex; gap: 4px; flex-wrap: wrap;");
    previewHeader.appendChild(tabBar);
    previewWrap.appendChild(previewHeader);

    const treeBox = W.el(
      "pre",
      "margin: 0; padding: 8px 10px; border-radius: 6px; background: var(--background-primary); border: 1px solid var(--background-modifier-border); font-size: 0.78em; color: var(--text-normal); overflow-x: auto; white-space: pre;"
    );
    const contentBox = W.el(
      "pre",
      "margin: 0; padding: 8px 10px; border-radius: 6px; background: var(--background-primary); border: 1px solid var(--background-modifier-border); font-size: 0.76em; color: var(--text-muted); overflow-x: auto; max-height: 240px; overflow-y: auto; white-space: pre-wrap;"
    );
    previewWrap.appendChild(treeBox);
    previewWrap.appendChild(contentBox);
    card.appendChild(previewWrap);

    let activeTab = "cockpit";

    const getParsedTasks = () =>
      tasksInput.value
        .split(/\r?\n/)
        .map((l) => sanitizeTaskTitle(l))
        .filter(Boolean);

    const validate = () => {
      const name = nameInput.value.trim();
      const slug = toSlug(name);
      const tasks = getParsedTasks();
      const liveSlugs = getExistingSlugs(TARGET_ROOT);
      const errors = [];
      if (!TARGET_ROOT) {
        errors.push(projectsKind.error || "Projects kind has no target folder.");
      }
      const missingCreateSettings =
        !PROJECT_TEMPLATE_TEXT ||
        !TASK_TEMPLATE_TEXT ||
        !FM_KEYS.area ||
        !FM_KEYS.description ||
        !FM_KEYS.project;
      if (missingCreateSettings) {
        errors.push(W.map.status().warning || "Missing required project/task template or frontmatter settings.");
      }
      if (!name) {
        errors.push("Project name is required.");
      } else if (!slug || slug === "." || slug === "..") {
        errors.push("Project name must include at least one letter or digit.");
      } else if (slug.length > MAX_SLUG_LEN) {
        errors.push(`Project slug is too long (${slug.length} chars; max ${MAX_SLUG_LEN}).`);
      } else if (liveSlugs.has(slug) || app.vault.getAbstractFileByPath(`${TARGET_ROOT}/${slug}`)) {
        errors.push(`Slug "${slug}" already exists under ${TARGET_ROOT}/.`);
      }
      if (tasks.length > 3) {
        errors.push(`Too many first tasks (${tasks.length}). Enter at most 3.`);
      }
      const lowerTasks = new Set();
      for (const t of tasks) {
        if (t === "." || t === ".." || /^\.+$/.test(t)) {
          errors.push(`Invalid task title: "${t}".`);
          break;
        }
        if (t.length > MAX_TASK_LEN) {
          errors.push(`Task title is too long (${t.length} chars; max ${MAX_TASK_LEN}).`);
          break;
        }
        const k = t.toLowerCase();
        if (lowerTasks.has(k)) {
          errors.push(`Duplicate task title: "${t}".`);
          break;
        }
        lowerTasks.add(k);
      }
      return {
        valid: errors.length === 0,
        errors,
        name,
        slug,
        areaPath: areaSelect.value,
        goal: goalInput.value.trim(),
        tasks,
      };
    };

    const renderPreview = () => {
      const state = validate();
      slugHint.textContent = state.slug ? `Slug: ${state.slug}` : "Slug: (enter a name)";

      errorBox.replaceChildren();
      if (state.errors.length) {
        errorBox.style.display = "flex";
        for (const msg of state.errors) errorBox.appendChild(W.el("div", "", msg));
      } else {
        errorBox.style.display = "none";
      }

      createBtn.setAttribute("aria-disabled", state.valid ? "false" : "true");
      createBtn.style.opacity = state.valid ? "1" : "0.45";
      createBtn.style.cursor = state.valid ? "pointer" : "not-allowed";

      const previewSlug = state.slug || "new-project";
      const today = localDate();
      const cappedTasks = state.tasks.slice(0, 3);
      const cockpitRel = `${TARGET_ROOT}/${previewSlug}/${previewSlug}.md`;

      const treeLines = [
        `${TARGET_ROOT}/${previewSlug}/`,
        `  ${previewSlug}.md`,
        "  notes/",
        "  tasks/",
        ...cappedTasks.map((t) => `    (T) ${t}.md`),
      ];
      treeBox.textContent = treeLines.join("\n");

      const files = [
        {
          key: "cockpit",
          label: `${previewSlug}.md`,
          content: buildCockpitContent({ areaPath: state.areaPath, goal: state.goal, today }),
        },
        ...cappedTasks.map((t, idx) => ({
          key: `task-${idx}`,
          label: `(T) ${t.length > 22 ? t.slice(0, 19) + "..." : t}.md`,
          content: buildTaskContent({ slug: previewSlug, title: t, today }),
        })),
      ];

      if (!files.some((f) => f.key === activeTab)) activeTab = "cockpit";
      tabBar.replaceChildren();
      for (const f of files) {
        const isSel = f.key === activeTab;
        const tab = W.el(
          "div",
          `padding: 2px 8px; border-radius: 4px; font-size: 0.74em; cursor: pointer; border: 1px solid ${
            isSel ? "var(--interactive-accent)" : "var(--background-modifier-border)"
          }; background: ${isSel ? "var(--background-modifier-hover)" : "transparent"}; color: ${
            isSel ? "var(--text-normal)" : "var(--text-muted)"
          };`,
          f.label
        );
        tab.addEventListener("click", () => {
          activeTab = f.key;
          renderPreview();
        });
        tabBar.appendChild(tab);
      }

      const shown = files.find((f) => f.key === activeTab) || files[0];
      contentBox.textContent = shown.content;

      if (state.valid) {
        const totalNotes = 1 + state.tasks.length;
        caption.textContent = `Creates ${totalNotes} note${totalNotes === 1 ? "" : "s"} (${cockpitRel})`;
      } else {
        caption.textContent = state.errors[0];
      }
    };

    const runCreate = async () => {
      const state = validate();
      if (!state.valid) return { ok: false, errors: state.errors, createdPaths: [], deletedTemp: false };

      busy = true;
      try {
        const today = localDate();
        const baseDir = `${TARGET_ROOT}/${state.slug}`;
        const notesDir = `${baseDir}/notes`;
        const tasksDir = `${baseDir}/tasks`;
        await ensureFolder(baseDir);
        await ensureFolder(notesDir);
        await ensureFolder(tasksDir);

        const createdPaths = [];
        const cockpitPath = `${baseDir}/${state.slug}.md`;
        const cockpitFile = await createVaultNote(
          cockpitPath,
          buildCockpitContent({ areaPath: state.areaPath, goal: state.goal, today })
        );
        createdPaths.push(cockpitPath);

        for (const title of state.tasks) {
          const taskPath = `${tasksDir}/(T) ${title}.md`;
          await createVaultNote(taskPath, buildTaskContent({ slug: state.slug, title, today }));
          createdPaths.push(taskPath);
        }

        if (cockpitFile && !input?.skipOpen) {
          const leaf = app.workspace.getLeaf(false);
          if (leaf) {
            await leaf.openFile(cockpitFile, { state: { mode: "source" } });
          }
        }

        const deletedTemp = await deleteTempNote(false);
        new NoticeCtor(`Created project: ${cockpitPath}`, 4000);
        return { ok: true, errors: [], createdPaths, cockpitPath, deletedTemp };
      } finally {
        busy = false;
      }
    };

    const runCancel = async () => {
      busy = true;
      try {
        const deletedTemp = await deleteTempNote(true);
        if (!deletedTemp) {
          nameInput.value = "";
          goalInput.value = "";
          tasksInput.value = "";
          renderPreview();
        }
        return { ok: true, deletedTemp };
      } finally {
        busy = false;
      }
    };

    nameInput.addEventListener("input", renderPreview);
    areaSelect.addEventListener("change", renderPreview);
    goalInput.addEventListener("input", renderPreview);
    tasksInput.addEventListener("input", renderPreview);

    renderPreview();
    dv.container.appendChild(card);

    // Test hook for headless verification (cleaned up when widget unmounts).
    const testApi = {
      getAreas: () => areas.map((a) => ({ ...a })),
      getTargetRoot: () => TARGET_ROOT,
      isSafeTempPath,
      setValues: ({ name, areaPath, goal, tasks }) => {
        if (name !== undefined) nameInput.value = name;
        if (areaPath !== undefined) areaSelect.value = areaPath;
        if (goal !== undefined) goalInput.value = goal;
        if (tasks !== undefined) tasksInput.value = Array.isArray(tasks) ? tasks.join("\n") : String(tasks);
        renderPreview();
        return validate();
      },
      getValidation: () => validate(),
      create: () => runCreate(),
      cancel: () => runCancel(),
    };
    const wizardCache = W.cache("project-wizard-test");
    wizardCache.set("api", testApi);
    if (dv?.component?.register) {
      dv.component.register(() => {
        if (wizardCache.get("api") === testApi) wizardCache.delete("api");
      });
    }
  },
};
