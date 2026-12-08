# ik/widgets

An Obsidian desktop plugin (plain JavaScript, no build step, no external dependencies) that stores vault widget configuration in Obsidian's Settings window and renders portable vault widgets natively without Dataview.

## Included widgets

All 21 portable widgets live under `widgets/` and render from `ik-widgets` fenced code blocks:

- `activity-heatmap`, `area-rollup`, `cockpit-header`, `daily-header`, `day-wrap-up`, `health`, `inbox-triage`, `meeting-prep` (also a right sidebar view and command), `note-context`, `person-card`, `project-bar`, `project-wizard`, `skill-browser`, `stale-radar`, `standup-card`, `status-chart`, `task-graph`, `task-timeline`, `today-focus`, `wiki-context`, `wiki-pulse`.
- **Commands**: **ik/widgets: Meeting prep**.

## Extensions

Core loads every `extensions/<name>/index.js` present inside the plugin folder. The public repo includes `extensions/herdr/` (Herdr agent sessions, launcher integration, and the `notification-center` widget); when disabled in Settings (default), the plugin runs cleanly without Herdr.

An extension receives a registration API (`register(api)`) to contribute extra widgets, commands, note kinds, frontmatter properties, settings sections, and providers for two neutral core interfaces:

- `W.refs`: change references attached to tasks and notes (`available`, `forTask`, `extractFromText`, `pages`, `tidy`, `classifySource`, `noun`).
- `W.agents`: agent sessions and launcher actions (`available`, `label`, `emptyMessage`, `isLiveAgent`, `sessions`, `get`, `focus`, `launch`).

A code block naming an unknown widget renders one neutral line (`Unknown widget: <id>`).

## Install into a vault

1. Copy the `ik-widgets/` folder (including `widgets/`, and any optional `extensions/`) into `<vault>/.obsidian/plugins/ik-widgets/`.
2. Reload Obsidian (or reload Community plugins in Settings).
3. Enable **ik/widgets** under **Settings -> Community plugins**.
4. Open **Settings -> ik/widgets**. Bases, templates, headings, and property names start from `defaults.json`; set the owner, scratchpad, and archive/skip folders for this vault, and change any other field only where the vault differs. **Import from settings notes** still works in a vault that has legacy `_/settings/*.md` notes.

## Architecture

- **Settings page** (`Settings -> ik/widgets`): shows the shared defaults from `defaults.json` with this vault's changes on top, and stores only those changes in `data.json`, covering note kinds (`.base` files with live note counts), templates, daily and inbox settings, task sections, optional wiki notes, priorities, archive/skip folders, owner identity, any extension-registered settings sections, and a collapsed **Note properties** section.
- **Library** (`lib.js`): exposes the `W.*` helper surface, plugin-owned caches (`W.cache`), neutral `W.refs` and `W.agents` interfaces, and a lightweight `dv` stand-in backed by plugin settings.
- **Auto-loaded widget & extension registry** (`main.js` + `widgets/*.js` + `extensions/*/index.js`): loads every `.js` file under `widgets/` and every `extensions/<name>/index.js` on plugin load, renders widgets in `ik-widgets` code blocks with per-widget option allowlists, tracks active blocks across note/folder renames and plugin reloads, isolates load/render errors per widget, and exposes `renderForTest(id, hostPath, input)` and `liveBlocksForTest(notePath)` for verification. See [`widgets/README.md`](./widgets/README.md).

## Trade-offs

- **File and folder renames**: the plugin listens to Obsidian's vault `rename` event and updates stored note, base, and folder paths automatically (including children of a renamed folder), as well as active widget blocks in open notes.
- **Template heading renames**: Obsidian does not expose heading-rename events to plugins, so renaming a heading inside a template cannot be followed automatically. When a stored heading no longer exists in the chosen template, **Settings -> ik/widgets** marks it as missing in the dropdown and shows an inline warning line under the row.

## Insert widget command

The command "ik/widgets: Insert widget" opens a searchable list of the widgets and puts the block of the chosen one at the cursor. The list shows the options each widget takes; add them by hand as `key: value` lines under the widget name.
