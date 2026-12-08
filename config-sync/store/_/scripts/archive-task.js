
function loadLib(app) {
  // The shared helpers live in the ik/widgets plugin.
  const lib = app.plugins?.plugins?.["ik-widgets"]?.lib;
  if (!lib) throw new Error("This command needs the ik/widgets plugin to be enabled.");
  return lib;
}

async function ensureFolder(app, folderPath) {
  let current = "";
  for (const part of folderPath.split("/")) {
    if (!part) continue;
    current = current ? `${current}/${part}` : part;
    if (!app.vault.getAbstractFileByPath(current)) {
      await app.vault.createFolder(current);
    }
  }
}

function todayISO(date = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function normalizeStatus(rawStatus) {
  if (typeof rawStatus === "string") return rawStatus.trim();
  if (Array.isArray(rawStatus) && rawStatus.length === 1 && typeof rawStatus[0] === "string") {
    return rawStatus[0].trim();
  }
  return "";
}

function extractProjectSlugFromLink(rawProject, projectRoots) {
  if (typeof rawProject !== "string") return "";
  const match = rawProject.match(/\[\[([^\]|#]+)/);
  const target = (match ? match[1] : rawProject).trim().replace(/^\/+|\/+$/g, "");
  const parts = target.split("/");
  if (parts.length >= 2 && projectRoots.has(parts[0])) {
    return parts[1];
  }
  return "";
}

function isUnderFolder(filePath, folderPath) {
  return filePath === folderPath || filePath.startsWith(`${folderPath}/`);
}

function isTaskFile(file, projectRoots, archiveBase, taskPathSet, TFile) {
  if (!(file instanceof TFile) || file.extension !== "md") return false;
  if (isUnderFolder(file.path, archiveBase)) return false;
  if (taskPathSet.has(file.path)) return true;
  const parts = file.path.split("/");
  if (parts.length >= 4 && projectRoots.has(parts[0]) && parts[2] === "tasks") {
    return true;
  }
  return file.name.startsWith("(T)");
}

function resolveDestination(app, file, projectRoots, archiveBase, fmKeys) {
  const parts = file.path.split("/");
  if (parts.length >= 4 && projectRoots.has(parts[0]) && parts[2] === "tasks") {
    const slug = parts[1];
    const rel = parts.slice(3).join("/");
    return `${archiveBase}/projects/${slug}/tasks/${rel}`;
  }
  const fm = app.metadataCache.getFileCache(file)?.frontmatter;
  const rawProject = fmKeys?.project ? fm?.[fmKeys.project] : "";
  const slug = extractProjectSlugFromLink(rawProject, projectRoots);
  if (slug) {
    return `${archiveBase}/projects/${slug}/tasks/${file.name}`;
  }
  return `${archiveBase}/tasks/${file.name}`;
}

function detectActiveProjectSlug(app, projectRoots) {
  const active = app.workspace.getActiveFile();
  if (!active) return "";
  const parts = active.path.split("/");
  if (parts.length >= 3 && projectRoots.has(parts[0])) {
    return parts[1];
  }
  return "";
}

module.exports = async (params) => {
  const { app, quickAddApi, obsidian, variables } = params;
  const { Notice, TFile } = obsidian || require("obsidian");
  const W = loadLib(app);

  const projectRoots = new Set(W.kind("projects").folders());
  const archiveBase = W.map.folders("archive_folders")[0] || "";
  if (!archiveBase) {
    new Notice(`Archive Task: ${W.map.status().warning || 'Missing "archive folders" setting.'}`, 6000);
    return;
  }

  const fmKeys = W.map.value("frontmatter_keys") || {};
  const statuses = W.map.value("statuses") || [];
  const doneStatus = statuses[4] || "Done";
  const cancelledStatus = statuses[5] || "Cancelled";
  const doneLower = String(doneStatus).trim().toLowerCase();
  const cancelledLower = String(cancelledStatus).trim().toLowerCase();
  const terminalLower = new Set([doneLower, cancelledLower]);

  const activeTaskFiles = W.kind("tasks")
    .files()
    .filter((f) => !isUnderFolder(f.path, archiveBase));
  const taskPathSet = new Set(activeTaskFiles.map((f) => f.path));

  let taskFile = null;
  if (typeof variables?.taskPath === "string" && variables.taskPath.trim()) {
    const candidate = app.vault.getAbstractFileByPath(variables.taskPath.trim());
    if (!(candidate instanceof TFile)) {
      new Notice(`Archive Task: Task not found: ${variables.taskPath}`, 6000);
      return;
    }
    if (isUnderFolder(candidate.path, archiveBase)) {
      new Notice(`Archive Task: Already archived: ${candidate.path}`, 5000);
      return;
    }
    taskFile = candidate;
  } else {
    const activeFile = app.workspace.getActiveFile();
    if (activeFile && isTaskFile(activeFile, projectRoots, archiveBase, taskPathSet, TFile)) {
      taskFile = activeFile;
    } else {
      if (activeTaskFiles.length === 0) {
        new Notice("Archive Task: No active tasks found.", 5000);
        return;
      }
      const activeSlug = detectActiveProjectSlug(app, projectRoots);
      const scored = activeTaskFiles.map((f) => {
        const fm = app.metadataCache.getFileCache(f)?.frontmatter;
        const statusStr = normalizeStatus(fmKeys.status ? fm?.[fmKeys.status] : "");
        const statusLower = statusStr.toLowerCase();
        const isTerminal = terminalLower.has(statusLower) || statusLower === "completed";
        const parts = f.path.split("/");
        const slug = parts.length >= 3 && projectRoots.has(parts[0]) ? parts[1] : "";
        return {
          file: f,
          slug,
          statusLabel: statusStr || "no status",
          sameProject: Boolean(activeSlug && slug === activeSlug),
          isTerminal,
        };
      });

      scored.sort((a, b) => {
        if (a.sameProject !== b.sameProject) return a.sameProject ? -1 : 1;
        if (a.isTerminal !== b.isTerminal) return a.isTerminal ? -1 : 1;
        return a.file.path.localeCompare(b.file.path);
      });

      const labels = scored.map((item) => {
        const prefix = item.slug ? `${item.slug} / ` : "";
        return `[${item.statusLabel}] ${prefix}${item.file.basename}`;
      });
      try {
        const picked = await quickAddApi.suggester(labels, scored);
        if (!picked) return;
        taskFile = picked.file;
      } catch {
        return;
      }
    }
  }

  const destPath = resolveDestination(app, taskFile, projectRoots, archiveBase, fmKeys);
  if (app.vault.getAbstractFileByPath(destPath)) {
    new Notice(`Archive Task: Destination already exists: ${destPath}`, 6000);
    return;
  }

  const cacheFm = app.metadataCache.getFileCache(taskFile)?.frontmatter || {};
  const rawStatus = fmKeys.status ? cacheFm[fmKeys.status] : "";
  const currentStatus = normalizeStatus(rawStatus);
  const currentLower = currentStatus.toLowerCase();
  const isAlreadyCanonicalTerminal =
    typeof rawStatus === "string" && terminalLower.has(currentLower);

  let targetStatus = null; // null => keep currentStatus unchanged
  if (typeof variables?.status === "string" && variables.status.trim()) {
    targetStatus = variables.status.trim();
  } else if (isAlreadyCanonicalTerminal) {
    if (variables?.skipConfirm !== true) {
      let confirmed = false;
      try {
        confirmed = await quickAddApi.yesNoPrompt(
          `Archive task "${taskFile.basename}"?`,
          `Status is ${currentStatus}. Move "${taskFile.path}" to "${destPath}".`
        );
      } catch {
        return;
      }
      if (!confirmed) return;
    }
  } else if (variables?.skipConfirm !== true) {
    const isLegacyCompleted = currentLower === "completed";
    const statusDisplay = currentStatus || "unset";
    const options = [
      {
        label: isLegacyCompleted
          ? `Set status to ${doneStatus} (from ${statusDisplay}) and archive`
          : `Mark as ${doneStatus} and archive`,
        status: doneStatus,
      },
      {
        label: `Mark as ${cancelledStatus} and archive`,
        status: cancelledStatus,
      },
      {
        label: `Keep status (${statusDisplay}) and archive`,
        status: null,
      },
    ];
    let choice = null;
    try {
      choice = await quickAddApi.suggester(
        options.map((o) => o.label),
        options
      );
    } catch {
      return;
    }
    if (!choice) return;
    targetStatus = choice.status;
  }

  const finalStatus = targetStatus ?? currentStatus;
  const finalLower = finalStatus.toLowerCase();
  const shouldStampCompletedAt = finalLower === doneLower && Boolean(fmKeys.completedAt);
  const shouldClearBlocker = terminalLower.has(finalLower) && Boolean(fmKeys.blocker);

  if (targetStatus !== null || shouldStampCompletedAt || shouldClearBlocker) {
    await app.fileManager.processFrontMatter(taskFile, (fm) => {
      if (targetStatus !== null && fmKeys.status) {
        fm[fmKeys.status] = targetStatus;
      }
      if (shouldStampCompletedAt && !fm[fmKeys.completedAt]) {
        fm[fmKeys.completedAt] = todayISO();
      }
      if (shouldClearBlocker && fm[fmKeys.blocker]) {
        fm[fmKeys.blocker] = "";
      }
    });
  }

  const destFolder = destPath.slice(0, destPath.lastIndexOf("/"));
  await ensureFolder(app, destFolder);

  if (app.vault.getAbstractFileByPath(destPath)) {
    new Notice(`Archive Task: Destination already exists: ${destPath}`, 6000);
    return;
  }

  await app.fileManager.renameFile(taskFile, destPath);
  new Notice(`Archived "${taskFile.basename}" to ${destPath}`, 5000);
  return destPath;
};
