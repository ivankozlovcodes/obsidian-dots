const path = require("path");

function loadLib(app) {
  // The shared helpers live in the ik/widgets plugin.
  const lib = app.plugins?.plugins?.["ik-widgets"]?.lib;
  if (!lib) throw new Error("This command needs the ik/widgets plugin to be enabled.");
  return lib;
}

async function ensureFolder(app, folderPath) {
  let current = "";
  for (const part of folderPath.split("/")) {
    current = current ? `${current}/${part}` : part;
    if (!app.vault.getAbstractFileByPath(current)) {
      await app.vault.createFolder(current);
    }
  }
  return app.vault.getAbstractFileByPath(folderPath);
}

function makeProjectInfo(root, slug) {
  const dirPath = `${root}/${slug}`;
  return {
    root,
    slug,
    dirPath,
    cockpitPath: `${dirPath}/${slug}.md`,
  };
}

function detectActiveProject(app, W) {
  const active = app.workspace.getActiveFile();
  if (!active) return null;
  const projectsKind = W.kind("projects");
  const projectRoots = projectsKind.folders();
  const parts = active.path.split("/");
  if (parts.length >= 3 && projectRoots.includes(parts[0])) {
    const info = makeProjectInfo(parts[0], parts[1]);
    if (projectsKind.has(info.cockpitPath) || app.vault.getAbstractFileByPath(info.cockpitPath)) {
      return info;
    }
  }
  return null;
}

function normalizeStatus(rawStatus) {
  if (typeof rawStatus === "string") return rawStatus.trim().toLowerCase();
  if (Array.isArray(rawStatus) && rawStatus.length === 1 && typeof rawStatus[0] === "string") {
    return rawStatus[0].trim().toLowerCase();
  }
  return "";
}

function getActiveProjects(app, W) {
  const projectsKind = W.kind("projects");
  const primaryRoot = projectsKind.folder();
  const fmStatusKey = W.map.value("fm_status");
  const statuses = W.map.value("statuses");
  const inactive = new Set(
    [statuses[4], statuses[5], "archived"].filter(Boolean).map((s) => String(s).trim().toLowerCase())
  );
  return projectsKind
    .files()
    .filter((f) => {
      const rawStatus = fmStatusKey ? app.metadataCache.getFileCache(f)?.frontmatter?.[fmStatusKey] : "";
      return !inactive.has(normalizeStatus(rawStatus));
    })
    .map((f) => {
      const parts = f.path.split("/");
      return makeProjectInfo(parts[0], f.basename);
    })
    .sort((a, b) => {
      if (a.root !== b.root) return a.root === primaryRoot ? -1 : 1;
      return a.slug.localeCompare(b.slug);
    });
}

function parseProjectPath(rawProjectPath, W) {
  if (typeof rawProjectPath !== "string") return null;
  const trimmed = rawProjectPath.trim().replace(/\/+$/, "");
  if (!trimmed) return null;
  const projectRoots = W.kind("projects").folders();
  const parts = trimmed.split("/");
  if (parts.length < 2 || !projectRoots.includes(parts[0])) return null;
  const slug = parts[1];
  if (!slug || slug === "." || slug === ".." || /[\\/:*?"<>|]/.test(slug)) return null;
  if (parts.length === 2 && slug.endsWith(".md")) return null;
  return makeProjectInfo(parts[0], slug);
}

module.exports = async (params) => {
  const { app, quickAddApi, obsidian, variables } = params;
  const { Notice, TFile } = obsidian || require("obsidian");
  const W = loadLib(app);
  const primaryRoot = W.kind("projects").folder();

  const templatePath = W.map.note("task_template");
  if (!templatePath) {
    new Notice(`New Task: ${W.map.status().warning || 'Missing "task template" setting.'}`, 6000);
    return;
  }
  const templateFile = app.vault.getAbstractFileByPath(templatePath);
  if (!(templateFile instanceof TFile)) {
    new Notice(`New Task: Template not found at ${templatePath}`, 6000);
    return;
  }

  const templaterPlugin = app.plugins.plugins["templater-obsidian"];
  if (!templaterPlugin?.templater?.create_new_note_from_template) {
    new Notice("New Task: Templater plugin is not enabled.", 6000);
    return;
  }

  let project = null;
  if (variables?.projectPath !== undefined) {
    project = parseProjectPath(variables.projectPath, W);
    if (!project) return;
  } else {
    project = detectActiveProject(app, W);
    if (!project) {
      const projects = getActiveProjects(app, W);
      if (projects.length === 0) {
        new Notice("New Task: No active projects found.", 6000);
        return;
      }
      const labels = projects.map((p) =>
        primaryRoot && p.root !== primaryRoot ? `${p.slug} (${p.root}/)` : p.slug
      );
      try {
        project = await quickAddApi.suggester(labels, projects);
      } catch {
        return;
      }
      if (!project) return;
    }
  }

  let rawTitle = variables?.taskTitle;
  if (rawTitle === undefined) {
    try {
      rawTitle = await quickAddApi.inputPrompt(
        `New Task (${project.slug})`,
        "Task title (without (T) prefix)"
      );
    } catch {
      return;
    }
  }

  const cleanTitle = (typeof rawTitle === "string" ? rawTitle : "")
    .trim()
    .replace(/^\(T\)\s*/i, "")
    .replace(/\.md$/i, "")
    .trim();
  if (!cleanTitle) return;

  if (/[\\/:*?"<>|]/.test(cleanTitle) || cleanTitle === "." || cleanTitle === "..") {
    new Notice(`New Task: Invalid task title "${cleanTitle}".`, 6000);
    return;
  }

  const taskFileName = `(T) ${cleanTitle}`;
  const taskFilePath = `${project.dirPath}/tasks/${taskFileName}.md`;
  if (app.vault.getAbstractFileByPath(taskFilePath)) {
    new Notice(`New Task: File already exists: ${taskFilePath}`, 6000);
    return;
  }

  const tasksFolder = await ensureFolder(app, `${project.dirPath}/tasks`);
  const openNote = variables?.openNote !== false;
  const createdFile = await templaterPlugin.templater.create_new_note_from_template(
    templateFile,
    tasksFolder,
    taskFileName,
    false
  );

  const fmProjectKey = W.map.value("fm_project");
  if (createdFile && fmProjectKey) {
    const projectLink = `[[${project.cockpitPath.replace(/\.md$/, "")}]]`;
    await app.fileManager.processFrontMatter(createdFile, (fm) => {
      fm[fmProjectKey] = projectLink;
    });
  }

  if (createdFile && openNote) {
    const leaf = app.workspace.getLeaf(false);
    if (leaf) {
      await leaf.openFile(createdFile, { state: { mode: "source" } });
      await templaterPlugin.editor_handler?.jump_to_next_cursor_location?.(
        createdFile,
        true
      );
    }
  }

  new Notice(`Created task: ${taskFilePath}`, 4000);
  return createdFile;
};
