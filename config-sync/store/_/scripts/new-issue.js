// QuickAdd user script: create an issue note from _/templates/81-issue.md.
// Remembers the active note before opening any prompt, supports optional screenshot capture
// (interactive area capture via /usr/sbin/screencapture or Electron clipboard image),
// and resolves vault paths through the helpers of the ik/widgets plugin.

const fs = require("fs");
const path = require("path");
const { execFile } = require("child_process");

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
  return app.vault.getAbstractFileByPath(folderPath);
}

function sanitizeFileName(raw) {
  const cleaned = String(raw || "")
    .replace(/[\x00-\x1f\x7f]+/g, " ")
    .trim()
    .replace(/\.md$/i, "")
    .replace(/[\\/:*?"<>|]/g, "-")
    .replace(/\s+/g, " ")
    .replace(/^[.\-\s]+/, "")
    .replace(/[.\s]+$/, "")
    .trim();
  if (!cleaned || cleaned === "." || cleaned === "..") return "";
  return cleaned;
}

function sanitizeFolderSegment(raw) {
  const trimmed = String(raw || "").trim();
  if (
    !trimmed ||
    trimmed === "." ||
    trimmed === ".." ||
    /^[.-]/.test(trimmed) ||
    /\.$/.test(trimmed) ||
    /[\x00-\x1f\x7f\\/:*?"<>|]/.test(trimmed)
  ) {
    return "";
  }
  return trimmed;
}

function isInsideDir(parentDir, targetPath) {
  const resolvedParent = path.resolve(parentDir);
  const resolvedTarget = path.resolve(targetPath);
  return (
    resolvedTarget === resolvedParent ||
    resolvedTarget.startsWith(resolvedParent + path.sep)
  );
}

function normalizeVaultFolder(raw, vaultBase) {
  const trimmed = String(raw || "").trim().replace(/^\/+|\/+$/g, "");
  if (!trimmed) return "";
  const parts = trimmed.split("/").filter(Boolean);
  if (parts.length === 0) return "";
  const safeParts = [];
  for (const part of parts) {
    const safe = sanitizeFolderSegment(part);
    if (!safe) return "";
    safeParts.push(safe);
  }
  const normalized = safeParts.join("/");
  if (vaultBase && !isInsideDir(vaultBase, path.join(vaultBase, normalized))) {
    return "";
  }
  return normalized;
}

function resolveTargetFolderFromVariable(issuesRoot, rawFolder) {
  const trimmed = String(rawFolder || "").trim().replace(/^\/+|\/+$/g, "");
  if (!trimmed || trimmed === issuesRoot) return issuesRoot;
  const rel = trimmed.startsWith(`${issuesRoot}/`)
    ? trimmed.slice(issuesRoot.length + 1)
    : trimmed;
  const parts = rel.split("/").filter(Boolean);
  if (parts.length === 0) return issuesRoot;
  const safeParts = [];
  for (const part of parts) {
    const safe = sanitizeFolderSegment(part);
    if (!safe) return "";
    safeParts.push(safe);
  }
  return `${issuesRoot}/${safeParts.join("/")}`;
}

function detectProjectFromPath(app, W, filePath) {
  if (!filePath) return "";
  const projectsKind = W.kind("projects");
  const roots = projectsKind.folders();
  const parts = filePath.split("/");
  if (parts.length < 3 || !roots.includes(parts[0])) return "";
  const root = parts[0];
  const slug = parts[1];
  const cockpitPath = `${root}/${slug}/${slug}.md`;
  if (projectsKind.has(cockpitPath) || app.vault.getAbstractFileByPath(cockpitPath)) {
    return `${root}/${slug}/${slug}`;
  }
  return "";
}

function resolveAttachmentFolder(app, variables) {
  const vaultBase = app.vault.adapter.basePath;
  if (variables?.attachmentFolder !== undefined) {
    return normalizeVaultFolder(variables.attachmentFolder, vaultBase);
  }
  const configured =
    typeof app.vault.getConfig === "function" ? app.vault.getConfig("attachmentFolderPath") : "";
  if (typeof configured === "string") {
    const safe = normalizeVaultFolder(configured, vaultBase);
    if (safe) return safe;
  }
  return "_/resources";
}

function formatImageTimestamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  return (
    String(date.getFullYear()) +
    pad(date.getMonth() + 1) +
    pad(date.getDate()) +
    pad(date.getHours()) +
    pad(date.getMinutes()) +
    pad(date.getSeconds())
  );
}

function nextImagePaths(app, attachmentFolder, date = new Date()) {
  const baseName = `Pasted image ${formatImageTimestamp(date)}`;
  const vaultBase = app.vault.adapter.basePath;
  let candidate = `${attachmentFolder}/${baseName}.png`;
  let seq = 1;
  while (
    app.vault.getAbstractFileByPath(candidate) ||
    fs.existsSync(path.join(vaultBase, candidate))
  ) {
    candidate = `${attachmentFolder}/${baseName} ${seq++}.png`;
  }
  return {
    vaultPath: candidate,
    absPath: path.join(vaultBase, candidate),
  };
}

function safeUnlink(filePath) {
  try {
    if (filePath && fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch {
    // ignore cleanup error
  }
}

async function captureAreaScreenshot(absPath, captureFn) {
  fs.mkdirSync(path.dirname(absPath), { recursive: true });
  let failed = false;
  if (typeof captureFn === "function") {
    try {
      await captureFn(absPath);
    } catch {
      failed = true;
    }
  } else {
    failed = await new Promise((resolve) => {
      execFile("/usr/sbin/screencapture", ["-i", absPath], { windowsHide: true }, (err) => {
        resolve(Boolean(err));
      });
    });
  }
  if (failed || !fs.existsSync(absPath)) {
    safeUnlink(absPath);
    return false;
  }
  try {
    const stat = fs.statSync(absPath);
    if (stat.size <= 0) {
      safeUnlink(absPath);
      return false;
    }
  } catch {
    safeUnlink(absPath);
    return false;
  }
  return true;
}

function saveClipboardScreenshot(absPath, clipboardReadImage) {
  let img = null;
  try {
    if (typeof clipboardReadImage === "function") {
      img = clipboardReadImage();
    } else {
      const { clipboard } = require("electron");
      img = clipboard.readImage();
    }
  } catch {
    return false;
  }
  if (!img || typeof img.isEmpty !== "function" || img.isEmpty()) {
    return false;
  }
  const pngBuffer = img.toPNG();
  if (!pngBuffer || pngBuffer.length === 0) {
    return false;
  }
  try {
    fs.mkdirSync(path.dirname(absPath), { recursive: true });
    fs.writeFileSync(absPath, pngBuffer);
    const stat = fs.statSync(absPath);
    if (stat.size <= 0) {
      safeUnlink(absPath);
      return false;
    }
  } catch {
    safeUnlink(absPath);
    return false;
  }
  return true;
}

function getDirectSubfolders(app, issuesRoot) {
  const root = app.vault.getAbstractFileByPath(issuesRoot);
  if (!root || !Array.isArray(root.children)) return [];
  return root.children
    .filter((child) => Array.isArray(child.children))
    .sort((a, b) => a.name.localeCompare(b.name));
}

function populateWhereSection(content, sourcePath, screenshotVaultPath) {
  const lines = [];
  if (sourcePath) {
    lines.push(`[[${sourcePath.replace(/\.md$/i, "")}]]`);
  }
  if (screenshotVaultPath) {
    lines.push(`![[${screenshotVaultPath}]]`);
  }
  if (lines.length === 0) return content;

  const block = `${lines.join("\n")}\n`;
  if (/^# Where[ \t]*\r?\n/m.test(content)) {
    return content.replace(/^(# Where[ \t]*\r?\n)/m, (_, heading) => `${heading}${block}`);
  }
  const sep = content.endsWith("\n") ? "\n" : "\n\n";
  return `${content}${sep}# Where\n${block}`;
}

async function newIssue(params) {
  const { app = globalThis.app, quickAddApi, obsidian, variables } = params || {};
  const NoticeCtor = obsidian?.Notice || globalThis.Notice;
  const isTFile = (f) =>
    obsidian?.TFile ? f instanceof obsidian.TFile : Boolean(f && typeof f.extension === "string" && !Array.isArray(f.children));
  const notify = (msg, ms = 5000) => {
    if (NoticeCtor) new NoticeCtor(msg, ms);
  };

  // Remember the active note path BEFORE any prompt opens.
  const rememberedSourcePath =
    variables?.sourcePath !== undefined
      ? String(variables.sourcePath || "").trim()
      : app.workspace.getActiveFile()?.path || "";

  const W = loadLib(app);
  const vaultBase = app.vault.adapter.basePath;
  let issuesRoot = W.kind("issues").folder();
  if (variables?.targetRoot !== undefined) {
    issuesRoot = normalizeVaultFolder(variables.targetRoot, vaultBase);
    if (!issuesRoot) {
      notify(`New Issue: Invalid target root "${variables.targetRoot}".`, 6000);
      return null;
    }
  }
  if (!issuesRoot) {
    notify(`New Issue: ${W.kind("issues").error || "Issues kind has no folder."}`, 6000);
    return null;
  }
  const templatePath = variables?.templatePath || W.map.note("issue_template");
  if (!templatePath) {
    notify(`New Issue: ${W.map.status().warning || 'Missing "issue template" setting.'}`, 6000);
    return null;
  }
  const attachmentFolder = resolveAttachmentFolder(app, variables);
  if (!attachmentFolder) {
    notify(`New Issue: Invalid attachment folder "${variables?.attachmentFolder}".`, 6000);
    return null;
  }
  const fmProjectKey = W.map.value("fm_project");
  const fmSourceKey = W.map.value("fm_source");

  const templateFile = app.vault.getAbstractFileByPath(templatePath);
  if (!isTFile(templateFile)) {
    notify(`New Issue: Template not found at ${templatePath}`, 6000);
    return null;
  }

  const templaterPlugin = app.plugins.plugins["templater-obsidian"];
  if (!templaterPlugin?.templater?.create_new_note_from_template) {
    notify("New Issue: Templater plugin is not enabled.", 6000);
    return null;
  }

  // 1. One-line title
  let rawTitle = variables?.title !== undefined ? variables.title : variables?.issueTitle;
  if (rawTitle === undefined) {
    try {
      rawTitle = await quickAddApi.inputPrompt("New Issue", "One-line issue title");
    } catch {
      return null;
    }
  }
  const fileName = sanitizeFileName(rawTitle);
  if (!fileName) return null;

  // 2. Target folder inside issuesRoot
  let targetFolderPath = "";
  if (variables?.folder !== undefined) {
    targetFolderPath = resolveTargetFolderFromVariable(issuesRoot, variables.folder);
    if (!targetFolderPath) {
      notify(`New Issue: Invalid folder "${variables.folder}".`, 6000);
      return null;
    }
  } else {
    const subfolders = getDirectSubfolders(app, issuesRoot);
    const labels = [
      `${issuesRoot} (root)`,
      ...subfolders.map((f) => f.name),
      "New folder...",
    ];
    const values = [
      { kind: "existing", path: issuesRoot },
      ...subfolders.map((f) => ({ kind: "existing", path: f.path })),
      { kind: "new" },
    ];
    let picked;
    try {
      picked = await quickAddApi.suggester(labels, values);
    } catch {
      return null;
    }
    if (!picked) return null;

    if (picked.kind === "new") {
      let rawNewFolder;
      try {
        rawNewFolder = await quickAddApi.inputPrompt(
          "New Issue Folder",
          `Folder name inside ${issuesRoot}`
        );
      } catch {
        return null;
      }
      const safeFolder = sanitizeFolderSegment(rawNewFolder);
      if (!safeFolder) {
        if (rawNewFolder) notify(`New Issue: Invalid folder name "${rawNewFolder}".`, 6000);
        return null;
      }
      targetFolderPath = `${issuesRoot}/${safeFolder}`;
    } else {
      targetFolderPath = picked.path;
    }
  }

  const issueFilePath = `${targetFolderPath}/${fileName}.md`;
  if (
    app.vault.getAbstractFileByPath(issueFilePath) ||
    fs.existsSync(path.join(vaultBase, issueFilePath))
  ) {
    notify(`New Issue: File already exists: ${issueFilePath}`, 6000);
    return null;
  }

  // 3. Optional screenshot
  let screenshotMode = variables?.screenshotMode;
  if (screenshotMode === undefined) {
    try {
      screenshotMode = await quickAddApi.suggester(
        ["No screenshot", "Capture area now", "Use clipboard image"],
        ["none", "capture", "clipboard"]
      );
    } catch {
      return null;
    }
    if (!screenshotMode) return null;
  }

  let screenshotVaultPath = "";
  let screenshotAbsPath = "";
  if (screenshotMode === "capture") {
    const { vaultPath, absPath } = nextImagePaths(app, attachmentFolder);
    const ok = await captureAreaScreenshot(absPath, variables?._captureFn);
    if (ok) {
      screenshotVaultPath = vaultPath;
      screenshotAbsPath = absPath;
    }
  } else if (screenshotMode === "clipboard") {
    const { vaultPath, absPath } = nextImagePaths(app, attachmentFolder);
    const ok = saveClipboardScreenshot(absPath, variables?._clipboardReadImage);
    if (ok) {
      screenshotVaultPath = vaultPath;
      screenshotAbsPath = absPath;
    } else {
      notify("New Issue: Clipboard has no image; continuing without screenshot.", 4000);
    }
  }

  // 4. Create the issue note via Templater
  let createdFile = null;
  try {
    const targetFolder = await ensureFolder(app, targetFolderPath);
    createdFile = await templaterPlugin.templater.create_new_note_from_template(
      templateFile,
      targetFolder,
      fileName,
      false
    );
  } catch (err) {
    safeUnlink(screenshotAbsPath);
    throw err;
  }
  if (!createdFile) {
    safeUnlink(screenshotAbsPath);
    return null;
  }

  // 5. Fill frontmatter (source and project) and # Where section
  const projectTarget =
    typeof variables?.projectPath === "string" && variables.projectPath.trim()
      ? variables.projectPath.trim().replace(/\.md$/i, "")
      : detectProjectFromPath(app, W, rememberedSourcePath);

  if ((rememberedSourcePath && fmSourceKey) || (projectTarget && fmProjectKey)) {
    await app.fileManager.processFrontMatter(createdFile, (fm) => {
      if (rememberedSourcePath && fmSourceKey) {
        fm[fmSourceKey] = `[[${rememberedSourcePath.replace(/\.md$/i, "")}]]`;
      }
      if (projectTarget && fmProjectKey) {
        fm[fmProjectKey] = `[[${projectTarget}]]`;
      }
    });
  }

  if (rememberedSourcePath || screenshotVaultPath) {
    await app.vault.process(createdFile, (content) =>
      populateWhereSection(content, rememberedSourcePath, screenshotVaultPath)
    );
  }

  // 6. Open the new issue note
  const openNote = variables?.openNote !== false;
  if (openNote) {
    const leaf = app.workspace.getLeaf(false);
    if (leaf) {
      await leaf.openFile(createdFile, { state: { mode: "source" } });
      await templaterPlugin.editor_handler?.jump_to_next_cursor_location?.(
        createdFile,
        true
      );
    }
  }

  notify(`Created issue: ${createdFile.path}`, 4000);
  return createdFile;
}

module.exports = newIssue;
module.exports._helpers = {
  loadLib,
  sanitizeFileName,
  sanitizeFolderSegment,
  isInsideDir,
  normalizeVaultFolder,
  resolveTargetFolderFromVariable,
  detectProjectFromPath,
  resolveAttachmentFolder,
  formatImageTimestamp,
  nextImagePaths,
  safeUnlink,
  captureAreaScreenshot,
  saveClipboardScreenshot,
  getDirectSubfolders,
  populateWhereSection,
};
