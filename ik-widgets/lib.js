"use strict";

const fs = require("fs");
const path = require("path");

const TASK_MARKS = {
  due: /\u{1F4C5}\s*(\d{4}-\d{2}-\d{2})/u,
  scheduled: /\u{23F3}\s*(\d{4}-\d{2}-\d{2})/u,
  start: /\u{1F6EB}\s*(\d{4}-\d{2}-\d{2})/u,
  created: /\u{2795}\s*(\d{4}-\d{2}-\d{2})/u,
  completed: /\u{2705}\s*(\d{4}-\d{2}-\d{2})/u,
  cancelled: /\u{274C}\s*(\d{4}-\d{2}-\d{2})/u,
  recurrence: /\u{1F501}\s*([^\u{1F4C5}\u{23F3}\u{1F6EB}\u{2795}\u{2705}\u{274C}\u{1F53A}\u{23EB}\u{1F53C}\u{1F53D}\u{23EC}\n]+)/u,
};

const TASK_PRIORITY_MARKS = [
  ["\u{1F53A}", "highest"],
  ["\u{23EB}", "high"],
  ["\u{1F53C}", "medium"],
  ["\u{1F53D}", "low"],
  ["\u{23EC}", "lowest"],
];

const ALL_MARKS_RE =
  /(?:\u{1F4C5}|\u{23F3}|\u{1F6EB}|\u{2795}|\u{2705}|\u{274C})\s*\d{4}-\d{2}-\d{2}|\u{1F501}\s*[^\n]+|[\u{1F53A}\u{23EB}\u{1F53C}\u{1F53D}\u{23EC}]/gu;

function normRel(p) {
  return String(p || "").trim().replace(/^\/+|\/+$/g, "");
}

function escRe(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function stripWikilink(raw) {
  const s = String(raw ?? "").trim();
  const m = s.match(/^\[\[([^\]|#]+)(?:#([^\]|]*))?(?:\|[^\]]*)?\]\]$/);
  return m ? m[1].trim() : s;
}

function plain(text) {
  return String(text ?? "")
    .replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, (_, inner) => {
      const clean = inner.split("#")[0];
      const parts = clean.split("/");
      return parts[parts.length - 1];
    })
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

function stripInlineYamlComment(raw) {
  const s = String(raw ?? "").trim();
  if (!s) return "";
  if (s[0] === '"' || s[0] === "'") {
    const q = s[0];
    for (let i = 1; i < s.length; i++) {
      if (q === '"' && s[i] === "\\") {
        i++;
        continue;
      }
      if (q === "'" && s[i] === "'" && s[i + 1] === "'") {
        i++;
        continue;
      }
      if (s[i] === q) return s.slice(0, i + 1);
    }
    return s;
  }
  const idx = s.search(/\s+#/);
  return idx >= 0 ? s.slice(0, idx).trim() : s;
}

function unquoteYamlScalar(raw) {
  const s = stripInlineYamlComment(raw);
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) {
    return s.slice(1, -1).replace(/\\(["\\])/g, "$1");
  }
  if (s.length >= 2 && s.startsWith("'") && s.endsWith("'")) {
    return s.slice(1, -1).replace(/''/g, "'");
  }
  if (s === "null" || s === "~") return "";
  return s;
}

function parseBaseFilters(text) {
  const lines = String(text || "").split(/\r?\n/);
  const start = lines.findIndex((l) => /^filters:\s*$/.test(l));
  if (start < 0) return null;
  const block = [];
  for (let i = start + 1; i < lines.length; i++) {
    if (/^\S/.test(lines[i])) break;
    if (lines[i].trim()) block.push(lines[i]);
  }
  const unquote = (s) => {
    s = s.trim();
    if (s.startsWith("'") && s.endsWith("'")) return s.slice(1, -1).replace(/''/g, "'");
    if (s.startsWith('"') && s.endsWith('"')) return s.slice(1, -1).replace(/\\"/g, '"');
    return s;
  };
  let pos = 0;
  const indentOf = (l) => l.match(/^ */)[0].length;
  const parseNode = (indent) => {
    const m = block[pos].trim().replace(/^- /, "").match(/^(and|or|not):\s*$/);
    if (!m) return unquote(block[pos++].trim().replace(/^- /, ""));
    pos++;
    const items = [];
    while (pos < block.length && indentOf(block[pos]) > indent) {
      items.push(parseNode(indentOf(block[pos])));
    }
    return { [m[1]]: items };
  };
  return block.length ? parseNode(indentOf(block[0])) : null;
}

function collectFilterLeaves(node, negated, out) {
  if (node == null) return;
  if (typeof node === "string") {
    let s = node.trim();
    let neg = negated;
    if (s.startsWith("!")) {
      neg = !neg;
      s = s.slice(1).trim();
    }
    const fm = s.match(/^file\.inFolder\("([^"]+)"\)$/);
    if (fm) {
      const folder = normRel(fm[1]);
      if (folder) {
        const target = neg ? out.negativeFolders : out.positiveFolders;
        if (!target.includes(folder)) target.push(folder);
      }
      return;
    }
    const eqFolder = s.match(/^file\.folder\s*==\s*"([^"]+)"$/);
    if (eqFolder && !neg) {
      const folder = normRel(eqFolder[1]);
      if (folder && !out.positiveFolders.includes(folder)) out.positiveFolders.push(folder);
      return;
    }
    return;
  }
  if (Array.isArray(node.and)) node.and.forEach((c) => collectFilterLeaves(c, negated, out));
  if (Array.isArray(node.or)) node.or.forEach((c) => collectFilterLeaves(c, negated, out));
  if (Array.isArray(node.not)) node.not.forEach((c) => collectFilterLeaves(c, !negated, out));
}

function parseTasksBaseViews(text) {
  const lines = String(text ?? "").split(/\r?\n/);
  const viewsStart = lines.findIndex((l) => /^views:\s*$/.test(l));
  if (viewsStart < 0) return [];
  const views = [];
  let cur = null;
  let inFilters = false;
  let filtersIndent = 0;
  let inColOrders = false;
  let colOrdersIndent = 0;
  let inStatusCols = false;
  let statusColsIndent = 0;
  for (let i = viewsStart + 1; i < lines.length; i++) {
    const line = lines[i];
    if (/^\S/.test(line)) break;
    if (!line.trim()) continue;
    const indent = line.match(/^ */)[0].length;
    const itemStart = line.match(/^  - type:\s*(.+)$/);
    if (itemStart) {
      cur = {
        name: "",
        eqStatuses: [],
        neqStatuses: [],
        hasBlockerFilter: false,
        columnOrderStatuses: [],
      };
      views.push(cur);
      inFilters = false;
      inColOrders = false;
      inStatusCols = false;
      continue;
    }
    if (!cur) continue;
    const nameM = line.match(/^    name:\s*(.+)$/);
    if (nameM) {
      cur.name = unquoteYamlScalar(nameM[1]);
      continue;
    }
    if (/^    filters:\s*$/.test(line)) {
      inFilters = true;
      filtersIndent = indent;
      inColOrders = false;
      inStatusCols = false;
      continue;
    }
    if (/^    columnOrders:\s*$/.test(line)) {
      inColOrders = true;
      colOrdersIndent = indent;
      inFilters = false;
      inStatusCols = false;
      continue;
    }
    if (inFilters && indent <= filtersIndent) inFilters = false;
    if (inColOrders && indent <= colOrdersIndent) {
      inColOrders = false;
      inStatusCols = false;
    }
    if (inFilters) {
      const expr = unquoteYamlScalar(line.trim().replace(/^-\s*/, ""));
      const eqM = expr.match(/^status\s*==\s*"([^"]+)"$/);
      if (eqM && !cur.eqStatuses.includes(eqM[1])) cur.eqStatuses.push(eqM[1]);
      const neqM = expr.match(/^status\s*!=\s*"([^"]+)"$/);
      if (neqM && !cur.neqStatuses.includes(neqM[1])) cur.neqStatuses.push(neqM[1]);
      if (/\bblocker\b/i.test(expr)) cur.hasBlockerFilter = true;
    }
    if (inColOrders) {
      if (/^\s+(?:note\.)?status:\s*$/.test(line)) {
        inStatusCols = true;
        statusColsIndent = indent;
        continue;
      }
      if (inStatusCols && indent <= statusColsIndent) inStatusCols = false;
      if (inStatusCols) {
        const cm = line.match(/^\s+-\s+(.+)$/);
        if (cm) {
          const val = unquoteYamlScalar(cm[1]);
          if (val && !cur.columnOrderStatuses.includes(val)) cur.columnOrderStatuses.push(val);
        }
      }
    }
  }
  return views;
}

function deriveStatusesFromTasksBase(views) {
  if (!Array.isArray(views) || !views.length) {
    return { statuses: null, reason: "no views found in tasks base" };
  }
  const inFlightMatches = views.filter((v) => v.columnOrderStatuses.length >= 3 || v.eqStatuses.length >= 3);
  if (inFlightMatches.length !== 1) {
    return {
      statuses: null,
      reason: inFlightMatches.length === 0 ? "no in-flight multi-status view found" : "multiple in-flight views found",
    };
  }
  const inFlight = inFlightMatches[0];
  if (inFlight.columnOrderStatuses.length && inFlight.eqStatuses.length) {
    const colSet = new Set(inFlight.columnOrderStatuses.map((s) => s.toLowerCase()));
    const eqSet = new Set(inFlight.eqStatuses.map((s) => s.toLowerCase()));
    if (colSet.size !== eqSet.size || [...colSet].some((s) => !eqSet.has(s))) {
      return { statuses: null, reason: `in-flight view "${inFlight.name}" column order and filters disagree` };
    }
  }
  const doneMatches = views.filter((v) => v.eqStatuses.length === 1 && (/^done$/i.test(v.name) || /^done$/i.test(v.eqStatuses[0])));
  if (doneMatches.length !== 1) {
    return { statuses: null, reason: doneMatches.length === 0 ? "no done view found" : "multiple done views found" };
  }
  const done = doneMatches[0].eqStatuses[0];

  const backlogMatches = views.filter(
    (v) => v.eqStatuses.length === 1 && (/^backlog$/i.test(v.name) || /^backlog$/i.test(v.eqStatuses[0]))
  );
  if (backlogMatches.length !== 1) {
    return { statuses: null, reason: backlogMatches.length === 0 ? "no backlog view found" : "multiple backlog views found" };
  }
  const backlog = backlogMatches[0].eqStatuses[0];

  const blockedMatches = views.filter((v) => v.hasBlockerFilter && v.eqStatuses.length === 1);
  if (blockedMatches.length !== 1) {
    return { statuses: null, reason: blockedMatches.length === 0 ? "no blocked view found" : "multiple blocked views found" };
  }
  const blocked = blockedMatches[0].eqStatuses[0];

  const closedViews = views.filter((v) => v.neqStatuses.length === 2);
  if (!closedViews.length) {
    return { statuses: null, reason: "no open-tasks view with 2 excluded closed statuses found" };
  }
  const closedPair = closedViews[0].neqStatuses;
  const closedSet = new Set(closedPair.map((s) => s.toLowerCase()));
  if (closedSet.size !== 2 || !closedSet.has(done.toLowerCase())) {
    return { statuses: null, reason: "closed status exclusions invalid" };
  }
  for (const v of closedViews.slice(1)) {
    const s = new Set(v.neqStatuses.map((x) => x.toLowerCase()));
    if (s.size !== 2 || [...s].some((x) => !closedSet.has(x))) {
      return { statuses: null, reason: "views disagree on closed status exclusions" };
    }
  }
  const cancelled = closedPair.find((s) => s.toLowerCase() !== done.toLowerCase()) || "";
  if (!cancelled) return { statuses: null, reason: "could not determine cancelled status" };

  const openOrder = inFlight.columnOrderStatuses.length ? inFlight.columnOrderStatuses : inFlight.eqStatuses;
  const openLower = openOrder.map((s) => s.toLowerCase());
  if (!openLower.includes(backlog.toLowerCase()) || !openLower.includes(blocked.toLowerCase())) {
    return { statuses: null, reason: "in-flight view missing initial or blocked status" };
  }
  const middleOpen = openOrder.filter(
    (s) => s.toLowerCase() !== backlog.toLowerCase() && s.toLowerCase() !== blocked.toLowerCase()
  );
  if (middleOpen.length !== 2) {
    return { statuses: null, reason: `expected 2 middle open statuses, found ${middleOpen.length}` };
  }
  const assembled = [backlog, middleOpen[0], middleOpen[1], blocked, done, cancelled];
  const allowed = new Set(assembled.map((s) => s.toLowerCase()));
  if (allowed.size !== 6) return { statuses: null, reason: `expected 6 distinct statuses, got ${allowed.size}` };
  for (const v of views) {
    for (const s of [...v.eqStatuses, ...v.neqStatuses, ...v.columnOrderStatuses]) {
      if (!allowed.has(s.toLowerCase())) {
        return { statuses: null, reason: `unrecognized status "${s}" in view "${v.name || "unnamed"}"` };
      }
    }
  }
  return { statuses: assembled, reason: "" };
}

function stableJson(val, depth = 0) {
  if (depth > 8 || val === null || val === undefined) return "";
  const t = typeof val;
  if (t !== "object") return t === "function" ? "" : JSON.stringify(val);
  if (val instanceof Date) return JSON.stringify(val.toISOString());
  if (Array.isArray(val)) return "[" + val.map((v) => stableJson(v, depth + 1)).join(",") + "]";
  const keys = Object.keys(val).sort();
  return "{" + keys.map((k) => JSON.stringify(k) + ":" + stableJson(val[k], depth + 1)).join(",") + "}";
}

function fmtDate(ms) {
  if (!ms) return "";
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(Object.assign(new Error("timeout"), { code: "ETIMEDOUT" })), ms);
    promise.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      }
    );
  });
}

function truncate(s, max = 100) {
  const str = String(s || "").trim();
  return str.length > max ? str.slice(0, max - 1) + "\u2026" : str;
}

function findFencedBlocks(text) {
  const blocks = [];
  const re = /[^\r\n]*(?:\r?\n|$)/g;
  const lines = [];
  let m;
  while ((m = re.exec(text)) !== null) {
    if (m[0] === "" && m.index === text.length) break;
    const raw = m[0];
    const hasCrlf = raw.endsWith("\r\n");
    const hasLf = !hasCrlf && raw.endsWith("\n");
    const eol = hasCrlf ? "\r\n" : hasLf ? "\n" : "";
    const content = eol ? raw.slice(0, -eol.length) : raw;
    lines.push({
      start: m.index,
      end: m.index + content.length,
      fullEnd: m.index + raw.length,
      content,
      eol,
    });
    if (m.index + raw.length >= text.length) break;
  }

  let idx = 0;
  if (lines.length > 0 && /^---[ \t]*$/.test(lines[0].content)) {
    for (let j = 1; j < lines.length; j++) {
      if (/^(?:---|\.\.\.)[ \t]*$/.test(lines[j].content)) {
        idx = j + 1;
        break;
      }
    }
  }

  let open = null;
  for (let i = idx; i < lines.length; i++) {
    const line = lines[i];
    if (!open) {
      const om = line.content.match(/^([ \t]*)(`{3,}|~{3,})[ \t]*([^\r\n]*)$/);
      if (om) {
        const fenceChar = om[2][0];
        if (fenceChar === "`" && om[3].includes("`")) continue;
        const lang = om[3].trim().split(/\s+/)[0].toLowerCase();
        open = {
          indent: om[1],
          fence: om[2],
          fenceChar,
          fenceLen: om[2].length,
          lang,
          startLine: i,
          startOffset: line.start,
          eol: line.eol || "\n",
          bodyLines: [],
        };
      }
    } else {
      const cm = line.content.match(/^([ \t]*)(`{3,}|~{3,})[ \t]*$/);
      if (cm && cm[2][0] === open.fenceChar && cm[2].length >= open.fenceLen) {
        blocks.push({
          lang: open.lang,
          indent: open.indent,
          fence: open.fence,
          closeLine: line.content,
          eol: open.eol,
          start: open.startOffset,
          end: line.end,
          lineNumber: open.startLine + 1,
          body: open.bodyLines.join("\n"),
          raw: text.slice(open.startOffset, line.end),
        });
        open = null;
      } else {
        open.bodyLines.push(line.content);
      }
    }
  }

  return blocks;
}

function openCommentThreads(text) {
  const lines = String(text ?? "").split(/\r?\n/);
  const threads = [];
  let inFence = false;
  let fenceChar = "";
  let current = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fenceMatch = line.match(/^\s*(```+|~~~+)/);
    if (fenceMatch) {
      const ch = fenceMatch[1][0];
      if (!inFence) {
        inFence = true;
        fenceChar = ch;
      } else if (ch === fenceChar) {
        inFence = false;
      }
      current = null;
      continue;
    }
    if (inFence) continue;

    const cleaned = line.replace(/`[^`]*`/g, "");
    const matches = [...cleaned.matchAll(/%%\s*::([^:%\n]+)::\s*([\s\S]*?)%%/g)];
    if (!matches.length) {
      current = null;
      continue;
    }
    if (!current) {
      current = { line: i + 1, messages: [] };
      threads.push(current);
    }
    for (const m of matches) {
      const author = m[1].trim();
      current.messages.push({
        author,
        isAgent: /^[0-9a-f]{8}$/i.test(author),
        text: m[2].trim(),
      });
    }
  }
  return threads.map((t) => {
    const last = t.messages[t.messages.length - 1];
    return {
      line: t.line,
      messages: t.messages,
      lastAuthor: last?.author ?? "",
      needsReply: Boolean(last && !last.isAgent),
    };
  });
}

function createDvStandIn(app, container, sourcePath, component) {
  const cleanPath = normRel(sourcePath || "");
  const getCurrent = () => {
    if (!cleanPath) return null;
    const f = app.vault.getAbstractFileByPath(cleanPath);
    const isFile = Boolean(f && !Array.isArray(f.children));
    const basename = isFile ? f.basename : cleanPath.split("/").pop().replace(/\.md$/i, "");
    const ext = isFile ? f.extension : cleanPath.includes(".") ? cleanPath.split(".").pop() : "md";
    const folder = isFile
      ? f.parent?.path ?? ""
      : cleanPath.includes("/")
      ? cleanPath.slice(0, cleanPath.lastIndexOf("/"))
      : "";
    const fm = isFile ? app.metadataCache.getFileCache(f)?.frontmatter ?? {} : {};
    return {
      ...fm,
      file: {
        path: cleanPath,
        name: basename,
        basename,
        folder,
        ext,
      },
    };
  };
  return {
    container,
    component,
    currentFilePath: cleanPath,
    current: getCurrent,
  };
}

const KIND_LABELS = {
  tasks: "Tasks base",
  projects: "Projects base",
  people: "People base",
  areas: "Areas base",
  daily: "Daily notes base",
  meetings: "Meetings base",
  chats: "Chats base",
  issues: "Issues base",
  wiki: "Wiki pages base",
  skills: "Skills base",
  inbox: "Inbox notes base",
  resources: "Resources base",
};

const PORTABLE_KIND_KEYS = [
  "tasks",
  "projects",
  "people",
  "areas",
  "daily",
  "meetings",
  "chats",
  "issues",
  "wiki",
  "skills",
  "inbox",
  "resources",
];

function createLib(plugin) {
  const app = plugin.app;
  const baseEvalCache = new Map();
  const namedCaches = new Map();
  let statusCache = { path: "", mtime: -1, statuses: [], error: "" };
  let settingsRev = 1;
  const stableByContainer = new WeakMap();
  const stableSeqByContainer = new WeakMap();
  const extraKinds = new Map();
  const extraProperties = new Map();
  const extraMapNotes = new Map();
  const extraStatusChecks = [];

  const vaultBasePath = () => app?.vault?.adapter?.basePath || "";

  const resolveVaultAbs = (relPath) => {
    const clean = normRel(relPath);
    if (!clean || clean.includes("\0") || clean.includes("\\")) return null;
    if (clean.split("/").some((seg) => seg === "." || seg === "..")) return null;
    const base = vaultBasePath();
    if (!base) return null;
    const resolvedBase = path.resolve(base);
    const abs = path.resolve(resolvedBase, clean);
    if (abs !== resolvedBase && !abs.startsWith(resolvedBase + path.sep)) return null;
    return { clean, abs };
  };

  const statRel = (relPath) => {
    const resolved = resolveVaultAbs(relPath);
    if (!resolved) return null;
    try {
      const st = fs.statSync(resolved.abs);
      return { rel: resolved.clean, abs: resolved.abs, mtimeMs: st.mtimeMs, isDir: st.isDirectory() };
    } catch {
      return null;
    }
  };

  const readRel = (relPath) => {
    const st = statRel(relPath);
    if (!st || st.isDir) return { ok: false, path: normRel(relPath), mtimeMs: 0, text: "", reason: "file not found" };
    try {
      const text = fs.readFileSync(st.abs, "utf8");
      return { ok: true, path: st.rel, mtimeMs: st.mtimeMs, text, reason: "" };
    } catch (e) {
      return { ok: false, path: st.rel, mtimeMs: 0, text: "", reason: e?.message || "read failed" };
    }
  };

  const fileExists = (relPath) => {
    const clean = normRel(relPath);
    if (!clean) return false;
    const f = app.vault.getAbstractFileByPath(clean);
    if (f && !Array.isArray(f.children)) return true;
    const st = statRel(clean);
    return Boolean(st && !st.isDir);
  };

  const dirExists = (relPath) => {
    const clean = normRel(relPath);
    if (!clean) return false;
    const f = app.vault.getAbstractFileByPath(clean);
    if (f && Array.isArray(f.children)) return true;
    return Boolean(statRel(clean)?.isDir);
  };

  const evalBaseLeaf = (expr, f, unsupported) => {
    let s = String(expr).trim();
    let negate = false;
    if (s.startsWith("!")) {
      negate = true;
      s = s.slice(1).trim();
    }
    const fields = {
      path: f.path,
      name: f.name,
      basename: f.basename,
      ext: f.extension,
      folder: f.parent?.path ?? "",
    };
    let m;
    let result = null;
    if ((m = s.match(/^file\.inFolder\("(.*)"\)$/))) {
      result = f.path.startsWith(m[1].replace(/\/$/, "") + "/");
    } else if ((m = s.match(/^file\.(\w+)\.(contains|startsWith|endsWith)\("(.*)"\)$/))) {
      const v = fields[m[1]];
      if (v !== undefined) result = m[2] === "contains" ? v.includes(m[3]) : v[m[2]](m[3]);
    } else if ((m = s.match(/^\/((?:[^\/\\]|\\.)+)\/([gimsuy]*)\.matches\(file\.(\w+)\)$/))) {
      const v = fields[m[3]];
      if (v !== undefined) {
        try {
          result = new RegExp(m[1], m[2]).test(v);
        } catch {
          result = null;
        }
      }
    } else if ((m = s.match(/^file\.(\w+)\s*(==|!=)\s*"([^"]*)"\s*\+\s*file\.(\w+)$/))) {
      const lhs = fields[m[1]];
      const rhsPart = fields[m[4]];
      if (lhs !== undefined && rhsPart !== undefined) {
        const rhs = m[3] + rhsPart;
        result = m[2] === "==" ? lhs === rhs : lhs !== rhs;
      }
    } else if ((m = s.match(/^file\.(\w+)\s*(==|!=)\s*"(.*)"$/))) {
      const v = fields[m[1]];
      if (v !== undefined) result = m[2] === "==" ? v === m[3] : v !== m[3];
    } else if ((m = s.match(/^(?:note\.)?([A-Za-z_][A-Za-z0-9_-]*)\s*(==|!=)\s*"(.*)"$/))) {
      const fm = app.metadataCache.getFileCache(f)?.frontmatter ?? {};
      const raw = fm[m[1]];
      const eq = Array.isArray(raw) ? raw.some((x) => String(x) === m[3]) : String(raw ?? "") === m[3];
      result = m[2] === "==" ? eq : !eq;
    }
    if (result === null) {
      if (!unsupported.includes(String(expr))) unsupported.push(String(expr));
      return true;
    }
    return negate ? !result : result;
  };

  const VALID_FILE_FIELDS = new Set(["path", "name", "basename", "ext", "folder"]);

  const isSupportedLeaf = (expr) => {
    let s = String(expr).trim();
    if (s.startsWith("!")) s = s.slice(1).trim();
    let m;
    if (/^file\.inFolder\("(.*)"\)$/.test(s)) return true;
    if ((m = s.match(/^file\.(\w+)\.(contains|startsWith|endsWith)\("(.*)"\)$/))) {
      return VALID_FILE_FIELDS.has(m[1]);
    }
    if ((m = s.match(/^\/((?:[^\/\\]|\\.)+)\/([gimsuy]*)\.matches\(file\.(\w+)\)$/))) {
      if (!VALID_FILE_FIELDS.has(m[3])) return false;
      try {
        new RegExp(m[1], m[2]);
        return true;
      } catch {
        return false;
      }
    }
    if ((m = s.match(/^file\.(\w+)\s*(==|!=)\s*"([^"]*)"\s*\+\s*file\.(\w+)$/))) {
      return VALID_FILE_FIELDS.has(m[1]) && VALID_FILE_FIELDS.has(m[4]);
    }
    if ((m = s.match(/^file\.(\w+)\s*(==|!=)\s*"(.*)"$/))) {
      return VALID_FILE_FIELDS.has(m[1]);
    }
    if (/^(?:note\.)?([A-Za-z_][A-Za-z0-9_-]*)\s*(==|!=)\s*"(.*)"$/.test(s)) {
      return true;
    }
    return false;
  };

  const validateBaseNode = (node, unsupported) => {
    if (node == null) return;
    if (typeof node === "string") {
      if (!isSupportedLeaf(node) && !unsupported.includes(node)) unsupported.push(node);
      return;
    }
    if (Array.isArray(node.and)) node.and.forEach((n) => validateBaseNode(n, unsupported));
    if (Array.isArray(node.or)) node.or.forEach((n) => validateBaseNode(n, unsupported));
    if (Array.isArray(node.not)) node.not.forEach((n) => validateBaseNode(n, unsupported));
  };

  const evalBaseNode = (node, f, unsupported) => {
    if (node == null) return true;
    if (typeof node === "string") return evalBaseLeaf(node, f, unsupported);
    if (Array.isArray(node.and)) return node.and.every((n) => evalBaseNode(n, f, unsupported));
    if (Array.isArray(node.or)) return node.or.some((n) => evalBaseNode(n, f, unsupported));
    if (Array.isArray(node.not)) return !node.not.some((n) => evalBaseNode(n, f, unsupported));
    return true;
  };

  const evalBase = (basePath) => {
    const clean = normRel(basePath);
    if (!clean) {
      return {
        ok: false,
        base: "",
        error: "Base path is not set.",
        files: [],
        pathSet: new Set(),
        folder: "",
        folders: [],
        unsupported: [],
      };
    }
    const rev = plugin.vaultVersion || 0;
    const fObj = app.vault.getAbstractFileByPath(clean);
    const fastMtime = fObj && !Array.isArray(fObj.children) ? fObj.stat?.mtime ?? 0 : null;
    const cached = baseEvalCache.get(clean);
    if (cached && cached.vaultVersion === rev && fastMtime !== null && cached.mtimeMs === fastMtime) {
      return cached;
    }
    const r = readRel(clean);
    if (!r.ok) {
      return {
        ok: false,
        base: clean,
        error: `Base file not found at ${clean}.`,
        files: [],
        pathSet: new Set(),
        folder: "",
        folders: [],
        unsupported: [],
      };
    }
    const mtimeVal = fastMtime !== null ? fastMtime : r.mtimeMs;
    if (cached && cached.vaultVersion === rev && cached.mtimeMs === mtimeVal) {
      return cached;
    }
    const filters = parseBaseFilters(r.text);
    const filterInfo = { positiveFolders: [], negativeFolders: [] };
    collectFilterLeaves(filters, false, filterInfo);
    const unsupported = [];
    validateBaseNode(filters, unsupported);
    const existingFolders = filterInfo.positiveFolders.filter((d) => dirExists(d));
    const folder = existingFolders[0] || filterInfo.positiveFolders[0] || "";
    if (unsupported.length > 0) {
      const entry = {
        ok: false,
        base: clean,
        error: `Base ${clean} has unsupported filter clause(s): ${unsupported.join(", ")}.`,
        mtimeMs: mtimeVal,
        vaultVersion: rev,
        files: [],
        pathSet: new Set(),
        folder,
        folders: filterInfo.positiveFolders,
        unsupported,
      };
      baseEvalCache.set(clean, entry);
      return entry;
    }
    const files = app.vault.getMarkdownFiles().filter((f) => evalBaseNode(filters, f, unsupported));
    if (unsupported.length > 0) {
      const entry = {
        ok: false,
        base: clean,
        error: `Base ${clean} has unsupported filter clause(s): ${unsupported.join(", ")}.`,
        mtimeMs: mtimeVal,
        vaultVersion: rev,
        files: [],
        pathSet: new Set(),
        folder,
        folders: filterInfo.positiveFolders,
        unsupported,
      };
      baseEvalCache.set(clean, entry);
      return entry;
    }
    const entry = {
      ok: true,
      base: clean,
      error: "",
      mtimeMs: mtimeVal,
      vaultVersion: rev,
      files,
      pathSet: new Set(files.map((f) => f.path)),
      folder,
      folders: filterInfo.positiveFolders,
      unsupported,
    };
    baseEvalCache.set(clean, entry);
    return entry;
  };

  const kindLabel = (key) => {
    const ext = extraKinds.get(key);
    if (ext?.label) return ext.label;
    return KIND_LABELS[key] || `${key} base`;
  };

  const kindBasePath = (key) => {
    const ext = extraKinds.get(key);
    if (ext && typeof ext.getPath === "function") {
      return normRel(ext.getPath(plugin.settings) || "");
    }
    return normRel(plugin.settings?.kinds?.[key] || "");
  };

  const kind = (name) => {
    const key = String(name || "").trim().toLowerCase();
    const basePath = kindBasePath(key);
    if (!basePath) {
      const label = kindLabel(key);
      return {
        ok: false,
        missing: true,
        base: "",
        error: `Set ${label} in Settings -> ik/widgets.`,
        unsupported: [],
        files: () => [],
        has: () => false,
        folder: () => "",
        folders: () => [],
      };
    }
    const ev = evalBase(basePath);
    return {
      ok: ev.ok,
      missing: false,
      base: ev.base,
      error: ev.error,
      unsupported: ev.unsupported.slice(),
      files: () => ev.files.slice(),
      has: (file) => {
        const p = typeof file === "string" ? file : file?.path || "";
        return p ? ev.pathSet.has(p) : false;
      },
      folder: () => ev.folder,
      folders: () => ev.folders.slice(),
    };
  };

  kind.status = () => {
    const issues = [];
    const keys = [...PORTABLE_KIND_KEYS];
    for (const [key, ext] of extraKinds.entries()) {
      const req = typeof ext.requiredWhen === "function" ? ext.requiredWhen(plugin.settings) : true;
      if (req && !keys.includes(key)) keys.push(key);
    }
    for (const key of keys) {
      const basePath = kindBasePath(key);
      const label = kindLabel(key);
      if (!basePath) {
        issues.push({
          source: `kind:${key}`,
          path: "",
          reason: `Set ${label} in Settings -> ik/widgets`,
        });
        continue;
      }
      const ev = evalBase(basePath);
      if (!ev.ok) {
        issues.push({
          source: `kind:${key}`,
          path: basePath,
          reason: ev.error,
        });
      }
    }
    return { ok: issues.length === 0, notePaths: [], issues };
  };

  const statuses = () => {
    const tasksBase = normRel(plugin.settings?.kinds?.tasks || "");
    if (!tasksBase) return [];
    const st = statRel(tasksBase);
    if (!st || st.isDir) return [];
    if (statusCache.path === tasksBase && statusCache.mtime === st.mtimeMs) {
      return statusCache.statuses.slice();
    }
    const r = readRel(tasksBase);
    if (!r.ok) return [];
    const derived = deriveStatusesFromTasksBase(parseTasksBaseViews(r.text));
    statusCache = {
      path: tasksBase,
      mtime: st.mtimeMs,
      statuses: derived.statuses ? derived.statuses.slice() : [],
      error: derived.reason || "",
    };
    return statusCache.statuses.slice();
  };

  const skipFolders = () => {
    const arch = Array.isArray(plugin.settings?.folders?.archive) ? plugin.settings.folders.archive : [];
    const extra = Array.isArray(plugin.settings?.folders?.skip) ? plugin.settings.folders.skip : [];
    return [...new Set([...arch, ...extra].map(normRel).filter(Boolean))];
  };

  // --- Compatibility map API backed by plugin settings ---

  const mapNote = (key) => {
    const s = plugin.settings || {};
    switch (key) {
      case "tasks_base":
        return normRel(s.kinds?.tasks || "");
      case "task_template":
        return normRel(s.templates?.task || "");
      case "project_template":
        return normRel(s.templates?.project || "");
      case "area_template":
        return normRel(s.templates?.area || "");
      case "issue_template":
        return normRel(s.templates?.issue || "");
      case "resource_template":
        return normRel(s.templates?.resource || "");
      case "daily_template":
        return normRel(s.templates?.daily || "");
      case "home":
        return normRel(s.daily?.home || "");
      case "scratchpad":
        return normRel(s.scratchpad || "");
      case "wiki_log":
        return normRel(s.wiki?.log || "");
      case "wiki_index":
        return normRel(s.wiki?.index || "");
      default: {
        const getter = extraMapNotes.get(key);
        return typeof getter === "function" ? normRel(getter(s) || "") : "";
      }
    }
  };

  const mapFolders = (key) => {
    const s = plugin.settings || {};
    if (key === "archive_folders") {
      return Array.isArray(s.folders?.archive) ? s.folders.archive.map(normRel).filter(Boolean) : [];
    }
    if (key === "skip_folders") {
      return Array.isArray(s.folders?.skip) ? s.folders.skip.map(normRel).filter(Boolean) : [];
    }
    return [];
  };

  const mapFolder = (key) => {
    const list = mapFolders(key);
    return list.length ? list[0] : "";
  };

  const mapValue = (key) => {
    const s = plugin.settings || {};
    const p = s.properties || {};
    const ts = s.taskSections || {};
    const ds = s.daily?.sections || {};
    switch (key) {
      case "statuses":
        return statuses();
      case "task_headings":
        return {
          goal: ts.goal || "",
          waitingOn: ts.waitingOn || "",
          nextSteps: ts.nextSteps || "",
          result: ts.result || "",
          context: ts.context || "",
        };
      case "daily_headings":
        return {
          todo: ds.todo || "",
          notes: ds.notes || "",
          ai: ds.ai || "",
        };
      case "frontmatter_keys": {
        const out = {
          status: p.status || "",
          priority: p.priority || "",
          blocker: p.blocker || "",
          project: p.project || "",
          created: p.created || "",
          completed: p.completed || "",
          completedAt: p.completedAt || "",
          handedInBy: p.handedInBy || "",
          reviewedBy: p.reviewedBy || "",
          area: p.area || "",
          type: p.type || "",
          updated: p.updated || "",
          aliases: p.aliases || "",
          description: p.description || "",
          sources: p.sources || "",
          source: p.source || "",
        };
        for (const propKey of extraProperties.keys()) {
          out[propKey] = p[propKey] || "";
        }
        return out;
      }
      case "heading_goal":
        return ts.goal || "";
      case "heading_waiting_on":
        return ts.waitingOn || "";
      case "heading_next_steps":
        return ts.nextSteps || "";
      case "heading_result":
        return ts.result || "";
      case "heading_context":
        return ts.context || "";
      case "heading_daily_todo":
        return ds.todo || "";
      case "heading_daily_notes":
        return ds.notes || "";
      case "heading_daily_ai":
        return ds.ai || "";
      case "fm_status":
        return p.status || "";
      case "fm_priority":
        return p.priority || "";
      case "fm_blocker":
        return p.blocker || "";
      case "fm_project":
        return p.project || "";
      case "fm_created":
        return p.created || "";
      case "fm_completed":
        return p.completed || "";
      case "fm_completed_at":
        return p.completedAt || "";
      case "fm_handed_in_by":
        return p.handedInBy || "";
      case "fm_reviewed_by":
        return p.reviewedBy || "";
      case "fm_area":
        return p.area || "";
      case "fm_type":
        return p.type || "";
      case "fm_description":
        return p.description || "";
      case "fm_source":
        return p.source || "";
      case "fm_aliases":
        return p.aliases || "";
      case "fm_updated":
        return p.updated || "";
      case "fm_sources":
        return p.sources || "";
      case "priority_order":
        return Array.isArray(s.priorities) ? s.priorities.slice() : [];
      case "owner_username":
        return s.owner?.username || "";
      case "owner_words":
        return Array.isArray(s.owner?.words) ? s.owner.words.slice() : [];
      case "archive_folders":
        return mapFolders("archive_folders");
      case "skip_folders":
        return mapFolders("skip_folders");
      default:
        if (typeof key === "string" && key.startsWith("fm_")) {
          const propKey = key.slice(3);
          if (extraProperties.has(propKey)) return p[propKey] || "";
        }
        return "";
    }
  };

  const mapStatus = () => {
    const s = plugin.settings || {};
    const issues = [];
    const optionalSources = [];

    const checkKind = kind.status();
    for (const iss of checkKind.issues) issues.push(iss);

    const reqNotes = [
      ["task_template", "Task template", s.templates?.task],
      ["project_template", "Project template", s.templates?.project],
      ["area_template", "Area template", s.templates?.area],
      ["resource_template", "Resource template", s.templates?.resource],
      ["issue_template", "Issue template", s.templates?.issue],
      ["home", "Home note", s.daily?.home],
      ["scratchpad", "Scratchpad note", s.scratchpad],
    ];
    for (const [key, label, val] of reqNotes) {
      const clean = normRel(val || "");
      if (!clean) {
        issues.push({ source: key, path: "", reason: `Set ${label} in Settings -> ik/widgets` });
      } else if (!fileExists(clean)) {
        issues.push({ source: key, path: clean, reason: `${label} not found (${clean}). Fix in Settings -> ik/widgets` });
      }
    }

    const reqValues = [
      ["heading_goal", "Goal section", s.taskSections?.goal],
      ["heading_waiting_on", "Waiting on section", s.taskSections?.waitingOn],
      ["heading_next_steps", "Next steps section", s.taskSections?.nextSteps],
      ["heading_result", "Result section", s.taskSections?.result],
      ["heading_context", "Context section", s.taskSections?.context],
      ["heading_daily_todo", "Daily todo heading", s.daily?.sections?.todo],
      ["heading_daily_notes", "Daily notes heading", s.daily?.sections?.notes],
      ["heading_daily_ai", "Daily AI heading", s.daily?.sections?.ai],
      ["owner_username", "Owner username", s.owner?.username],
    ];
    for (const [key, label, val] of reqValues) {
      if (!String(val || "").trim()) {
        issues.push({ source: key, path: "", reason: `Set ${label} in Settings -> ik/widgets` });
      }
    }

    if (!Array.isArray(s.priorities) || s.priorities.length === 0) {
      issues.push({ source: "priority_order", path: "", reason: "Set Priorities in Settings -> ik/widgets" });
    }
    if (!Array.isArray(s.owner?.words) || s.owner.words.length === 0) {
      issues.push({ source: "owner_words", path: "", reason: "Set Words that mean you in Settings -> ik/widgets" });
    }

    if (s.kinds?.tasks && statuses().length !== 6) {
      issues.push({
        source: "statuses",
        path: s.kinds.tasks,
        reason: statusCache.error
          ? `Cannot read statuses from ${s.kinds.tasks} (${statusCache.error})`
          : `Cannot read statuses from ${s.kinds.tasks}`,
      });
    }

    const optNotes = [
      ["wiki_log", "Wiki log note", s.wiki?.log, "wiki"],
      ["wiki_index", "Wiki index note", s.wiki?.index, "wiki"],
    ];
    for (const [key, label, val, feature] of optNotes) {
      const clean = normRel(val || "");
      if (!clean) {
        optionalSources.push({
          source: key,
          feature,
          path: "",
          reason: `Set ${label} in Settings -> ik/widgets`,
        });
      } else if (!fileExists(clean)) {
        optionalSources.push({
          source: key,
          feature,
          path: clean,
          reason: `${label} not found (${clean}). Fix in Settings -> ik/widgets`,
        });
      }
    }

    for (const checkFn of extraStatusChecks) {
      try {
        checkFn(s, { issues, optionalSources, fileExists, dirExists, normRel });
      } catch {
        // Keep status check isolated per extension.
      }
    }

    const missing = issues.length > 0;
    const warning = missing
      ? issues.length === 1
        ? `${issues[0].reason}.`
        : `${issues.slice(0, 3).map((x) => x.reason).join("; ")}${issues.length > 3 ? ` (+${issues.length - 3} more)` : ""}.`
      : "";
    const optionalMissing = optionalSources.length > 0;
    const optionalWarning = optionalMissing ? `${optionalSources.map((x) => x.reason).join("; ")}.` : "";

    return {
      ok: !missing,
      missing,
      warning,
      missingSources: issues,
      optionalMissing,
      optionalWarning,
      optionalSources,
      sources: {
        settings_notes: [],
        kinds_notes: [],
        tasks_base: normRel(s.kinds?.tasks || ""),
      },
    };
  };

  const mapWarn = (container, opts) => {
    const st = mapStatus();
    let warned = false;
    if (st.missing && container) {
      container.appendChild(message(st.warning, "warn"));
      warned = true;
    }
    const req = Array.isArray(opts?.require) ? opts.require : [];
    if (req.length && st.optionalMissing) {
      const hits = st.optionalSources.filter((x) => req.includes(x.source));
      if (hits.length) {
        if (container) container.appendChild(message(`${hits.map((x) => x.reason).join("; ")}.`, "warn"));
        warned = true;
      }
    }
    return warned;
  };

  const map = {
    note: mapNote,
    folder: mapFolder,
    folders: mapFolders,
    skipFolders,
    value: mapValue,
    status: mapStatus,
    warn: mapWarn,
  };

  // --- People, tasks, daily notes, todos ---

  const personRefs = (text) => {
    const s = String(text ?? "");
    const found = new Set();
    const peopleDir = kind("people").folder();
    const roots = [peopleDir, "contexts/people"].filter(Boolean).map(escRe);
    if (roots.length) {
      const wikiRe = new RegExp(`\\[\\[(?:${roots.join("|")})/([a-z][a-z0-9_-]{1,31})@?(?:[|#][^\\]]*)?\\]\\]`, "gi");
      let m;
      while ((m = wikiRe.exec(s)) !== null) found.add(m[1].toLowerCase());
    }
    let m;
    const linkAtRe = /\[\[([a-z][a-z0-9_-]{1,31})@(?:\|[^\]]*)?\]\]/gi;
    while ((m = linkAtRe.exec(s)) !== null) found.add(m[1].toLowerCase());
    const bareRe = /(?:^|[^a-zA-Z0-9._+\-/])([a-z][a-z0-9_-]{1,31})@(?![a-zA-Z0-9._-])/g;
    while ((m = bareRe.exec(s)) !== null) found.add(m[1].toLowerCase());
    return [...found];
  };

  const normalizeStatus = (raw) => {
    const val = Array.isArray(raw) ? raw[0] : raw;
    const s = String(val ?? "").trim();
    if (!s) return "";
    const lower = s.toLowerCase();
    const canonical = statuses();
    if (!canonical.length) return "";
    return canonical.find((c) => c.toLowerCase() === lower) || "";
  };

  const projectSlugOf = (file, fmProject) => {
    const roots = kind("projects").folders();
    for (const r of roots) {
      const prefix = r + "/";
      if (file.path.startsWith(prefix)) {
        const rest = file.path.slice(prefix.length);
        const slug = rest.split("/")[0];
        if (slug) return slug;
      }
    }
    const target = stripWikilink(fmProject);
    if (target) {
      const parts = target.split("/");
      return parts[parts.length - 1].replace(/\.md$/, "");
    }
    return "";
  };

  const tasksInScope = async (opts = {}) => {
    const mapWarning = mapStatus().warning;
    if (opts.base) {
      const ev = evalBase(opts.base);
      return {
        ok: ev.ok,
        error: ev.error,
        files: ev.files.slice(),
        base: ev.base,
        unsupported: ev.unsupported.slice(),
        mapWarning,
      };
    }
    const k = kind("tasks");
    if (!k.ok) {
      return { ok: false, error: k.error, files: [], base: k.base, unsupported: k.unsupported.slice(), mapWarning };
    }
    return { ok: true, error: "", files: k.files(), base: k.base, unsupported: k.unsupported.slice(), mapWarning };
  };

  const taskInfo = (file) => {
    const fm = app.metadataCache.getFileCache(file)?.frontmatter ?? {};
    const p = plugin.settings?.properties || {};
    const rawStatusVal = p.status ? (Array.isArray(fm[p.status]) ? fm[p.status][0] : fm[p.status]) : "";
    const rawStatus = String(rawStatusVal ?? "").trim();
    const status = normalizeStatus(rawStatus);
    const statusKey = status.toLowerCase();
    const priority = p.priority ? String(fm[p.priority] ?? "").trim() : "";
    const priorityOrder = Array.isArray(plugin.settings?.priorities) ? plugin.settings.priorities : [];
    const priIdx =
      priority && priorityOrder.length
        ? priorityOrder.findIndex((x) => String(x).trim().toLowerCase() === priority.toLowerCase())
        : -1;
    const priorityRank = priIdx >= 0 ? priorityOrder.length - priIdx : 0;
    const rawBlocker = p.blocker ? String(fm[p.blocker] ?? "").trim() : "";
    const blocker = plain(rawBlocker);
    const people = personRefs(rawBlocker);
    const ownerUsername = String(plugin.settings?.owner?.username || "").trim().toLowerCase();
    const rawWords = Array.isArray(plugin.settings?.owner?.words) ? plugin.settings.owner.words : [];
    const ownerWords = rawWords.map((w) => escRe(String(w).trim())).filter(Boolean);
    const ownerRe = ownerWords.length ? new RegExp(`\\b(${ownerWords.join("|")})\\b`, "i") : null;
    const isOwner = Boolean(
      rawBlocker && ((ownerUsername && people.includes(ownerUsername)) || (ownerRe && ownerRe.test(blocker)))
    );
    const who = people.length ? people.join(", ") : isOwner ? ownerUsername : blocker ? "external" : "";
    const statusList = statuses();
    const doneKey = String(statusList[4] || "").toLowerCase();
    const cancelKey = String(statusList[5] || "").toLowerCase();
    return {
      file,
      path: file.path,
      title: file.basename.replace(/^\(T\)\s*/, ""),
      status,
      statusKey,
      rawStatus,
      priority,
      priorityRank,
      blocker,
      rawBlocker,
      waitsOn: { who, isOwner, people },
      project: projectSlugOf(file, p.project ? fm[p.project] : ""),
      created: p.created ? String(fm[p.created] ?? "").trim() : "",
      completed: p.completed ? String(fm[p.completed] ?? "").trim() : "",
      handedInBy: p.handedInBy ? String(fm[p.handedInBy] ?? "").trim() : "",
      reviewedBy: p.reviewedBy ? String(fm[p.reviewedBy] ?? "").trim() : "",
      isOpen: Boolean(doneKey && statusKey !== doneKey && (!cancelKey || statusKey !== cancelKey)),
      fm,
    };
  };

  const openTasks = async (opts = {}) => {
    const res = await tasksInScope(opts);
    if (!res.ok) return { ...res, tasks: [] };
    const tasks = res.files.map(taskInfo).filter((t) => t.isOpen);
    return { ...res, tasks };
  };

  const countCheck = async (name, opts = {}) => {
    const res = await tasksInScope(opts);
    if (!res.ok) return { ok: false, error: res.error, count: null };
    const infos = res.files.map(taskInfo);
    const statusList = statuses();
    if (name === "tasksInScope") {
      if (statusList.length < 5) {
        return { ok: false, error: mapStatus().warning || "Task statuses unavailable.", count: null };
      }
      const allowed = statusList.slice(0, 5).map((s) => s.toLowerCase());
      return { ok: true, count: infos.filter((t) => allowed.includes(t.statusKey)).length };
    }
    if (name === "allTasksInScope") return { ok: true, count: infos.length };
    if (name === "openTasks") return { ok: true, count: infos.filter((t) => t.isOpen).length };
    if (name === "blockedTasks") {
      const blockedKey = String(statusList[3] || "").toLowerCase();
      return {
        ok: true,
        count: infos.filter((t) => t.isOpen && ((blockedKey && t.statusKey === blockedKey) || t.blocker)).length,
      };
    }
    return { ok: false, error: `Unknown count check: ${name}`, count: null };
  };

  const todosOf = async (file) => {
    if (!file) return [];
    let text = "";
    try {
      text = await app.vault.cachedRead(file);
    } catch {
      return [];
    }
    const out = [];
    const lines = text.split(/\r?\n/);
    let inFence = false;
    let fenceChar = "";
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const fenceMatch = line.match(/^\s*(?:>\s*)*(```+|~~~+)/);
      if (fenceMatch) {
        const ch = fenceMatch[1][0];
        if (!inFence) {
          inFence = true;
          fenceChar = ch;
        } else if (ch === fenceChar) {
          inFence = false;
        }
        continue;
      }
      if (inFence) continue;
      const m = line.match(/^\s*(?:>\s*)*[-*]\s+\[([^\]]?)\]\s+(.*)$/);
      if (!m) continue;
      const status = m[1] || " ";
      const rawText = m[2].trim();
      const pick = (re) => (rawText.match(re) || [])[1]?.trim() ?? "";
      let priority = "";
      for (const [sym, label] of TASK_PRIORITY_MARKS) {
        if (rawText.includes(sym)) {
          priority = label;
          break;
        }
      }
      out.push({
        line: i + 1,
        status,
        open: status === " ",
        done: status === "x" || status === "X",
        cancelled: status === "-",
        text: rawText,
        cleanText: plain(rawText.replace(ALL_MARKS_RE, "")),
        due: pick(TASK_MARKS.due),
        scheduled: pick(TASK_MARKS.scheduled),
        start: pick(TASK_MARKS.start),
        created: pick(TASK_MARKS.created),
        completed: pick(TASK_MARKS.completed),
        cancelledDate: pick(TASK_MARKS.cancelled),
        recurrence: pick(TASK_MARKS.recurrence),
        priority,
      });
    }
    return out;
  };

  const dailyNote = (date) => {
    let iso;
    if (typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date.trim())) {
      iso = date.trim();
    } else {
      const d = date instanceof Date ? date : new Date();
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, "0");
      const day = String(d.getDate()).padStart(2, "0");
      iso = `${y}-${m}-${day}`;
    }
    const root = kind("daily").folder();
    if (!root) return null;
    const year = iso.slice(0, 4);
    const f = app.vault.getAbstractFileByPath(`${root}/${year}/${iso}.md`);
    return f && !Array.isArray(f.children) ? f : null;
  };

  const dailyNotes = () => {
    const k = kind("daily");
    const root = k.folder();
    if (!root) return [];
    const re = new RegExp(`^${escRe(root)}/\\d{4}/(\\d{4}-\\d{2}-\\d{2})\\.md$`);
    const out = [];
    for (const f of k.files()) {
      const m = f.path.match(re);
      if (m) out.push({ date: m[1], file: f });
    }
    out.sort((a, b) => a.date.localeCompare(b.date));
    return out;
  };

  // Plugin-local directory for widget state (used by notification-center for state.json).
  const widgetDir = (name) => {
    const pluginRel = normRel(plugin.manifest?.dir || ".obsidian/plugins/ik-widgets");
    const clean = normRel(name);
    if (!clean) return pluginRel;
    if (!/^[A-Za-z0-9._-]+$/.test(clean) || clean === "." || clean === "..") return "";
    const candidate = `${pluginRel}/state/${clean}`;
    return resolveVaultAbs(candidate) ? candidate : "";
  };

  // --- Extension providers: change references (W.refs) and agent sessions (W.agents) ---

  const DEFAULT_REFS_NOUN = {
    singular: "ref",
    plural: "refs",
    pageLabel: "Reference pages",
    openLabel: "Open refs",
    touchedLabel: "ref touched",
    hint: "click a reference to open it",
    copySuffix: " with short ref links",
  };

  const defaultRefsProvider = {
    available: () => false,
    forTask: async () => [],
    extractFromText: () => [],
    pages: () => ({ ok: false, files: () => [] }),
    tidy: (text) => String(text ?? ""),
    classifySource: () => null,
    noun: DEFAULT_REFS_NOUN,
  };

  let refsProvider = defaultRefsProvider;

  const refs = {
    available() {
      return Boolean(refsProvider.available?.());
    },
    async forTask(file) {
      return (await refsProvider.forTask?.(file)) || [];
    },
    extractFromText(text) {
      return refsProvider.extractFromText?.(text) || [];
    },
    pages() {
      return refsProvider.pages?.() || { ok: false, files: () => [] };
    },
    tidy(text) {
      return typeof refsProvider.tidy === "function" ? refsProvider.tidy(text) : String(text ?? "");
    },
    classifySource(url) {
      return typeof refsProvider.classifySource === "function" ? refsProvider.classifySource(url) : null;
    },
    get noun() {
      return { ...DEFAULT_REFS_NOUN, ...(refsProvider.noun || {}) };
    },
  };

  const defaultAgentsProvider = {
    available: () => false,
    label: "agent",
    emptyMessage: "No agents working or waiting on you.",
    isLiveAgent: (t) => Boolean(t),
    sessions: async () => ({ ok: false, reason: "No agent provider configured", terminals: [], machines: [] }),
    get: async () => ({ ok: false, reason: "No agent provider configured", terminal: null }),
    focus: async () => ({ ok: false, reason: "No agent provider configured" }),
    launch: async () => ({ ok: false, error: "No agent provider configured" }),
  };

  let agentsProvider = defaultAgentsProvider;

  const agents = {
    available() {
      return Boolean(agentsProvider.available?.());
    },
    get label() {
      return agentsProvider.label || "agent";
    },
    get emptyMessage() {
      const m = agentsProvider.emptyMessage;
      return (typeof m === "function" ? m() : m) || "No agents working or waiting on you.";
    },
    isLiveAgent(terminal) {
      return typeof agentsProvider.isLiveAgent === "function" ? Boolean(agentsProvider.isLiveAgent(terminal)) : Boolean(terminal);
    },
    async sessions(opts = {}) {
      return (await agentsProvider.sessions?.(opts)) || { ok: false, reason: "No agent provider configured", terminals: [], machines: [] };
    },
    async get(address, opts = {}) {
      return (await agentsProvider.get?.(address, opts)) || { ok: false, reason: "No agent provider configured", terminal: null };
    },
    async focus(address) {
      return (await agentsProvider.focus?.(address)) || { ok: false, reason: "No agent provider configured" };
    },
    async launch(vars = {}) {
      return (await agentsProvider.launch?.(vars)) || { ok: false, error: "No agent provider configured" };
    },
  };

  const cache = (name, maxEntries = 0) => {
    const key = String(name || "default");
    if (!namedCaches.has(key)) {
      const m = new Map();
      const cap = Math.max(0, Number(maxEntries) || 0);
      if (cap > 0) {
        const origSet = m.set.bind(m);
        m.set = (k, v) => {
          if (m.has(k)) m.delete(k);
          origSet(k, v);
          while (m.size > cap) {
            const oldest = m.keys().next().value;
            m.delete(oldest);
          }
          return m;
        };
      }
      namedCaches.set(key, m);
    }
    return namedCaches.get(key);
  };

  const registerKind = (def) => {
    if (!def || !def.key) return;
    extraKinds.set(String(def.key).trim().toLowerCase(), def);
  };

  const registerProperty = (def) => {
    if (!def || !def.key) return;
    extraProperties.set(String(def.key).trim(), def);
  };

  const registerMapNote = (key, getter) => {
    if (!key || typeof getter !== "function") return;
    extraMapNotes.set(String(key).trim(), getter);
  };

  const registerStatusCheck = (fn) => {
    if (typeof fn === "function") extraStatusChecks.push(fn);
  };

  const setRefsProvider = (provider) => {
    refsProvider = provider ? { ...defaultRefsProvider, ...provider } : defaultRefsProvider;
  };

  const setAgentsProvider = (provider) => {
    agentsProvider = provider ? { ...defaultAgentsProvider, ...provider } : defaultAgentsProvider;
  };

  // --- Lifecycle & stable render helper ---

  const whileAlive = (dv, fn, ms) => {
    let stopped = false;
    const stop = () => {
      if (stopped) return;
      stopped = true;
      clearInterval(id);
    };
    const id = setInterval(() => {
      if (stopped || !dv?.container?.isConnected) {
        stop();
        return;
      }
      try {
        fn();
      } catch {
        // Keep interval safe; widget handles its own errors.
      }
    }, Math.max(250, Number(ms) || 5000));
    if (dv?.component?.register) dv.component.register(stop);
    return stop;
  };

  const stable = (dv, widgetName, opts) => {
    const container = dv?.container;
    const notePath = dv?.current?.()?.file?.path ?? dv?.currentFilePath ?? "";
    const wName = String(widgetName || "widget");
    const key = `${notePath}\0${wName}\0${stableJson(opts ?? {})}`;

    if (dv && typeof dv === "object") dv._usedStable = true;

    const seq = container ? (stableSeqByContainer.get(container) || 0) + 1 : 1;
    if (container) stableSeqByContainer.set(container, seq);

    const prev = container ? stableByContainer.get(container) : null;
    const hasCached = Boolean(prev && prev.key === key && prev.node && container && container.contains(prev.node));

    const commit = (signature, build) => {
      if (!container) return false;
      if (stableSeqByContainer.get(container) !== seq) return false;
      const fullSig = `${settingsRev}\0${typeof signature === "string" ? signature : stableJson(signature)}`;
      const cur = stableByContainer.get(container);
      if (cur && cur.key === key && cur.signature === fullSig && cur.node && container.contains(cur.node)) {
        return false;
      }
      const nextNode = typeof build === "function" ? build() : build;
      if (!nextNode) return false;
      if (cur?.node && cur.node.parentNode === container) {
        cur.node.replaceWith(nextNode);
      } else {
        container.replaceChildren(nextNode);
      }
      stableByContainer.set(container, { key, signature: fullSig, node: nextNode });
      return true;
    };

    return { hasCached, commit, key };
  };

  const clearStableContainer = (container) => {
    if (!container) return;
    stableByContainer.delete(container);
    stableSeqByContainer.delete(container);
  };

  const clearCaches = () => {
    settingsRev += 1;
    baseEvalCache.clear();
    for (const m of namedCaches.values()) m.clear();
    namedCaches.clear();
    statusCache = { path: "", mtime: -1, statuses: [], error: "" };
  };

  // --- DOM helpers (untrusted text via textContent only) ---

  // Supports both inline CSS (strings containing ":") and class names (strings without ":").
  const el = (tag, styleOrClass, text) => {
    const node = document.createElement(tag);
    if (typeof styleOrClass === "string" && styleOrClass) {
      if (styleOrClass.includes(":")) node.style.cssText = styleOrClass;
      else node.className = styleOrClass;
    }
    if (text !== undefined) node.textContent = String(text);
    return node;
  };

  const card = (title) => {
    const box = el("div", "ikw-card");
    if (title) {
      const head = el("div", "ikw-card-head");
      head.appendChild(el("span", "ikw-card-title", title));
      box.appendChild(head);
      box.header = head;
    }
    return box;
  };

  const link = (fileOrPath, label, className) => {
    const target = typeof fileOrPath === "string" ? fileOrPath : fileOrPath?.path ?? "";
    const fallback =
      typeof fileOrPath === "string"
        ? target.split("/").pop().replace(/\.md$/, "")
        : fileOrPath?.basename ?? target;
    const a = el(
      "a",
      className ? `internal-link ${className}` : "internal-link ikw-link",
      label !== undefined ? label : fallback
    );
    a.setAttribute("data-href", target);
    a.addEventListener("click", (ev) => {
      ev.preventDefault();
      app.workspace.openLinkText(target, "", false);
    });
    return a;
  };

  const message = (text, kindName = "muted") => {
    const className =
      kindName === "error"
        ? "ikw-msg ikw-msg-error"
        : kindName === "warn"
        ? "ikw-msg ikw-msg-warn"
        : "ikw-msg ikw-msg-muted";
    return el("div", className, text);
  };

  const button = (label, kindName, onClick, hint) => {
    const k = kindName === "primary" || kindName === "quiet" ? kindName : "plain";
    const b = el("button", `ikw-btn ikw-btn-${k}`, label);
    b.type = "button";
    if (hint) b.title = String(hint);
    if (typeof onClick === "function") b.addEventListener("click", onClick);
    return b;
  };

  return {
    normRel,
    escRe,
    plain,
    stableJson,
    fmtDate,
    withTimeout,
    truncate,
    findFencedBlocks,
    resolveVaultAbs,
    statRel,
    dirExists,
    evalBase,
    map,
    kind,
    refs,
    agents,
    cache,
    registerKind,
    registerProperty,
    registerMapNote,
    registerStatusCheck,
    setRefsProvider,
    setAgentsProvider,
    widgetDir,
    statuses,
    skipFolders,
    normalizeStatus,
    projectSlugOf,
    personRefs,
    openCommentThreads,
    tasksInScope,
    taskInfo,
    openTasks,
    countCheck,
    todosOf,
    dailyNote,
    dailyNotes,
    whileAlive,
    stable,
    clearStableContainer,
    clearCaches,
    el,
    card,
    link,
    message,
    button,
  };
}

module.exports = {
  createLib,
  createDvStandIn,
  normRel,
  escRe,
  plain,
  stableJson,
  fmtDate,
  withTimeout,
  truncate,
  findFencedBlocks,
  openCommentThreads,
  KIND_LABELS,
  PORTABLE_KIND_KEYS,
};
