"use strict";

const fs = require("fs");

// Wiki pulse: what the wiki learned in the last 1, 7, or 30 days.
// Reads wiki_log once and parses only the tail needed for the chosen window,
// joining newest created pages with their summaries from wiki_index.
module.exports = {
  id: "wiki-pulse",
  title: "Wiki Pulse",
  options: ["days", "newestLimit", "logPath", "indexPath"],
  sample: {
    home: true,
    input: { days: 7 },
  },

  async render(ctx) {
    const { app, W, dv, input } = ctx;
    const slot = W.stable(dv, "wiki-pulse", input);

    const LOG_PATH = input?.logPath ?? W.map.note("wiki_log");
    const INDEX_PATH = input?.indexPath ?? W.map.note("wiki_index");
    const NEWEST_LIMIT = Math.max(1, Number(input?.newestLimit ?? 8) || 8);
    const WINDOWS = [1, 7, 30];
    const MAX_WINDOW = Math.max(...WINDOWS);
    let activeDays = WINDOWS.includes(Number(input?.days)) ? Number(input.days) : 7;

    const HEADER_RE = /^## (\d{4}-\d{2}-\d{2})\s+(\S+)(?:\s*\|\s*(.*))?$/;
    const formatLocalDate = (d) => {
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, "0");
      const day = String(d.getDate()).padStart(2, "0");
      return `${y}-${m}-${day}`;
    };
    const shiftDate = (isoDate, deltaDays) => {
      const [y, m, d] = isoDate.split("-").map(Number);
      const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
      return dt.toISOString().slice(0, 10);
    };

    // Read only the tail of wiki_log needed to cover MAX_WINDOW days (async, expanding only if needed).
    const readLogTail = async (relPath, earliestNeededIso) => {
      const resolved = W.resolveVaultAbs(relPath);
      if (!resolved) throw new Error(`Path must stay inside the vault: ${relPath}`);
      let fh;
      try {
        fh = await fs.promises.open(resolved.abs, "r");
        const st = await fh.stat();
        const total = st.size;
        if (total === 0) return [];
        let chunkBytes = Math.min(total, 256 * 1024);
        while (true) {
          const start = Math.max(0, total - chunkBytes);
          const len = total - start;
          const buf = Buffer.allocUnsafe(len);
          const { bytesRead } = await fh.read(buf, 0, len, start);
          const text = buf.subarray(0, bytesRead).toString("utf8");
          const lines = text.split(/\r?\n/);
          // If we started mid-file, drop the potentially partial first line.
          if (start > 0 && lines.length > 0) lines.shift();
          if (start === 0) return lines;
          const firstHeader = lines.find((l) => HEADER_RE.test(l.trim()));
          const hm = firstHeader ? firstHeader.trim().match(HEADER_RE) : null;
          if (hm && hm[1] < earliestNeededIso) return lines;
          chunkBytes = Math.min(total, chunkBytes * 2);
        }
      } finally {
        if (fh) await fh.close();
      }
    };

    // 1. Read log tail and index with mtime/size cache on globalThis.
    const todayLocal = formatLocalDate(new Date());
    const logFile = LOG_PATH ? app.vault.getAbstractFileByPath(LOG_PATH) : null;
    const indexFile = INDEX_PATH ? app.vault.getAbstractFileByPath(INDEX_PATH) : null;
    const cacheKey = [
      LOG_PATH,
      logFile?.stat?.mtime ?? 0,
      logFile?.stat?.size ?? 0,
      INDEX_PATH,
      indexFile?.stat?.mtime ?? 0,
      indexFile?.stat?.size ?? 0,
      NEWEST_LIMIT,
      todayLocal,
    ].join("|");

    let state = globalThis.__wWikiPulseCache?.key === cacheKey ? globalThis.__wWikiPulseCache : null;

    if (!LOG_PATH) {
      slot.commit(["no-log"], () => {
        const box = W.card("Wiki Pulse");
        if (!W.map.warn(box, { require: ["wiki_log"] })) {
          box.appendChild(W.message("Wiki log setting is missing.", "warn"));
        }
        return box;
      });
      return;
    }

    if (!state) {
      let logLines;
      try {
        const earliestNeeded = shiftDate(todayLocal, -(MAX_WINDOW - 1));
        try {
          logLines = await readLogTail(LOG_PATH, earliestNeeded);
        } catch {
          const rawLog = logFile ? await app.vault.cachedRead(logFile) : await app.vault.adapter.read(LOG_PATH);
          logLines = rawLog.split(/\r?\n/);
        }
      } catch (e) {
        slot.commit(["err", LOG_PATH, e?.message || String(e)], () => {
          const box = W.card("Wiki Pulse");
          W.map.warn(box);
          box.appendChild(W.message(`Cannot read ${LOG_PATH} (${e?.message || e}).`, "error"));
          return box;
        });
        return;
      }

      const summaries = new Map();
      if (INDEX_PATH) {
        try {
          const rawIndex = indexFile ? await app.vault.cachedRead(indexFile) : await app.vault.adapter.read(INDEX_PATH);
          for (const line of rawIndex.split(/\r?\n/)) {
            const m = line.match(/^\|\s*\[\[([^\]|]+)(?:\|[^\]]*)?\]\]\s*\|\s*(.*?)\s*\|\s*(\d{4}-\d{2}-\d{2})\s*\|$/);
            if (!m) continue;
            const key = m[1].trim().replace(/\.md$/i, "");
            const summary = W.plain(m[2].replace(/\\\|/g, "|").replace(/\[([^\]]+)\]\([^)]+\)/g, "$1"));
            summaries.set(key, { summary, updated: m[3] });
          }
        } catch {
          // Index is optional for rendering log metrics.
        }
      }

      let anchorDateStr = todayLocal;
      for (let i = logLines.length - 1; i >= 0; i--) {
        const m = logLines[i].trim().match(HEADER_RE);
        if (m) {
          if (m[1] > anchorDateStr) anchorDateStr = m[1];
          break;
        }
      }

      state = { key: cacheKey, logLines, summaries, anchorDateStr, windows: new Map() };
      if (logFile?.stat?.mtime) {
        globalThis.__wWikiPulseCache = state;
      }
    }

    const { logLines, summaries, anchorDateStr, windows: windowCache } = state;

    // 2. Tail-only parser for a given window size (1, 7, or 30 days).
    const extractLinks = (line) => {
      const out = [];
      const re = /\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g;
      let m;
      while ((m = re.exec(line)) !== null) {
        out.push(m[1].trim().replace(/\.md$/i, ""));
      }
      return out;
    };

    const classifySource = (src, kind) => {
      if (kind === "lint") return { label: "lint" };
      const s = String(src ?? "").trim();
      if (!s) return { label: "other" };
      const custom = W.refs.classifySource(s);
      if (custom && custom.label) return custom;
      if (/^https?:\/\//i.test(s)) return { label: "Web links" };
      if (/^conversation:\/\//i.test(s)) return { label: "Conversations" };
      if (s.includes("/")) return { label: `vault / ${s.split("/")[0]}` };
      return { label: "Other" };
    };

    const parseWindow = (days) => {
      if (windowCache.has(days)) return windowCache.get(days);
      const cutoff = shiftDate(anchorDateStr, -(days - 1));
      let startIdx = logLines.length;
      for (let i = logLines.length - 1; i >= 0; i--) {
        const m = logLines[i].trim().match(HEADER_RE);
        if (!m) continue;
        if (m[1] < cutoff) break;
        startIdx = i;
      }

      const perDay = new Map();
      for (let d = days - 1; d >= 0; d--) {
        const ds = shiftDate(anchorDateStr, -d);
        perDay.set(ds, { date: ds, ingests: 0, lints: 0, created: 0, updated: 0, nothing: 0 });
      }

      const createdUnique = new Map();
      const updatedCounts = new Map();
      const sourceGroups = new Map();
      let createdEvents = 0;
      let updatedEvents = 0;
      let ingestCount = 0;
      let lintCount = 0;
      let nothingKept = 0;

      let cur = null;
      for (let i = startIdx; i < logLines.length; i++) {
        const s = logLines[i].trim();
        if (!s) continue;
        const hm = s.match(HEADER_RE);
        if (hm) {
          const date = hm[1];
          if (date < cutoff) {
            cur = null;
            continue;
          }
          const kind = hm[2].toLowerCase();
          const source = (hm[3] ?? "").trim();
          cur = { date, kind, source };
          const dayBucket = perDay.get(date);
          if (kind === "lint") {
            lintCount += 1;
            if (dayBucket) dayBucket.lints += 1;
          } else {
            ingestCount += 1;
            if (dayBucket) dayBucket.ingests += 1;
          }
          const cat = classifySource(source, kind);
          sourceGroups.set(cat.label, (sourceGroups.get(cat.label) ?? 0) + 1);
          continue;
        }
        if (!cur || !s.startsWith("- ")) continue;
        const dayBucket = perDay.get(cur.date);
        if (s.startsWith("- created:")) {
          for (const p of extractLinks(s)) {
            createdEvents += 1;
            createdUnique.set(p, cur.date);
            if (dayBucket) dayBucket.created += 1;
          }
        } else if (s.startsWith("- updated:")) {
          for (const p of extractLinks(s)) {
            updatedEvents += 1;
            updatedCounts.set(p, (updatedCounts.get(p) ?? 0) + 1);
            if (dayBucket) dayBucket.updated += 1;
          }
        } else if (/nothing kept/i.test(s)) {
          nothingKept += 1;
          if (dayBucket) dayBucket.nothing += 1;
        }
      }

      const newestCreated = [...createdUnique.entries()]
        .reverse()
        .slice(0, NEWEST_LIMIT)
        .map(([page, date]) => ({
          page,
          date,
          title: page.split("/").pop(),
          topic: page.split("/").slice(1, -1).join("/"),
          summary: summaries.get(page)?.summary ?? "",
        }));

      const mostTouched = [...updatedCounts.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5)
        .map(([page, count]) => ({ page, title: page.split("/").pop(), count }));

      const sourcesSorted = [...sourceGroups.entries()].sort((a, b) => b[1] - a[1]);

      const res = {
        days,
        cutoff,
        anchor: anchorDateStr,
        ingestCount,
        lintCount,
        nothingKept,
        createdUniqueCount: createdUnique.size,
        createdEvents,
        updatedUniqueCount: updatedCounts.size,
        updatedEvents,
        perDay: [...perDay.values()],
        sourcesSorted,
        mostTouched,
        newestCreated,
      };
      windowCache.set(days, res);
      return res;
    };

    // 3. Render with interactive 1d / 7d / 30d window selector.
    const sig = [cacheKey, activeDays, anchorDateStr, logLines.length, summaries.size];

    slot.commit(sig, () => {
      const card = W.card();
      W.map.warn(card, { require: ["wiki_log", "wiki_index"] });
      const body = W.el("div", "display: flex; flex-direction: column; gap: 10px;");

      const header = W.el(
        "div",
        "display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;"
      );
      const leftHead = W.el("div", "display: flex; align-items: baseline; gap: 8px;");
      const titleLink = W.link(LOG_PATH, "Wiki Pulse");
      titleLink.style.cssText =
        "font-size: 0.92em; font-weight: 600; color: var(--text-normal); cursor: pointer; text-decoration: none;";
      titleLink.title = `Open ${LOG_PATH}`;
      leftHead.appendChild(titleLink);
      const rangeSpan = W.el("span", "font-size: 0.78em; color: var(--text-muted); font-variant-numeric: tabular-nums;", "");
      leftHead.appendChild(rangeSpan);
      header.appendChild(leftHead);

      const btnBar = W.el("div", "display: inline-flex; align-items: center; gap: 4px;");
      const buttons = new Map();
      const BTN_BASE =
        "height: 24px; padding: 0 9px; border-radius: 5px; font-size: 0.78em; font-weight: 500; cursor: pointer; display: inline-flex; align-items: center; transition: background 80ms, color 80ms;";
      const BTN_ACTIVE = BTN_BASE + "background: var(--interactive-accent); color: var(--text-on-accent); border: 1px solid transparent;";
      const BTN_IDLE = BTN_BASE + "background: transparent; color: var(--text-muted); border: 1px solid var(--background-modifier-border);";

      const renderWindow = (days) => {
        activeDays = days;
        for (const [d, b] of buttons) b.style.cssText = d === days ? BTN_ACTIVE : BTN_IDLE;
        const data = parseWindow(days);
        rangeSpan.textContent = days === 1 ? data.anchor : `${data.cutoff} to ${data.anchor}`;
        body.replaceChildren();

        // Stats row
        const stats = W.el(
          "div",
          "display: flex; align-items: baseline; gap: 14px; flex-wrap: wrap; font-size: 0.84em; font-variant-numeric: tabular-nums;"
        );
        const addStat = (num, label, color, note) => {
          const s = W.el("div", "display: flex; align-items: baseline; gap: 5px;");
          s.appendChild(W.el("span", `font-size: 1.05em; font-weight: 600; color: ${color};`, num.toLocaleString()));
          s.appendChild(W.el("span", "color: var(--text-muted); font-size: 0.9em;", label));
          if (note) s.appendChild(W.el("span", "color: var(--text-faint); font-size: 0.82em;", note));
          stats.appendChild(s);
        };
        addStat(
          data.createdUniqueCount,
          "created",
          "var(--color-green, #9ece6a)",
          data.createdEvents !== data.createdUniqueCount ? `(${data.createdEvents} events)` : ""
        );
        addStat(data.updatedUniqueCount, "updated", "var(--color-blue, #7aa2f7)", `(${data.updatedEvents.toLocaleString()} touches)`);
        addStat(
          data.ingestCount,
          data.ingestCount === 1 ? "ingest" : "ingests",
          "var(--text-normal)",
          data.nothingKept ? `(${data.nothingKept.toLocaleString()} nothing kept)` : ""
        );
        if (data.lintCount > 0) addStat(data.lintCount, "lint", "var(--color-yellow, #e0af68)");
        body.appendChild(stats);

        // Per-day strip
        const maxDay = Math.max(1, ...data.perDay.map((d) => d.created + d.updated));
        const stripWrap = W.el("div", "display: flex; flex-direction: column; gap: 4px;");
        const strip = W.el(
          "div",
          `display: grid; grid-template-columns: repeat(${data.perDay.length}, minmax(0, 1fr)); gap: ${
            data.perDay.length > 10 ? 2 : 6
          }px; align-items: end; height: 34px;`
        );
        for (const d of data.perDay) {
          const total = d.created + d.updated;
          const h = total === 0 ? 3 : Math.max(6, Math.round((Math.log1p(total) / Math.log1p(maxDay)) * 30));
          const col = W.el("div", "display: flex; flex-direction: column; justify-content: flex-end; height: 100%; cursor: default;");
          col.title = `${d.date}: ${d.created} created, ${d.updated} updated, ${d.ingests} ingests${
            d.nothing ? `, ${d.nothing} nothing kept` : ""
          }`;
          col.appendChild(
            W.el(
              "div",
              `width: 100%; height: ${h}px; border-radius: 3px; background: ${
                total === 0
                  ? "var(--background-modifier-border)"
                  : d.created > 0
                  ? "var(--color-green, #9ece6a)"
                  : "var(--color-blue, #7aa2f7)"
              }; opacity: ${total === 0 ? 0.45 : 0.85};`
            )
          );
          strip.appendChild(col);
        }
        stripWrap.appendChild(strip);

        if (data.perDay.length <= 7) {
          const labels = W.el(
            "div",
            `display: grid; grid-template-columns: repeat(${data.perDay.length}, minmax(0, 1fr)); gap: 6px; font-size: 0.72em; color: var(--text-faint); font-variant-numeric: tabular-nums;`
          );
          for (const d of data.perDay) {
            labels.appendChild(
              W.el(
                "div",
                "text-align: center; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;",
                `${d.date.slice(5)} (${d.created + d.updated})`
              )
            );
          }
          stripWrap.appendChild(labels);
        } else {
          const ends = W.el(
            "div",
            "display: flex; justify-content: space-between; font-size: 0.72em; color: var(--text-faint); font-variant-numeric: tabular-nums;"
          );
          ends.appendChild(W.el("span", "", data.cutoff));
          ends.appendChild(W.el("span", "", "bar height uses log scale; hover a day for counts"));
          ends.appendChild(W.el("span", "", data.anchor));
          stripWrap.appendChild(ends);
        }
        body.appendChild(stripWrap);

        // Sources by kind
        const srcSec = W.el(
          "div",
          "display: flex; flex-direction: column; gap: 4px; border-top: 1px solid var(--background-modifier-border); padding-top: 7px;"
        );
        srcSec.appendChild(
          W.el(
            "span",
            "font-size: 0.75em; font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; color: var(--text-muted);",
            "Sources by kind"
          )
        );
        const chips = W.el("div", "display: flex; flex-wrap: wrap; gap: 5px;");
        const shownSources = data.sourcesSorted.slice(0, 10);
        for (const [label, cnt] of shownSources) {
          const chip = W.el(
            "span",
            "font-size: 0.78em; padding: 2px 7px; border-radius: 999px; background: var(--background-primary-alt, var(--background-primary)); border: 1px solid var(--background-modifier-border); color: var(--text-normal); font-variant-numeric: tabular-nums;",
            `${label}: ${cnt.toLocaleString()}`
          );
          chip.setAttribute("data-widget-row", "1");
          chips.appendChild(chip);
        }
        if (data.sourcesSorted.length > shownSources.length) {
          const restCount = data.sourcesSorted.slice(shownSources.length).reduce((s, [, c]) => s + c, 0);
          chips.appendChild(
            W.el(
              "span",
              "font-size: 0.78em; padding: 2px 7px; border-radius: 999px; color: var(--text-muted); font-variant-numeric: tabular-nums;",
              `+${data.sourcesSorted.length - shownSources.length} other folders: ${restCount.toLocaleString()}`
            )
          );
        }
        if (shownSources.length === 0) chips.appendChild(W.message("No sources in this window."));
        srcSec.appendChild(chips);
        body.appendChild(srcSec);

        // Most touched pages
        const touchSec = W.el(
          "div",
          "display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; border-top: 1px solid var(--background-modifier-border); padding-top: 7px; font-size: 0.82em;"
        );
        touchSec.appendChild(
          W.el(
            "span",
            "font-size: 0.9em; font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; color: var(--text-muted); flex-shrink: 0;",
            "Most touched"
          )
        );
        if (data.mostTouched.length === 0) {
          touchSec.appendChild(W.el("span", "color: var(--text-muted);", "none"));
        } else {
          data.mostTouched.forEach((item, idx) => {
            if (idx > 0) touchSec.appendChild(W.el("span", "color: var(--text-faint);", "\u00B7"));
            const a = W.link(item.page, `${item.title} (${item.count})`);
            a.title = `${item.page} \u2014 updated ${item.count} times`;
            touchSec.appendChild(a);
          });
        }
        body.appendChild(touchSec);

        // Newest created pages
        const newSec = W.el(
          "div",
          "display: flex; flex-direction: column; gap: 5px; border-top: 1px solid var(--background-modifier-border); padding-top: 7px;"
        );
        const newHead = W.el("div", "display: flex; align-items: baseline; justify-content: space-between;");
        newHead.appendChild(
          W.el(
            "span",
            "font-size: 0.75em; font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; color: var(--text-muted);",
            `Newest created pages (${data.newestCreated.length} of ${data.createdUniqueCount})`
          )
        );
        newSec.appendChild(newHead);

        if (data.newestCreated.length === 0) {
          newSec.appendChild(W.message("No pages created in this window."));
        } else {
          for (const item of data.newestCreated) {
            const row = W.el("div", "display: flex; flex-direction: column; gap: 1px;");
            row.setAttribute("data-widget-row", "1");
            const top = W.el("div", "display: flex; align-items: baseline; justify-content: space-between; gap: 8px; font-size: 0.84em;");
            const a = W.link(item.page, item.title);
            a.style.cssText =
              "cursor: pointer; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; text-decoration: none; color: var(--text-normal);";
            a.title = item.page;
            top.appendChild(a);
            const meta = [item.topic, item.date].filter(Boolean).join(" \u00B7 ");
            top.appendChild(
              W.el("span", "font-size: 0.76em; color: var(--text-faint); flex-shrink: 0; font-variant-numeric: tabular-nums;", meta)
            );
            row.appendChild(top);
            if (item.summary) {
              const sumEl = W.el(
                "div",
                "font-size: 0.78em; color: var(--text-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;",
                item.summary
              );
              sumEl.title = item.summary;
              row.appendChild(sumEl);
            }
            newSec.appendChild(row);
          }
        }
        body.appendChild(newSec);
      };

      for (const d of WINDOWS) {
        const b = W.el("div", BTN_IDLE, `${d}d`);
        b.setAttribute("role", "button");
        b.title = `Show the last ${d} day${d === 1 ? "" : "s"}`;
        b.addEventListener("click", () => renderWindow(d));
        buttons.set(d, b);
        btnBar.appendChild(b);
      }
      header.appendChild(btnBar);
      card.appendChild(header);
      card.appendChild(body);

      renderWindow(activeDays);
      return card;
    });
  },
};
