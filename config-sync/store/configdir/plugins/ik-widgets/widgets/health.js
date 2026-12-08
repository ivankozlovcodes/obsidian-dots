"use strict";

// Widget health dashboard: renders every registered plugin widget off-screen on click.
module.exports = {
  id: "health",
  title: "Widget Health",
  options: [],
  noAutoRefresh: true,
  sample: {
    home: true,
    input: {},
  },

  async render(ctx) {
    const { app, plugin, W, dv } = ctx;

    const COLORS = {
      green: "var(--color-green, #9ece6a)",
      empty: "var(--color-yellow, #e0af68)",
      broken: "var(--color-red, #f7768e)",
      "no sample": "var(--text-muted)",
    };

    const todayIso = () => W.fmtDate(Date.now());

    const firstLine = (s) =>
      String(s || "")
        .split(/\r?\n/)
        .map((l) => l.trim())
        .find(Boolean) || "";

    const pickHomePath = () => {
      const configured = W.map.note("home");
      if (configured) {
        const f = app.vault.getAbstractFileByPath(configured);
        if (f && !Array.isArray(f.children)) return f.path;
      }
      const first = app.vault.getMarkdownFiles()[0];
      return first ? first.path : "";
    };

    const resolveSample = (widget) => {
      const spec = widget?.sample;
      if (!spec) return null;
      if (typeof spec === "function") {
        let resolved = null;
        try {
          resolved = spec(W, app);
        } catch (e) {
          return { error: e?.message || String(e) };
        }
        if (!resolved || !resolved.host) return { missing: true };
        return {
          host: resolved.host,
          input: resolved.input && typeof resolved.input === "object" ? resolved.input : {},
        };
      }
      if (typeof spec === "object") {
        const input = spec.input && typeof spec.input === "object" ? spec.input : {};
        if (spec.home) {
          const host = pickHomePath();
          return host ? { host, input } : { missing: true };
        }
        if (spec.daily) {
          const today = W.dailyNote();
          if (today) return { host: today.path, input };
          const all = W.dailyNotes();
          const latest = all.length ? all[all.length - 1].file : null;
          return latest ? { host: latest.path, input } : { missing: true };
        }
        if (spec.kind) {
          const k = W.kind(spec.kind);
          const files = k.ok ? k.files() : [];
          return files.length ? { host: files[0].path, input } : { missing: true };
        }
        const host = spec.host || spec.note || "";
        if (host) return { host, input };
      }
      return null;
    };

    const checkOne = async (id, widget, timeoutMs = 8000) => {
      const sample = resolveSample(widget);
      if (!sample) {
        return { name: id, status: "no sample", detail: "no sample" };
      }
      if (sample.error) {
        return { name: id, status: "broken", detail: firstLine(sample.error) };
      }
      if (sample.missing) {
        return { name: id, status: "no sample", detail: "nothing to test with" };
      }
      const hostFile = app.vault.getAbstractFileByPath(sample.host);
      if (!hostFile || Array.isArray(hostFile.children)) {
        return { name: id, status: "no sample", detail: "nothing to test with" };
      }
      let res;
      try {
        res = await Promise.race([
          plugin.renderForTest(id, sample.host, sample.input),
          new Promise((_, rej) => setTimeout(() => rej(new Error(`Timed out after ${timeoutMs}ms`)), timeoutMs)),
        ]);
      } catch (e) {
        return { name: id, status: "broken", detail: firstLine(e?.message || e) };
      }
      if (res.error) {
        return { name: id, status: "broken", detail: firstLine(res.error) };
      }
      const text = String(res.text || "").trim();
      if (res.elements === 0 || !text) {
        return { name: id, status: "empty", detail: "Rendered no visible output" };
      }
      if (
        res.elements <= 2 &&
        /\b(error|not found|failed|unsupported|unavailable|cannot read|missing)\b/i.test(text)
      ) {
        return { name: id, status: "broken", detail: firstLine(text) };
      }
      if (res.elements <= 2 && /^(no |nothing |empty\b|0 )/i.test(text)) {
        return { name: id, status: "empty", detail: firstLine(text) };
      }
      return { name: id, status: "green", detail: "ok" };
    };

    const runPluginHealthCheck = async () => {
      const results = [];
      const entries = [...(plugin.widgets ? plugin.widgets.entries() : [])]
        .filter(([, widget]) => (typeof widget?.isEnabled === "function" ? widget.isEnabled(plugin) : true))
        .sort((a, b) => a[0].localeCompare(b[0]));
      for (const [id, widget] of entries) {
        results.push(await checkOne(id, widget));
      }
      if (plugin.widgetLoadErrors && plugin.widgetLoadErrors.size > 0) {
        for (const [id, errMsg] of [...plugin.widgetLoadErrors.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
          results.push({ name: id, status: "broken", detail: `Failed to load: ${firstLine(errMsg)}` });
        }
      }
      const summary = {
        total: results.length,
        green: results.filter((r) => r.status === "green").length,
        empty: results.filter((r) => r.status === "empty").length,
        broken: results.filter((r) => r.status === "broken").length,
        noSample: results.filter((r) => r.status === "no sample").length,
      };
      return { date: todayIso(), summary, results };
    };

    const box = W.card();
    W.map.warn(box);
    const initMap = W.map.status();
    if (initMap.optionalMissing) {
      box.appendChild(W.message(`Not set up (optional): ${initMap.optionalWarning}`, "muted"));
    }

    const header = W.el(
      "div",
      "display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;"
    );
    const left = W.el("div", "display: flex; align-items: baseline; gap: 8px;");
    left.appendChild(W.el("span", "font-size: 0.9em; font-weight: 600; color: var(--text-normal);", "Widget Health"));
    const summaryEl = W.el("span", "font-size: 0.78em; color: var(--text-muted);", "Click Run check to verify all widgets.");
    left.appendChild(summaryEl);
    header.appendChild(left);

    const resultsEl = W.el("div", "display: flex; flex-direction: column; gap: 6px;");

    let running = false;
    const runBtn = W.button(
      "Run check",
      "primary",
      async () => {
        if (running) return;
        running = true;
        runBtn.textContent = "Checking...";
        summaryEl.textContent = "Rendering widgets off-screen...";
        resultsEl.replaceChildren();
        try {
          const report = await runPluginHealthCheck();
          const noSamplePart = report.summary.noSample ? `, ${report.summary.noSample} no sample` : "";
          summaryEl.textContent = `${report.summary.green} green, ${report.summary.empty} empty, ${report.summary.broken} broken${noSamplePart} (${report.date})`;
          for (const r of report.results) {
            const row = W.el(
              "div",
              "display: flex; align-items: baseline; justify-content: space-between; gap: 10px; font-size: 0.84em; padding: 3px 0; border-bottom: 1px solid var(--background-modifier-border);"
            );
            row.setAttribute("data-widget-row", "1");
            const nameWrap = W.el("div", "display: flex; align-items: center; gap: 7px; min-width: 0;");
            nameWrap.appendChild(
              W.el("span", `width: 8px; height: 8px; border-radius: 50%; background: ${COLORS[r.status] || "var(--text-muted)"}; flex-shrink: 0;`)
            );
            nameWrap.appendChild(W.el("span", "font-weight: 500; color: var(--text-normal);", r.name));
            nameWrap.appendChild(W.el("span", `font-size: 0.82em; color: ${COLORS[r.status] || "var(--text-muted)"};`, r.status));
            row.appendChild(nameWrap);
            row.appendChild(W.el("span", "color: var(--text-muted); font-size: 0.82em; text-align: right;", r.detail));
            resultsEl.appendChild(row);
          }
        } catch (e) {
          summaryEl.textContent = "Health check failed.";
          resultsEl.appendChild(W.message(`Health check error: ${e?.message || e}`, "error"));
        } finally {
          running = false;
          runBtn.textContent = "Run check";
        }
      },
      "Render every registered widget off-screen"
    );

    header.appendChild(runBtn);
    box.appendChild(header);
    box.appendChild(resultsEl);
    dv.container.appendChild(box);
  },
};
