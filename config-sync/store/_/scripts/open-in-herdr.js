const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFile } = require("child_process");

const DEFAULT_SPACE_NAME = "pkm";
const JOINED_MODEL_FLAG_RE = /^-[^=]+=\{model\}$/;
const CUSTOM_MODEL_VALUE = "__custom__";
const HERDR_CANDIDATES = [
  path.join(os.homedir(), "Applications", "Herdr.app", "Contents", "MacOS", "Herdr"),
  "/Applications/Herdr.app/Contents/MacOS/Herdr",
];

function expandHome(p) {
  const s = String(p || "").trim();
  if (s === "~") return os.homedir();
  if (s.startsWith("~/")) return path.join(os.homedir(), s.slice(2));
  return s;
}

function findExecutable(candidates) {
  for (const candidate of candidates) {
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return candidate;
    } catch {
      // Try next candidate.
    }
  }
  return null;
}

function execFileAsync(bin, args, opts = {}) {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { timeout: 10000, maxBuffer: 4 * 1024 * 1024, ...opts }, (err, stdout, stderr) => {
      if (err) {
        const detail = (stderr || stdout || err.message || "").trim();
        reject(new Error(detail || `Failed running ${bin}`));
        return;
      }
      resolve({ stdout: stdout || "", stderr: stderr || "" });
    });
  });
}

function stripFences(markdown) {
  return String(markdown || "").replace(/```[\s\S]*?```/g, "");
}

function hasOpenComments(markdown) {
  const clean = stripFences(markdown);
  return /%%\s*::[^%\n]+::/.test(clean) || /<!--co:[^\n]*status:open\b/.test(clean);
}

function getAgentsConfig(params) {
  if (params?.agentsConfig && typeof params.agentsConfig === "object") {
    return params.agentsConfig;
  }
  const app = params?.app || globalThis.app;
  return app?.plugins?.plugins?.["ik-widgets"]?.settings?.agents || {};
}

function getProjectRoots() {
  try {
    const lib = globalThis.app?.plugins?.plugins?.["ik-widgets"]?.lib;
    if (!lib) return [];
    return lib.kind("projects").folders();
  } catch {
    return [];
  }
}

function extractProjectSlug(relPath) {
  const s = String(relPath || "");
  for (const root of getProjectRoots()) {
    const prefix = `${root}/`;
    if (s.startsWith(prefix)) {
      const slug = s.slice(prefix.length).split("/")[0];
      if (slug) return slug;
    }
  }
  return null;
}

function substituteArgv(argv, prompt, model) {
  const m = String(model || "").trim();
  const out = [];
  for (let i = 0; i < argv.length; i++) {
    const raw = String(argv[i]);
    if (!m && raw === "{model}") {
      if (out.length > 0 && String(argv[i - 1]).startsWith("-")) out.pop();
      continue;
    }
    if (!m && JOINED_MODEL_FLAG_RE.test(raw)) {
      continue;
    }
    // Single-pass function replacement keeps "$" sequences intact and avoids cross-substitution.
    out.push(raw.replace(/\{(prompt|model)\}/g, (_, key) => (key === "prompt" ? prompt : m)));
  }
  return out;
}

function effectiveModelValue(agentsConfig, modelOverride) {
  if (modelOverride !== undefined) return String(modelOverride || "").trim();
  return String(agentsConfig?.model || "").trim();
}

function parseModelEntry(entry) {
  const raw = String(entry || "").trim();
  if (!raw) return null;
  const sep = raw.indexOf("|");
  const id = (sep < 0 ? raw : raw.slice(0, sep)).trim();
  const label = sep < 0 ? id : raw.slice(sep + 1).trim() || id;
  if (!id || id === CUSTOM_MODEL_VALUE) return null;
  return { id, label };
}

function templateHasModelPlaceholder(agentsConfig) {
  const hasInList = (arr) =>
    Array.isArray(arr) && arr.some((x) => typeof x === "string" && x.includes("{model}"));
  if (hasInList(agentsConfig?.agentCommand)) return true;
  const machines = agentsConfig?.machines;
  if (machines && typeof machines === "object") {
    for (const argv of Object.values(machines)) {
      if (hasInList(argv)) return true;
    }
  }
  return false;
}

function hasModelSupport(agentsConfig) {
  if (String(agentsConfig?.model || "").trim()) return true;
  if (Array.isArray(agentsConfig?.models) && agentsConfig.models.some((x) => parseModelEntry(x))) return true;
  return templateHasModelPlaceholder(agentsConfig);
}

function buildModelOptions(agentsConfig) {
  const defaultId = String(agentsConfig?.model || "").trim();
  const rawList = Array.isArray(agentsConfig?.models) ? agentsConfig.models : [];
  const parsed = [];
  const seen = new Set();
  for (const item of rawList) {
    const entry = parseModelEntry(item);
    if (!entry || seen.has(entry.id)) continue;
    seen.add(entry.id);
    parsed.push(entry);
  }

  const options = [];
  if (defaultId) {
    const match = parsed.find((p) => p.id === defaultId);
    const baseLabel = match ? match.label : defaultId;
    options.push({ value: defaultId, label: `${baseLabel} (default)`, isDefault: true });
    for (const p of parsed) {
      if (p.id !== defaultId) options.push({ value: p.id, label: p.label, isDefault: false });
    }
    options.push({ value: "", label: "Agent default", isDefault: false });
  } else {
    options.push({ value: "", label: "Agent default", isDefault: true });
    for (const p of parsed) {
      options.push({ value: p.id, label: p.label, isDefault: false });
    }
  }
  return { defaultId, options };
}

function resolveObsidianCtor(obsidian, name, app) {
  if (obsidian && typeof obsidian[name] === "function") return obsidian[name];
  const pluginObs = (app || globalThis.app)?.plugins?.plugins?.["ik-widgets"]?.obsidian;
  if (pluginObs && typeof pluginObs[name] === "function") return pluginObs[name];
  try {
    const mod = require("obsidian");
    if (mod && typeof mod[name] === "function") return mod[name];
  } catch {
    // Non-Obsidian runtime.
  }
  return null;
}

function promptLaunchOptions({ app, obsidian, quickAddApi, title, placeholder, agentsConfig, showModelPicker }) {
  const defaultModel = String(agentsConfig?.model || "").trim();
  const ModalCtor = resolveObsidianCtor(obsidian, "Modal", app);
  if (typeof ModalCtor !== "function") {
    if (typeof quickAddApi?.inputPrompt !== "function") return Promise.resolve(null);
    return quickAddApi
      .inputPrompt(title, placeholder)
      .then((input) => (input == null ? null : { instruction: String(input), model: defaultModel }))
      .catch(() => null);
  }

  const { defaultId, options } = buildModelOptions(agentsConfig);

  return new Promise((resolve) => {
    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };

    class HerdrLaunchModal extends ModalCtor {
      onOpen() {
        this.titleEl.setText(title);
        this.titleEl.style.paddingRight = "28px";
        if (this.modalEl) {
          this.modalEl.style.maxWidth = "540px";
          this.modalEl.dataset.herdrModal = "launch";
        }
        const { contentEl } = this;
        contentEl.empty();

        const form = contentEl.createEl("form");
        form.style.cssText = "display: flex; flex-direction: column; gap: 10px; margin-top: 4px;";

        const inputEl = form.createEl("input", { type: "text", attr: { placeholder } });
        inputEl.dataset.herdrInstruction = "1";
        inputEl.style.cssText = "width: 100%; box-sizing: border-box;";

        const footer = form.createDiv();
        footer.style.cssText =
          "display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;";

        const left = footer.createDiv();
        left.style.cssText = "display: flex; align-items: center; gap: 6px; min-width: 0; flex: 1 1 auto;";

        let selectEl = null;
        let customInputEl = null;

        if (showModelPicker) {
          const labelEl = left.createEl("label", { text: "Model" });
          labelEl.style.cssText = "font-size: var(--font-ui-smaller); color: var(--text-faint); flex-shrink: 0;";

          selectEl = left.createEl("select");
          selectEl.dataset.herdrModel = "1";
          selectEl.setAttribute("aria-label", "Model");
          selectEl.style.cssText =
            "font-size: var(--font-ui-smaller); color: var(--text-muted); background: transparent; border: 1px solid transparent; box-shadow: none; border-radius: var(--radius-s); padding: 2px 6px; height: auto; max-width: 240px; cursor: pointer;";

          for (const opt of options) {
            const optEl = selectEl.createEl("option", { text: opt.label, attr: { value: opt.value } });
            if (opt.isDefault) optEl.selected = true;
          }
          selectEl.createEl("option", { text: "Custom...", attr: { value: CUSTOM_MODEL_VALUE } });
          selectEl.value = defaultId;

          customInputEl = left.createEl("input", { type: "text", attr: { placeholder: "Model id" } });
          customInputEl.dataset.herdrModelCustom = "1";
          customInputEl.style.cssText =
            "display: none; font-size: var(--font-ui-smaller); width: 165px; padding: 2px 6px; height: auto;";

          const syncSelectStyle = () => {
            const isCustom = selectEl.value === CUSTOM_MODEL_VALUE;
            const isOverride = selectEl.value !== defaultId;
            customInputEl.style.display = isCustom ? "" : "none";
            selectEl.style.color = isOverride ? "var(--text-accent)" : "var(--text-muted)";
            selectEl.style.borderColor = isOverride ? "var(--background-modifier-border)" : "transparent";
          };

          selectEl.addEventListener("mouseenter", () => {
            selectEl.style.borderColor = "var(--background-modifier-border)";
          });
          selectEl.addEventListener("mouseleave", () => {
            if (document.activeElement !== selectEl) syncSelectStyle();
          });
          selectEl.addEventListener("focus", () => {
            selectEl.style.borderColor = "var(--background-modifier-border)";
          });
          selectEl.addEventListener("blur", syncSelectStyle);
          selectEl.addEventListener("change", () => {
            syncSelectStyle();
            if (selectEl.value === CUSTOM_MODEL_VALUE) customInputEl.focus();
          });
          selectEl.addEventListener("keydown", (ev) => {
            if (ev.key === "Enter") {
              ev.preventDefault();
              submit();
            }
          });
          syncSelectStyle();
        }

        const submitBtn = footer.createEl("button", { text: "Launch", attr: { type: "submit" } });
        submitBtn.addClass("mod-cta");
        submitBtn.dataset.herdrSubmit = "1";
        submitBtn.style.cssText = "font-size: var(--font-ui-smaller); padding: 4px 12px; height: auto; flex-shrink: 0;";

        const submit = () => {
          let model = defaultId;
          if (selectEl) {
            if (selectEl.value === CUSTOM_MODEL_VALUE) {
              const typed = customInputEl.value.trim();
              if (!typed) {
                customInputEl.focus();
                return;
              }
              model = typed;
            } else {
              model = selectEl.value;
            }
          }
          finish({ instruction: inputEl.value, model });
          this.close();
        };

        form.addEventListener("submit", (ev) => {
          ev.preventDefault();
          submit();
        });

        inputEl.focus();
      }

      onClose() {
        this.contentEl.empty();
        finish(null);
      }
    }

    new HerdrLaunchModal(app).open();
  });
}

function resolveLocalArgv(agentsConfig, prompt, modelOverride) {
  const cmd = Array.isArray(agentsConfig?.agentCommand)
    ? agentsConfig.agentCommand.filter((x) => typeof x === "string" && x.length > 0)
    : [];
  if (cmd.length === 0) {
    return {
      ok: false,
      error: "Set the agent command in Settings -> ik/widgets -> Agent sessions.",
      argv: null,
    };
  }
  const bins = Array.isArray(agentsConfig?.agentBinaries)
    ? agentsConfig.agentBinaries.map(expandHome).filter(Boolean)
    : [];
  let bin = cmd[0];
  if (bins.length > 0) {
    const found = findExecutable(bins);
    if (!found) {
      const label = String(agentsConfig?.agentLabel || "").trim() || "agent";
      return { ok: false, error: `${label} CLI binary not found.`, argv: null };
    }
    bin = found;
  }
  return {
    ok: true,
    error: "",
    argv: substituteArgv([bin, ...cmd.slice(1)], prompt, effectiveModelValue(agentsConfig, modelOverride)),
  };
}

function resolveMachineArgv(agentsConfig, machineName, prompt, modelOverride) {
  const machines = agentsConfig?.machines && typeof agentsConfig.machines === "object" ? agentsConfig.machines : {};
  const template = machines[machineName];
  const valid =
    Array.isArray(template) && template.length > 0 && template.every((x) => typeof x === "string" && x.length > 0);
  return valid ? substituteArgv(template, prompt, effectiveModelValue(agentsConfig, modelOverride)) : null;
}

// Decides where the tab goes:
//   1. a note inside a project: the space named after the project, on this
//      machine first, then on a configured remote machine;
//      if there is none, a new local space named after the project;
//   2. any other note: the default space, created when missing.
function planLaunch(spaces, relPath, slugOverride, machinesOverride) {
  const all = (Array.isArray(spaces) ? spaces : []).filter(Boolean);
  const machines =
    machinesOverride && typeof machinesOverride === "object"
      ? machinesOverride
      : getAgentsConfig()?.machines || {};
  const hasMachine = (name) =>
    Array.isArray(machines[name]) &&
    machines[name].length > 0 &&
    machines[name].every((x) => typeof x === "string" && x.length > 0);
  const named = (name, pick) =>
    all.find((s) => String(s.name || "").toLowerCase() === name.toLowerCase() && pick(s));
  const isLocal = (s) => !s.machine;
  const slug = slugOverride || extractProjectSlug(relPath);
  const wanted = slug || DEFAULT_SPACE_NAME;

  const local = named(wanted, isLocal);
  if (local) return { action: "tab.new", space: local, spaceName: local.name, machine: "", project: slug };
  if (slug) {
    const remote = named(wanted, (s) => s.machine && hasMachine(s.machine));
    if (remote) {
      return { action: "tab.new", space: remote, spaceName: remote.name, machine: remote.machine, project: slug };
    }
  }
  return { action: "space.new", space: null, spaceName: wanted, machine: "", project: slug };
}

function describePlan(plan) {
  if (plan.action === "space.new") return `creates space "${plan.spaceName}"`;
  return `new tab in space "${plan.spaceName}"` + (plan.machine ? ` on ${plan.machine}` : "");
}

function buildTabName(relPath, mode) {
  const base = path.basename(String(relPath || "note"), ".md")
    .replace(/^\(T\)\s*/i, "")
    .trim();
  const prefix = mode === "comments" ? "comments: " : "";
  const full = `${prefix}${base || "note"}`;
  return full.length > 32 ? `${full.slice(0, 29)}...` : full;
}

function buildPrompt({ relPath, mode, instruction, selection, prefix }) {
  // The prefix is a setting, for example a slash command of the agent.
  const lead = String(prefix || "").trim();
  let body = lead ? `${lead} ${relPath}` : relPath;
  if (mode === "comments") {
    body += " Read and address the open inline comments in this note following AGENTS.md.";
  } else if (instruction && instruction.trim()) {
    body += `\n\n${instruction.trim()}`;
  }
  const trimmedSel = String(selection || "").trim();
  if (trimmedSel) {
    const clipped = trimmedSel.length > 1200 ? `${trimmedSel.slice(0, 1200)}...` : trimmedSel;
    body += `\n\nSelected excerpt:\n${clipped}`;
  }
  return body;
}

async function openInHerdr(params) {
  const { app, quickAddApi, obsidian, variables } = params || {};
  const Notice = resolveObsidianCtor(obsidian, "Notice", app) || function () {};
  const agentsConfig = getAgentsConfig(params);

  const herdrBin = findExecutable(HERDR_CANDIDATES);
  if (!herdrBin) {
    const msg = "Herdr.app binary not found.";
    if (!variables?.dryRun) new Notice(`Open in Herdr: ${msg}`, 6000);
    return { ok: false, error: msg };
  }

  const localCheck = resolveLocalArgv(agentsConfig, "");
  if (!localCheck.ok) {
    if (!variables?.dryRun) new Notice(`Open in Herdr: ${localCheck.error}`, 6000);
    return variables?.dryRun
      ? { ok: false, dryRun: true, error: localCheck.error }
      : { ok: false, error: localCheck.error };
  }

  let file = null;
  if (variables?.filePath) {
    file = app.vault.getAbstractFileByPath(variables.filePath);
  } else {
    file = app.workspace.getActiveFile();
  }
  if (!file || !file.path) {
    const msg = "No active note.";
    if (!variables?.dryRun) new Notice(`Open in Herdr: ${msg}`, 5000);
    return { ok: false, error: msg };
  }

  const relPath = file.path;

  // Dry run: report where the tab would go, start nothing, ask nothing.
  if (variables?.dryRun) {
    try {
      const { stdout } = await execFileAsync(herdrBin, ["ls"]);
      const plan = planLaunch(JSON.parse(stdout).spaces || [], relPath, variables?.projectSlug, agentsConfig.machines);
      return {
        dryRun: true,
        action: plan.action,
        space: plan.spaceName,
        machine: plan.machine,
        model: effectiveModelValue(agentsConfig, variables?.model),
        text: describePlan(plan),
      };
    } catch (err) {
      return { dryRun: true, error: err.message };
    }
  }
  const mode = variables?.mode || params?.settings?.mode || "open";
  const selection =
    variables?.selection !== undefined
      ? variables.selection
      : app.workspace.activeEditor?.editor?.getSelection?.() || "";

  const defaultModel = String(agentsConfig?.model || "").trim();
  let selectedModel = effectiveModelValue(agentsConfig, variables?.model);
  let instruction = "";
  if (mode !== "comments") {
    if (variables?.prompt !== undefined) {
      instruction = String(variables.prompt);
    } else {
      const content = await app.vault.cachedRead(file);
      const commentHint = hasOpenComments(content) ? " (open comments detected)" : "";
      const picked = await promptLaunchOptions({
        app,
        obsidian,
        quickAddApi,
        title: `Open in Herdr: ${file.basename}${commentHint}`,
        placeholder: "Optional instruction — press Enter to launch with note in context",
        agentsConfig,
        showModelPicker: variables?.model === undefined && hasModelSupport(agentsConfig),
      });
      if (picked == null) return null;
      instruction = String(picked.instruction || "");
      if (variables?.model === undefined && picked.model !== undefined) {
        selectedModel = String(picked.model || "").trim();
      }
    }
  }

  const prompt = buildPrompt({ relPath, mode, instruction, selection, prefix: agentsConfig.promptPrefix });
  const tabName = buildTabName(relPath, mode);
  const localResolved = resolveLocalArgv(agentsConfig, prompt, selectedModel);
  if (!localResolved.ok) {
    new Notice(`Open in Herdr: ${localResolved.error}`, 6000);
    return { ok: false, error: localResolved.error };
  }
  const argv = localResolved.argv;
  const focus = variables?.focus !== false;

  let spaces = [];
  try {
    const { stdout } = await execFileAsync(herdrBin, ["ls"]);
    spaces = JSON.parse(stdout).spaces || [];
  } catch (err) {
    new Notice(`Open in Herdr: Herdr ls failed (${err.message}).`, 6000);
    return null;
  }

  const plan = planLaunch(spaces, relPath, variables?.projectSlug, agentsConfig.machines);
  const targetSpace = plan.space;
  const cmdName = plan.action;
  let payload;
  if (plan.action === "tab.new") {
    const remoteArgv = plan.machine ? resolveMachineArgv(agentsConfig, plan.machine, prompt, selectedModel) : null;
    if (plan.machine && !remoteArgv) {
      // Never fall back to the local command for a tab on another machine.
      const error = `The start command for machine "${plan.machine}" is not a list of text items (Settings -> ik/widgets -> Agent sessions).`;
      new Notice(`Open in Herdr: ${error}`, 8000);
      return { ok: false, error };
    }
    payload = {
      space: targetSpace.id,
      name: tabName,
      folder: plan.machine ? targetSpace.folder || "" : os.homedir(),
      argv: remoteArgv || argv,
      focus,
    };
  } else {
    payload = {
      name: plan.spaceName,
      folder: os.homedir(),
      tab: tabName,
      argv,
      machine: "",
      focus,
    };
  }

  let launchOut;
  try {
    const { stdout } = await execFileAsync(herdrBin, ["do", cmdName, JSON.stringify(payload)]);
    launchOut = stdout.trim();
  } catch (err) {
    new Notice(`Open in Herdr: failed to open tab (${err.message}).`, 7000);
    return null;
  }

  if (variables?.noRaise !== true) {
    const appBundle = path.resolve(herdrBin, "..", "..", "..");
    execFile("/usr/bin/open", ["-a", appBundle], () => {});
  }

  const spaceLabel = plan.spaceName;
  const modelNote = selectedModel !== defaultModel ? ` [${selectedModel || "agent default"}]` : "";
  new Notice(`Herdr: "${tabName}", ${describePlan(plan)}${modelNote}`, 4000);
  return {
    command: cmdName,
    space: spaceLabel,
    spaceId: targetSpace ? targetSpace.id : null,
    tabName,
    relPath,
    prompt,
    model: selectedModel,
    output: launchOut,
  };
}

module.exports = openInHerdr;
module.exports._helpers = {
  extractProjectSlug,
  planLaunch,
  describePlan,
  buildTabName,
  buildPrompt,
  hasOpenComments,
  stripFences,
  substituteArgv,
  effectiveModelValue,
  parseModelEntry,
  templateHasModelPlaceholder,
  hasModelSupport,
  buildModelOptions,
  promptLaunchOptions,
  resolveLocalArgv,
  resolveMachineArgv,
};
