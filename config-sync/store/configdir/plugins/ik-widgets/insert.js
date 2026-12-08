"use strict";

// "Insert widget" command: pick a widget from a searchable list and put its
// block at the cursor of the note being edited.

const FENCE = "```";

// Text of the block for one widget: the id on the first line, nothing else.
// Options are added by hand as "key: value" lines under the id.
function blockText(widgetId) {
  return `${FENCE}ik-widgets\n${widgetId}\n${FENCE}`;
}

function listWidgets(plugin) {
  return [...plugin.widgets.values()]
    .map((w) => ({ id: w.id, title: w.title, options: w.options || [] }))
    .sort((a, b) => a.title.localeCompare(b.title));
}

// Where the cursor must not be: inside the properties at the top of the note,
// or inside another code block. Returns a reason, or "" when the spot is fine.
function blockedReason(editor, lineNo) {
  let inFrontmatter = false;
  let fence = "";
  // The cursor line counts too: on an opening line the block would land inside.
  for (let i = 0; i <= lineNo; i++) {
    const text = editor.getLine(i) || "";
    if (i === 0 && text.trim() === "---") {
      inFrontmatter = true;
      continue;
    }
    if (inFrontmatter) {
      if (text.trim() === "---") inFrontmatter = false;
      continue;
    }
    const m = text.match(/^\s*(?:>\s*)*(`{3,}|~{3,})/);
    if (!m) continue;
    if (!fence) fence = m[1];
    else if (m[1][0] === fence[0] && m[1].length >= fence.length) fence = "";
  }
  if (inFrontmatter) return "the properties at the top of the note";
  if (fence) return "a code block";
  return "";
}

// Insert on lines of its own, with one blank line before and after when the
// neighbours are not empty. Returns "" on success, or the reason it refused.
function insertBlock(editor, widgetId) {
  const cursor = editor.getCursor();
  const reason = blockedReason(editor, cursor.line);
  if (reason) return reason;

  const line = editor.getLine(cursor.line) || "";
  const prevLine = cursor.line > 0 ? editor.getLine(cursor.line - 1) : "";
  const nextLine = cursor.line < editor.lastLine() ? editor.getLine(cursor.line + 1) : "";

  // The line the block lands on keeps its own line break, so the block text
  // carries none at its end.
  let text = blockText(widgetId);
  let linesBefore = 0;
  let from = { line: cursor.line, ch: 0 };
  let to = { line: cursor.line, ch: line.length };
  if (line.trim()) {
    // Cursor is on a line with text: put the block under that line.
    from = to;
    text = `\n\n${text}`;
    linesBefore = 2;
  } else if (prevLine.trim()) {
    // Empty line (spaces on it are replaced) right under text.
    text = `\n${text}`;
    linesBefore = 1;
  }
  if (nextLine.trim()) text += "\n";
  editor.replaceRange(text, from, to);

  // Leave the cursor at the end of the widget name, ready for option lines.
  editor.setCursor({ line: from.line + linesBefore + 1, ch: widgetId.length });
  return "";
}

function registerInsertCommand(plugin, obsidian) {
  class WidgetPicker extends obsidian.FuzzySuggestModal {
    constructor(app, editor) {
      super(app);
      this.editor = editor;
      this.setPlaceholder("Insert widget...");
    }

    getItems() {
      return listWidgets(plugin);
    }

    getItemText(item) {
      return `${item.title} ${item.id}`;
    }

    renderSuggestion(match, el) {
      const item = match.item;
      el.createDiv({ text: item.title });
      const note = item.options.length ? `${item.id} · options: ${item.options.join(", ")}` : item.id;
      el.createEl("small", { text: note });
    }

    onChooseItem(item) {
      const reason = insertBlock(this.editor, item.id);
      if (reason) {
        new obsidian.Notice(`Insert widget: the cursor is inside ${reason}. Move it out and try again.`, 6000);
        return;
      }
      if (item.options.length) {
        new obsidian.Notice(`Options for ${item.title}, one "key: value" line each: ${item.options.join(", ")}`, 8000);
      }
    }
  }

  plugin.addCommand({
    id: "insert-widget",
    name: "Insert widget",
    editorCallback: (editor) => new WidgetPicker(plugin.app, editor).open(),
  });
}

module.exports = { registerInsertCommand, insertBlock, blockText, listWidgets };
