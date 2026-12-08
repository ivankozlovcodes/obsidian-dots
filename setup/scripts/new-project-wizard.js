// QuickAdd user script: open the New Project wizard inside a temporary note under tmp/.
// The temporary note contains only one ik-widgets block for the project wizard of the ik/widgets plugin
// and is deleted automatically on Create or Cancel.


function loadLib(app) {
  // The shared helpers live in the ik/widgets plugin.
  const lib = app.plugins?.plugins?.["ik-widgets"]?.lib;
  if (!lib) throw new Error("This command needs the ik/widgets plugin to be enabled.");
  return lib;
}

async function ensureFolder(app, folderPath) {
  let current = "";
  for (const part of folderPath.split("/").filter(Boolean)) {
    current = current ? `${current}/${part}` : part;
    if (!app.vault.getAbstractFileByPath(current)) {
      await app.vault.createFolder(current);
    }
  }
}

function detectActiveArea(app, W) {
  const active = app.workspace.getActiveFile();
  if (!active) return "";
  if (active.basename === "AGENTS" || active.basename === "GEMINI") return "";
  const areasKind = W.kind("areas");
  if (areasKind.has(active)) return active.path;
  return "";
}

function buildTempNoteContent(opts) {
  // One ik-widgets block: the widget id, then one "key: value" line per option.
  const lines = Object.keys(opts).map((k) => `${k}: ${JSON.stringify(opts[k])}`);
  return ["```ik-widgets", "project-wizard", ...lines, "```"].join("\n") + "\n";
}

async function newProjectWizard(params) {
  const { app = globalThis.app, variables } = params || {};
  const W = loadLib(app);
  const skipFolders = W.map.value("skip_folders") || [];
  const tmpFolder = skipFolders.find((f) => String(f).toLowerCase() === "tmp") || "";
  if (!tmpFolder) {
    if (typeof Notice !== "undefined") new Notice(`New Project: ${W.map.status().warning || 'Missing "tmp" in skip folders setting.'}`, 6000);
    return null;
  }

  const defaultArea =
    typeof variables?.areaPath === "string" ? variables.areaPath : detectActiveArea(app, W);

  const stamp = Date.now();
  let tempPath = `${tmpFolder}/new-project-${stamp}.md`;
  let seq = 1;
  while (app.vault.getAbstractFileByPath(tempPath)) {
    tempPath = `${tmpFolder}/new-project-${stamp}-${seq++}.md`;
  }
  const viewOpts = { tempNote: tempPath };
  if (defaultArea) viewOpts.defaultArea = defaultArea;
  if (variables?.targetRoot) viewOpts.targetRoot = variables.targetRoot;
  if (variables?.skipOpen) viewOpts.skipOpen = true;

  await ensureFolder(app, tmpFolder);
  const content = buildTempNoteContent(viewOpts);
  const tempFile = await app.vault.create(tempPath, content);

  if (variables?.openNote !== false) {
    const leaf = app.workspace.getLeaf(false);
    if (leaf) {
      await leaf.openFile(tempFile, { state: { mode: "preview" } });
    }
  }

  return tempFile;
}

module.exports = newProjectWizard;
module.exports._helpers = { buildTempNoteContent, detectActiveArea, loadLib };
