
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

function getAreaNotes(app, W) {
  const active = app.workspace.getActiveFile();
  const areas = W.kind("areas")
    .files()
    .filter((f) => f.basename !== "AGENTS" && f.basename !== "GEMINI")
    .sort((a, b) => a.basename.localeCompare(b.basename));

  if (active && areas.some((f) => f.path === active.path)) {
    return [active, ...areas.filter((f) => f.path !== active.path)];
  }
  return areas;
}

module.exports = async (params) => {
  const { app, quickAddApi, obsidian, variables } = params;
  const { Notice, TFile } = obsidian || require("obsidian");
  const W = loadLib(app);
  const projectsKind = W.kind("projects");
  const projectsRoot = projectsKind.folder();
  if (!projectsRoot) {
    new Notice(`New Project: ${projectsKind.error || "Projects kind has no folder."}`, 6000);
    return;
  }

  const templatePath = W.map.note("project_template");
  if (!templatePath) {
    new Notice(`New Project: ${W.map.status().warning || 'Missing "project template" setting.'}`, 6000);
    return;
  }
  const templateFile = app.vault.getAbstractFileByPath(templatePath);
  if (!(templateFile instanceof TFile)) {
    new Notice(`New Project: Template not found at ${templatePath}`, 6000);
    return;
  }

  const templaterPlugin = app.plugins.plugins["templater-obsidian"];
  if (!templaterPlugin?.templater?.create_new_note_from_template) {
    new Notice("New Project: Templater plugin is not enabled.", 6000);
    return;
  }

  let rawName = variables?.projectName;
  if (rawName === undefined) {
    try {
      rawName = await quickAddApi.inputPrompt(
        "New Project",
        "Project folder & cockpit name (e.g. my-project)"
      );
    } catch {
      return;
    }
  }
  const projectName = typeof rawName === "string" ? rawName.trim() : "";
  if (!projectName) return;

  if (/[\\/:*?"<>|]/.test(projectName) || projectName === "." || projectName === "..") {
    new Notice(`New Project: Invalid folder name "${projectName}".`, 6000);
    return;
  }

  const projectDirPath = `${projectsRoot}/${projectName}`;
  if (app.vault.getAbstractFileByPath(projectDirPath)) {
    new Notice(`New Project: Folder already exists: ${projectDirPath}`, 6000);
    return;
  }

  let selectedAreaPath = variables?.areaPath;
  if (selectedAreaPath === undefined) {
    const areas = getAreaNotes(app, W);
    if (areas.length > 0) {
      const active = app.workspace.getActiveFile();
      const labels = [
        ...areas.map((f) =>
          active && f.path === active.path
            ? `${f.basename} (current)`
            : f.basename
        ),
        "(None)",
      ];
      const values = [...areas.map((f) => f.path), ""];
      try {
        selectedAreaPath = await quickAddApi.suggester(labels, values);
      } catch {
        return;
      }
      if (selectedAreaPath === undefined) return;
    } else {
      selectedAreaPath = "";
    }
  }

  const projectFolder = await ensureFolder(app, projectDirPath);
  await ensureFolder(app, `${projectDirPath}/tasks`);
  await ensureFolder(app, `${projectDirPath}/notes`);

  const openNote = variables?.openNote !== false;
  const createdFile = await templaterPlugin.templater.create_new_note_from_template(
    templateFile,
    projectFolder,
    projectName,
    false
  );

  const fmAreaKey = W.map.value("fm_area");
  if (createdFile && selectedAreaPath && fmAreaKey) {
    const areaLink = `[[${selectedAreaPath.replace(/\.md$/, "")}]]`;
    await app.fileManager.processFrontMatter(createdFile, (fm) => {
      fm[fmAreaKey] = areaLink;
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

  new Notice(`Created project: ${projectDirPath}/${projectName}.md`, 4000);
  return createdFile;
};
