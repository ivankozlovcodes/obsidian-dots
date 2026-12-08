// QuickAdd user script: discard local Config Sync changes (whole item or per-file in folders)
// or pull a single item back from a configured remote (opens Config Sync's Conflict modal).

function displayName(app, group, fallback) {
  if (group?.label) return group.label;
  if (group?.ref?.startsWith("community/")) {
    const id = group.ref.slice("community/".length);
    return app.plugins?.manifests?.[id]?.name || group.name;
  }
  return group?.name || fallback;
}

function groupRealPath(groupPath, configDir) {
  if (groupPath.startsWith("{configDir}/")) {
    return configDir + groupPath.slice("{configDir}".length);
  }
  return groupPath;
}

function groupStorePath(groupPath) {
  if (groupPath.startsWith("{configDir}/")) {
    return "configdir" + groupPath.slice("{configDir}".length);
  }
  if (groupPath.startsWith(".")) return groupPath.slice(1);
  return groupPath;
}

function formatDelta(changes) {
  if (!changes) return "";
  const parts = [];
  if (changes.added?.length) parts.push(`+${changes.added.length}`);
  if (changes.updated?.length) parts.push(`~${changes.updated.length}`);
  if (changes.deleted?.length) parts.push(`-${changes.deleted.length}`);
  return parts.length ? ` (${parts.join(" ")})` : "";
}

async function ensureParentDir(adapter, filePath) {
  const parts = filePath.split("/").slice(0, -1);
  let cur = "";
  for (const part of parts) {
    cur = cur ? `${cur}/${part}` : part;
    if (!(await adapter.exists(cur))) {
      await adapter.mkdir(cur);
    }
  }
}

async function revertSingleFile(app, storeRoot, group, rel, kind) {
  const adapter = app.vault.adapter;
  const realFile = `${groupRealPath(group.path, app.vault.configDir)}/${rel}`;
  const storeFile = `${storeRoot}/store/${groupStorePath(group.path)}/${rel}`;

  if (kind === "added") {
    if (await adapter.exists(realFile)) {
      try {
        await adapter.trashLocal(realFile);
      } catch {
        await adapter.remove(realFile);
      }
    }
    return "trashed";
  }

  const bytes = await adapter.readBinary(storeFile);
  await ensureParentDir(adapter, realFile);
  await adapter.writeBinary(realFile, bytes);
  return kind === "deleted" ? "restored" : "reverted";
}

function reloadSyncCenter(app) {
  for (const leaf of app.workspace.getLeavesOfType("config-sync-center")) {
    leaf.view?.reload?.();
  }
}

async function pullFromRemote(app, quickAddApi, Notice, host, groups) {
  const remotes = host.remotes();
  if (!remotes.length) {
    new Notice("Revert Config Sync: no remotes configured.", 4000);
    return;
  }

  let remote = remotes[0];
  if (remotes.length > 1) {
    try {
      remote = await quickAddApi.suggester(
        remotes.map((r) => r.name),
        remotes,
        "Pick remote to pull from"
      );
    } catch {
      return;
    }
    if (!remote) return;
  }

  const refGroups = groups
    .filter((g) => g.ref)
    .sort((a, b) => displayName(app, a, a.name).localeCompare(displayName(app, b, b.name)));
  let chosen;
  try {
    chosen = await quickAddApi.suggester(
      refGroups.map((g) => `${displayName(app, g, g.name)} (${g.ref})`),
      refGroups,
      `Pick item to pull from ${remote.name}`
    );
  } catch {
    return;
  }
  if (!chosen) return;

  const chosenLabel = displayName(app, chosen, chosen.name);
  const skip = refGroups.map((g) => g.ref).filter((ref) => ref !== chosen.ref);
  new Notice(`Fetching ${chosenLabel} from ${remote.name}...`, 3000);
  const results = await host.pullFrom(remote, skip, [chosen.ref]);
  reloadSyncCenter(app);
  if (results) {
    const mine = results.filter((r) => r.group === chosen.name || r.status === "error");
    const msg = (mine.length ? mine : results)
      .map((r) => `${r.group === chosen.name ? chosenLabel : r.group}: ${r.status}`)
      .join("; ");
    new Notice(msg || `Pulled ${chosenLabel} from ${remote.name}.`, 5000);
  }
}

module.exports = async (params) => {
  const { app, quickAddApi, obsidian } = params;
  const { Notice } = obsidian || require("obsidian");

  const plugin = app.plugins?.plugins?.["config-sync"];
  const host = plugin?.syncCenterHost?.();
  if (!host) {
    new Notice("Revert Config Sync: Config Sync plugin is not enabled.", 5000);
    return;
  }

  const storeRoot = plugin.settings?.rootPath || ".config-sync";
  const { groups, statuses } = await host.computeStatuses();
  const dirty = statuses.filter((s) => s.state === "local-changed");
  const remotes = host.remotes();

  if (!dirty.length) {
    if (!remotes.length) {
      new Notice("Revert Config Sync: nothing to revert.", 4000);
      return;
    }
    await pullFromRemote(app, quickAddApi, Notice, host, groups);
    return;
  }

  const byName = new Map(groups.map((g) => [g.name, g]));
  const REMOTE_OPTION = "Pull an item back from a remote...";
  const labelToAction = new Map();
  const labels = [];

  for (const s of dirty) {
    const group = byName.get(s.group);
    const title = displayName(app, group, s.group);
    const canSplitFiles =
      group?.type === "folder" && group.mode !== "encrypted" && s.changes;

    if (canSplitFiles) {
      const fileOps = [
        ...(s.changes.updated || []).map((rel) => ({ rel, kind: "updated", tag: "~" })),
        ...(s.changes.deleted || []).map((rel) => ({ rel, kind: "deleted", tag: "- restore" })),
        ...(s.changes.added || []).map((rel) => ({ rel, kind: "added", tag: "+ trash" })),
      ];
      for (const f of fileOps) {
        const label = `${title} / ${f.rel} [${f.tag}]`;
        labelToAction.set(label, { type: "file", group, rel: f.rel, kind: f.kind });
        labels.push(label);
      }
    } else {
      const label = `${title}${formatDelta(s.changes)}`;
      labelToAction.set(label, { type: "group", name: s.group, title });
      labels.push(label);
    }
  }
  if (remotes.length) labels.push(REMOTE_OPTION);

  let picked;
  try {
    picked = await quickAddApi.checkboxPrompt(
      labels,
      [],
      "Discard local changes (per file or item)"
    );
  } catch {
    return;
  }
  if (!picked || !picked.length) return;

  const wantRemote = picked.includes(REMOTE_OPTION);
  const targetLabels = picked.filter((l) => l !== REMOTE_OPTION);
  const actions = targetLabels.map((l) => labelToAction.get(l)).filter(Boolean);

  if (actions.length) {
    let ok = false;
    try {
      ok = await quickAddApi.yesNoPrompt(
        `Revert ${actions.length} selected change${actions.length === 1 ? "" : "s"}?`,
        `Restores from .config-sync/store/ (new '+' files move to .trash/):\n${targetLabels.join("\n")}`
      );
    } catch {
      return;
    }
    if (ok) {
      const groupTargets = actions.filter((a) => a.type === "group");
      const fileTargets = actions.filter((a) => a.type === "file");
      const summary = [];

      if (groupTargets.length) {
        const res = await host.applyItems(
          groupTargets.map((a) => ({ name: a.name, action: "none" }))
        );
        for (const r of res || []) {
          summary.push(`${displayName(app, byName.get(r.group), r.group)}: ${r.status}`);
        }
      }

      for (const f of fileTargets) {
        try {
          const outcome = await revertSingleFile(app, storeRoot, f.group, f.rel, f.kind);
          summary.push(`${f.rel}: ${outcome}`);
        } catch (err) {
          summary.push(`${f.rel}: error (${err.message})`);
        }
      }

      await host.computeStatuses();
      reloadSyncCenter(app);
      new Notice(summary.join("; ") || `Reverted ${actions.length} change(s).`, 6000);
    }
  }

  if (wantRemote) {
    await pullFromRemote(app, quickAddApi, Notice, host, groups);
  }
};
