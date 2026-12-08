'use strict';

const VAR_REF_RE = /\$\{([A-Za-z_][A-Za-z0-9_]*)\}|\$([A-Za-z_][A-Za-z0-9_]*)/g;
const FENCE_RE = /^[ \t]*(`{3,}|~{3,})([^\n]*)$/;
const IDENT_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

function findInputTokens(text) {
  const tokens = [];
  let i = 0;
  while (i < text.length) {
    if (text[i] === '`') {
      let tickLen = 1;
      while (i + tickLen < text.length && text[i + tickLen] === '`') tickLen++;
      const closeMarker = '`'.repeat(tickLen);
      let searchFrom = i + tickLen;
      let closeIdx = -1;
      while (searchFrom < text.length) {
        const idx = text.indexOf(closeMarker, searchFrom);
        if (idx === -1) break;
        const beforeOk = idx === 0 || text[idx - 1] !== '`';
        const afterOk =
            idx + tickLen >= text.length || text[idx + tickLen] !== '`';
        if (beforeOk && afterOk) {
          closeIdx = idx;
          break;
        }
        searchFrom = idx + 1;
      }
      if (closeIdx !== -1) {
        if (tickLen === 1) {
          const inner = text.slice(i + 1, closeIdx);
          if (inner.startsWith('input:')) {
            const name = inner.slice(6);
            if (IDENT_RE.test(name)) {
              tokens.push({from: i, to: closeIdx + 1, name});
            }
          }
        }
        i = closeIdx + tickLen;
        continue;
      }
      i += tickLen;
      continue;
    }
    if (text.startsWith('INPUT[', i)) {
      const prevOk = i === 0 || !/[A-Za-z0-9_]/.test(text[i - 1]);
      const closeIdx = text.indexOf(']', i + 6);
      if (prevOk && closeIdx !== -1) {
        const name = text.slice(i + 6, closeIdx);
        if (IDENT_RE.test(name)) {
          tokens.push({from: i, to: closeIdx + 1, name});
          i = closeIdx + 1;
          continue;
        }
      }
    }
    i++;
  }
  return tokens;
}

function isClosingFence(lineText, openFence) {
  const trimmed = lineText.trim();
  const ch = openFence[0];
  if (!trimmed.startsWith(openFence)) return false;
  for (let i = 0; i < trimmed.length; i++) {
    if (trimmed[i] !== ch) return false;
  }
  return true;
}

function scanDocument(lines) {
  const codeLines = new Set();
  const declaredVars = new Set();
  const fenceBlocks = [];
  let lineIdx = 0;

  if (lines.length > 0 && lines[0].trim() === '---') {
    for (let i = 1; i < lines.length; i++) {
      if (lines[i].trim() === '---' || lines[i].trim() === '...') {
        lineIdx = i + 1;
        break;
      }
    }
  }

  let openFence = null;
  let blockStart = -1;

  for (let i = lineIdx; i < lines.length; i++) {
    const text = lines[i];
    const lineNo = i + 1;

    if (openFence === null) {
      const fm = FENCE_RE.exec(text);
      if (fm) {
        openFence = fm[1];
        blockStart = lineNo;
        continue;
      }
      for (const tok of findInputTokens(text)) {
        declaredVars.add(tok.name);
      }
    } else if (isClosingFence(text, openFence)) {
      fenceBlocks.push({
        openLine: blockStart,
        closeLine: lineNo,
        bodyStartLine: blockStart + 1,
        bodyEndLine: lineNo - 1,
      });
      openFence = null;
      blockStart = -1;
    } else {
      codeLines.add(lineNo);
    }
  }

  if (openFence !== null) {
    fenceBlocks.push({
      openLine: blockStart,
      closeLine: lines.length + 1,
      bodyStartLine: blockStart + 1,
      bodyEndLine: lines.length,
    });
  }

  return {codeLines, declaredVars, fenceBlocks};
}

function substituteVars(text, declaredVars, vals) {
  if (!text || !declaredVars || declaredVars.size === 0) return text;
  VAR_REF_RE.lastIndex = 0;
  return text.replace(VAR_REF_RE, (full, braced, bare) => {
    const name = braced || bare;
    if (!declaredVars.has(name)) return full;
    const val = vals ? vals[name] : '';
    return typeof val === 'string' && val.length > 0 ? val : full;
  });
}

function hasSubstitutableVar(text, declaredVars, vals) {
  if (!text || !declaredVars || declaredVars.size === 0) return false;
  VAR_REF_RE.lastIndex = 0;
  let m;
  while ((m = VAR_REF_RE.exec(text)) !== null) {
    const name = m[1] || m[2];
    if (declaredVars.has(name) && vals && typeof vals[name] === 'string' &&
        vals[name].length > 0) {
      return true;
    }
  }
  return false;
}

function formatInputToken(name) {
  return `\`input:${name}\``;
}

function findFenceContainingLine(fenceBlocks, lineNo) {
  if (!Array.isArray(fenceBlocks)) return null;
  return fenceBlocks.find(
             (b) => lineNo >= b.openLine && lineNo <= b.closeLine) ||
      null;
}

function extractCandidateVarName(selection) {
  const s = (selection || '').trim();
  if (IDENT_RE.test(s)) return s;
  if (s.startsWith('${') && s.endsWith('}')) {
    const inner = s.slice(2, -1);
    if (IDENT_RE.test(inner)) return inner;
  } else if (s.startsWith('$')) {
    const inner = s.slice(1);
    if (IDENT_RE.test(inner)) return inner;
  }
  return '';
}

function collectUndeclaredVars(lines) {
  const {declaredVars, fenceBlocks} = scanDocument(lines);
  const found = [];
  const seen = new Set();
  for (const block of fenceBlocks) {
    for (let ln = block.bodyStartLine; ln <= block.bodyEndLine; ln++) {
      const text = lines[ln - 1] || '';
      VAR_REF_RE.lastIndex = 0;
      let m;
      while ((m = VAR_REF_RE.exec(text)) !== null) {
        const name = m[1] || m[2];
        if (!declaredVars.has(name) && !seen.has(name)) {
          seen.add(name);
          found.push(name);
        }
      }
    }
  }
  return found;
}

if (typeof require === 'function' && typeof window === 'undefined') {
  module.exports = {
    VAR_REF_RE,
    IDENT_RE,
    findInputTokens,
    scanDocument,
    substituteVars,
    hasSubstitutableVar,
    formatInputToken,
    findFenceContainingLine,
    extractCandidateVarName,
    collectUndeclaredVars,
  };
} else {
  const obsidian = require('obsidian');
  const {ViewPlugin, Decoration, WidgetType} = require('@codemirror/view');
  const {RangeSetBuilder, StateEffect} = require('@codemirror/state');

  const varsUpdatedEffect = StateEffect.define();
  const CHANGE_EVENT = 'inline-vars-change';
  const STORAGE_PREFIX = 'iv:v1:';

  function autoSizeInput(inp, name) {
    const len = Math.max((inp.value || '').length, (name || '').length, 7);
    inp.style.width = `${Math.min(36, len + 2)}ch`;
  }

  function createInputPill(plugin, filePath, varName) {
    const wrap = document.createElement('span');
    wrap.className = 'iv-input-wrap';

    const label = document.createElement('span');
    label.className = 'iv-input-label';
    label.textContent = `${varName}:`;

    const inp = document.createElement('input');
    inp.className = 'iv-input';
    inp.type = 'text';
    inp.placeholder = varName;
    inp.value = plugin.getVar(filePath, varName);
    autoSizeInput(inp, varName);

    const stopBubble = (ev) => ev.stopPropagation();
    for (const evt of ['mousedown', 'click', 'keypress', 'keyup']) {
      inp.addEventListener(evt, stopBubble);
    }
    inp.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') inp.blur();
      ev.stopPropagation();
    });
    inp.addEventListener('input', () => {
      autoSizeInput(inp, varName);
      plugin.setVar(filePath, varName, inp.value);
    });

    const syncHandler = (ev) => {
      if (!wrap.isConnected) {
        window.removeEventListener(CHANGE_EVENT, syncHandler);
        return;
      }
      if (ev.detail && ev.detail.filePath === filePath &&
          document.activeElement !== inp) {
        inp.value = plugin.getVar(filePath, varName);
        autoSizeInput(inp, varName);
      }
    };
    window.addEventListener(CHANGE_EVENT, syncHandler);

    wrap.append(label, inp);
    return wrap;
  }

  class InputVarWidget extends WidgetType {
    constructor(plugin, filePath, varName) {
      super();
      this.plugin = plugin;
      this.filePath = filePath;
      this.varName = varName;
    }
    eq(other) {
      return other instanceof InputVarWidget &&
          other.varName === this.varName && other.filePath === this.filePath;
    }
    toDOM() {
      return createInputPill(this.plugin, this.filePath, this.varName);
    }
    ignoreEvent() {
      return true;
    }
  }

  class VarValueWidget extends WidgetType {
    constructor(varName, value) {
      super();
      this.varName = varName;
      this.value = value;
    }
    eq(other) {
      return other instanceof VarValueWidget &&
          other.varName === this.varName && other.value === this.value;
    }
    toDOM() {
      const span = document.createElement('span');
      span.className = 'iv-sub';
      span.title = `$${this.varName}`;
      span.textContent = this.value;
      return span;
    }
    ignoreEvent() {
      return false;
    }
  }

  class VarsPreviewChild extends obsidian.MarkdownRenderChild {
    constructor(el, filePath, plugin) {
      super(el);
      this.el = el;
      this.filePath = filePath;
      this.plugin = plugin;
      this.codeBlocks = [];
      this.onVarsChange = (ev) => {
        if (!this.el.isConnected) return;
        if (!ev.detail || ev.detail.filePath === this.filePath) {
          this.refreshCodeBlocks();
        }
      };
    }

    onload() {
      this.transformInputs();
      this.indexCodeBlocks();
      this.refreshCodeBlocks();
      window.addEventListener(CHANGE_EVENT, this.onVarsChange);
      this.plugin.ensureNoteVars(this.filePath).then((changed) => {
        if (changed && this.el.isConnected) {
          this.plugin.notifyFileChange(this.filePath);
        }
      });
    }

    onunload() {
      window.removeEventListener(CHANGE_EVENT, this.onVarsChange);
    }

    transformInputs() {
      const inlineCodes = this.el.querySelectorAll(':not(pre) > code');
      for (const codeEl of inlineCodes) {
        if (codeEl.closest('pre') || codeEl.closest('.iv-input-wrap')) continue;
        const m = /^input:([A-Za-z_][A-Za-z0-9_]*)$/.exec(
            (codeEl.textContent || '').trim());
        if (!m) continue;
        const varName = m[1];
        this.plugin.addKnownVar(this.filePath, varName);
        codeEl.replaceWith(
            createInputPill(this.plugin, this.filePath, varName));
      }

      const walker = document.createTreeWalker(this.el, NodeFilter.SHOW_TEXT, {
        acceptNode: (node) => {
          const parent = node.parentElement;
          if (!parent) return NodeFilter.FILTER_REJECT;
          if (parent.closest('pre, code, script, style, .iv-input-wrap')) {
            return NodeFilter.FILTER_REJECT;
          }
          return /\bINPUT\[[A-Za-z_][A-Za-z0-9_]*\]/.test(
                     node.nodeValue || '') ?
              NodeFilter.FILTER_ACCEPT :
              NodeFilter.FILTER_SKIP;
        },
      });

      const targets = [];
      let cur;
      while ((cur = walker.nextNode()) !== null) targets.push(cur);

      for (const node of targets) {
        const text = node.nodeValue || '';
        const re = /\bINPUT\[([A-Za-z_][A-Za-z0-9_]*)\]/g;
        let lastIdx = 0;
        let match;
        const frag = document.createDocumentFragment();
        let replaced = false;
        while ((match = re.exec(text)) !== null) {
          if (match.index > lastIdx) {
            frag.appendChild(
                document.createTextNode(text.slice(lastIdx, match.index)));
          }
          const varName = match[1];
          this.plugin.addKnownVar(this.filePath, varName);
          frag.appendChild(
              createInputPill(this.plugin, this.filePath, varName));
          lastIdx = re.lastIndex;
          replaced = true;
        }
        if (replaced) {
          if (lastIdx < text.length) {
            frag.appendChild(document.createTextNode(text.slice(lastIdx)));
          }
          node.replaceWith(frag);
        }
      }
    }

    indexCodeBlocks() {
      const blocks = this.el.querySelectorAll('pre > code');
      for (const codeEl of blocks) {
        if (codeEl.dataset.ivRawHtml === undefined) {
          codeEl.dataset.ivRawHtml = codeEl.innerHTML;
          codeEl.dataset.ivRawText = codeEl.textContent || '';
        }
        this.codeBlocks.push(codeEl);
      }
    }

    refreshCodeBlocks() {
      const declared = this.plugin.getKnownVars(this.filePath);
      const vals = this.plugin.getAllVars(this.filePath);

      for (const codeEl of this.codeBlocks) {
        const rawHtml = codeEl.dataset.ivRawHtml;
        const rawText = codeEl.dataset.ivRawText || '';
        if (rawHtml === undefined) continue;

        codeEl.innerHTML = rawHtml;
        if (declared.size === 0) continue;

        const textNodes = [];
        const walker = document.createTreeWalker(codeEl, NodeFilter.SHOW_TEXT);
        let n;
        while ((n = walker.nextNode()) !== null) textNodes.push(n);

        for (const tn of textNodes) {
          const t = tn.nodeValue || '';
          VAR_REF_RE.lastIndex = 0;
          let lastIdx = 0;
          let m;
          const frag = document.createDocumentFragment();
          let localHit = false;
          while ((m = VAR_REF_RE.exec(t)) !== null) {
            const varName = m[1] || m[2];
            if (!declared.has(varName)) continue;
            localHit = true;
            if (m.index > lastIdx) {
              frag.appendChild(
                  document.createTextNode(t.slice(lastIdx, m.index)));
            }
            const val = vals[varName];
            const span = document.createElement('span');
            if (typeof val === 'string' && val.length > 0) {
              span.className = 'iv-sub';
              span.title = m[0];
              span.textContent = val;
            } else {
              span.className = 'iv-var-pending';
              span.textContent = m[0];
            }
            frag.appendChild(span);
            lastIdx = VAR_REF_RE.lastIndex;
          }
          if (localHit) {
            if (lastIdx < t.length) {
              frag.appendChild(document.createTextNode(t.slice(lastIdx)));
            }
            tn.replaceWith(frag);
          }
        }

        if (hasSubstitutableVar(codeEl.textContent || '', declared, vals)) {
          codeEl.textContent = substituteVars(rawText, declared, vals);
        }
      }
    }
  }

  function buildEditorExtension(plugin) {
    return ViewPlugin.define(
        (view) => new (class {
          constructor(v) {
            this.decorations = this.build(v);
          }
          update(upd) {
            if (upd.docChanged || upd.selectionSet || upd.viewportChanged ||
                upd.transactions.some(
                    (tr) => tr.effects.some((e) => e.is(varsUpdatedEffect)))) {
              this.decorations = this.build(upd.view);
            }
          }
          build(v) {
            let isLive = true;
            try {
              isLive = v.state.field(obsidian.editorLivePreviewField);
            } catch (_) {
              isLive = true;
            }
            if (!isLive) return Decoration.none;

            const doc = v.state.doc;
            const lines = [];
            for (let ln = 1; ln <= doc.lines; ln++) {
              lines.push(doc.line(ln).text);
            }
            const {codeLines, declaredVars} = scanDocument(lines);
            const filePath = plugin.getFilePathForEditorView(v);
            plugin.setKnownVars(filePath, declaredVars);

            const vals = plugin.getAllVars(filePath);
            const sels = v.state.selection.ranges;
            const overlaps = (from, to) =>
                sels.some((r) => r.from <= to && r.to >= from);

            const items = [];
            const seenLines = new Set();

            for (const {from, to} of v.visibleRanges) {
              const startLn = doc.lineAt(from).number;
              const endLn = doc.lineAt(to).number;
              for (let ln = startLn; ln <= endLn; ln++) {
                if (seenLines.has(ln)) continue;
                seenLines.add(ln);

                const line = doc.line(ln);
                if (codeLines.has(ln)) {
                  if (declaredVars.size === 0 || overlaps(line.from, line.to))
                    continue;
                  VAR_REF_RE.lastIndex = 0;
                  let m;
                  while ((m = VAR_REF_RE.exec(line.text)) !== null) {
                    const varName = m[1] || m[2];
                    if (!declaredVars.has(varName)) continue;
                    const mFrom = line.from + m.index;
                    const mTo = mFrom + m[0].length;
                    const val = vals[varName];
                    if (typeof val === 'string' && val.length > 0) {
                      items.push({
                        from: mFrom,
                        to: mTo,
                        deco: Decoration.replace({
                          widget: new VarValueWidget(varName, val),
                        }),
                      });
                    } else {
                      items.push({
                        from: mFrom,
                        to: mTo,
                        deco: Decoration.mark({class: 'iv-var-pending'}),
                      });
                    }
                  }
                } else {
                  for (const tok of findInputTokens(line.text)) {
                    const mFrom = line.from + tok.from;
                    const mTo = line.from + tok.to;
                    if (overlaps(mFrom, mTo)) continue;
                    items.push({
                      from: mFrom,
                      to: mTo,
                      deco: Decoration.replace({
                        widget: new InputVarWidget(plugin, filePath, tok.name),
                      }),
                    });
                  }
                }
              }
            }

            items.sort((a, b) => a.from - b.from || a.to - b.to);
            const builder = new RangeSetBuilder();
            let cursor = 0;
            for (const it of items) {
              if (it.from < cursor) continue;
              builder.add(it.from, it.to, it.deco);
              cursor = it.to;
            }
            return builder.finish();
          }
        })(view),
        {decorations: (inst) => inst.decorations});
  }

  class InsertInputModal extends obsidian.Modal {
    constructor(app, initialName, suggestions, onSubmit) {
      super(app);
      this.initialName = initialName || '';
      this.suggestions = suggestions || [];
      this.onSubmit = onSubmit;
    }

    onOpen() {
      const {contentEl} = this;
      contentEl.empty();
      contentEl.createEl('h3', {text: 'Insert inline var input'});

      let value = this.initialName;
      let textComp = null;
      const errorEl = document.createElement('div');
      errorEl.className = 'iv-modal-error';

      const submit = (raw) => {
        const clean = (raw || '').trim();
        if (!IDENT_RE.test(clean)) {
          errorEl.textContent =
              'Invalid variable name: use [A-Za-z_][A-Za-z0-9_]*';
          return;
        }
        this.close();
        this.onSubmit(clean);
      };

      new obsidian.Setting(contentEl)
          .setName('Variable name')
          .setDesc(
              'Inserts `input:<name>` at cursor, or above the active code block.')
          .addText((tc) => {
            textComp = tc;
            tc.setPlaceholder('hostname').setValue(value).onChange((v) => {
              value = v;
              const t = v.trim();
              errorEl.textContent = t && !IDENT_RE.test(t) ?
                  'Use letters, digits, underscores (cannot start with digit)' :
                  '';
            });
            tc.inputEl.addEventListener('keydown', (ev) => {
              if (ev.key === 'Enter') {
                ev.preventDefault();
                submit(value);
              }
            });
          });

      contentEl.appendChild(errorEl);

      if (this.suggestions.length > 0) {
        const chipsWrap = contentEl.createDiv({cls: 'iv-modal-chips'});
        chipsWrap.createDiv({
          cls: 'iv-modal-chips-label',
          text: 'Undeclared $vars in this note (click to insert):',
        });
        const row = chipsWrap.createDiv({cls: 'iv-chip-row'});
        for (const varName of this.suggestions) {
          const chip = row.createEl('button', {
            cls: 'iv-chip',
            text: `$${varName}`,
            attr: {type: 'button'},
          });
          chip.addEventListener('click', () => submit(varName));
        }
      }

      new obsidian.Setting(contentEl).addButton(
          (btn) => btn.setButtonText('Insert').setCta().onClick(
              () => submit(value)));

      setTimeout(() => {
        if (textComp && textComp.inputEl) {
          textComp.inputEl.focus();
          textComp.inputEl.select();
        }
      }, 0);
    }

    onClose() {
      this.contentEl.empty();
    }
  }

  module.exports = class InlineVarsPlugin extends obsidian.Plugin {
    onload() {
      this.knownVarsByFile = new Map();
      this.registerEditorExtension(buildEditorExtension(this));

      this.registerMarkdownPostProcessor((el, ctx) => {
        ctx.addChild(new VarsPreviewChild(el, ctx.sourcePath || '', this));
      });

      this.registerDomEvent(
          document, 'click', (ev) => this.handleCopyClick(ev), true);

      this.addCommand({
        id: 'insert-input',
        name: 'Insert inline var input',
        editorCallback: (editor) => this.handleInsertInputCommand(editor),
      });
    }

    handleInsertInputCommand(editor) {
      if (!editor) return;
      const rawSel = (editor.getSelection() || '').trim();
      const lines = editor.getValue().split(/\r?\n/);
      const cursor = editor.getCursor();
      const {fenceBlocks} = scanDocument(lines);
      const fence = findFenceContainingLine(fenceBlocks, cursor.line + 1);
      if (!fence && IDENT_RE.test(rawSel)) {
        editor.replaceSelection(formatInputToken(rawSel));
        return;
      }
      const candidate = extractCandidateVarName(rawSel);
      const suggestions = collectUndeclaredVars(lines);
      new InsertInputModal(this.app, candidate, suggestions, (name) => {
        this.insertInputToken(editor, name);
      }).open();
    }

    insertInputToken(editor, name) {
      if (!IDENT_RE.test(name)) return;
      const token = formatInputToken(name);
      const lines = editor.getValue().split(/\r?\n/);
      const cursor = editor.getCursor();
      const {fenceBlocks} = scanDocument(lines);
      const fence = findFenceContainingLine(fenceBlocks, cursor.line + 1);
      if (fence) {
        const pos = {line: fence.openLine - 1, ch: 0};
        editor.replaceRange(`${token}\n`, pos, pos);
      } else {
        editor.replaceSelection(token);
      }
    }

    storeKey(filePath) {
      return `${STORAGE_PREFIX}${filePath || '__global__'}`;
    }

    getAllVars(filePath) {
      try {
        const raw = localStorage.getItem(this.storeKey(filePath));
        const parsed = raw ? JSON.parse(raw) : {};
        return parsed && typeof parsed === 'object' ? parsed : {};
      } catch (_) {
        return {};
      }
    }

    getVar(filePath, name) {
      const all = this.getAllVars(filePath);
      return typeof all[name] === 'string' ? all[name] : '';
    }

    setVar(filePath, name, value) {
      const all = this.getAllVars(filePath);
      if (value === '')
        delete all[name];
      else
        all[name] = value;
      try {
        localStorage.setItem(this.storeKey(filePath), JSON.stringify(all));
      } catch (_) {
      }
      this.notifyFileChange(filePath);
    }

    addKnownVar(filePath, varName) {
      if (!filePath || !varName) return;
      let set = this.knownVarsByFile.get(filePath);
      if (!set) {
        set = new Set();
        this.knownVarsByFile.set(filePath, set);
      }
      set.add(varName);
    }

    setKnownVars(filePath, varsSet) {
      if (!filePath) return;
      this.knownVarsByFile.set(filePath, new Set(varsSet));
    }

    getKnownVars(filePath) {
      return this.knownVarsByFile.get(filePath) || new Set();
    }

    async ensureNoteVars(filePath) {
      if (!filePath) return false;
      const file = this.app.vault.getAbstractFileByPath(filePath);
      if (!file || typeof this.app.vault.cachedRead !== 'function')
        return false;
      try {
        const text = await this.app.vault.cachedRead(file);
        const {declaredVars} = scanDocument(text.split(/\r?\n/));
        const prev = this.getKnownVars(filePath);
        let changed = declaredVars.size !== prev.size;
        if (!changed) {
          for (const k of declaredVars) {
            if (!prev.has(k)) {
              changed = true;
              break;
            }
          }
        }
        if (changed) this.setKnownVars(filePath, declaredVars);
        return changed;
      } catch (_) {
        return false;
      }
    }

    getFilePathForEditorView(cmView) {
      const leaves = this.app.workspace.getLeavesOfType('markdown');
      for (const leaf of leaves) {
        const mv = leaf.view;
        if (mv instanceof obsidian.MarkdownView && mv.editor &&
            mv.editor.cm === cmView) {
          return (mv.file && mv.file.path) || '';
        }
      }
      const active = this.app.workspace.getActiveFile();
      return (active && active.path) || '';
    }

    notifyFileChange(filePath) {
      window.dispatchEvent(new CustomEvent(CHANGE_EVENT, {detail: {filePath}}));
      for (const leaf of this.app.workspace.getLeavesOfType('markdown')) {
        const mv = leaf.view;
        if (!(mv instanceof obsidian.MarkdownView)) continue;
        if (((mv.file && mv.file.path) || '') !== filePath) continue;
        const cm = mv.editor && mv.editor.cm;
        if (cm && typeof cm.dispatch === 'function') {
          cm.dispatch({effects: varsUpdatedEffect.of(null)});
        }
      }
    }

    findMarkdownViewForElement(target) {
      for (const leaf of this.app.workspace.getLeavesOfType('markdown')) {
        const mv = leaf.view;
        if (mv instanceof obsidian.MarkdownView && mv.containerEl &&
            mv.containerEl.contains(target)) {
          return mv;
        }
      }
      return null;
    }

    handleCopyClick(ev) {
      const btn = ev.target && ev.target.closest ?
          ev.target.closest('button.copy-code-button') :
          null;
      if (!btn) return;

      const mv = this.findMarkdownViewForElement(btn);
      if (!mv || !mv.file) return;
      const filePath = mv.file.path;
      const vals = this.getAllVars(filePath);

      let rawCode = null;
      let declared = this.getKnownVars(filePath);

      const pre = btn.closest('pre');
      if (pre) {
        const codeEl = pre.querySelector('code');
        if (codeEl)
          rawCode = codeEl.dataset.ivRawText ?? codeEl.textContent ?? '';
      } else if (mv.editor && mv.editor.cm) {
        const cm = mv.editor.cm;
        const lines = [];
        for (let ln = 1; ln <= cm.state.doc.lines; ln++) {
          lines.push(cm.state.doc.line(ln).text);
        }
        const scanned = scanDocument(lines);
        declared = scanned.declaredVars;
        this.setKnownVars(filePath, declared);
        try {
          const pos = cm.posAtDOM(btn);
          const clickLn = cm.state.doc.lineAt(pos).number;
          const block = scanned.fenceBlocks.find(
              (b) => clickLn >= Math.max(1, b.openLine - 1) &&
                  clickLn <= b.closeLine);
          if (block && block.bodyEndLine >= block.bodyStartLine) {
            rawCode = lines.slice(block.bodyStartLine - 1, block.bodyEndLine)
                          .join('\n');
          }
        } catch (_) {
        }
      }

      if (rawCode === null || !hasSubstitutableVar(rawCode, declared, vals))
        return;

      ev.preventDefault();
      ev.stopImmediatePropagation();
      const substituted = substituteVars(rawCode, declared, vals);
      navigator.clipboard.writeText(substituted)
          .then(
              () => {
                new obsidian.Notice('Copied command with inline vars');
                btn.classList.add('iv-copy-flash');
                setTimeout(() => btn.classList.remove('iv-copy-flash'), 900);
              },
              () => {
                new obsidian.Notice('Failed to copy substituted code');
              });
    }
  };
}
