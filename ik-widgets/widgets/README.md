# Writing a widget in `ik-widgets/widgets/`

Each file in `widgets/<name>.js` is auto-loaded by `main.js` when the plugin loads. No central registration list needs editing.

## Module contract

Export a single plain CommonJS object:

```js
"use strict";

module.exports = {
  id: "my-widget",            // lowercase code-block name
  title: "My Widget",         // human-readable label
  options: ["days", "base"],  // allowlist of code-block option keys (unknown keys are ignored)
  noAutoRefresh: false,       // optional: set true for interactive forms that should not re-render on vault edits
  sample: {                   // dynamic sample resolver for health.js ({ home: true }, { daily: true }, { kind: "projects" }, or (W, app) => ({ host, input }))
    home: true,
    input: { days: 7 },
  },
  async render(ctx) {
    const { app, plugin, W, dv, input, container, sourcePath } = ctx;
    const slot = W.stable(dv, "my-widget", input);
    // ... compute data ...
    slot.commit(sig, () => card);
  },
};
```

Code block syntax in notes:

````markdown
```ik-widgets
my-widget
days: 7
exclude: ["HUMAN"]
```
````

- First non-empty line is the widget `id`.
- Following `key: value` lines are filtered by the widget's `options` allowlist (blocking `__proto__`, `constructor`, `prototype`).
- Values are coerced to boolean (`true` / `false`), finite number, safe JSON object/array (`{...}` or `[...]` via `JSON.parse`), or string.

## Shared `W.*` helpers

Reference example: [`meeting-prep.js`](./meeting-prep.js).

- **Vault & bases**: `W.kind(name)`, `W.map.note/value/skipFolders/status/warn`, `W.tasksInScope`, `W.taskInfo`, `W.todosOf`, `W.dailyNote`, `W.dailyNotes`, `W.personRefs`, `W.openCommentThreads`.
- **Optional extension interfaces**: `W.refs.*` (change references attached to tasks/notes, empty default when no extension registers a provider), `W.agents.*` (agent sessions and launcher, empty default when no extension registers a provider).
- **State & utilities**: `W.cache(name, maxEntries)` (cleared on unload/settings change), `W.fmtDate(ms)`, `W.withTimeout(promise, ms)`, `W.truncate(s, max)`, `W.plain(text)`, `W.stable(dv, id, input)`, `W.whileAlive(dv, fn, ms)`.
- **DOM**: `W.el`, `W.card`, `W.link`, `W.button`, `W.message`.

## Rules

- **No `innerHTML` or HTML strings**: untrusted text must only go through `textContent` (use `W.el`, `W.message`, `W.link`, `W.button`).
- **Actions only on click**: never launch agents, focus terminals, run shell commands, or modify notes during `render`. Dry-run routing checks (`W.agents.launch({ dryRun: true, ... })`) are allowed.
- **No writes on load or render**: widgets must be strictly read-only during render.
- **Dynamic samples only**: never hardcode vault-specific note paths in `sample`; use `{ home: true }`, `{ daily: true }`, `{ kind: "..." }`, or a function `sample(W, app)`.
- **Plugin-owned caches**: store cross-render caches in `W.cache(...)`, never on `window`.
- **Declare `options` explicitly**: only keys listed in `options` are passed in `ctx.input`.
- **Stay inside the vault**: resolve any vault-relative file paths through `W.resolveVaultAbs` or `app.vault.getAbstractFileByPath`.
- **Degrade quietly**: external commands and file reads must use timeouts and render a one-line `W.message(...)` on failure rather than throwing uncaught errors.
- **Keep timers scoped**: use `W.whileAlive(dv, fn, ms)` or `dv.component.register(cleanup)` so nothing leaks on unload.
