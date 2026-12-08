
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
  const { Notice, TFile } = obsidian || require("obsidian");
  const W = loadLib(app);
  const areasKind = W.kind("areas");
  const areasRoot = areasKind.folder();
  if (!areasRoot) {
    new Notice(`New Area: ${areasKind.error || "Areas kind has no folder."}`, 6000);
    return;
  }

  const templatePath = W.map.note("area_template");
  if (!templatePath) {
    new Notice(`New Area: ${W.map.status().warning || 'Missing "area template" setting.'}`, 6000);
    return;
  }
  const templateFile = app.vault.getAbstractFileByPath(templatePath);
  if (!(templateFile instanceof TFile)) {
    new Notice(`New Area: Template not found at ${templatePath}`, 6000);
    return;
  }

  const templaterPlugin = app.plugins.plugins["templater-obsidian"];
  if (!templaterPlugin?.templater?.create_new_note_from_template) {
    new Notice("New Area: Templater plugin is not enabled.", 6000);
    return;
  }

  let rawName = variables?.areaName;
  if (rawName === undefined) {
    try {
      rawName = await quickAddApi.inputPrompt(
        "New Area",
        "Area folder & hub name (e.g. career)"
      );
    } catch {
      return;
    }
  }
  const areaName = (typeof rawName === "string" ? rawName : "")
    .trim()
    .replace(/\.md$/i, "")
    .trim();
  if (!areaName) return;

  if (/[\\/:*?"<>|]/.test(areaName) || areaName === "." || areaName === "..") {
    new Notice(`New Area: Invalid folder name "${areaName}".`, 6000);
    return;
  }

  const areaDirPath = `${areasRoot}/${areaName}`;
  if (app.vault.getAbstractFileByPath(areaDirPath)) {
    new Notice(`New Area: Folder already exists: ${areaDirPath}`, 6000);
    return;
  }

  const flatAreaPath = `${areasRoot}/${areaName}.md`;
  if (app.vault.getAbstractFileByPath(flatAreaPath)) {
    new Notice(`New Area: File already exists: ${flatAreaPath}`, 6000);
    return;
  }

  const areaFolder = await ensureFolder(app, areaDirPath);
  const openNote = variables?.openNote !== false;
  const createdFile = await templaterPlugin.templater.create_new_note_from_template(
    templateFile,
    areaFolder,
    areaName,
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

  new Notice(`Created area: ${areaDirPath}/${areaName}.md`, 4000);
  return createdFile;
};
