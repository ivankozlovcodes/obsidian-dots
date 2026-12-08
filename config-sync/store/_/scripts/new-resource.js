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

module.exports = async (params) => {
  const { app, quickAddApi, obsidian, variables } = params;
  const { Notice, TFile, TFolder } = obsidian || require("obsidian");
  const W = loadLib(app);
  const resourcesKind = W.kind("resources");
  const resourcesRoot = resourcesKind.folder();
  if (!resourcesRoot) {
    new Notice(`New Resource: ${resourcesKind.error || "Resources kind has no folder."}`, 6000);
    return;
  }

  const templatePath = W.map.note("resource_template");
  if (!templatePath) {
    new Notice(`New Resource: ${W.map.status().warning || 'Missing "resource template" setting.'}`, 6000);
    return;
  }
  const templateFile = app.vault.getAbstractFileByPath(templatePath);
  if (!(templateFile instanceof TFile)) {
    new Notice(`New Resource: Template not found at ${templatePath}`, 6000);
    return;
  }

  const templaterPlugin = app.plugins.plugins["templater-obsidian"];
  if (!templaterPlugin?.templater?.create_new_note_from_template) {
    new Notice("New Resource: Templater plugin is not enabled.", 6000);
    return;
  }

  let rawName = variables?.resourceName;
  if (rawName === undefined) {
    try {
      rawName = await quickAddApi.inputPrompt(
        "New Resource",
        "Resource note title (e.g. spanner)"
      );
    } catch {
      return;
    }
  }
  const resourceName = (typeof rawName === "string" ? rawName : "")
    .trim()
    .replace(/\.md$/i, "")
    .trim();
  if (!resourceName) return;

  if (/[\\/:*?"<>|]/.test(resourceName) || resourceName === "." || resourceName === "..") {
    new Notice(`New Resource: Invalid note title "${resourceName}".`, 6000);
    return;
  }

  let targetFolderPath = variables?.folderPath;
  if (targetFolderPath !== undefined) {
    targetFolderPath =
      typeof targetFolderPath === "string"
        ? targetFolderPath.trim().replace(/\/+$/, "")
        : "";
    if (!targetFolderPath) return;
  } else {
    const subfolders = app.vault
      .getAllLoadedFiles()
      .filter((f) => {
        if (!(f instanceof TFolder)) return false;
        if (!f.path.startsWith(`${resourcesRoot}/`)) return false;
        return !f.path.split("/").some((seg) => seg.startsWith("."));
      })
      .map((f) => f.path)
      .sort((a, b) => a.localeCompare(b));

    const activeFolder = app.workspace.getActiveFile()?.parent?.path;
    let orderedFolders = [resourcesRoot, ...subfolders];
    if (activeFolder && orderedFolders.includes(activeFolder)) {
      orderedFolders = [
        activeFolder,
        ...orderedFolders.filter((p) => p !== activeFolder),
      ];
    }

    const labels = orderedFolders.map((p) => {
      if (p === resourcesRoot) {
        return activeFolder === resourcesRoot
          ? `${resourcesRoot}/ (root, current)`
          : `${resourcesRoot}/ (root)`;
      }
      const rel = p.slice(resourcesRoot.length + 1);
      return activeFolder === p ? `${rel} (current)` : rel;
    });

    try {
      targetFolderPath = await quickAddApi.suggester(labels, orderedFolders);
    } catch {
      return;
    }
    if (targetFolderPath === undefined) return;
  }

  const targetFilePath = `${targetFolderPath}/${resourceName}.md`;
  if (app.vault.getAbstractFileByPath(targetFilePath)) {
    new Notice(`New Resource: File already exists: ${targetFilePath}`, 6000);
    return;
  }

  const targetFolder = await ensureFolder(app, targetFolderPath);
  const openNote = variables?.openNote !== false;
  const createdFile = await templaterPlugin.templater.create_new_note_from_template(
    templateFile,
    targetFolder,
    resourceName,
    false
  );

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

  new Notice(`Created resource: ${targetFilePath}`, 4000);
  return createdFile;
};
