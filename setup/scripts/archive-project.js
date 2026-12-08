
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
}

module.exports = async (params) => {
  const { app, quickAddApi, obsidian, variables } = params;
  const { Notice, TFile, TFolder } = obsidian || require("obsidian");
  const W = loadLib(app);
  const projectRoots = new Set(W.kind("projects").folders());
  const archiveBase = W.map.folders("archive_folders")[0] || "";
  if (!archiveBase) {
    new Notice(`Archive Project: ${W.map.status().warning || 'Missing "archive folders" setting.'}`, 6000);
    return;
  }
  const archiveRoot = `${archiveBase}/projects`;
  const fmKeys = W.map.value("frontmatter_keys");
  const statuses = W.map.value("statuses");
  const terminalStatuses = new Set(
    [statuses[4], statuses[5]].filter(Boolean).map((s) => String(s).trim().toLowerCase())
  );

  const activeFile = app.workspace.getActiveFile();
  if (!activeFile) {
    new Notice("Archive Project: No active note.", 5000);
    return;
  }

  const projectFolder = activeFile.parent;
  const rootPath = projectFolder?.parent?.path;
  if (!projectFolder || !projectRoots.has(rootPath)) {
    const rootsLabel = [...projectRoots].map((r) => `${r}/`).join(" or ") || "a projects folder";
    new Notice(
      `Archive Project: Open a note directly inside a project folder under ${rootsLabel} (current: "${projectFolder?.path ?? ""}").`,
      6000
    );
    return;
  }

  const tasksFolder = app.vault.getAbstractFileByPath(
    `${projectFolder.path}/tasks`
  );
  if (tasksFolder instanceof TFolder) {
    const blocking = [];
    for (const child of tasksFolder.children) {
      if (!(child instanceof TFile) || child.extension !== "md") continue;
      const rawStatus = fmKeys.status
        ? app.metadataCache.getFileCache(child)?.frontmatter?.[fmKeys.status]
        : "";
      const normalized =
        typeof rawStatus === "string" ? rawStatus.trim().toLowerCase() : "";
      if (!terminalStatuses.has(normalized)) {
        blocking.push(
          `- ${child.name} (${rawStatus ? String(rawStatus) : "missing status"})`
        );
      }
    }

    if (blocking.length > 0) {
      new Notice(
        `Cannot archive "${projectFolder.name}" — ${blocking.length} incomplete task(s):\n${blocking.join("\n")}`,
        8000
      );
      return;
    }
  }

  const destPath = `${archiveRoot}/${projectFolder.name}`;
  if (app.vault.getAbstractFileByPath(destPath)) {
    new Notice(
      `Archive Project: Destination already exists: ${destPath}`,
      6000
    );
    return;
  }

  if (variables?.skipConfirm !== true) {
    let confirmed = false;
    try {
      confirmed = await quickAddApi.yesNoPrompt(
        `Archive project "${projectFolder.name}"?`,
        `Set status to Archived and move "${projectFolder.path}" to "${destPath}".`
      );
    } catch {
      return;
    }
    if (!confirmed) return;
  }

  await ensureFolder(app, archiveRoot);

  if (app.vault.getAbstractFileByPath(destPath)) {
    new Notice(
      `Archive Project: Destination already exists: ${destPath}`,
      6000
    );
    return;
  }

  const expectedCockpit = app.vault.getAbstractFileByPath(
    `${projectFolder.path}/${projectFolder.name}.md`
  );
  let cockpitFile = expectedCockpit instanceof TFile ? expectedCockpit : null;
  if (!cockpitFile) {
    const activeType = fmKeys.type
      ? app.metadataCache.getFileCache(activeFile)?.frontmatter?.[fmKeys.type]
      : "";
    if (
      typeof activeType === "string" &&
      activeType.trim().toLowerCase() === "project"
    ) {
      cockpitFile = activeFile;
    }
  }

  if (cockpitFile && fmKeys.status) {
    await app.fileManager.processFrontMatter(cockpitFile, (fm) => {
      fm[fmKeys.status] = "Archived";
    });
  }

  await app.fileManager.renameFile(projectFolder, destPath);
  new Notice(`Archived "${projectFolder.name}" to ${destPath}`, 5000);
};
