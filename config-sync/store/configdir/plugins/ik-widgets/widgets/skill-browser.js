"use strict";

// Skill Browser: browse, filter, and launch vault skills from the mapped skills folder.
module.exports = {
  id: "skill-browser",
  title: "Skill Browser",
  options: [],
  sample: {
    kind: "skills",
    input: {},
  },

  async render(ctx) {
    const { app, plugin, W, dv, input } = ctx;
    const slot = W.stable(dv, "skill-browser", input);
    const NoticeCtor = plugin.obsidian?.Notice || (typeof Notice !== "undefined" ? Notice : function () {});

    const skillsKind = W.kind("skills");
    const SKILLS_DIR = skillsKind.folder();
    const here = dv.current()?.file?.path ?? "";

    const formatDate = (ms) => {
      if (!ms || ms <= 86400000) return "unknown";
      const d = new Date(ms);
      if (Number.isNaN(d.getTime())) return "unknown";
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, "0");
      const day = String(d.getDate()).padStart(2, "0");
      return `${y}-${m}-${day}`;
    };

    // Fallback YAML frontmatter parser for name and description if metadataCache is empty.
    const parseFrontmatter = (content, descKey = "description") => {
      const text = String(content || "");
      const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
      if (!m) return {};
      const lines = m[1].split(/\r?\n/);
      const out = {};
      const unquote = (s) => {
        const t = s.trim();
        if (t.length >= 2 && ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'")))) {
          return t.slice(1, -1).replace(/''/g, "'").replace(/\\"/g, '"');
        }
        return t;
      };
      for (let i = 0; i < lines.length; i++) {
        const km = lines[i].match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
        if (!km) continue;
        const key = km[1];
        const rawVal = km[2].trim();
        if (key !== "name" && key !== descKey) continue;
        if (/^[>|][+-]?$/.test(rawVal)) {
          const folded = rawVal.startsWith(">");
          const block = [];
          let baseIndent = null;
          while (i + 1 < lines.length) {
            const next = lines[i + 1];
            if (next.trim() === "") {
              block.push("");
              i++;
              continue;
            }
            const indent = next.match(/^ */)[0].length;
            if (indent === 0) break;
            if (baseIndent === null) baseIndent = indent;
            block.push(next.slice(Math.min(indent, baseIndent)));
            i++;
          }
          out[key] = folded ? block.join(" ").replace(/\s+/g, " ").trim() : block.join("\n").trim();
        } else if (rawVal === "") {
          const block = [];
          while (i + 1 < lines.length && /^\s+\S/.test(lines[i + 1])) block.push(lines[++i].trim());
          out[key] = unquote(block.join(" "));
        } else {
          const parts = [rawVal];
          while (i + 1 < lines.length && /^\s+\S/.test(lines[i + 1]) && !/^\s*- /.test(lines[i + 1])) {
            parts.push(lines[++i].trim());
          }
          out[key] = unquote(parts.join(" "));
        }
      }
      return out;
    };

    // Split description into: what it does, Use when ..., Don't use for ...
    const splitDescription = (desc) => {
      const clean = String(desc || "").replace(/\s+/g, " ").trim();
      if (!clean) return { what: "", useWhen: "", dontUse: "", firstSentence: "" };
      let rest = clean;
      let dontUse = "";
      let useWhen = "";
      const dm = rest.match(/\s+(Don['\u2019]t use(?:\s+for)?|Do not use(?:\s+for)?|NEVER use)\b([\s\S]*)$/i);
      if (dm) {
        dontUse = (dm[1] + dm[2]).trim();
        rest = rest.slice(0, dm.index).trim();
      }
      const um = rest.match(/\s+(Use when|Trigger(?:s)?\s+(?:on|with))\b([\s\S]*)$/i);
      if (um) {
        useWhen = (um[1] + um[2]).trim();
        rest = rest.slice(0, um.index).trim();
      }
      const what = rest;
      const sm = what.match(/^(.+?[.!?])(?:\s+|$)/);
      const firstSentence = sm ? sm[1].trim() : what;
      return { what, useWhen, dontUse, firstSentence };
    };

    const familyOf = (name) => {
      const n = String(name || "").trim().toLowerCase();
      const m = n.match(/^([a-z0-9]+)[-_]/);
      return m ? m[1] : "other";
    };

    const loadVaultSkills = async () => {
      const k = W.kind("skills");
      const dir = k.folder();
      const prefix = dir ? dir + "/" : "";
      const descKey = W.map.value("fm_description");
      const files = k.files().filter((f) => {
        if (f.basename === "HUMAN" || f.basename === "AGENTS") return false;
        const rel = prefix && f.path.startsWith(prefix) ? f.path.slice(prefix.length) : f.path;
        return /^[^/]+\/SKILL\.md$/i.test(rel);
      });

      const skills = [];
      for (const f of files) {
        const rel = prefix && f.path.startsWith(prefix) ? f.path.slice(prefix.length) : f.path;
        const folder = rel.split("/")[0];
        const cachedFm = app.metadataCache.getFileCache(f)?.frontmatter ?? {};
        let fmName = cachedFm.name ? String(cachedFm.name).trim() : "";
        let fmDesc = descKey && cachedFm[descKey] ? String(cachedFm[descKey]).trim() : "";
        if (!fmName || !fmDesc) {
          try {
            const content = await app.vault.cachedRead(f);
            const parsed = parseFrontmatter(content, descKey);
            if (!fmName && parsed.name) fmName = parsed.name;
            if (!fmDesc && parsed[descKey]) fmDesc = parsed[descKey];
          } catch {
            // Ignore read error; fall back to folder name.
          }
        }
        const name = (fmName || folder).trim();
        const parts = splitDescription(fmDesc);
        skills.push({
          id: `vault:${name}`,
          name,
          folder,
          family: familyOf(name),
          vaultPath: f.path,
          mtime: f.stat?.mtime || 0,
          description: fmDesc,
          ...parts,
        });
      }
      return skills.sort((a, b) => a.name.localeCompare(b.name));
    };

    const hasAgents = W.agents.available();
    const agentLabel = W.agents.label;
    const loadAgentPlan = async (skills) => {
      if (!hasAgents) return "";
      const planTarget = here || skills[0]?.vaultPath || "";
      if (!planTarget) return `default ${agentLabel} space`;
      try {
        const planRes = await W.agents.launch({ filePath: planTarget, dryRun: true });
        return planRes?.error ? `${agentLabel} unavailable` : planRes?.text || `default ${agentLabel} space`;
      } catch {
        return `${agentLabel} unavailable`;
      }
    };

    const initialSkills = await loadVaultSkills();
    const initialAgentPlan = await loadAgentPlan(initialSkills);
    const sig = [
      SKILLS_DIR,
      hasAgents,
      initialAgentPlan,
      initialSkills.map((s) => [s.id, s.name, s.family, s.vaultPath, formatDate(s.mtime), s.description]),
    ];

    slot.commit(sig, () => {
      // State.
      let allSkills = initialSkills;
      let query = "";
      let familyFilter = "all";
      let selectedId = null;
      let agentPlanText = initialAgentPlan;
      let extraPrompt = "";
      let refreshPlanCaption = null;
      let loadSeq = 0;

      // Root card.
      const card = W.card();
      W.map.warn(card);

      const header = W.el(
        "div",
        "display: flex; align-items: baseline; justify-content: space-between; gap: 8px; flex-wrap: wrap;"
      );
      const titleWrap = W.el("div", "display: flex; align-items: baseline; gap: 8px;");
      titleWrap.appendChild(W.el("span", "font-size: 0.92em; font-weight: 600; color: var(--text-normal);", "Vault Skills"));
      const countsSpan = W.el("span", "font-size: 0.78em; color: var(--text-muted); font-variant-numeric: tabular-nums;", "");
      titleWrap.appendChild(countsSpan);
      header.appendChild(titleWrap);

      const refreshBtn = W.el(
        "a",
        "font-size: 0.76em; color: var(--text-muted); cursor: pointer; text-decoration: none;",
        "Refresh"
      );
      header.appendChild(refreshBtn);
      card.appendChild(header);

      // Filter row.
      const searchInput = document.createElement("input");
      searchInput.type = "text";
      searchInput.placeholder = "Filter skills by name, family, or description...";
      searchInput.style.cssText =
        "width: 100%; box-sizing: border-box; height: 28px; padding: 0 10px; border-radius: 6px; border: 1px solid var(--background-modifier-border); background: var(--background-primary); color: var(--text-normal); font-size: 0.84em;";
      card.appendChild(searchInput);

      const familyBar = W.el("div", "display: flex; gap: 4px; flex-wrap: wrap;");
      card.appendChild(familyBar);

      // Split view.
      const split = W.el(
        "div",
        "display: grid; grid-template-columns: minmax(220px, 1fr) minmax(260px, 1.25fr); gap: 12px; align-items: start;"
      );
      const listPane = W.el(
        "div",
        "display: flex; flex-direction: column; gap: 4px; max-height: 360px; overflow-y: auto; padding-right: 4px;"
      );
      const detailPane = W.el(
        "div",
        "background: var(--background-primary); border: 1px solid var(--background-modifier-border); border-radius: 6px; padding: 12px; display: flex; flex-direction: column; gap: 10px; min-height: 220px;"
      );
      split.appendChild(listPane);
      split.appendChild(detailPane);
      card.appendChild(split);

      const makeChip = (label, active, onClick) => {
        const c = W.el(
          "span",
          `display: inline-flex; align-items: center; padding: 2px 8px; border-radius: 999px; font-size: 0.76em; cursor: pointer; user-select: none; border: 1px solid ${
            active ? "var(--interactive-accent)" : "var(--background-modifier-border)"
          }; background: ${active ? "var(--interactive-accent)" : "transparent"}; color: ${
            active ? "var(--text-on-accent)" : "var(--text-muted)"
          };`,
          label
        );
        c.addEventListener("click", onClick);
        return c;
      };

      const getFiltered = () => {
        const q = query.trim().toLowerCase();
        return allSkills.filter((s) => {
          if (familyFilter !== "all" && s.family !== familyFilter) return false;
          if (!q) return true;
          return (
            s.name.toLowerCase().includes(q) ||
            s.family.toLowerCase().includes(q) ||
            s.description.toLowerCase().includes(q)
          );
        });
      };

      const renderDetail = (skill) => {
        detailPane.replaceChildren();
        refreshPlanCaption = null;
        if (!skill) {
          detailPane.appendChild(W.message("Select a skill from the list."));
          return;
        }

        const top = W.el(
          "div",
          "display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;"
        );
        const nameRow = W.el("div", "display: flex; align-items: center; gap: 6px; flex-wrap: wrap;");
        nameRow.appendChild(W.el("span", "font-size: 0.98em; font-weight: 600; color: var(--text-normal);", skill.name));
        nameRow.appendChild(
          W.el(
            "span",
            "font-size: 0.72em; padding: 1px 6px; border-radius: 4px; border: 1px solid var(--background-modifier-border); color: var(--text-muted);",
            skill.family
          )
        );
        top.appendChild(nameRow);
        top.appendChild(W.el("span", "font-size: 0.74em; color: var(--text-faint);", formatDate(skill.mtime)));
        detailPane.appendChild(top);

        const addSection = (label, text, accentColor) => {
          if (!text) return;
          const sec = W.el("div", "display: flex; flex-direction: column; gap: 2px;");
          sec.appendChild(
            W.el(
              "div",
              `font-size: 0.74em; font-weight: 600; text-transform: uppercase; letter-spacing: 0.03em; color: ${
                accentColor || "var(--text-muted)"
              };`,
              label
            )
          );
          sec.appendChild(W.el("div", "font-size: 0.84em; color: var(--text-normal); line-height: 1.45;", text));
          detailPane.appendChild(sec);
        };

        addSection("What it does", skill.what || "No description in frontmatter.");
        addSection("Use when", skill.useWhen, "var(--color-green, var(--text-accent))");
        addSection("Don't use for", skill.dontUse, "var(--color-orange, var(--text-muted))");

        const btnRow = W.el("div", "display: flex; align-items: center; gap: 8px; flex-wrap: wrap;");
        let caption = null;

        if (hasAgents) {
          // Optional extra prompt input for agent launcher.
          const promptInput = document.createElement("input");
          promptInput.type = "text";
          promptInput.value = extraPrompt;
          promptInput.placeholder = `Optional text after /${skill.name} ...`;
          promptInput.style.cssText =
            "width: 100%; box-sizing: border-box; height: 28px; padding: 0 9px; border-radius: 6px; border: 1px solid var(--background-modifier-border); background: var(--background-secondary); color: var(--text-normal); font-size: 0.82em;";
          detailPane.appendChild(promptInput);

          caption = W.el("div", "font-size: 0.75em; color: var(--text-faint);");
          const updateCaption = () => {
            const fullPrompt = `/${skill.name}${promptInput.value.trim() ? " " + promptInput.value.trim() : ""}`;
            caption.textContent = `Use in ${agentLabel}: ${agentPlanText} -- sends "${fullPrompt}"`;
          };
          refreshPlanCaption = updateCaption;
          promptInput.addEventListener("input", () => {
            extraPrompt = promptInput.value;
            updateCaption();
          });

          btnRow.appendChild(
            W.button(
              `Use in ${agentLabel}`,
              "primary",
              async () => {
                const fullPrompt = `/${skill.name}${promptInput.value.trim() ? " " + promptInput.value.trim() : ""}`;
                const res = await W.agents.launch({ filePath: skill.vaultPath, prompt: fullPrompt });
                if (res?.ok === false && res?.error) new NoticeCtor(`${agentLabel} launch failed: ${res.error}`, 4000);
              },
              `Start an agent with /${skill.name}`
            )
          );
          updateCaption();
        }

        btnRow.appendChild(
          W.button(
            "Open skill",
            "plain",
            () => app.workspace.openLinkText(skill.vaultPath, "", false),
            `Open ${skill.vaultPath}`
          )
        );

        detailPane.appendChild(btnRow);
        if (caption) detailPane.appendChild(caption);
      };

      const renderListAndDetail = () => {
        countsSpan.textContent = `${allSkills.length} skill${allSkills.length === 1 ? "" : "s"}`;

        // Family chips.
        const famCounts = new Map();
        for (const s of allSkills) famCounts.set(s.family, (famCounts.get(s.family) || 0) + 1);
        const families = [...famCounts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
        if (familyFilter !== "all" && !famCounts.has(familyFilter)) familyFilter = "all";

        familyBar.replaceChildren();
        familyBar.appendChild(
          makeChip("All", familyFilter === "all", () => {
            familyFilter = "all";
            renderListAndDetail();
          })
        );
        for (const [fam, cnt] of families) {
          familyBar.appendChild(
            makeChip(`${fam} (${cnt})`, familyFilter === fam, () => {
              familyFilter = familyFilter === fam ? "all" : fam;
              renderListAndDetail();
            })
          );
        }

        const filtered = getFiltered();
        if (!filtered.some((s) => s.id === selectedId)) {
          selectedId = filtered[0]?.id ?? null;
        }

        const prevScroll = listPane.scrollTop;
        listPane.replaceChildren();
        if (filtered.length === 0) {
          listPane.appendChild(W.message("No skills match."));
        } else {
          for (const s of filtered) {
            const isSel = s.id === selectedId;
            const row = W.el(
              "div",
              `display: flex; flex-direction: column; gap: 2px; padding: 7px 9px; border-radius: 6px; cursor: pointer; border: 1px solid ${
                isSel ? "var(--interactive-accent)" : "transparent"
              }; background: ${isSel ? "var(--background-primary)" : "transparent"};`
            );
            row.setAttribute("data-widget-row", "1");
            const top = W.el("div", "display: flex; align-items: center; justify-content: space-between; gap: 6px;");
            top.appendChild(
              W.el(
                "span",
                "font-size: 0.86em; font-weight: 600; color: var(--text-normal); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;",
                s.name
              )
            );
            top.appendChild(W.el("span", "font-size: 0.72em; color: var(--text-faint); flex-shrink: 0;", formatDate(s.mtime)));
            row.appendChild(top);
            row.appendChild(
              W.el(
                "div",
                "font-size: 0.78em; color: var(--text-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;",
                s.firstSentence || "No description."
              )
            );
            row.addEventListener("click", () => {
              selectedId = s.id;
              extraPrompt = "";
              renderListAndDetail();
            });
            listPane.appendChild(row);
          }
        }
        listPane.scrollTop = prevScroll;

        renderDetail(filtered.find((s) => s.id === selectedId) || null);
      };

      searchInput.addEventListener("input", () => {
        query = searchInput.value;
        renderListAndDetail();
      });

      const loadAll = async () => {
        const seq = ++loadSeq;
        allSkills = await loadVaultSkills();
        if (seq !== loadSeq) return;
        renderListAndDetail();

        const plan = await loadAgentPlan(allSkills);
        if (seq !== loadSeq) return;
        agentPlanText = plan;
        if (refreshPlanCaption) refreshPlanCaption();
      };

      refreshBtn.addEventListener("click", () => loadAll());

      renderListAndDetail();
      return card;
    });
  },
};
